// ============================================================
// TvPanel — el panel flotante de la TV (video HLS o iframe de YouTube).
//
//  · Va SIEMPRE a la misma distancia fija arriba de la barra del reproductor (mide la barra y fija `bottom`).
//  · Mientras carga muestra un spinner propio (sin el botón ▶ de YouTube); si no arranca en 10 s,
//    descubre el player para que se pueda tocar su propio play.
//  · ✕ y pantalla completa viven FUERA del video. ✕ cancela la carga aunque no haya terminado.
//  · Pantalla completa: la APK gira a horizontal solo mientras dura (plugin NativeRadio.setFullscreen);
//    el botón "atrás" del sistema sale de pantalla completa (MainActivity avisa con el evento tunerixFsExit).
//    En FS los botones van al costado derecho a media altura (✕ arriba, minimizar debajo), aparecen
//    con un toque en pantalla y se esconden solos. La capa de toques SOLO captura el toque que revela
//    los botones: con ellos a la vista, todos los otros toques llegan al replayer de YouTube.
//  · Transiciones (FS ↔ panel chico) como "se apaga y se prende", sin tiempos a ojo:
//      1) la app se apaga: el telón baja a negro con un fundido suave y se espera a que esté totalmente apagado,
//      2) recién ahí se toca el layout y se pide el giro a la APK,
//      3) se espera a que el viewport REALMENTE cambie de orientación y quede quieto (settle),
//      4) se restaura el scroll, se re-mide el panel y el fondo del micrófono, y recién entonces se prende.
//    Así nunca se ve el giro, el reacomodo ni el iframe de YouTube re-escalándose.
//    El panel además se desvanece al cerrarse (0,2 s): sin pestaneos ni desacomodos a la vista.
//  · PiP (ventana flotante): mientras hay TV sonando/cargando la web marca el modo con
//    NativeRadio.setPip → al pulsar HOME la APK entra en la ventana flotante en vez de
//    minimizarse. En Android 12+ la entrada es automática y el sistema anima desde el
//    rectángulo exacto del video (sourceRectHint), sin cortar la reproducción.
//    La APK avisa con el evento tunerixPip: al ENTRAR la web esconde todo menos el video
//    (css .tv-pip) y empuja el motor si el reacomodo lo dejó en pausa; al SALIR (expandir)
//    la app se apaga con el telón y ESPERA el aviso nativo tunerixPipReady (el WebView ya
//    mide la pantalla completa), recién ahí quita .tv-pip, rearma el panel y se prende:
//    se vuelve directo al panel chico, sin pasar por el layout de pantalla completa.
//    La ventana trae un único botón play/pausa (RemoteAction de la APK): cada toque llega
//    como tunerix:pip-toggle (sin depender del ícono) y player.js decide pausar o seguir.
//  · Una pausa o carga pasajera (cambio de canal) no esconde el panel: evita el parpadeo.
// ============================================================
(function () {
    'use strict';

    const GAP = 12;             // px entre el panel y la barra del reproductor
    const REVEAL_MS = 10000;    // sin reproducir en este tiempo → se muestra el player de YouTube tal cual
    const HIDE_DELAY = 350;     // espera antes de esconder el panel ante un estado que no es playing/loading
    const VEIL_IN_MS = 245;     // el telón se apaga en 0,22 s: se espera a que esté totalmente negro antes de tocar el layout
    const SETTLE_MAX = 1500;    // tope de espera al giro (si el equipo no avisa, se sigue igual)

    let wrap, bar, video, ytEl, fsBtn, closeBtn, veil, tapCatch;
    let hideTimer = 0, revealTimer = 0, rafId = 0, scrollTick = 0;
    let dropTimer = 0, veilTimer = 0, ctlTimer = 0;   // desvanecido del cierre · velo · auto-esconder botones en FS
    let lastId = null, started = false, shown = false, fs = false;
    let pipOn = false, pipPlaying = false;   // modo marcado a la APK: TV andando + si reproduce (botón ▶/pausa)
    let pipMode = false;                     // la actividad está AHORA en la ventana flotante
    let pipReadyTimer = 0;                   // tope de espera del aviso nativo al expandir
    let pipExitAt = 0;                       // cuándo se expandió (margen por el "hidden" tardío)
    let lastStateAt = 0;                     // cuándo reportó el reproductor su último estado
    let busy = false, wantFs = false, savedScroll = 0;   // transición en curso · último estado pedido · scroll a restaurar al salir
    let onClose = null;
    let notifClosed = false, notifShown = false;   // ✕/detener manual vs. notificación de medios visible

    const nativeRadio = () => {
        const C = window.Capacitor;
        return (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.NativeRadio) || null;
    };

    // Notificación de medios de la TV: nombre/canal, color y estado. La APK la muestra
    // en el panel de control y en la pantalla de bloqueo; sus botones vuelven como
    // tunerix:tv-remote (player.js hace el play/pausa/detener real).
    function pushTvNotification(state, station) {
        const nr = nativeRadio();
        if (!nr || !nr.updateTvNotification) return;
        notifShown = true;
        try {
            const p = nr.updateTvNotification({
                id: station.id || '',
                name: station.name || '',
                genre: station.genre || '',
                freq: station.freq || '',
                accent: station.accent || '',
                icon: station.icon || '',
                youtube: !!station.youtube,
                state: state
            });
            if (p && p.catch) p.catch(function () {});
        } catch (e) { /* sin puente nativo: la TV sigue igual */ }
    }

    function hideTvNotification() {
        if (!notifShown) return;
        notifShown = false;
        const nr = nativeRadio();
        if (!nr || !nr.hideTvNotification) return;
        try {
            const p = nr.hideTvNotification();
            if (p && p.catch) p.catch(function () {});
        } catch (e) { /* sin puente nativo */ }
    }

    // "Detener" desde la notificación: el latch evita que el pausado que reporta el
    // motor vuelva a crear la notificación. player.js hace el stop real.
    window.addEventListener('tunerix:tv-remote', function (e) {
        const action = e && e.detail && e.detail.action;
        if (action === 'stop') {
            notifClosed = true;
            hideTvNotification();
        }
    });

    // Marca/limpia el modo PiP a la APK: con TV andando, HOME abre la ventana flotante
    // en vez de minimizar. `playing` mantiene el botón ▶/pausa de la ventana al día.
    // Sin TV (radio, menús…), HOME hace lo de siempre.
    function setPip(on, playing, force) {
        const p = !!playing;
        if (!force && !!on === pipOn && p === pipPlaying) return;
        pipOn = !!on; pipPlaying = p;
        const nr = nativeRadio();
        if (!nr || !nr.setPip) return;
        const payload = { on: pipOn, playing: pipPlaying };
        const rect = pipWantedRect();
        if (rect) payload.rect = rect;
        nr.setPip(payload).catch(function () {});
    }

    // Rectángulo del video en píxeles FÍSICOS (CSS × devicePixelRatio): la APK lo usa
    // como sourceRectHint para que la animación de entrada/salida del PiP nazca del
    // propio video (transición fluida, estilo YouTube). La APK suma la posición del WebView.
    function pipWantedRect() {
        if (!wrap || document.body.classList.contains('tv-pip')) return null;
        const r = wrap.getBoundingClientRect();
        if (!r || r.width < 1 || r.height < 1) return null;
        const k = window.devicePixelRatio || 1;
        return {
            left: Math.round(r.left * k),
            top: Math.round(r.top * k),
            width: Math.round(r.width * k),
            height: Math.round(r.height * k),
        };
    }

    // ¿La TV debía estar andando según el estado actual? playing/loading sí; una pausa
    // MUY reciente también (el reacomodo de la ventana suele dejar el motor en pausa y
    // eso no es una pausa del usuario). Más vieja = el usuario la pausó a propósito.
    function shouldAutoPlay() {
        const s = wrap ? wrap.dataset.state : '';
        return s === 'playing' || s === 'loading' ||
               (s === 'paused' && (performance.now() - lastStateAt) < 2500);
    }

    // Empuja al reproductor para que rearme el motor si el reacomodo de la ventana lo dejó
    // en pausa (YouTube autopausa cuando el iframe queda fuera de vista o sin tamaño).
    // El lado del reproductor solo actúa si el motor está realmente detenido.
    function pipNudge(force) {
        // En PiP el WebView puede reportar visibilityState "hidden" aunque la ventana esté
        // a la vista: el aviso de la APK (pipMode) manda. Al expandir se da un margen corto
        // por ese "hidden" tardío; fuera de eso sí se respeta el cierre con ✕/segundo plano.
        const recentExit = pipExitAt && performance.now() - pipExitAt < 3000;
        if (!pipMode && !recentExit && document.visibilityState !== 'visible') return;
        if (!force && !shouldAutoPlay()) return;
        window.dispatchEvent(new CustomEvent('tunerix:pip-resume'));
    }

    // Espera a que el viewport CAMBIE de tamaño: la animación de la ventana flotante tarda
    // ~250 ms y mientras corre el viewport sigue midiendo lo de antes (si actuamos en ese
    // medio-tiempo, el panel y el motor quedan con medidas falsas). Con tope por si el
    // WebView no llega a enterarse del cambio.
    function waitViewportChange(ms) {
        return new Promise(function (resolve) {
            const t0 = performance.now();
            const w0 = window.innerWidth, h0 = window.innerHeight;
            const tick = function () {
                if (window.innerWidth !== w0 || window.innerHeight !== h0 || performance.now() - t0 > (ms || 1200)) return resolve();
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
    }

    // Fuerza al WebView a releer las medidas de la pantalla: al volver de la ventana
    // flotante a veces queda midiendo la ventana chica (innerHeight/densidad viejos).
    // Tocar el meta del viewport obliga al navegador a recalcular; reordenamos los tokens
    // (mismo significado, texto distinto) para que el cambio no se pueda ignorar.
    function refreshViewport() {
        const m = document.querySelector('meta[name="viewport"]');
        if (!m) return;
        const c = m.getAttribute('content') || '';
        if (!/initial-scale/.test(c)) return;
        const alt = c.replace('width=device-width, ', '');
        if (alt === c) return;
        m.setAttribute('content', 'initial-scale=1.0, ' + alt);
        setTimeout(() => { try { m.setAttribute('content', c); } catch (e) {} }, 140);
    }

    // ---- VUELTA DEL PiP: espera nativa y reacomodo bajo el telón ----
    // Al expandir, Android tarda unos cientos de ms en darle al WebView el tamaño de la
    // pantalla completa. Antes se forzaba un giro real (landscape→portrait) para que el
    // motor web releyera medidas: eso era justamente el "flash" de pantalla completa que
    // se veía al volver. Ahora la APK espera a que el WebView mida la pantalla completa,
    // hace su reacomodo nativo y avisa con tunerixPipReady. Recién ahí se quita .tv-pip
    // (el video sigue ocupando todo bajo el telón) y se rearma el panel chico.
    let pipExitBusy = false;

    function waitPipReady(ms) {
        return new Promise(function (resolve) {
            let done = false;
            const finish = function () {
                if (done) return;
                done = true;
                clearTimeout(pipReadyTimer);
                pipReadyTimer = 0;
                window.removeEventListener('tunerixPipReady', onReady);
                resolve();
            };
            const onReady = function () { finish(); };
            window.addEventListener('tunerixPipReady', onReady);
            pipReadyTimer = setTimeout(finish, ms || 1800);
        });
    }

    async function pipExitBegin() {
        if (pipExitBusy) return;
        // Un aviso duplicado (o un "false" tardío después de volver a entrar) no debe
        // repetir el telón ni tocar un layout que ya quedó rearmado.
        if (!document.body.classList.contains('tv-pip') || pipMode) return;
        pipExitBusy = true;
        pipExitAt = performance.now();
        const sc = window.pageYOffset || 0;
        veilDown();                          // la app se apaga: el reacomodo no se ve
        clearTimeout(veilTimer);             // la espera nativa puede tardar: margen más largo
        veilTimer = setTimeout(() => { veilTimer = 0; veilUp(0); }, 5000);
        try {
            // La APK avisa cuando el WebView ya mide la pantalla completa y recomposo el
            // contenido (tope de 1,8 s por si el aviso no llega en este equipo).
            await waitPipReady(1800);
            if (pipMode) { veilUp(0); return; }        // volvió a entrar al PiP: no tocar el layout
            // El telón tarda 0,22 s en llegar a negro: si el aviso nativo llega antes,
            // se espera ese mínimo para que el cambio de layout nunca se entrevea.
            const restBlack = 260 - (performance.now() - pipExitAt);
            if (restBlack > 0) await new Promise(function (r) { setTimeout(r, restBlack); });
            if (pipMode) { veilUp(0); return; }        // volvió a entrar mientras oscurecía
            document.body.classList.remove('tv-pip');  // recién ahora: el WebView ya mide la pantalla completa
            refreshViewport();
            window.dispatchEvent(new Event('tunerix:measure'));
            await frames(2);
            place();
            window.scrollTo(0, sc);
            await frames(2);
            place();
            if (shouldAutoPlay()) pipNudge(true);       // el reacomodo no puede dejar la TV en pausa
            await frames(2);
            place();
            veilUp(0);                           // se prende la app ya rearmada
        } catch (e) {
            // Red de seguridad: si el reacomodo falla, nunca dejar la app tapada ni
            // atrapada en el layout de ventana completa.
            try { document.body.classList.remove('tv-pip'); } catch (e2) {}
            veilUp(0);
        } finally {
            pipExitBusy = false;
        }
    }

    // Distancia fija: panel.bottom = alto visible − borde superior de la barra + GAP
    function place() {
        if (!wrap || !bar || fs) return;
        if (document.body.classList.contains('tv-pip')) return;   // en PiP el diseño lo manda el CSS (ventana completa)
        const r = bar.getBoundingClientRect();
        const vh = window.innerHeight || document.documentElement.clientHeight;
        wrap.style.bottom = Math.max(0, Math.round(vh - r.top + GAP)) + 'px';
    }
    // La barra se anima al aparecer: se vuelve a medir durante ~0,6 s
    // cb (opcional): avisa cuando la ventana de re-medición TERMINÓ (lo usa el telón).
    let placeDoneCb = null;
    function placeSoon(cb, ms) {
        const dur = (typeof ms === 'number') ? ms : 600;
        placeDoneCb = (typeof cb === 'function') ? cb : null;
        cancelAnimationFrame(rafId);
        const t0 = performance.now();
        const tick = () => {
            place();
            if (performance.now() - t0 < dur) rafId = requestAnimationFrame(tick);
            else {
                rafId = 0;
                const c = placeDoneCb; placeDoneCb = null; if (c) c();
                // El panel ya quedó en su lugar: refrescar el rect para la próxima entrada al PiP.
                if (pipOn && !pipMode) setPip(true, pipPlaying, true);
            }
        };
        tick();
    }

    function setVisible(on) {
        if (on === shown) return;
        // En PiP el panel es TODA la app (la ventana flotante solo muestra el video):
        // si se escondiera (pausa/error/cambio de canal) la ventana quedaría negra sin
        // forma de recuperarla. El reproductor muestra su propio estado (▶ de YouTube, etc).
        if (!on && document.body.classList.contains('tv-pip')) return;
        clearTimeout(dropTimer); dropTimer = 0;
        shown = on;
        if (on) {
            // cancela un desvanecido a medias si el panel vuelve a aparecer
            if (wrap.classList.contains('hidden')) wrap.classList.remove('settled');   // solo al reaparecer de cero se repite la entrada
            wrap.classList.remove('hidden', 'closing');
            wrap.setAttribute('aria-hidden', 'false');
            placeSoon();
            return;
        }
        // Salida en pantalla completa: primero se sale (la APK devuelve el giro y
        // el velo cubre el vuelco de layout), recién después se esconde el panel.
        if (fs) setFullscreen(false);
        // Cierre suave: 0,2 s de desvanecido → display:none. Mucho menos brusco
        // que quitar el panel de golpe (antes pegaba un pestaneo algunas veces).
        wrap.classList.add('closing');
        dropTimer = setTimeout(() => {
            dropTimer = 0;
            if (!shown) {
                wrap.classList.add('hidden');
                wrap.setAttribute('aria-hidden', 'true');
            }
            wrap.classList.remove('closing');
        }, 220);
    }

    function armReveal() {
        clearTimeout(revealTimer);
        wrap.classList.remove('reveal');
        revealTimer = setTimeout(() => { revealTimer = 0; wrap.classList.add('reveal'); }, REVEAL_MS);
    }

    // Lo llama main.js en cada cambio de estado del reproductor
    function sync(state, station) {
        if (!wrap) return;
        lastStateAt = performance.now();
        const isTv = !!(station && station.band === 'tv');
        const isYT = isTv && !!station.youtube;
        if (video) video.classList.toggle('hidden', isYT);
        if (ytEl) ytEl.classList.toggle('hidden', !isYT);

        if (!isTv) {                                   // radio u otra banda: el panel no existe
            clearTimeout(hideTimer); hideTimer = 0;
            clearTimeout(revealTimer); revealTimer = 0;
            lastId = null; started = false;
            notifClosed = false;
            hideTvNotification();
            setPip(false, false);                      // sin TV: HOME vuelve a minimizar la app
            setVisible(false);
            return;
        }
        if (station.id !== lastId) { lastId = station.id; started = false; notifClosed = false; armReveal(); }   // canal nuevo → vuelve el spinner
        if (state === 'loading') notifClosed = false;  // arranque nuevo: se vuelve a mostrar la notificación
        wrap.style.setProperty('--tv-accent', station.accent || '#7c5cff');
        if (state === 'playing') {
            started = true;
            clearTimeout(revealTimer); revealTimer = 0;
            wrap.classList.remove('reveal');
        }
        wrap.dataset.state = state;
        wrap.dataset.started = started ? '1' : '0';

        if (state === 'playing' || state === 'loading') {
            clearTimeout(hideTimer); hideTimer = 0;
            setVisible(true);
            if (state === 'loading' && !started && !revealTimer && !wrap.classList.contains('reveal')) armReveal();
        } else if (shown && !hideTimer) {
            hideTimer = setTimeout(() => {
                hideTimer = 0;
                const s = wrap.dataset.state;
                if (s !== 'playing' && s !== 'loading') setVisible(false);
            }, HIDE_DELAY);
        }

        // Notificación de medios: se muestra al cargar/reproducir y se mantiene en pausa
        // para poder reanudar desde el panel de control. El ✕ o "Detener" la retiran
        // (notifClosed) hasta que el usuario arranque otro canal.
        if (state === 'playing' || state === 'loading') {
            if (!notifClosed) pushTvNotification(state, station);
        } else if (state === 'paused') {
            if (notifShown && !notifClosed) pushTvNotification(state, station);
        } else {
            hideTvNotification();
        }

        // PiP: marcado a la APK mientras haya TV andando (sonando o cargando); `playing`
        // mantiene el botón ▶/pausa de la ventana flotante al día. Si la TV se pausa o
        // corta, HOME vuelve a comportarse normal (minimizar la app). Va DESPUÉS de
        // setVisible: así el primer play ya manda el rectángulo real del panel como
        // sourceRectHint (la animación de entrada al PiP nace del propio video).
        setPip(state === 'playing' || state === 'loading', state === 'playing');
    }

    function browserFullscreen(on) {
        try {
            const el = document.documentElement;
            if (on) { const f = el.requestFullscreen || el.webkitRequestFullscreen; if (f) { const p = f.call(el); if (p && p.catch) p.catch(() => {}); } }
            else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
        } catch (e) { /* sin API de pantalla completa: queda el modo CSS */ }
    }

    // ---- TELÓN: la app se apaga y se prende en cada cambio FS↔mini y en el cierre ----
    // APAGADO (veilDown, 0,22 s suave) → todo el cambio pasa con la app en negro →
    // PRENDIDO (veilUp, 0,45 s suave): así nunca hay rotación ni reacomodo a la vista.
    let veilStart = 0;
    function veilDown() {
        if (!veil) return;
        clearTimeout(veilTimer); veilTimer = 0;
        veilStart = performance.now();
        veil.classList.remove('out');
        if (!veil.classList.contains('flash')) {
            void veil.offsetWidth;                     // reinicia la transición si venía de subirse
            veil.classList.add('flash');               // SE APAGA: baja a negro en 0,22 s
        }
        // Red de seguridad: si algo falla, el telón SOLO puede quedar bajo 1,8 s
        veilTimer = setTimeout(() => { veilTimer = 0; veilUp(0); }, 1800);
    }
    function veilUp(minMs) {      // sube después del mínimo indicado (si ya pasó, al toque)
        if (!veil || veilStart === 0) return;
        const rest = Math.max(0, (minMs || 0) - (performance.now() - veilStart));
        const subir = () => {
            clearTimeout(veilTimer); veilTimer = 0; veilStart = 0;
            veil.classList.remove('flash');
            veil.classList.add('out');                 // se PRENDE la app ya rearmada (0,45 s)
        };
        if (rest) veilTimer = setTimeout(() => { veilTimer = 0; subir(); }, rest);
        else subir();
    }

    // ---- Botones en pantalla completa: aparecen al tocar la pantalla, se esconden solos ----
    function ctlWake() {
        if (!wrap) return;
        clearTimeout(ctlTimer);
        wrap.classList.remove('tv-ctl-hide');
        ctlTimer = setTimeout(() => { ctlTimer = 0; wrap.classList.add('tv-ctl-hide'); }, 3500);
    }
    function ctlHideNow() {
        clearTimeout(ctlTimer); ctlTimer = 0;
        wrap.classList.add('tv-ctl-hide');
    }
    function ctlRestore() {          // volvió al panel chico: los botones siempre visibles ahí (así estaban)
        clearTimeout(ctlTimer); ctlTimer = 0;
        wrap.classList.remove('tv-ctl-hide');
    }
    // Toque sobre la pantalla completa con los botones escondidos: aparecen (ese toque
    // lo absorbe la capa). Con los botones a la vista la capa no captura nada y TODOS
    // los demás toques van directo a YouTube (controles, barra, pausa…) — no se pierde nada del replayer de YT.
    function onTapPantalla() {
        ctlWake();
    }

    // Espera a que el viewport REALMENTE termine de girar y quede quieto (3 frames iguales).
    // En la APK exige además la orientación pedida (null = no exige orientación, solo quietud:
    // lo usa PiP, que puede volver a panel chico O a pantalla completa según de dónde vino).
    function settle(wantLandscape) {
        return new Promise(function (resolve) {
            const native = !!nativeRadio();
            const t0 = performance.now();
            let lw = -1, lh = -1, stable = 0;
            const tick = function () {
                const w = window.innerWidth, h = window.innerHeight;
                const okOrient = (wantLandscape === null) || !native || ((w > h) === wantLandscape);
                stable = (w === lw && h === lh) ? stable + 1 : 0;
                lw = w; lh = h;
                if ((okOrient && stable >= 3) || performance.now() - t0 > SETTLE_MAX) return resolve();
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
    }
    function frames(n) {
        return new Promise(function (resolve) {
            const step = function () { if (--n <= 0) resolve(); else requestAnimationFrame(step); };
            requestAnimationFrame(step);
        });
    }

    // skipNative=true: el cambio ya lo hizo el navegador (Esc); no se vuelve a pedir nada
    function setFullscreen(on, skipNative) {
        on = !!on;
        if (!wrap) return;
        if (on && !shown) return;
        wantFs = on;
        if (busy) return;                     // hay una transición en curso: al terminar se aplica lo último pedido
        if (on === fs) return;
        runTransition(on, !!skipNative);
    }

    function runTransition(on, skipNative) {
        busy = true;
        veilDown();                           // 1) el telón baja…
        setTimeout(async function () {        // 2) …y recién opaco se toca el layout y se pide el giro
            if (on) savedScroll = window.pageYOffset || 0;
            fs = on;
            wrap.classList.toggle('is-fs', on);
            document.body.classList.toggle('tv-fs', on);
            if (fsBtn) {
                fsBtn.classList.toggle('on', on);
                fsBtn.setAttribute('aria-label', on ? 'Minimizar el reproductor' : 'Pantalla completa');
            }
            if (on) { wrap.style.bottom = ''; ctlHideNow(); }
            if (!skipNative) {
                const nr = nativeRadio();
                if (nr && nr.setFullscreen) nr.setFullscreen({ on }).catch(function () {});
                else browserFullscreen(on);
            }
            await settle(on);                 // 3) el viewport ya giró y quedó quieto
            // El fondo (micrófono) depende de la altura del viewport: pedimos su re-medición
            // ahora que está estable, con el telón bajado — la corrección nunca se ve.
            window.dispatchEvent(new Event('tunerix:measure'));
            if (!on) {
                window.scrollTo(0, savedScroll);   // vuelve el scroll de antes (el giro lo suele mover)
                place();
                ctlRestore();
            }
            await frames(2);                  // el iframe de YouTube se repinta al tamaño nuevo
            if (!on) place();
            else ctlWake();
            veilUp(0);                        // 4) recién ahora se revela
            busy = false;
            if (wantFs !== fs) setFullscreen(wantFs);   // se pidió otro cambio mientras transitaba
        }, VEIL_IN_MS);
    }

    // ✕: esconde YA el panel y cancela la reproducción o la carga en curso
    function close() {
        clearTimeout(hideTimer); hideTimer = 0;
        clearTimeout(revealTimer); revealTimer = 0;
        lastId = null; started = false;
        notifClosed = true;            // el ✕ corta la TV: se retira la notificación de medios
        hideTvNotification();
        setPip(false, false);          // sin TV andando: HOME vuelve a minimizar la app
        setVisible(false);
        if (onClose) onClose();
    }

    function init(opts) {
        wrap = document.getElementById('tv-video-wrap');
        bar = document.getElementById('player-bar');
        video = document.getElementById('video-player');
        ytEl = document.getElementById('yt-player');
        fsBtn = document.getElementById('tv-fs-btn');
        closeBtn = document.getElementById('tv-video-close');
        veil = document.getElementById('tv-veil');
        tapCatch = document.querySelector('.tv-tap-catch');
        onClose = (opts && opts.onClose) || null;
        if (!wrap) return;
        if (closeBtn) closeBtn.addEventListener('click', close);
        if (fsBtn) fsBtn.addEventListener('click', () => setFullscreen(!fs));
        if (tapCatch) tapCatch.addEventListener('pointerdown', onTapPantalla, { passive: true });
        window.addEventListener('resize', () => {
            place();
            if (pipOn && !pipMode) setPip(true, pipPlaying, true);   // refresca el rect para la próxima entrada
        });
        window.addEventListener('orientationchange', () => {
            placeSoon();
            if (pipOn && !pipMode) setPip(true, pipPlaying, true);
        });
        window.addEventListener('scroll', () => {            // la barra es sticky: el panel la acompaña
            if (scrollTick) return;
            scrollTick = requestAnimationFrame(() => { scrollTick = 0; place(); });
        }, { passive: true });
        if (window.ResizeObserver && bar) new ResizeObserver(() => place()).observe(bar);
        // Botón atrás (MainActivity): la APK ya NO gira sola; avisa y la web baja el telón primero
        // y después pide el giro (así el giro nunca se ve). Si no responde, la APK sale a los 1,2 s.
        window.addEventListener('tunerixFsExit', () => setFullscreen(false));
        // PiP: la APK avisa que entró/salió de la ventana flotante.
        //  · ENTRAR: el diseño pasa a "solo video" (css .tv-pip); si el panel había quedado
        //    escondido por un blip de estado, vuelve a aparecer. Se empuja al motor de
        //    inmediato (aunque el WebView diga "hidden") y se repite durante el reacomodo:
        //    la pausa puede llegar antes o después del cambio de tamaño.
        //  · SALIR (expandir): se mantiene .tv-pip (el video sigue a pantalla completa bajo
        //    el telón) y pipExitBegin() espera el aviso nativo tunerixPipReady; recién ahí
        //    vuelve el layout chico y se prende. Sin giro ni flash de pantalla completa.
        window.addEventListener('tunerixPip', (e) => {
            const on = !!(e && e.detail && e.detail.active);
            pipMode = on;
            if (on) document.body.classList.add('tv-pip');
            if (on) {
                if (wrap) wrap.style.bottom = '';    // el CSS manda: ventana completa
                const s0 = wrap.dataset.state;
                if ((s0 === 'playing' || s0 === 'loading') && !shown) setVisible(true);
                const andaba = (s0 === 'playing' || s0 === 'loading');
                if (andaba) pipNudge(true);          // primera mano: YA, sin esperar el viewport
                waitViewportChange(900).then(() => {
                    if (!pipMode) return;
                    if (andaba && shouldAutoPlay()) pipNudge(true);
                    setTimeout(() => { if (pipMode && andaba) pipNudge(true); }, 700);
                    setTimeout(() => { if (pipMode && andaba) pipNudge(true); }, 1500);
                });
            } else {
                pipExitBegin();                       // el .tv-pip se quita recién con el layout listo
            }
        });
        // Una vez que terminó la animación de entrada, no se vuelve a repetir al salir de pantalla completa
        wrap.addEventListener('animationend', (e) => {
            if (e.target === wrap && e.animationName === 'tv-in') wrap.classList.add('settled');
        });
        document.addEventListener('fullscreenchange', () => {                                // Esc en el navegador
            if (!document.fullscreenElement && fs && !nativeRadio()) setFullscreen(false, true);
        });
    }

    window.TvPanel = { init, sync, setFullscreen, close, place, get fullscreen() { return fs; } };
})();
