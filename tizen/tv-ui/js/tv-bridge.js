// ============================================================
// Puentes de red para Samsung Tizen TV (se cargan ANTES del motor).
//
// 1) YouTube: reemplaza window.YT por un "player" que vive dentro de un iframe
//    alojado en https (TUNERIX.ytHostUrl). js/youtube-player.js no se toca: usa la
//    misma API (playVideo, pauseVideo, loadVideoById, setVolume, getPlayerState,
//    getVideoData, destroy) y recibe los mismos eventos.
//
// 2) Referer: Tizen descarta el header Referer. Si TUNERIX.refererProxy está
//    configurado, todo pedido que la app quiera hacer CON Referer (fetch o XHR,
//    incluidos los de hls.js) se redirige por el proxy, que lo agrega. El Worker
//    también reescribe el playlist para que los segmentos pasen por él y usen el
//    mismo User-Agent con el que Mediastream creó la sesión.
//
// Escrito en ES2017 (Chromium 63 de Tizen 5.0): sin ?. ni ??, ni flatMap.
// ============================================================
(function () {
    'use strict';
    var CFG = window.TUNERIX || {};

    // ---------------------------------------------------------------- YouTube
    var HOST = CFG.ytHostUrl || '';
    var VID_OK = /^[A-Za-z0-9_-]{11}$/;

    function hostOrigin() {
        var m = /^(https?:\/\/[^\/]+)/i.exec(HOST);
        return m ? m[1] : '*';
    }

    function BridgePlayer(mount, opts) {
        var self = this;
        opts = opts || {};
        var events = opts.events || {};
        var state = -1;
        var data = { title: '', author: '' };
        var last = {
            time: 0, duration: 0, state: -1, quality: '', qualities: [],
            muted: false, volume: 100, rate: 1, ad: false, adDur: 0, adTime: 0,
            cap: false
        };
        var ready = false;
        var queue = [];
        var onSkipCb = null;
        var el = typeof mount === 'string' ? document.getElementById(mount) : mount;

        var frame = document.createElement('iframe');
        frame.setAttribute('allow', 'autoplay; encrypted-media');
        frame.setAttribute('frameborder', '0');
        frame.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#000';
        var vid = VID_OK.test(String(opts.videoId || '')) ? opts.videoId : '';
        frame.src = HOST + '#v=' + vid;
        el.appendChild(frame);

        // Si la página no avisa "ready" (no está publicada → 404 de GitHub, o sin red), se da por fallida.
        var readyT = setTimeout(function () {
            if (!ready && events.onError) events.onError({ target: self, data: -2 });
        }, 30000);   // en la TV la página tarda ~15 s en avisar "ready"

        function send(cmd) {
            if (!ready) { queue.push(cmd); return; }
            try { frame.contentWindow.postMessage(JSON.stringify(cmd), hostOrigin()); } catch (e) {}
        }

        function onMsg(e) {
            if (!frame.contentWindow || e.source !== frame.contentWindow) return;
            var m;
            try { m = JSON.parse(e.data); } catch (_) { return; }
            if (!m || typeof m.ev !== 'string') return;
            if (m.ev === 'ready') {
                ready = true;
                clearTimeout(readyT);
                var q = queue; queue = [];
                q.forEach(send);
                if (events.onReady) events.onReady({ target: self });
            } else if (m.ev === 'state') {
                state = Number(m.data);
                if (m.title) data = { title: String(m.title).slice(0, 200), author: String(m.author || '').slice(0, 120) };
                // Con el título, YouTube ya cargó el video (aunque después no avise "reproduciendo")
                if (m.title) { try { window.dispatchEvent(new CustomEvent('tunerix:yt-loaded')); } catch (e) {} }
                if (events.onStateChange) events.onStateChange({ target: self, data: state });
            } else if (m.ev === 'tick') {
                if (m.data && typeof m.data === 'object') {
                    last = m.data;
                    if (typeof last.state === 'number' && last.state >= 0) state = last.state;
                }
                if (events.onTick) events.onTick({ target: self, data: last });
            } else if (m.ev === 'skip') {
                if (events.onSkip) events.onSkip({ target: self, data: m.data || {} });
                if (onSkipCb) onSkipCb(m.data || {});
            } else if (m.ev === 'captions') {
                last.cap = !!m.data;
            } else if (m.ev === 'error') {
                if (events.onError) events.onError({ target: self, data: Number(m.data) });
            } else if (m.ev === 'diag') {
                // Diagnóstico de la página (autoplay, reintento silenciado…): al registro de la app
                var L = (window.RADIO_LOG = window.RADIO_LOG || []);
                L.push(new Date().toLocaleTimeString() + '  youtube: ' + String(m.msg).slice(0, 300));
                if (L.length > 80) L.shift();
                console.log('[youtube]', m.msg);
            } else if (m.ev === 'muted') {
                try { window.dispatchEvent(new CustomEvent('tunerix:yt-muted', { detail: !!m.data })); } catch (e) {}
            } else if (m.ev === 'focus') {
                try { window.dispatchEvent(new CustomEvent('tunerix:yt-focus', { detail: !!m.data })); } catch (e) {}
            }
        }
        window.addEventListener('message', onMsg);
        // Órdenes de la interfaz (p. ej. activar el sonido con OK)
        function onCmd(e) { if (e && e.detail && typeof e.detail.cmd === 'string') send({ cmd: e.detail.cmd }); }
        window.addEventListener('tunerix:yt-cmd', onCmd);

        this.playVideo = function () { send({ cmd: 'play' }); };
        this.pauseVideo = function () { send({ cmd: 'pause' }); };
        this.loadVideoById = function (id) {
            id = (id && typeof id === 'object') ? id.videoId : id;
            if (VID_OK.test(String(id || ''))) send({ cmd: 'load', id: id });
        };
        this.setVolume = function (v) { send({ cmd: 'volume', v: Math.max(0, Math.min(100, Number(v) || 0)) }); };
        this.getPlayerState = function () { return state; };
        this.getVideoData = function () { return data; };

        // --- API extendida para los controles de la TV ---
        // La página alojada manda un "tick" con el estado completo; acá se cachea.
        this.getDuration = function (type) {
            return Number(type) === 2 ? (Number(last.adDur) || 0) : (Number(last.duration) || 0);
        };
        this.getCurrentTime = function (type) {
            return Number(type) === 2 ? (Number(last.adTime) || 0) : (Number(last.time) || 0);
        };
        this.getPlaybackQuality = function () { return last.quality || ''; };
        this.getAvailableQualityLevels = function () { return (last.qualities || []).slice(); };
        this.isMuted = function () { return !!last.muted; };
        this.getVolume = function () { return Number(last.volume) || 0; };
        this.getPlaybackRate = function () { return Number(last.rate) || 1; };
        this.seekTo = function (seconds, allowSeekAhead, x, playerType) {
            send({ cmd: 'seek', v: Math.max(0, Number(seconds) || 0), ad: Number(playerType) === 2 });
        };
        this.setPlaybackQuality = function (q) { send({ cmd: 'quality', v: String(q || '') }); };
        this.setPlaybackRate = function (r) { send({ cmd: 'rate', v: Math.max(0.25, Math.min(2, Number(r) || 1)) }); };
        this.mute = function () { send({ cmd: 'mute', v: 1 }); };
        this.unMute = function () { send({ cmd: 'mute', v: 0 }); };
        this.skipAd = function () { send({ cmd: 'skip' }); };
        this.isCaptionsOn = function () { return !!last.cap; };
        this.toggleCaptions = function () { send({ cmd: 'captions' }); };
        this.setOnSkip = function (fn) { onSkipCb = fn; };

        // Foco en los controles NATIVOS de YouTube. La página alojada es la única que puede
        // enfocar su iframe interno; avisa el resultado con el evento 'tunerix:yt-focus'.
        this.focusIframe = function () {
            try {
                frame.setAttribute('tabindex', '0');
                frame.focus();
            } catch (e) {}
            send({ cmd: 'focus' });
            return true;
        };
        this.blurIframe = function () {
            send({ cmd: 'blur' });
            try { frame.blur(); } catch (e) {}
        };

        this.destroy = function () {
            clearTimeout(readyT);
            window.removeEventListener('message', onMsg);
            window.removeEventListener('tunerix:yt-cmd', onCmd);
            try { frame.src = 'about:blank'; } catch (e) {}
            if (frame.parentNode) frame.parentNode.removeChild(frame);
        };
    }

    if (HOST) {
        window.YT = { Player: BridgePlayer, PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } };
    }

    // ---------------------------------------------------------------- Referer
    var PROXY = CFG.refererProxy || '';
    if (!PROXY) return;

    // Segmentos de audio/video: si el Worker reescribió el playlist, la URL ya empieza con
    // PROXY y se pide tal cual. Las URLs directas al CDN no se tocan (otros canales no lo necesitan).
    var MEDIA = /\.(ts|aac|mp4|m4s|m4a|mp3|vtt|webvtt|key)(\?|$)/i;
    // Solo estos hosts (y sus subdominios) van por el proxy; el resto sale directo sin Referer.
    var HOSTS = (CFG.refererProxyHosts || ['mdstrm.com']).map(function (h) { return String(h).toLowerCase(); });
    function hostOk(url) {
        var m = /^https?:\/\/([^\/?#:]+)/i.exec(url);
        if (!m) return false;
        var h = m[1].toLowerCase();
        return HOSTS.some(function (d) { return h === d || h.slice(-(d.length + 1)) === '.' + d; });
    }
    // true = NO pasar por el proxy
    function isProxied(url) { url = String(url); return url.indexOf(PROXY) === 0 || MEDIA.test(url.split('#')[0]) || !hostOk(url); }
    function proxied(url, referer) {
        return PROXY + (PROXY.indexOf('?') >= 0 ? '&' : '?') +
            'url=' + encodeURIComponent(url) + '&referer=' + encodeURIComponent(referer);
    }
    function findReferer(headers) {
        if (!headers) return null;
        if (typeof Headers !== 'undefined' && headers instanceof Headers) return headers.get('referer');
        for (var k in headers) { if (k.toLowerCase() === 'referer') return headers[k]; }
        return null;
    }

    // fetch(url, { headers: { referer } })  →  fetch(proxy?url=…&referer=…)
    var origFetch = window.fetch;
    if (origFetch) {
        window.fetch = function (input, init) {
            var ref = findReferer(init && init.headers);
            var url = typeof input === 'string' ? input : (input && input.url);
            if (ref && url && /^https?:/i.test(url) && !isProxied(url)) {
                return origFetch.call(window, proxied(url, ref), init);
            }
            return origFetch.apply(window, arguments);
        };
    }

    // XHR: hls.js (1.x) llama a xhrSetup ANTES de open(), así que los setRequestHeader llegan
    // con el pedido todavía cerrado. Se guardan y se aplican en open(): si había Referer,
    // el pedido se abre directamente contra el proxy. Si el Referer llega después de open()
    // (otros clientes), se vuelve a abrir hacia el proxy reponiendo los demás headers.
    var XP = XMLHttpRequest.prototype;
    var origOpen = XP.open, origSet = XP.setRequestHeader;
    XP.open = function (method, url) {
        var pend = this.__tnxPend || { ref: null, headers: [] };
        this.__tnxPend = null;
        var target = String(url);
        var async = arguments.length < 3 ? true : arguments[2];
        if (pend.ref && /^https?:/i.test(target) && !isProxied(target)) target = proxied(target, pend.ref);
        this.__tnx = { method: method, url: target, async: async, headers: [] };
        var r = origOpen.call(this, method, target, async);
        for (var i = 0; i < pend.headers.length; i++) this.setRequestHeader(pend.headers[i][0], pend.headers[i][1]);
        return r;
    };
    XP.setRequestHeader = function (name, value) {
        var isRef = String(name).toLowerCase() === 'referer';
        if (this.readyState === 0) {                       // todavía sin open(): se guarda para después
            var p = this.__tnxPend = this.__tnxPend || { ref: null, headers: [] };
            if (isRef) p.ref = value; else p.headers.push([name, value]);
            return;
        }
        var st = this.__tnx;
        if (isRef) {
            if (st && !isProxied(st.url) && /^https?:/i.test(st.url)) {
                var prev = st.headers.slice();
                st.url = proxied(st.url, value);
                origOpen.call(this, st.method, st.url, st.async);
                for (var i = 0; i < prev.length; i++) origSet.call(this, prev[i][0], prev[i][1]);
            }
            return;   // el Referer real lo pone el proxy
        }
        if (st) st.headers.push([name, value]);
        return origSet.apply(this, arguments);
    };
})();
