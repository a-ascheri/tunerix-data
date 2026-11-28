// www/js/remote-stations.js
// Lista de radios en la nube: baja stations.json de tu repo de GitHub y, si hay cambios,
// los aplica en vivo (sin compilar otra APK).
//
// Cómo funciona (la app NUNCA queda sin radios):
//  1. Al abrir: usa la última lista bajada que quedó guardada en el teléfono; si no hay, la de data/stations.js.
//  2. En segundo plano baja stations.json. Si es válido y distinto, lo guarda y redibuja la lista.
//  3. Si no hay internet, GitHub no responde o el JSON está roto, sigue con lo que ya tenía.
(function () {
    // Punteros y flags generales viven en js/config.js (window.TUNERIX)
    const CONFIG = window.TUNERIX || {};
    const URL_REMOTA = CONFIG.stationsUrl || 'https://raw.githubusercontent.com/a-ascheri/tunerix-data/main/stations.json';

    // 🧪 PRUEBA (config.js): con true la app ARRANCA con solo 3 radios locales;
    // si ves el resto, llegó desde la nube. En producción: false.
    const PRUEBA_SOLO_NUBE = !!CONFIG.pruebaSoloNube;

    const CACHE_KEY = 'tunerix.stations.cache.v1';
    const TIMEOUT = 8000;
    let lastTry = 0;

    // --- Validación: los datos vienen de internet y algunos campos se dibujan en pantalla ---
    const ID_OK = /^[a-z0-9_-]{1,30}$/;
    const COLOR_OK = /^#[0-9a-f]{3,8}$/i;
    const text = s => typeof s === 'string' && s.length > 0 && s.length <= 80 && !/[<>"`]/.test(s);
    const urlOk = u => typeof u === 'string' && /^https?:\/\/\S+$/i.test(u);

    // JSON no tiene regex: en "skip" se escriben como texto ("^los ?40$") y acá vuelven a ser regex (sin distinguir mayúsculas)
    function revive(node) {
        if (Array.isArray(node)) return node.map(revive);
        if (node && typeof node === 'object') {
            const o = {};
            for (const k of Object.keys(node)) {
                o[k] = (k === 'skip' && Array.isArray(node[k]))
                    ? node[k].map(x => (typeof x === 'string' ? new RegExp(x, 'i') : x))
                    : revive(node[k]);
            }
            return o;
        }
        return node;
    }

    // Correcciones que se aplican SIEMPRE (lista local, caché o nube): una radio puede
    // cambiar de URL o de fuente de metadatos sin esperar a que se recompile la APK.
    const FIXES = {
        los40: {
            url: ['https://edge03.radiohdvivo.com/los40', 'https://frontend.radiohdvivo.com/los40/live'],
            meta: [
                { type: 'los40', station: '035000', skip: ['^los ?40$'] },
                { type: 'mytuner', radio: '397779' },
            ],
        },
    };
    function applyFixes(list) {
        if (!Array.isArray(list)) return list;
        for (const s of list) {
            const fix = s && FIXES[s.id];
            if (!fix) continue;
            if (fix.url) s.url = fix.url.slice();
            if (fix.meta) s.meta = fix.meta.map(m => {
                const copy = Object.assign({}, m);
                if (m.skip) copy.skip = m.skip.slice();
                return copy;
            });
        }
        return list;
    }
    window.STATIONS = applyFixes(window.STATIONS || []);

    function stationOk(s) {
        if (!s || typeof s !== 'object') return false;
        if (!ID_OK.test(s.id || '')) return false;
        if (!text(s.name) || !text(s.freq) || !text(s.genre)) return false;
        if (!['fm', 'am', 'online', 'tv'].includes(s.band)) return false;
        if (!COLOR_OK.test(s.accent || '')) return false;
        if (s.icon !== undefined && !text(s.icon)) return false;
        if (s.region !== undefined && !/^[a-z]{2}$/.test(s.region)) return false;
        if (s.logo !== undefined && !/^(https?:\/\/\S+|img\/[\w\/.-]+)$/i.test(s.logo)) return false;   // logo propio: URL https o ruta img/...
        const urls = [].concat(s.url);
        return urls.length > 0 && urls.every(urlOk);
    }

    // Devuelve la lista lista para usar, o null si el texto no sirve
    function parse(raw) {
        let data;
        try { data = JSON.parse(raw); } catch (e) { return null; }
        if (data && !Array.isArray(data) && Array.isArray(data.stations)) data = data.stations;   // acepta también { "stations": [...] }
        if (!Array.isArray(data)) return null;
        const seen = new Set(), list = [];
        for (const s of data) {
            try {
                if (!stationOk(s) || seen.has(s.id)) { console.warn('[stations] radio descartada:', s && s.id); continue; }
                seen.add(s.id);
                list.push(revive(s));
            } catch (e) { console.warn('[stations] radio descartada:', s && s.id, e.message); }
        }
        // Protección: si quedaron muy pocas o ninguna FM/AM activa, algo anda mal -> no se usa
        const fmam = list.filter(s => !s.disabled && s.band !== 'online');
        return list.length >= 5 && fmam.length >= 1 ? applyFixes(list) : null;
    }

    const signature = list => JSON.stringify(list, (k, v) => (v instanceof RegExp ? v.toString() : v));

    function readCache() {
        try { return localStorage.getItem(CACHE_KEY); } catch (e) { return null; }
    }
    function saveCache(raw) {
        try { localStorage.setItem(CACHE_KEY, raw); } catch (e) { /* sin almacenamiento: no pasa nada */ }
    }

    // 1) Arranque inmediato: si hay una lista bajada antes, se usa en lugar de la incluida en la app
    const cached = readCache();
    const cachedList = cached && parse(cached);
    if (cachedList) window.STATIONS = cachedList;
    else if (PRUEBA_SOLO_NUBE) window.STATIONS = window.STATIONS.slice(0, 3);

    // 1b) videoIds al aire de los canales de YouTube: lives.json del repo (lo refresca
    //     GitHub Actions cada 20 min). Reemplaza el videoId de las emisoras de TV cuyo id
    //     exista como clave en ese JSON (tn, luzu, canal26, …). Si falla la red: nada cambia.
    const URL_LIVES = CONFIG.livesUrl || 'https://raw.githubusercontent.com/a-ascheri/tunerix-data/main/lives.json';
    const VID_OK = /^[A-Za-z0-9_-]{11}$/;   // los videoId de YouTube son 11 caracteres

    function aplicarLives(list, lives) {
        if (!lives || typeof lives !== 'object' || !Array.isArray(list)) return 0;
        let n = 0;
        for (const s of list) {
            const vid = lives[s.id];
            if (s.band === 'tv' && !s.disabled && VID_OK.test(String(vid || '')) &&
                (!s.youtube || s.youtube.videoId !== vid)) {
                s.youtube = { videoId: vid };
                n++;
            }
        }
        return n;
    }

    async function cargarLivesDeYouTube() {
        try {
            const res = await Promise.race([
                fetch(URL_LIVES, { cache: 'no-store' }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT)),
            ]);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const lives = await res.json();
            const n = aplicarLives(window.STATIONS, lives);
            if (n) console.log('[lives] videoId refrescado para ' + n + ' canal/es de TV');
            return lives;
        } catch (e) {
            console.warn('[lives] sigo con los videoId actuales: ' + ((e && e.message) || e));
            return null;
        }
    }
    if (cachedList) cargarLivesDeYouTube();
    setInterval(cargarLivesDeYouTube, 20 * 60 * 1000);   // el videoId rota con la programación

    // 2) Actualización en segundo plano. onUpdate(list) se llama solo si la lista cambió.
    async function refresh(onUpdate, opts) {
        const minMin = (opts && opts.minMinutes) || 0;
        if (minMin && Date.now() - lastTry < minMin * 60000) return false;
        lastTry = Date.now();
        if (URL_REMOTA.includes('TU_USUARIO')) {
            console.warn('[stations] Falta configurar URL_REMOTA en js/remote-stations.js (usuario de GitHub).');
            return false;
        }
        try {
            const res = await Promise.race([
                fetch(URL_REMOTA, { cache: 'no-store' }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT)),
            ]);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const raw = await res.text();
            const list = parse(raw);
            if (!list) throw new Error('el JSON remoto no es una lista de radios válida');
            saveCache(raw);
            if (signature(list) === signature(window.STATIONS)) return false;   // sin cambios
            window.STATIONS = list;
            try { await cargarLivesDeYouTube(); } catch (e2) { /* con lo que haya */ }
            if (onUpdate) onUpdate(list);
            console.log('[stations] lista actualizada desde la nube (' + list.length + ' radios)');
            return true;
        } catch (e) {
            console.warn('[stations] sigo con la lista actual:', e && e.message);
            return false;
        }
    }

    window.RemoteStations = { refresh, parse, url: URL_REMOTA, lives: cargarLivesDeYouTube, aplicarLives };
})();
