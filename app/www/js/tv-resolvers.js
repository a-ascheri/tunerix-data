// ============================================================
// TvResolvers — defensa genérica de TV en el reproductor.
//
// Los endpoints de TV "grandes" (Mediastream + Google DAI, qaotic, etc.) NO
// reparten URLs perennes: la web oficial FORJA UNA SESIÓN nueva en cada visita
// y esa sesión expira (el clásico 410 Gone al rato). Esta capa hace adentro de
// la app lo mismo que hace el reproductor de la web oficial: AL MOMENTO DE
// REPRODUCIR pide la URL viva siguiendo una "receta" declarativa que vive en
// stations.json (campo `resolver`), se la entrega al player y queda cacheada
// unos minutos. Si una emisora no tiene receta: nada cambia (sus URLs fijas).
//
// Recetas soportadas (todas declaradas en el JSON, sin tocar código):
//
//   resolver: {
//     type: 'mdstrm',          // plataforma Mediastream (Telefe y similares):
//       streamId,              //   id del live-stream (va en el embed)
//       accessUrl,             //   (opt) /api/live-stream/{id}/access del player oficial; admite {streamId} {ts}
//       tokenUrl,              //   API que entrega el token (Lambda propio, etc.); admite {streamId}
//                              //   (si hay accessUrl y tokenUrl se prueban ambos tokens hasta que uno funcione)
//       tokenPick,             //   (opt) ruta del token en el JSON, ej 'data.access_token'
//       playlistUrl,           //   master con sesión nueva; admite {streamId} {token} {uid} {sid} {pid} {pidDvr}
//       bandwidth,             //   (opt) variante preferida por ancho de banda
//       headers: { referer }   //   (opt) headers para pedir el master (referer suele ser OBLIGATORIO)
//   }                          //   → el master trae variantes absolutas con la sesión recién creada
//
//     type: 'json',            // cualquier API que responda JSON con la URL:
//       url, method?, body?, headers?,   // la llamada; {id}/{name} se completan con la emisora
//       pick,                            //   ruta al dato, ej 'data.stream_manifest'
//       template                         // (opt) 'https://...manifest.m3u8?...' con {url} incrustado
//   }
//
//     type: 'regex',           // página HTML que tiene la URL escondida:
//       url, headers?,
//       pattern,                // regexp SIN delimitadores, ej 'stream\\/[a-f0-9-]{36}'
//       group?,                 // (opt) nº de grupo a usar (si falta: todo el match)
//       template                // (opt) plantilla con {value}
//   }
//
// Por emisora también puede declararse `headers: { referer, 'user-agent'}`
// que el player aplica a TODAS las peticiones del stream (manifest + segmentos)
// cuando la red lo permite (en la app nativa, sí).
//
// Uso:  window.TvResolvers.resolve(station) → Promise<{ url, headers, cached? }>
//       (opt) { fresh: true } anula cache y LS: fuerza forjar sesión nueva
// ============================================================
(function () {
    'use strict';

    const CACHE_TTL = 4 * 60 * 1000;      // el cache evita re-forjar sesión si el usuario va y vuelve
    const LS_TTL = 45 * 60 * 1000;         // sesión recordada en el aparato: útil si el bloque del token falla transitoriamente
    const cache = {};                      // station.id → { url, headers, ts }
    const LS_KEY = (id) => 'tunerix.sesion.' + id;

    function lsRead(id) {
        try { return JSON.parse(window.localStorage.getItem(LS_KEY(id)) || 'null'); } catch (e) { return null; }
    }
    function lsWrite(id, url, headers) {
        try { window.localStorage.setItem(LS_KEY(id), JSON.stringify({ url, headers, ts: Date.now() })); } catch (e) { /* sin almacenamiento */ }
    }

    const log = (m) => {
        if (window.RADIO_LOG) window.RADIO_LOG.push(new Date().toLocaleTimeString() + '  resolver: ' + m);
        console.log('[tv-resolver]', m);
    };

    // --- utilidades -------------------------------------------------------
    function getPath(obj, path) {
        return String(path).split('.').reduce((o, k) => (o == null || o === undefined ? undefined : o[k]), obj);
    }

    // '{streamId}' y compañía con los valores que lleguen en el map
    function build(template, map) {
        return String(template).replace(/\{(\w+)\}/g, (m, k) =>
            (map && map[k] !== undefined && map[k] !== null ? String(map[k]) : m));
    }

    // URLs relativas → absolutas usando el propio endpoint de donde vinieron
    function absUrl(u, base) {
        if (u == null) return u;
        u = String(u).trim();
        if (/^https?:\/\//i.test(u)) return u;
        if (base) { try { return new URL(u, base).href; } catch (e) { /* queda tal cual */ } }
        return u;
    }

    // GET/POST mínimos: devuelve el cuerpo como texto (lanza con mensaje claro)
    function request(url, spec) {
        const opts = { method: (spec && spec.method) || 'GET' };
        const hdrs = (spec && spec.headers) || undefined;
        if (hdrs) { opts.headers = Object.assign({}, hdrs); }
        if (opts.method !== 'GET' && spec && spec.body !== undefined) {
            opts.body = typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body);
        }
        // En la APK, GET por el plugin nativo: sin CORS (la Lambda del token solo acepta el origen
        // https://www.mitelefe.com, así que un fetch desde el WebView/file:// queda bloqueado).
        const http = (opts.method === 'GET') ? nativeHttp() : null;
        if (http) {
            return http.request({ url, method: 'GET', headers: withUA(opts.headers), responseType: 'text', connectTimeout: 10000, readTimeout: 10000 })
                .then(r => {
                    if (r.status < 200 || r.status >= 300) { throw new Error('HTTP ' + r.status + ' en ' + url.slice(0, 90)); }
                    return typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
                });
        }
        return fetch(url, opts).then(r => {
            if (!r.ok) { throw new Error('HTTP ' + r.status + ' en ' + url.slice(0, 90)); }
            return r.text();
        });
    }

    // Plugin nativo de Capacitor (solo dentro de la APK). Ventaja sobre fetch: devuelve la URL
    // FINAL después de los 302 (fetch parcheado por CapacitorHttp la pierde) y deja mandar Referer.
    function nativeHttp() {
        try {
            const C = window.Capacitor;
            if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.CapacitorHttp) return C.Plugins.CapacitorHttp;
        } catch (e) { /* sin plugin */ }
        return null;
    }

    // Pedidos nativos con el User-Agent del propio WebView (el mismo que usa la web oficial desde Chrome)
    function withUA(h) {
        const o = Object.assign({}, h || {});
        const has = Object.keys(o).some(k => k.toLowerCase() === 'user-agent');
        if (!has && typeof navigator !== 'undefined' && navigator.userAgent) o['User-Agent'] = navigator.userAgent;
        return o;
    }

    // GET que devuelve { text, url, status } y NO tira por status: el que llama decide.
    // url = destino final tras las redirecciones (la base correcta para resolver URLs relativas).
    async function requestFull(url, headers) {
        const http = nativeHttp();
        if (http) {
            const r = await http.request({
                url, method: 'GET', headers: withUA(headers),
                responseType: 'text', connectTimeout: 10000, readTimeout: 10000,
            });
            const text = typeof r.data === 'string' ? r.data : (r.data == null ? '' : JSON.stringify(r.data));
            return { text, url: r.url || url, status: r.status };
        }
        const r = await fetch(url, headers ? { headers: Object.assign({}, headers) } : undefined);
        return { text: await r.text(), url: r.url || url, status: r.status };
    }

    // 32 caracteres alfanuméricos al azar: uid / sid / pid / pid_dvr del player oficial
    function rnd(n) {
        const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        const a = new Uint8Array(n);
        (window.crypto || window.msCrypto).getRandomValues(a);
        let out = '';
        for (let i = 0; i < n; i++) out += abc[a[i] % abc.length];
        return out;
    }

    // parsea un master HLS: pares (EXT-X-STREAM-INF, url de la variante)
    function parseMaster(txt, baseUrl) {
        const rows = String(txt).split(/\r?\n/);
        const out = [];
        for (let i = 0; i < rows.length; i++) {
            if (/^#EXT-X-STREAM-INF/i.test(rows[i])) {
                let u = null;
                for (let j = i + 1; j < rows.length && u === null; j++) {
                    if (rows[j] && !/^#/.test(rows[j])) u = rows[j].trim();
                }
                if (u) out.push({ url: absUrl(u, baseUrl), inf: rows[i] });
            } else if (rows[i] && !/^#/.test(rows[i]) && /\.m3u8/i.test(rows[i])) {
                out.push({ url: absUrl(rows[i].trim(), baseUrl), inf: '' });
            }
        }
        return out;
    }

    // elige la variante que sirva al player de la app:
    //   1) multiplexada (video+audio en el mismo .m3u8) — casi siempre es la que
    //      otv reparte; 2) si pidió un bandwidth específico, primero eso.
    function pickVariant(resolved, wantBandwidth) {
        const muxed = resolved.filter(v =>
            /CODECS/i.test(v.inf) &&
            /avc1|hvc1|hev1/i.test(v.inf) &&
            /mp4a|ac-3|ec-3|opus/i.test(v.inf));
        if (wantBandwidth) {
            const hit = resolved.concat(muxed).find(v =>
                v.url.indexOf('bandwidth/' + wantBandwidth + '.m3u8') !== -1);
            if (hit) return hit.url;
        }
        if (muxed.length) return muxed[0].url;
        return resolved.length ? resolved[0].url : null;
    }

    // --- recetas ------------------------------------------------------------
    // Busca el token en cualquier parte de la respuesta: JSON (clave access_token / accessToken / token,
    // a cualquier profundidad) o texto plano que sea solo el token.
    function extractToken(raw, pick) {
        const t = String(raw || '').trim();
        if (!t) return null;
        if (t[0] === '{' || t[0] === '[') {
            let j; try { j = JSON.parse(t); } catch (e) { return null; }
            if (pick) { const v = getPath(j, pick); if (typeof v === 'string' && v) return v; }
            const find = (node, key) => {
                if (!node || typeof node !== 'object') return null;
                if (typeof node[key] === 'string' && node[key]) return node[key];
                for (const k of Object.keys(node)) { const r = find(node[k], key); if (r) return r; }
                return null;
            };
            return find(j, 'access_token') || find(j, 'accessToken') || find(j, 'token');
        }
        return /^[A-Za-z0-9._~-]{30,300}$/.test(t) ? t : null;
    }

    function claves(raw) {
        try { const j = JSON.parse(raw); return j && typeof j === 'object' ? '[' + Object.keys(j).join(',') + ']' : typeof j; } catch (e) { return 'no-JSON'; }
    }

    // Orígenes posibles del token, en orden: 1) /api/live-stream/{id}/access (lo que llama el player oficial
    // antes del playlist)  2) tokenUrl (la Lambda del sitio). Se prueban todos hasta que uno abra el master.
    async function tokenCandidates(spec, map) {
        const out = [];
        const add = (t, from) => { if (t && !out.some(c => c.token === t)) out.push({ token: t, from }); };
        if (spec.accessUrl) {
            try {
                const ts = Math.floor(Date.now() / 60000) * 60000;           // el player lo manda redondeado al minuto
                const raw = await request(build(spec.accessUrl, Object.assign({ ts }, map)), { headers: spec.accessHeaders || spec.headers });
                const t = extractToken(raw, spec.accessPick);
                log('access OK · claves ' + claves(raw) + (t ? ' · token de ' + t.length + ' caracteres' : ' · SIN token: ' + raw.slice(0, 100).replace(/\s+/g, ' ')));
                add(t, 'access');
            } catch (e) { log('access falló: ' + ((e && e.message) || e)); }
        }
        if (spec.tokenUrl) {
            try {
                const raw = await request(build(spec.tokenUrl, map), { headers: spec.tokenHeaders || spec.headers });
                const t = extractToken(raw, spec.tokenPick);
                log('tokenUrl OK · claves ' + claves(raw) + (t ? ' · token de ' + t.length + ' caracteres' : ' · SIN token: ' + raw.slice(0, 100).replace(/\s+/g, ' ')));
                add(t, 'tokenUrl');
            } catch (e) { log('tokenUrl falló: ' + ((e && e.message) || e)); }
        }
        return out;
    }

    async function masterConToken(spec, map, token) {
        const playlistUrl = build(spec.playlistUrl, Object.assign({}, map, { token: encodeURIComponent(token) }));
        const res = await requestFull(playlistUrl, spec.headers);
        const txt = res.text || '';
        const head = txt.slice(0, 160).replace(/\s+/g, ' ');
        if (res.status < 200 || res.status >= 300) {
            // 401/403 = el token o el Referer/ref no convencen a Mediastream; 410 = sesión vencida
            throw new Error('master HTTP ' + res.status + ' → ' + head);
        }
        if (/^\s*[{[]/.test(head)) {                                     // el redirector contestó JSON de error
            let msg = head;
            try { const j = JSON.parse(txt); msg = j.message || j.data || head; } catch (e) { /* texto plano */ }
            throw new Error('master rechazado: ' + msg);
        }
        if (!/^#EXTM3U/.test(txt.trim())) throw new Error('lo recibido no es un HLS: ' + head);

        // Las variantes relativas se resuelven contra el master FINAL (tras el 302), no contra el redirector
        const variantes = parseMaster(txt, res.url);
        if (!variantes.length) throw new Error('master sin variantes (¿event offline?)');
        log('master OK en ' + (res.url || '').slice(0, 70) + '… · ' + variantes.length + ' variantes');
        const url = pickVariant(variantes, spec.bandwidth);
        if (!url) throw new Error('ninguna variante usable');
        return url;
    }

    async function resolveMdstrm(spec) {
        // Mismos parámetros que manda el player oficial (mitelefe.com): uid/sid/pid/pid_dvr nuevos
        // en cada sesión, más {ref}, {token} y {streamId}. Ver los placeholders en stations.json.
        const map = {
            streamId: spec.streamId || '',
            uid: rnd(32), sid: rnd(32), pid: rnd(32), pidDvr: rnd(32),
        };
        const cands = await tokenCandidates(spec, map);
        if (!cands.length) throw new Error('ningún origen entregó un token (mirá las líneas access/tokenUrl del log)');
        const fallos = [];
        for (const c of cands) {
            try {
                const url = await masterConToken(spec, map, c.token);
                log('sesión forjada con el token de ' + c.from);
                return url;
            } catch (e) {
                const m = ((e && e.message) || String(e));
                log('token de ' + c.from + ' no sirvió: ' + m);
                fallos.push(c.from + ': ' + m);
            }
        }
        throw new Error(fallos.join(' | '));
    }

    async function resolveJson(spec) {
        const raw = await request(build(spec.url, {}), spec);
        let data;
        try { data = JSON.parse(raw); } catch (e) { throw new Error('la receta espera JSON'); }
        let v = spec.pick ? getPath(data, spec.pick) : data;
        if (v == null || v === '') throw new Error('pick sin dato (' + spec.pick + ')');
        const out = spec.template ? build(spec.template, { url: v, value: v }) : v;
        const final = absUrl(out, spec.url);
        if (!/^https?:\/\//i.test(final)) throw new Error('la receta no resuelve a una URL http(s)');
        return final;
    }

    async function resolveRegex(spec) {
        const html = await request(build(spec.url, {}), spec);
        const m = String(html).match(new RegExp(spec.pattern));
        if (!m) throw new Error('patrón sin match en la página');
        const v = spec.group ? m[spec.group] : m[0];
        const out = spec.template ? build(spec.template, { value: v }) : v;
        const final = absUrl(out, spec.url);
        if (!/^https?:\/\//i.test(final)) throw new Error('la receta no resuelve a una URL http(s)');
        return final;
    }

    const RECETAS = { mdstrm: resolveMdstrm, json: resolveJson, regex: resolveRegex };

    // --- API ----------------------------------------------------------------
    async function resolve(station, opts) {
        const spec = station && station.resolver;
        if (!spec) return null;
        const fresh = !!(opts && opts.fresh);
        const hit = cache[station.id];
        if (!fresh && hit && (Date.now() - hit.ts) < CACHE_TTL) {
            log('cache de sesión (' + Math.round((Date.now() - hit.ts) / 1000) + ' s): ' + station.id);
            return { url: hit.url, headers: hit.headers, cached: true };
        }
        // sin cache en memoria: ¿la sesión quedó recordada en el aparato? (sobrevive cierres de la app)
        if (!fresh) {
            const ls = lsRead(station.id);
            if (ls && ls.url && (Date.now() - (ls.ts || 0)) < LS_TTL) {
                log('sesión recordada en el aparato (' + Math.round((Date.now() - ls.ts) / 1000) + ' s): ' + station.id);
                cache[station.id] = { url: ls.url, headers: ls.headers, ts: ls.ts };
                return { url: ls.url, headers: ls.headers, cached: true };
            }
        }
        const fn = RECETAS[spec.type];
        if (!fn) throw new Error('resolver.type desconocido (' + spec.type + ')');
        log('forjando sesión para ' + station.id + ' (' + spec.type + ')');
        const url = await fn(spec, station);
        if (!/^https?:\/\//i.test(url)) throw new Error('la receta devolvió algo que no es URL');
        const headers = Object.assign({}, station.headers || {});
        cache[station.id] = { url, headers, ts: Date.now() };
        lsWrite(station.id, url, headers);          // por si la app se cierra: la sesión queda recordada
        log('URL viva lista: ' + url.slice(0, 100) + '…');
        return { url, headers };
    }

    window.TvResolvers = { resolve };
})();
