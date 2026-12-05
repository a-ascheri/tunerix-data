// www/js/youtube-player.js
// Reproductor oficial de YouTube (IFrame Player API).
// Cumple los ToS: no se extrae ningún stream, se usa el player embebido de YouTube.
// Se usa SOLO para emisoras con `youtube` en stations.json (band 'tv').
//
// Reglas de este módulo:
//   · El iframe se crea UNA vez y se reutiliza: cambiar de canal = loadVideoById (no se recarga todo).
//   · Mientras se cambia de canal se ignoran las pausas/fines transitorios del video anterior.
//   · stop() destruye el iframe YA (cancela una carga en curso); toggle() lo vuelve a crear.
//   · fs: 0 → sin el botón de pantalla completa de YouTube: la app trae el suyo (js/tv-panel.js),
//     que gira la pantalla a horizontal y responde al botón "atrás".
(function () {
    const API_SRC = 'https://www.youtube.com/iframe_api';
    const VID_OK = /^[A-Za-z0-9_-]{11}$/;   // los videoId de YouTube son 11 caracteres
    let apiPromise = null;

    function loadApi() {
        if (window.YT && window.YT.Player) return Promise.resolve();
        if (apiPromise) return apiPromise;
        apiPromise = new Promise((resolve, reject) => {
            const prev = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = () => {
                if (typeof prev === 'function') { try { prev(); } catch (e) {} }
                resolve();
            };
            const s = document.createElement('script');
            s.src = API_SRC;
            s.async = true;
            s.onerror = () => { apiPromise = null; reject(new Error('No se pudo cargar la API de YouTube')); };
            document.head.appendChild(s);
            setTimeout(() => { if (!(window.YT && window.YT.Player)) { apiPromise = null; reject(new Error('Timeout cargando la API de YouTube')); } }, 15000);
        });
        return apiPromise;
    }

    // Traduce los estados de YT.PlayerState a los que ya usa player.js
    const STATE_MAP = {
        '-1': 'loading',   // unstarted
        '0':  'paused',    // ended (lo tratamos como pausa; el live no "termina")
        '1':  'playing',
        '2':  'paused',
        '3':  'loading',   // buffering
        '5':  'loading',   // cued
    };

    /**
     * @param {HTMLElement} container  dónde montar el iframe
     * @param {Function} onState       (state, station) => void
     * @param {Function} onTrack       (track, station) => void
     */
    window.createYouTubePlayer = function (container, onState, onTrack) {
        let player = null;
        let current = null;
        let ready = false;
        let switching = false;   // cambio de canal con el iframe ya creado
        let failed = false;      // el último video dio error: el próximo toggle lo reintenta
        let loadedId = null;     // videoId cargado (o por cargar) en el iframe
        let wantedId = null;     // último videoId pedido (si el iframe todavía no estaba listo)
        let vol = null;          // último volumen 0..1 pedido por la barra
        let seq = 0;             // invalida pedidos viejos (cambio rápido de canal o ✕)

        const emit = (state) => { if (current) onState(state, current); };

        function videoIdOf(station) {
            const spec = [].concat((station && station.youtube) || [])[0];
            const id = spec && spec.videoId;
            return VID_OK.test(String(id || '')) ? id : null;
        }

        function num(v, d) { v = Number(v); return isNaN(v) ? d : v; }

        // YouTube usa dos "reproductores": 1 = video principal, 2 = anuncio.
        // getDuration(2) devuelve la duración del anuncio cuando hay uno; si no, la del video.
        // Un anuncio se detecta porque su duración no coincide con la del video principal.
        function adInfo() {
            if (!player) return { isAd: false, main: 0, ad: 0, adTime: 0 };
            let main = 0, ad = 0, adTime = 0;
            try { main = num(player.getDuration(1), 0); } catch (_) {}
            try { ad = num(player.getDuration(2), 0); } catch (_) {}
            try { adTime = num(player.getCurrentTime(2), 0); } catch (_) {}
            const isAd = ad > 0 && (main <= 0 || Math.abs(ad - main) > 1);
            return { isAd, main, ad, adTime };
        }

        // seekTo con playerType: 2 mueve EL ANUNCIO, no el video principal.
        function seekToType(t, ad) {
            if (!player || !ready) return;
            t = Math.max(0, num(t, 0));
            try {
                if (ad) player.seekTo(t, true, null, 2);
                else player.seekTo(t, true);
            } catch (_) {}
        }

        function applyVolume() {
            if (player && ready && vol != null && player.setVolume) {
                try { player.setVolume(Math.round(vol * 100)); } catch (_) {}
            }
        }

        function onReady() {
            ready = true;
            applyVolume();
            emit('loading');
            if (wantedId && wantedId !== loadedId) {          // pidieron otro canal mientras el iframe se armaba
                loadedId = wantedId; switching = true;
                player.loadVideoById(wantedId);
            } else {
                player.playVideo();
            }
        }

        function onStateChange(e) {
            const code = e.data;
            let mapped = STATE_MAP[String(code)] || 'loading';
            if (switching) {
                // Al cambiar de canal YouTube emite pausa/fin del video anterior: no se muestran
                if (code === 1) switching = false;
                else if (code === 2 || code === 0) return;
                else mapped = 'loading';
            }
            failed = false;
            emit(mapped);
            // Título/canal: la API oficial permite leerlos mientras reproduce.
            try {
                const data = player && player.getVideoData && player.getVideoData();
                if (data && data.title && mapped === 'playing') {
                    onTrack({ title: data.title, artist: data.author || '' }, current);
                }
            } catch (_) {}
        }

        function onError(e) {
            console.warn('[youtube] error', e.data);   // 2 id inválido · 100 no existe/privado · 101/150 sin embed · 153 sin referer
            failed = true; switching = false;
            emit('error');
        }

        function create(videoId) {
            // Contenedor interno: YT.Player reemplaza ESTE nodo por su iframe.
            container.innerHTML = '';
            const mount = document.createElement('div');
            mount.style.width = '100%';
            mount.style.height = '100%';
            container.appendChild(mount);
            ready = false;
            player = new YT.Player(mount, {
                width: '100%',
                height: '100%',
                videoId,
                playerVars: {
                    autoplay: 1,
                    playsinline: 1,
                    rel: 0,
                    modestbranding: 1,
                    fs: 0,   // el botón de pantalla completa es el de la app (js/tv-panel.js)
                    // origin es obligatorio cuando se controla el player por JS.
                    origin: location.origin === 'null' ? undefined : location.origin,
                },
                events: { onReady, onStateChange, onError },
            });
        }

        function stop() {
            seq++;
            try { if (player && player.destroy) player.destroy(); } catch (_) {}
            player = null; ready = false; switching = false; failed = false;
            loadedId = null; wantedId = null;
            container.innerHTML = '';
        }

        async function playStation(station) {
            const my = ++seq;
            current = station;
            failed = false;
            onTrack(null, station);
            emit('loading');
            const id = videoIdOf(station);
            if (!id) {
                console.warn('[youtube] ' + station.id + ' no tiene videoId (¿lo trae lives.json?)');
                emit('error');
                return;
            }
            try { await loadApi(); } catch (e) {
                console.error('[youtube]', e);
                if (my === seq) emit('error');
                return;
            }
            if (my !== seq || current !== station) return;     // otro canal o ✕ mientras cargaba la API
            wantedId = id;
            if (player && ready) {                              // iframe ya creado: solo cambia el video
                loadedId = id; switching = true;
                try { player.loadVideoById(id); return; } catch (e) { stop(); wantedId = id; }
            } else if (player) {
                return;                                         // el iframe se está armando: onReady carga wantedId
            }
            loadedId = id;
            create(id);
        }

        return {
            get current() { return current; },

            play: playStation,

            toggle() {
                if (!current) return;
                if (!player || failed) { playStation(current); return; }   // tras ✕ o error: arranca de nuevo
                if (!ready) return;
                const s = player.getPlayerState();
                if (s === 1 || s === 3) player.pauseVideo();
                else player.playVideo();
            },

            // Estado REAL del player (el botón del PiP decide con esto, no con el último
            // estado reportado: si venían desfasados, el toque igual hace lo correcto).
            isPlaying() {
                if (!current || !player || !ready) return false;
                try {
                    const s = player.getPlayerState();
                    return s === 1 || s === 3;
                } catch (_) { return false; }
            },

            // Reanuda SOLO si el player quedó detenido (el reacomodo de la ventana PiP puede
            // dejarlo en pausa o sin arrancar). Si ya está reproduciendo o cargando, no toca nada.
            resume() {
                if (!current || !player || !ready) return;
                let s = -99;
                try { s = player.getPlayerState(); } catch (_) { return; }
                if (s !== 1 && s !== 3) { try { player.playVideo(); } catch (_) {} }
            },

            // Pausa (botón de la ventana flotante). No toca nada si no hay player listo.
            pause() {
                if (!current || !player || !ready) return;
                try { player.pauseVideo(); } catch (_) {}
            },

            setVolume(v) {
                vol = Math.max(0, Math.min(1, Number(v)));
                applyVolume();
            },

            // ---------- Controles de TV (los usa el panel de tizen/tv-ui) ----------
            // Estado combinado del reproductor. En la TV el bridge lo arma con los "tick"
            // que manda la página alojada; fuera de la TV se lee directo de la API de YouTube.
            getState() {
                const out = {
                    active: !!(current && player && ready),
                    time: 0, duration: 0, state: -1,
                    quality: '', qualities: [], muted: false, volume: 100, rate: 1,
                    ad: false, adDur: 0, adTime: 0, cap: false,
                };
                if (!current || !player || !ready) return out;
                try { out.time = num(player.getCurrentTime(1), 0); } catch (_) {}
                try { out.duration = num(player.getDuration(1), 0); } catch (_) {}
                try { out.state = player.getPlayerState(); } catch (_) {}
                try { out.quality = player.getPlaybackQuality ? player.getPlaybackQuality() : ''; } catch (_) {}
                try { out.qualities = (player.getAvailableQualityLevels ? player.getAvailableQualityLevels() : []) || []; } catch (_) {}
                try { out.muted = player.isMuted ? !!player.isMuted() : false; } catch (_) {}
                try { out.volume = player.getVolume ? num(player.getVolume(), 100) : 100; } catch (_) {}
                try { out.rate = player.getPlaybackRate ? num(player.getPlaybackRate(), 1) : 1; } catch (_) {}
                try { out.cap = this.isCaptionsOn(); } catch (_) { out.cap = false; }
                const a = adInfo();
                out.ad = a.isAd; out.adDur = a.ad; out.adTime = a.adTime;
                return out;
            },

            // Subtítulos: en la TV los maneja la página alojada; fuera de la TV se usa la
            // opción 'captions' de la API si el reproductor la expone.
            isCaptionsOn() {
                if (!player) return false;
                if (player.isCaptionsOn) { try { return !!player.isCaptionsOn(); } catch (_) {} }
                try {
                    const t = player.getOption ? player.getOption('captions', 'track') : null;
                    return !!(t && t.languageCode);
                } catch (_) { return false; }
            },

            toggleCaptions() {
                if (!player) return false;
                if (player.toggleCaptions) { try { player.toggleCaptions(); return true; } catch (_) {} }
                try {
                    if (this.isCaptionsOn()) {
                        player.setOption('captions', 'track', {});
                    } else {
                        const list = (player.getOption && player.getOption('captions', 'tracklist')) || [];
                        player.setOption('captions', 'track', { languageCode: (list[0] && list[0].languageCode) || 'es' });
                    }
                    return true;
                } catch (_) { return false; }
            },

            getQualities() {
                if (!player || !ready) return [];
                try { return (player.getAvailableQualityLevels ? player.getAvailableQualityLevels() : []) || []; } catch (_) { return []; }
            },

            setQuality(q) {
                if (!player || !ready) return;
                try { player.setPlaybackQuality(String(q || '')); } catch (_) {}
            },

            seekBy(d) {
                if (!player || !ready) return;
                const a = adInfo();
                let t = 0;
                try { t = num(player.getCurrentTime(a.isAd ? 2 : 1), 0); } catch (_) {}
                seekToType(t + num(d, 0), a.isAd);
            },

            seekTo(t) {
                if (!player || !ready) return;
                seekToType(t, adInfo().isAd);
            },

            toggleMute() {
                if (!player || !ready) return;
                try {
                    if (player.isMuted && player.isMuted()) player.unMute();
                    else player.mute();
                } catch (_) {}
            },

            setMuted(m) {
                if (!player || !ready) return;
                try { if (m) player.mute(); else player.unMute(); } catch (_) {}
            },

            // En la TV el player real vive en un iframe alojado (bridge). Estos dos métodos
            // le pasan/devuelven el foco para manejar los controles NATIVOS de YouTube.
            // Fuera de la TV no existen y devuelven false sin romper nada.
            focusIframe() {
                if (!player || !player.focusIframe) return false;
                try { player.focusIframe(); return true; } catch (_) { return false; }
            },

            blurIframe() {
                if (!player || !player.blurIframe) return;
                try { player.blurIframe(); } catch (_) {}
            },

            setOnSkip(fn) {
                if (player && player.setOnSkip) { try { player.setOnSkip(fn); } catch (_) {} }
            },

            // Salta el anuncio moviendo el reproductor DEL ANUNCIO (playerType 2) al final.
            // Si YouTube marca el anuncio como no saltable, el player ignora el seek.
            skipAd() {
                if (!player || !ready) return false;
                // En la TV el bridge tiene su propio skip (la página alojada lo reintenta).
                // Se lo llama aunque el último "tick" diga que no hay anuncio: el panel
                // decidió con el estado que tenía y la página verifica el anuncio real.
                if (player.skipAd) { try { player.skipAd(); return true; } catch (_) {} }
                const a = adInfo();
                if (!a.isAd) return false;
                seekToType(Math.max(0, a.ad - 0.4), true);
                return true;
            },

            // ✕: cancela la carga o la reproducción YA (el iframe se destruye); `current` queda para poder reanudar
            stop,

            destroy() {
                stop();
                current = null;
            },
        };
    };
})();
