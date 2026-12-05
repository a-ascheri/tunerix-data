// Controlador de audio y video. No toca el DOM: avisa cambios por callbacks.
//   onState(state, station)  -> idle | loading | playing | paused | error
//   onTrack(track, station)  -> { title, artist } de lo que suena, o null al cambiar de radio
// - Si una emisora tiene varias URLs, prueba la siguiente cuando una falla.
// - Soporta streams HLS (.m3u8) con hls.js (o nativo en Safari/iOS).
// - Las emisoras de TV (band 'tv') reproducen CON IMAGEN:
//     · Si tienen `url` (HLS)   -> hls.js sobre el <video>.
//     · Si tienen `youtube`     -> IFrame Player API oficial de YouTube (ver js/youtube-player.js).
// - Publica nombre/tema/autor/logo en MediaSession (pantalla de bloqueo / notificación).
window.createPlayer = function (audio, onState, onTrack, video) {
    let current = null;
    let state = 'idle';
    let urls = [];
    let idx = 0;
    let attempt = 0;
    let hls = null;
    let track = null;          // lo que suena ahora (si hay datos)
    let handlersReady = false;
    let netRetries = 0, mediaRetries = 0, loadTimer = null;
    let attemptHeaders = null;       // headers declarados por la emisora (se aplican al motor hls)
    let reResolved = false;          // ya se pidió una sesión nueva durante este play
    let mediaReloads = 0;            // re-inicios del motor de video por cambio de encoder (Canal Trece)
    let playSeq = 0;                 // invalida un play() de la web que sigue resolviendo URLs si se cancela (✕) o se cambia de emisora
    let handingOff = false;          // la TV pasa de la web al motor nativo (segundo plano): ignora el "pause" del <video>
    let pipActive = false;           // la actividad está en PiP: la "ocultación" del WebView no es un segundo plano real
    let pipGraceUntil = 0;           // margen tras salir del PiP antes de permitir el handoff de audio
    let bgHandoffTimer = 0;          // espera corta antes de pasar la TV HLS al motor nativo
    let inBg = false;                // la app no está a la vista (pantalla bloqueada, ✕ del PiP, minimizada): lo avisa la APK (tunerix:app-bg)
    let ytBgWasOn = false;           // YouTube venía reproduciendo al pasar a segundo plano: al volver a la app retoma solo


    const artCache = {};
    const videoEl = video || null;   // superficie de video para la pestaña TV
    let sinkEl = audio;              // elemento que recibe la señal: <audio> las radios, <video> la TV

    // Elemento donde se monta el iframe de YouTube (creado por youtube-player.js)
    const ytEl = document.getElementById('yt-player');

    // Registro visible en el panel de prueba (3 toques en el título "Tunerix")
    const log = (msg) => {
        const L = (window.RADIO_LOG = window.RADIO_LOG || []);
        L.push(new Date().toLocaleTimeString() + '  ' + msg);
        if (L.length > 80) L.shift();
        console.log('[radio]', msg);
    };

    const set = (s) => {
        state = s;
        onState(s, current);
    };

    // ---------- MEDIA SESSION ----------
    const native = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.MediaSession) || null;

    // Motor nativo (app Android): ExoPlayer dentro de un servicio propio, independiente del WebView.
    // Es lo que permite seguir sonando con la app deslizada desde "recientes" y con la pantalla bloqueada.
    // Fuera de la app (web) o si el plugin no está, se usa el <audio> de abajo.
    const nativeRadio = () => {
        const C = window.Capacitor;
        return (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.NativeRadio) || null;
    };

    function setPlaybackState(s) {
        const n = native();
        if (n) n.setPlaybackState({ playbackState: s });
        else if (navigator.mediaSession) navigator.mediaSession.playbackState = s;
    }

    function initHandlers() {
        if (handlersReady) return;
        const n = native();
        const doPause = () => sinkEl.pause();
        const doPlay = () => { if (sinkEl.paused) sinkEl.play().catch(() => {}); };
        if (n) {
            n.setActionHandler({ action: 'pause' }, doPause);
            n.setActionHandler({ action: 'play' }, doPlay);
            handlersReady = true;
        } else if (navigator.mediaSession) {
            navigator.mediaSession.setActionHandler('pause', doPause);
            navigator.mediaSession.setActionHandler('play', doPlay);
            handlersReady = true;
        }
    }

    // Logo de la radio como data URI 512x512 (el plugin nativo no puede leer rutas
    // internas de la app web; un data URI viaja dentro del propio mensaje).
    function getArtwork(st) {
        if (artCache[st.id] !== undefined) return Promise.resolve(artCache[st.id]);
        return new Promise(resolve => {
            const exts = ['png', 'svg', 'webp', 'jpg', 'jpeg'];
            const paths = st.logo ? [st.logo] : exts.map(e => 'img/stations/' + st.id + '.' + e);
            let i = 0;
            const img = new Image();
            img.onload = () => {
                try {
                    const c = document.createElement('canvas');
                    c.width = c.height = 512;
                    const x = c.getContext('2d');
                    x.fillStyle = '#0b0b12';
                    x.fillRect(0, 0, 512, 512);
                    const k = Math.min(448 / img.width, 448 / img.height);
                    const w = img.width * k, h = img.height * k;
                    x.drawImage(img, (512 - w) / 2, (512 - h) / 2, w, h);
                    artCache[st.id] = c.toDataURL('image/jpeg', 0.88);
                } catch (e) {
                    artCache[st.id] = /^(https?:|data:|blob:)/.test(img.src) ? img.src : null;
                }
                resolve(artCache[st.id]);
            };
            img.onerror = () => {
                i++;
                if (i < paths.length) img.src = paths[i];
                else { artCache[st.id] = null; resolve(null); }
            };
            img.src = paths[0];
        });
    }

    // Arma título/autor/álbum con lo que haya: tema real si existe, si no nombre de radio.
    // Si además hay programa al aire, se suma a la línea del artista para que la notificación
    // nativa muestre SIEMPRE las dos cosas (tema y programa) en el panel de control.
    async function pushMetadata() {
        const st = current;
        if (!st) return;
        const hasTrack = !!(track && track.title);
        const prog = track && track.program && track.program.title;
        const progArtist = track && track.program && track.program.artist;
        const programLine = prog ? (prog + (progArtist ? ' · ' + progArtist : '')) : '';
        const meta = {
            title: hasTrack ? track.title : (prog || st.name),
            artist: hasTrack
                ? ([track.artist, programLine].filter(Boolean).join(' · ') || st.name)
                : (progArtist || st.freq + ' · Tunerix'),
            album: programLine ? (programLine + ' · ' + st.name) : st.name + ' · ' + st.freq,
        };
        const art = await getArtwork(st);
        if (current !== st) return;

        const nr = nativeRadio();
        if (nr && st.band !== 'tv') {
            log('notificación ← ' + meta.title + ' · ' + meta.artist);
            nr.updateMetadata({
                id: st.id, title: meta.title, artist: meta.artist, album: meta.album,
                artwork: art || '',
            }).catch(() => {});
            return;
        }
        const artwork = art ? [{ src: art, sizes: '512x512', type: /^data:image\/png/.test(art) ? 'image/png' : 'image/jpeg' }] : [];

        const n = native();
        if (n) n.setMetadata(Object.assign({ artwork }, meta));
        else if (navigator.mediaSession && window.MediaMetadata) {
            navigator.mediaSession.metadata = new MediaMetadata(Object.assign({ artwork }, meta));
        }
    }

    // ---------- "AHORA SUENA" ----------
    let icySong = false;
    let program = null;
    const np = createNowPlaying((r, st) => {
        if (st !== current) return;
        // El motor nativo ya entrega el ICY del stream en tiempo real. Cuando eso pasa,
        // el sondeo ICY de "ahora suena" no pisa el tema: solo actualiza el programa.
        if (r.via === 'icy' && icySong && track && track.title) {
            program = r.program || program;
            track = Object.assign({}, track, { program });
            if (onTrack) onTrack(track, st);
            pushMetadata();
            return;
        }
        program = r.kind === 'program' ? { title: r.title, artist: r.artist } : (r.program || program);
        if (r.kind === 'program' && icySong && track) {
            track = Object.assign({}, track, { program });
            if (onTrack) onTrack(track, st);
            pushMetadata();   // el programa también viaja a la notificación nativa
            return;
        }
        track = { title: r.title, artist: r.artist, program: r.kind === 'program' ? null : program };
        if (onTrack) onTrack(track, st);
        pushMetadata();
    });
    // La APK la llama cada 15 s mientras suena la radio: con la app minimizada o la pantalla apagada el
    // WebView frena sus setInterval y sin esto el tema/programa nuevo nunca llegaba a la notificación.
    window.tunerixNpTick = () => { if (document.visibilityState !== 'visible') np.tickNow(); };

    // ---------- REPRODUCCIÓN ----------
    const isHls = (u) => /\.m3u8(\?|$)/i.test(u);
    const inApp = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    function buildAttempts(list, isTv) {
        // Sin Array.prototype.flatMap: la TV (Tizen 5.0 / Chromium 63) no lo tiene y
        // el play() quedaba en "loading" para siempre al lanzar un TypeError.
        const out = [];
        [].concat(list).forEach(u => {
            if (!isHls(u)) { out.push({ url: u, mode: 'direct' }); return; }
            if (isTv) { out.push({ url: u, mode: 'hls' }); return; }
            if (inApp()) { out.push({ url: u, mode: 'native' }, { url: u, mode: 'hls' }); }
            else { out.push({ url: u, mode: 'hls' }, { url: u, mode: 'native' }); }
        });
        return out;
    }
    function destroyHls() { if (hls) { hls.destroy(); hls = null; } }

    // ---------- URL VIVA (TV con sesión) ----------
    function prepareUrls(station) {
        const base = [].concat(station.url || []);
        if (!station.resolver || !window.TvResolvers) {
            return Promise.resolve({ list: base, headers: station.headers || null });
        }
        return window.TvResolvers.resolve(station).then(res => {
            const list = (res && res.url) ? [res.url].concat(base) : base;
            log('resolver: URL viva ' + (res && res.cached ? '(cache) ' : '(nueva) ') + (res && res.url ? res.url.slice(0, 90) + '…' : '(vacía)'));
            return { list, headers: (res && res.headers) || station.headers || null };
        }).catch(e => {
            log('resolver falló: ' + ((e && e.message) || e) + ' → sigo con las URLs fijas');
            return { list: base, headers: station.headers || null };
        });
    }

    function load() {
        const me = ++attempt;
        const { url, mode } = urls[idx];
        netRetries = 0; mediaRetries = 0;
        destroyHls();
        sinkEl = (current.band === 'tv' && videoEl) ? videoEl : audio;
        const resetEl = (el) => { if (!el) return; try { el.pause(); } catch (e) {} el.removeAttribute('src'); el.load(); };
        resetEl(sinkEl === videoEl ? audio : videoEl);
        resetEl(sinkEl);
        log('cargando ' + current.name + ' [' + (idx + 1) + '/' + urls.length + ' ' + mode + '] ' + url);

        clearTimeout(loadTimer);
        loadTimer = setTimeout(() => {
            if (attempt === me && state === 'loading') fail(me, { name: 'timeout' });
        }, mode === 'native' ? 12000 : 20000);

        if (mode === 'hls' && window.Hls && Hls.isSupported()) {
            const hdrs = attemptHeaders || (current && current.headers) || null;
            const cfg = { lowLatencyMode: false };
            if (hdrs) {
                cfg.xhrSetup = (xhr) => {
                    for (const k in hdrs) {
                        try { xhr.setRequestHeader(k, hdrs[k]); } catch (e) {}
                    }
                };
            }
            const inst = new Hls(cfg);
            hls = inst;
            inst.on(Hls.Events.MANIFEST_PARSED, () => {
                log('manifiesto HLS OK');
                if (hls === inst && sinkEl.paused) sinkEl.play().catch(err => playRejected(me, err));
            });
            inst.on(Hls.Events.ERROR, (e, data) => {
                if (hls !== inst) return;
                log('hls ' + data.type + ':' + data.details + (data.fatal ? ' FATAL' : '') +
                    (data.response ? ' http=' + data.response.code : ''));
                if (!data.fatal) return;
                if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
                    const code = data.response && data.response.code;
                    if (data.details === 'manifestLoadError' && (code === 403 || code === 404 || code === 410)) {
                        fail(attempt, { name: 'sesión http ' + code });
                        return;
                    }
                    netRetries++;
                    setTimeout(() => { if (hls === inst) inst.startLoad(); }, 800 * netRetries);
                    return;
                }
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
                    mediaRetries++;
                    inst.recoverMediaError();
                    return;
                }
                fail(attempt, { name: data.type + ':' + data.details });
            });
            inst.loadSource(url);
            inst.attachMedia(sinkEl);
            sinkEl.play().catch(err => playRejected(me, err));
        } else {
            sinkEl.src = url;
            sinkEl.load();
            sinkEl.play().catch(err => playRejected(me, err));
        }
    }

    function playRejected(me, err) {
        if (err && err.name === 'AbortError') { log('play() interrumpido por la carga (normal)'); return; }
        log('play() rechazado: ' + ((err && err.name) || err));
        fail(me, err);
    }

    function fail(me, err) {
        if (me !== attempt || !current) return;
        clearTimeout(loadTimer);
        const code = sinkEl.error ? sinkEl.error.code : '-';
        log('FALLÓ ' + current.name + ' intento ' + (idx + 1) + '/' + urls.length +
            ' código=' + code + ' ' + ((err && err.name) || '') + ' ' + urls[idx].mode + ' ' + urls[idx].url);
        const esMediaErr = err && (
            (err.name && /MEDIA/i.test(String(err.name))) ||
            (err.code === 3 || err.code === 4)
        );
        if (esMediaErr && current && current.band === 'tv' && mediaReloads < 2) {
            mediaReloads++;
            log('media error en TV: reinicio del motor de video (' + mediaReloads + '/2) para ' + current.id);
            load();
            return;
        }
        if (idx + 1 < urls.length) { idx++; load(); return; }
        if (current.resolver && window.TvResolvers && !reResolved) {
            reResolved = true;
            log('sesión vencida: pido sesión nueva de ' + current.id);
            window.TvResolvers.resolve(current, { fresh: true }).then(res => {
                if (me !== attempt || !current) return;
                if (!res || !res.url) { attempt++; destroyHls(); np.stop(); set('error'); return; }
                attemptHeaders = res.headers || attemptHeaders || (current.headers || null);
                urls = buildAttempts([res.url], current.band === 'tv');
                idx = 0;
                load();
            }).catch(() => { if (me === attempt && current) { attempt++; destroyHls(); np.stop(); set('error'); } });
            return;
        }
        attempt++; destroyHls(); np.stop(); set('error');
    }

    const sinkEvents = {
        playing() {
            clearTimeout(loadTimer);
            netRetries = 0; mediaRetries = 0;
            log('reproduciendo' + (sinkEl === videoEl ? ' TV con video' : ''));
            attempt++;
            set('playing');
            setPlaybackState('playing');
            if (current) np.start(current);
        },
        waiting() { set('loading'); },
        pause() {
            if (handingOff) return;
            if (current && state === 'playing') set('paused');
            setPlaybackState('paused');
            np.stop();
        },
        error() {
            if (!sinkEl.error) return;
            log('audio error código=' + sinkEl.error.code + ' ' + (sinkEl.error.message || ''));
            if (hls && mediaRetries < 2) { mediaRetries++; hls.recoverMediaError(); return; }
            fail(attempt, sinkEl.error);
        },
    };
    for (const name of ['playing', 'waiting', 'pause', 'error']) {
        audio.addEventListener(name, () => sinkEvents[name]());
        if (videoEl) videoEl.addEventListener(name, () => sinkEvents[name]());
    }

    // ---------- MOTOR NATIVO (app Android) ----------
    function buildNativeApi(nr) {
        let nUrls = [], nIdx = 0, nTimer = null, npFor = '';
        let nHeaders = null, nTv = false;   // headers de la sesión (solo TV) y marca de "TV pasada a segundo plano"
        const splitTitle = (raw) => {
            const i = raw.indexOf(' - ');
            return i > 0 ? { artist: raw.slice(0, i).trim(), title: raw.slice(i + 3).trim() } : { artist: '', title: raw.trim() };
        };

        async function startNative() {
            const st = current;
            const art = await getArtwork(st);
            if (current !== st) return;
            log('nativo: ' + st.name + ' [' + (nIdx + 1) + '/' + nUrls.length + '] ' + nUrls[nIdx]);
            clearTimeout(nTimer);
            nTimer = setTimeout(() => { if (current === st && state === 'loading') nativeFail('timeout'); }, 25000);
            nr.play({
                id: st.id, url: nUrls[nIdx],
                title: st.name, artist: st.freq + ' · Tunerix', album: st.name + ' · ' + st.freq,
                artwork: art || '',
                headers: nHeaders || {},   // radios: vacío (no cambia nada); TV con sesión: Referer, etc.
                tv: nTv,
            }).catch(e => log('nativo play falló: ' + ((e && e.message) || e)));
        }

        function nativeFail(why) {
            if (!current) return;
            clearTimeout(nTimer);
            log('nativo FALLÓ ' + current.name + ' ' + (nIdx + 1) + '/' + nUrls.length + ' ' + why);
            if (nIdx + 1 < nUrls.length) { nIdx++; startNative(); return; }
            np.stop();
            nr.stop().catch(() => {});
            set('error');
        }

        // Los eventos del servicio solo cuentan si el motor nativo es el activo (o si todavía no hay ninguno: restore()).
        // En modo TV con YouTube quedan avisos TARDES del radio nativo (pausa por foco de audio, etc.) que
        // NO deben pisar el estado del TV: si entraban, la barra quedaba "pausado" y el panel se cortaba
        // con el audio de YouTube sonando detrás. isYouTube(current) los filtra.
        const nativeIsActive = () => !activeApi || activeApi === nativeApi;
        nr.addListener('state', (e) => {
            if (!current || !nativeIsActive() || isYouTube(current)) return;
            if (e.state === 'playing') {
                clearTimeout(nTimer);
                set('playing');
                pushMetadata();
                if (npFor !== current.id) { npFor = current.id; np.start(current); }
            } else if (e.state === 'loading') {
                if (state !== 'loading') set('loading');
            } else if (e.state === 'paused') {
                clearTimeout(nTimer);
                if (state !== 'paused') set('paused');
                np.stop(); npFor = '';
            }
        });
        nr.addListener('error', (e) => { if (current && nativeIsActive() && !isYouTube(current)) nativeFail((e && e.message) || 'error'); });

        nr.addListener('metadata', (e) => {
            if (!current || !nativeIsActive() || isYouTube(current) || !e || !e.title) return;
            const t = splitTitle(e.title);
            icySong = true;
            if (track && track.title === t.title && track.artist === t.artist) return;
            track = Object.assign(t, { program });
            if (onTrack) onTrack(track, current);
            pushMetadata();
        });

        return {
            get current() { return current; },
            // preset (solo TV HLS pasando a segundo plano): { list, headers, tv } con las URLs vivas ya resueltas
            play(station, preset) {
                np.stop(); npFor = '';
                current = station;
                track = null;
                icySong = false;
                program = null;
                if (onTrack) onTrack(null, station);
                nIdx = 0;
                set('loading');
                if (preset && preset.list && preset.list.length) {
                    nUrls = preset.list.slice();
                    nHeaders = preset.headers || null;
                    nTv = !!preset.tv;
                    startNative();
                    return;
                }
                nHeaders = null; nTv = false;
                prepareUrls(station).then(prep => {
                    if (current !== station) return;
                    nUrls = prep.list.slice();
                    nHeaders = (station.band === 'tv' && prep.headers) ? prep.headers : null;   // las radios siguen sin headers
                    startNative();
                }).catch(() => { nUrls = [].concat(station.url); startNative(); });
            },
            toggle() {
                if (!current) return;
                if (state === 'playing' || state === 'loading') { nr.pause().catch(() => {}); return; }
                if (state === 'error') nIdx = 0;
                set('loading');
                startNative();
            },
            setVolume(v) { nr.setVolume({ volume: +v }).catch(() => {}); },
            async restore() {
                try {
                    const s = await nr.getState();
                    if (!s || !s.id || s.state === 'idle') return;
                    const st = (window.STATIONS || []).find(x => x.id === s.id);
                    if (!st) return;
                    if (st.band === 'tv') { nr.stop().catch(() => {}); return; }   // la TV no se recupera por el motor nativo
                    current = st;
                    activeApi = nativeApi;
                    nUrls = [].concat(st.url);
                    nIdx = Math.max(0, nUrls.indexOf(s.url));
                    set(s.state === 'playing' ? 'playing' : s.state === 'loading' ? 'loading' : 'paused');
                    if (s.state === 'playing') { npFor = st.id; np.start(st); }
                    pushMetadata();
                } catch (e) { log('restore falló: ' + ((e && e.message) || e)); }
            },
        };
    }

    // ✕ del panel de TV (web/HLS): cancela la carga o la reproducción YA y deja la emisora en pausa
    function webStop() {
        if (!current) return;
        playSeq++; attempt++;
        clearTimeout(loadTimer);
        destroyHls(); np.stop();
        for (const el of [audio, videoEl]) {
            if (!el) continue;
            try { el.pause(); } catch (e) {}
            el.removeAttribute('src'); el.load();
        }
        setPlaybackState('paused');
        set('paused');
    }

    const webApi = {
        get current() { return current; },
        async play(station) {
            np.stop();
            current = station;
            track = null;
            program = null;
            if (onTrack) onTrack(null, station);

            const mySeq = ++playSeq;
            initHandlers();
            pushMetadata();
            setPlaybackState('playing');
            set('loading');

            try {
                const prep = await prepareUrls(station);
                if (current !== station || mySeq !== playSeq) return;   // cambió de emisora o se canceló con ✕
                attemptHeaders = prep.headers;
                reResolved = false;
                mediaReloads = 0;
                urls = buildAttempts(prep.list, station.band === 'tv');
                idx = 0;
                load();
            } catch (e) {
                // Si falla la preparación (resolver, URL inválida, API ausente en la TV), antes
                // quedaba "loading" para siempre: el rechazo de la promesa era invisible.
                if (current !== station || mySeq !== playSeq) return;
                log('no se pudo iniciar ' + station.name + ': ' + ((e && e.message) || e));
                attempt++;
                destroyHls();
                np.stop();
                set('error');
            }
        },
        toggle() {
            if (!current) return;
            if (sinkEl.paused) {
                set('loading');
                if (!sinkEl.src) { load(); return; }
                if (hls && hls.liveSyncPosition) sinkEl.currentTime = hls.liveSyncPosition;
                sinkEl.play().catch(err => playRejected(attempt, err));
            } else sinkEl.pause();
        },
        setVolume(v) { audio.volume = v; if (videoEl) videoEl.volume = v; },
    };

    // ---------- MOTOR DE YOUTUBE (TV con `youtube`) ----------
    // Se usa SOLO para emisoras con `youtube` en stations.json.
    // El iframe oficial de YouTube se monta en #yt-player (ver js/youtube-player.js).
    const isYouTube = (st) => !!(st && st.youtube);
    const ytApi = (window.createYouTubePlayer && ytEl)
        ? window.createYouTubePlayer(
            ytEl,
            (s, station) => {
                // Segundo plano (pantalla bloqueada / ✕ del PiP / minimizada): YouTube solo puede reproducir con la
                // ventana a la vista. Se queda en PAUSA real: los loading/paused del iframe no se muestran (así la
                // notificación nunca queda en "Conectando…") y si llegara a sonar, se lo vuelve a pausar.
                if (inBg) {
                    if (s === 'playing') { try { if (ytApi && ytApi.pause) ytApi.pause(); } catch (e) {} }
                    else if (s === 'error') { set('error'); }
                    return;
                }
                // Traducimos los estados de YouTube a los de la app
                if (s === 'playing') setPlaybackState('playing');
                if (s === 'paused')  setPlaybackState('paused');
                set(s);
            },
            (t, station) => { if (onTrack) onTrack(t, station); }
          )
        : null;

    // Despachador de motores:
    //   - YouTube (band 'tv' con `youtube`) → iframe oficial de YouTube.
    //   - TV HLS (band 'tv' con `url`)      → motor web con <video>.
    //   - Radio (fm/am/online)              → motor NATIVO en la APK, o web fuera de ella.
    const nativeApi = nativeRadio() ? buildNativeApi(nativeRadio()) : null;
    let activeApi = null;
    const api = {
        get current() { return current; },
        play(station) {
            pipHold = false;               // canal nuevo: vuelve a habilitarse la reanimación del PiP
            inBg = false;                  // canal nuevo: lo eligió el usuario con la app a la vista
            ytBgWasOn = false;
            // YouTube: no pasa por ExoPlayer ni por hls.js
            if (isYouTube(station)) {
                if (!ytApi) { log('youtube-player no está cargado'); return; }
                // Handoff radio→TV: corta el motor que venía sonando ANTES de arrancar YouTube.
                // Sin esto la radio seguía sonando; al arrancar el video llegaba el "paused" del
                // radio (pérdida de foco de audio): el estado quedaba "pausado", el panel se
                // cortaba solo y el audio de YouTube seguía sonando detrás sin imagen.
                // Solo si el motor nativo estaba activo con algo en curso (radio→radio no entra acá).
                handingOff = true;                         // el corte del motor viejo no pisa el estado ya del TV
                setTimeout(() => { handingOff = false; }, 1500);
                if (activeApi === nativeApi && nativeApi) {
                    if (state === 'playing' || state === 'loading') {
                        nativeApi.toggle();              // pausa el radio nativo
                        np.stop();                       // y deja de pedirle "ahora suena" por detrás
                    }
                } else if (activeApi === webApi) {
                    try { audio.pause(); } catch (e) {}    // motor web viejo (radio por <audio> fuera de la APK)
                    if (sinkEl && sinkEl !== audio) { try { sinkEl.pause(); } catch (e) {} }
                }
                destroyHls();
                if (videoEl) { try { videoEl.pause(); } catch (e) {} videoEl.removeAttribute('src'); }
                ytEl.classList.remove('hidden');
                if (videoEl) videoEl.classList.add('hidden');
                activeApi = null;
                current = station;
                if (onTrack) onTrack(null, station);
                set('loading');
                ytApi.play(station);
                return;
            }
            // Salir de YouTube: destruir el iframe
            if (ytApi && ytApi.current) ytApi.destroy();
            if (ytEl) ytEl.classList.add('hidden');
            if (videoEl) videoEl.classList.remove('hidden');

            // Radio → TV (HLS propio): corta el motor nativo si el radio estaba sonando (mismo
            // handoff que con YouTube). Solo al cambiar a TV: entre radios el motor reemplaza
            // el ítem solo y un pause de más hacía parpadear la barra en "pausado".
            if (activeApi === nativeApi && nativeApi && station && station.band === 'tv' && (state === 'playing' || state === 'loading')) {
                handingOff = true;
                setTimeout(() => { handingOff = false; }, 1500);
                nativeApi.toggle();
            }
            activeApi = (nativeApi && station && station.band !== 'tv') ? nativeApi : webApi;
            activeApi.play(station);
        },
        toggle() {
            pipHold = false;               // un toque manual vuelve a habilitar la reanimación
            if (ytApi && ytApi.current) return ytApi.toggle();
            (activeApi || webApi).toggle();
        },
        // ✕ del panel de TV: corta la carga/reproducción de inmediato (aunque todavía esté cargando)
        stop() {
            ytBgWasOn = false;
            if (ytApi && ytApi.current) { ytApi.stop(); setPlaybackState('paused'); set('paused'); return; }
            if (activeApi === nativeApi && nativeApi) { if (state === 'playing' || state === 'loading') nativeApi.toggle(); return; }
            webStop();
        },
        setVolume(v) {
            if (ytApi && ytApi.current) return ytApi.setVolume(v);
            (activeApi || webApi).setVolume(v);
        },
        // Controles finos de YouTube para la TV (anuncios, calidad, salto, silencio).
        // El panel de tizen/tv-ui los usa solo cuando el canal actual es de YouTube.
        yt: {
            getState() { return (ytApi && ytApi.getState) ? ytApi.getState() : null; },
            getQualities() { return (ytApi && ytApi.getQualities) ? ytApi.getQualities() : []; },
            setQuality(q) { if (ytApi && ytApi.setQuality) ytApi.setQuality(q); },
            seekBy(d) { if (ytApi && ytApi.seekBy) ytApi.seekBy(d); },
            seekTo(t) { if (ytApi && ytApi.seekTo) ytApi.seekTo(t); },
            toggleMute() { if (ytApi && ytApi.toggleMute) ytApi.toggleMute(); },
            setMuted(m) { if (ytApi && ytApi.setMuted) ytApi.setMuted(m); },
            skipAd() { return (ytApi && ytApi.skipAd) ? ytApi.skipAd() : false; },
            focusIframe() { return (ytApi && ytApi.focusIframe) ? ytApi.focusIframe() : false; },
            blurIframe() { if (ytApi && ytApi.blurIframe) ytApi.blurIframe(); },
            isCaptionsOn() { return (ytApi && ytApi.isCaptionsOn) ? ytApi.isCaptionsOn() : false; },
            toggleCaptions() { if (ytApi && ytApi.toggleCaptions) ytApi.toggleCaptions(); },
            setOnSkip(fn) { if (ytApi && ytApi.setOnSkip) ytApi.setOnSkip(fn); },
        },
        restore() { return nativeApi ? nativeApi.restore() : Promise.resolve(); },
    };

    // ---------- SEGUNDO PLANO ----------
    // MainActivity avisa con el evento tunerix:app-bg cuándo la ventana deja de estar a la vista (onStop: pantalla
    // bloqueada, ✕ de la ventana PiP, app minimizada) y cuándo vuelve (onStart / onResume).
    //   · TV con stream HLS propio (Canal Trece…): el audio pasa al motor NATIVO (ExoPlayer en un servicio) con la
    //     MISMA sesión y los mismos headers, y sigue sonando con la pantalla bloqueada o el PiP cerrado, con los
    //     controles en la notificación. Al volver a la app retoma el video.
    //   · TV de YouTube: el player embebido solo puede reproducir mientras la ventana está a la vista (política de
    //     la API de YouTube: nada de reproducción en segundo plano ni de separar el audio). Queda en PAUSA real
    //     —nunca en "Conectando…"—, la notificación ofrece ▶ (que abre la app) y al volver retoma solo.
    let bgStation = null;

    function handoffToNative() {
        if (!nativeApi || !current || current.band !== 'tv' || isYouTube(current)) return;
        if (activeApi !== webApi || (state !== 'playing' && state !== 'loading')) return;
        const st = current;
        // URLs ya resueltas (con su sesión viva), la que está andando primero, y los headers de la sesión:
        // el motor nativo no tiene que volver a resolver nada.
        const first = urls[idx] ? urls[idx].url : null;
        const list = (first ? [first] : []).concat(urls.map(u => u.url))
            .filter((u, i, arr) => u && arr.indexOf(u) === i);
        const headers = attemptHeaders || st.headers || null;
        bgStation = st;
        handingOff = true;
        clearTimeout(loadTimer); attempt++; destroyHls();
        if (videoEl) { try { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); } catch (e) {} }
        log('segundo plano: ' + st.name + ' sigue con audio por el motor nativo');
        activeApi = nativeApi;
        nativeApi.play(st, { list: list.length ? list : [].concat(st.url || []), headers, tv: true });
        setTimeout(() => { handingOff = false; }, 1500);
    }

    function enterBackground() {
        if (inBg) return;
        inBg = true;
        clearTimeout(pipReviveT); pipReviveT = 0;
        if (!current || current.band !== 'tv') return;          // la radio ya suena por el motor nativo
        if (isYouTube(current)) {
            const wasOn = state === 'playing' || state === 'loading'
                || !!(ytApi && ytApi.isPlaying && ytApi.isPlaying());
            ytBgWasOn = wasOn;
            try { if (ytApi && ytApi.pause) ytApi.pause(); } catch (e) {}
            if (wasOn) { setPlaybackState('paused'); set('paused'); }
            log('segundo plano: ' + current.name + ' (YouTube) en pausa hasta volver a la app');
            return;
        }
        handoffToNative();
    }

    function leaveBackground() {
        if (!inBg) return;
        inBg = false;
        if (bgStation) {                       // TV HLS que seguía con audio nativo: vuelve al video
            const st = bgStation; bgStation = null;
            const wasOn = state === 'playing' || state === 'loading';
            const nr = nativeRadio();
            if (nr) nr.stop().catch(() => {});
            activeApi = webApi;
            log('de vuelta en la app: ' + st.name + (wasOn ? ' retoma el video' : ' queda en pausa'));
            if (wasOn) webApi.play(st); else { current = st; set('paused'); }
            return;
        }
        if (current && current.band === 'tv' && isYouTube(current) && ytBgWasOn) {
            const st = current;
            ytBgWasOn = false;
            log('de vuelta en la app: ' + st.name + ' retoma YouTube');
            set('loading');
            try { if (ytApi && ytApi.resume && !(ytApi.isPlaying && ytApi.isPlaying())) ytApi.resume(); } catch (e) {}
            pipRevive(3000);
            // Si el player no confirma, se lo arma de nuevo en vez de dejar la barra cargando para siempre.
            setTimeout(() => {
                if (current !== st || inBg || pipHold || state === 'playing') return;
                try { if (ytApi && !(ytApi.isPlaying && ytApi.isPlaying())) ytApi.play(st); } catch (e) {}
            }, 3500);
        }
    }

    // Aviso nativo (MainActivity.onStop / onStart / onResume)
    window.addEventListener('tunerix:app-bg', (e) => {
        if (e && e.detail && e.detail.bg) enterBackground(); else leaveBackground();
    });

    // Pantalla apagada: se adelanta al onStop (a veces tarda unos cientos de ms). La vuelta NO se decide acá
    // (con el equipo todavía bloqueado la app sigue sin verse): la manda la APK en onStart / onResume.
    window.addEventListener('tunerix:screen', (e) => {
        const d = (e && e.detail) || {};
        if (d.on === false) enterBackground();
    });

    // Red de seguridad: un toque en la pantalla solo puede venir con la app a la vista.
    document.addEventListener('pointerdown', () => { if (inBg) leaveBackground(); }, true);

    // ---------- VENTANA FLOTANTE (PiP) ----------
    // Al entrar (y también al expandir) la ventana, Android RECREA la superficie de video y
    // eso PAUSA al reproductor — sobre todo al iframe de YouTube, que no se reanuda solo.
    // La reanimación empuja el motor durante unos segundos HASTA que el estado confirma
    // "playing": no importa en qué momento exacto llegue la pausa, la agarra igual.
    // La pausa del BOTÓN de la ventana se respeta (pipHold): eso sí lo decidió el usuario.
    // Con la app en segundo plano (inBg) NADA de esto reanima: el PiP cerrado no puede revivir YouTube.
    let pipHold = false, pipReviveT = 0, pipReviveEnd = 0;

    function pipRevive(ms) {
        if (inBg) return;
        pipReviveEnd = performance.now() + (ms || 4500);
        clearTimeout(pipReviveT);
        const tick = () => {
            if (inBg) return;
            // En PiP el WebView puede decir "hidden": pipActive manda. Al salir se da un
            // margen corto por el "hidden" tardío; después se respeta el segundo plano.
            if (!pipActive && performance.now() >= pipGraceUntil && document.visibilityState !== 'visible') return;
            if (performance.now() > pipReviveEnd) return;            // ventana de tiempo cumplida
            if (current && current.band === 'tv') {
                if (state !== 'playing' && state !== 'loading' && !pipHold) {
                    if (isYouTube(current)) { if (ytApi && ytApi.resume) ytApi.resume(); }
                    else if (activeApi === webApi && videoEl && videoEl.paused) videoEl.play().catch(() => {});
                }
            }
            pipReviveT = setTimeout(tick, pipActive ? 350 : 450);
        };
        tick();
    }

    // tv-panel.js avisa que entró/salió de la ventana flotante: acá se arma la reanimación
    window.addEventListener('tunerixPip', (e) => {
        const on = !!(e && e.detail && e.detail.active);
        const wasActive = pipActive;
        pipActive = on;
        pipGraceUntil = on ? 0 : performance.now() + 3000;   // al salir, no cortar el video por el "hidden" tardío
        if (!current || current.band !== 'tv') return;
        if (on) {
            // Solo una ENTRADA real vuelve a habilitar la reproducción: un aviso
            // repetido mientras la ventana ya está en PiP no debe deshacer una
            // pausa hecha con el botón de la ventana.
            if (!wasActive) pipHold = false;
            pipRevive(5000);
        } else if (state === 'playing' || state === 'loading') {
            pipRevive(3500);                  // al expandir pasa lo mismo: solo si debía estar andando
        }
    });

    // Estado real del motor de TV (no el último reportado): lo usa el botón del PiP.
    function tvEnginePlaying() {
        if (!current || current.band !== 'tv') return false;
        if (isYouTube(current)) return !!(ytApi && ytApi.isPlaying && ytApi.isPlaying());
        return !!(videoEl && !videoEl.paused);
    }

    // Botón único de la ventana flotante (RemoteAction TOGGLE de la APK): no depende del
    // ícono, así que aunque el estado esté desfasado el toque SIEMPRE hace algo.
    window.addEventListener('tunerix:pip-toggle', () => {
        if (!current || current.band !== 'tv') return;
        if (inBg && isYouTube(current)) return;      // YouTube no arranca con la ventana cerrada
        const wasOn = tvEnginePlaying();
        api.toggle();
        pipHold = wasOn;              // si estaba andando, este toque la pausó a propósito
        if (!wasOn) pipRevive(5000);  // si pidió reproducir, insistir hasta que arranque
    });

    // Reanudar: lo pide el empujón automático de la transición (mismo evento). Si el usuario
    // pausó a propósito con el botón del PiP, no se revierte esa decisión. Con la app en
    // segundo plano (PiP cerrado, pantalla bloqueada) NUNCA reanuda.
    window.addEventListener('tunerix:pip-resume', () => {
        if (pipHold || inBg) return;
        if (!current || current.band !== 'tv') return;
        if (isYouTube(current)) { if (ytApi && ytApi.resume) ytApi.resume(); return; }
        if (activeApi === webApi && videoEl && videoEl.paused) videoEl.play().catch(() => {});
    });

    // Botón PAUSAR de la ventana flotante (RemoteAction de la APK): corta la reproducción
    // al toque y frena la reanimación (esa pausa la decidió el usuario, no la transición).
    window.addEventListener('tunerix:pip-pause', () => {
        pipHold = true;
        if (!current || current.band !== 'tv') return;
        if (isYouTube(current)) {
            if (ytApi && ytApi.pause) ytApi.pause();
            setPlaybackState('paused');
            set('paused');
            return;
        }
        if (activeApi === webApi && videoEl && !videoEl.paused) videoEl.pause();
    });

    // ---------- Controles de la notificación de medios de la TV ----------
    // NativeRadioPlugin.updateTvNotification muestra el canal en el panel de control;
    // sus botones vuelven por este evento. Se usan los mismos frenos que el PiP para
    // que la reanimación automática no deshaga una pausa pedida por el usuario.
    // (Con la TV HLS pasada al motor nativo los controles son los de la notificación de medios de ExoPlayer.)
    function tvRemotePlaying() {
        return state === 'playing' || tvEnginePlaying();
    }

    function tvRemoteStop() {
        ytBgWasOn = false;
        pipHold = true;
        clearTimeout(pipReviveT); pipReviveT = 0;
        clearTimeout(bgHandoffTimer); bgHandoffTimer = 0;
        if (bgStation) {
            // TV HLS que seguía con audio nativo en segundo plano: se corta el motor nativo
            // (sale su notificación) y se deja el estado en pausa (sin reanudar al volver).
            bgStation = null;
            const nr = nativeRadio();
            if (nr) nr.stop().catch(() => {});
            activeApi = webApi;
            setPlaybackState('paused');
            set('paused');
            return;
        }
        api.stop();
    }

    window.addEventListener('tunerix:tv-remote', (e) => {
        const detail = (e && e.detail) || {};
        const action = detail.action;
        if (!current || current.band !== 'tv') return;
        if (action === 'stop') { tvRemoteStop(); return; }
        // YouTube solo reproduce con la ventana a la vista: con la pantalla bloqueada o el PiP cerrado
        // estos botones no pueden reanudarlo (la notificación abre la app con ▶).
        if (isYouTube(current) && (inBg || detail.screenOn === false)) return;
        if (action === 'play') {
            if (state === 'loading' || tvRemotePlaying()) return;   // ya está andando/cargando
            api.toggle();
            pipHold = false;
            pipRevive(5000);
        } else if (action === 'pause') {
            if (!tvRemotePlaying()) return;
            api.toggle();
            pipHold = true;
        } else if (action === 'toggle') {
            const wasOn = tvRemotePlaying();
            if (state === 'loading' && !wasOn) return;
            api.toggle();
            pipHold = wasOn;
            if (!wasOn) pipRevive(5000);
        }
    });

    // Panel de prueba: "Probar URL" dispara este evento
    window.addEventListener('tunerix:test-url', (e) => {
        const url = e.detail && e.detail.url;
        if (!url) return;
        log('PRUEBA de URL: ' + url);
        api.play({ id: 'prueba', name: 'Prueba de URL', freq: 'TEST', genre: '', icon: '🧪', accent: '#ffffff', url });
    });

    return api;
};
