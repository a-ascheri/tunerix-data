// www/js/nowplaying.js
// Consulta "qué suena ahora" de la emisora activa.
//
// Fuentes soportadas (se declaran en stations.js con `meta`, todas opcionales):
//   (sin meta)  -> si la URL es de StreamTheWorld, deduce el mount sola y prueba variantes
//   meta: { type: 'triton',  mount: 'ASPENAAC' }  o  mount: ['ASPENAAC', 'ASPEN']
//   meta: { type: 'icecast', url: 'https://host/status-json.xsl', mount: '/stream' }
//   meta: { type: 'azuracast', url: 'https://host/api/nowplaying/<slug>' }
//   meta: { type: 'cdnrad',  url: '.../rds', schedule: '.../schedule', skip: [regex] }
//      (rds trae el tema; si es texto fijo ("1070 AM") o está vacío, cae a la grilla del día)
//   meta: { type: 'json', url, song: { title: 'campo', artist: 'campo', split: true },
//                                  program: { title: 'campo', artist: 'campo' } }  (UNA API con tema + programa)
//   meta: { type: 'json', url, title: 'campo', artist: 'campo', split: true|false, kind: 'program' }   (JSON genérico, formato viejo)
//   meta: { type: 'tadevel', url: '.../api/v1/brand/<id>', skip: [regex] }       (programa al aire; Vale, La 750, D Sports)
//   meta: { type: 'iheart', stream: 1477 }                                       (último tema; WLTW)
//   meta: { type: 'mytuner', radio: 397779 }                                     (tema actual; firma HMAC de myTuner)
//   meta: { type: 'los40', station: '035000' }                                   (programa al aire; API live-broadcast)
//   meta: { type: 'bluefm' | 'la990' | 'hermes', ... }                            (grillas de programas de cada radio)
//   Los resultados con kind:'program' (programa, no tema) se muestran alternados con el tema actual;
//   si el stream también manda un título (ICY), ese tema tiene prioridad y el programa queda como secundario.
//   meta: { type: 'shoutcast', url: 'https://host:puerto/stats?sid=1&json=1' }   (Shoutcast v2: songtitle)
//   meta: { type: 'radioco', id: 'se1a320b47' }                                  (radio.co: public.radio.co/stations/<id>/status)
//   meta: { type: 'plaza', url: 'https://api.plaza.one/status' }
//   meta: { type: 'somafm', channel: 'groovesalad' }   |   meta: { type: 'radioparadise', chan: 0 }
//   meta: { type: 'program', schedule: [{ days:[1,2,3,4,5], from:'06:00', to:'10:00', title:'Programa', artist:'Conductor' }] }
//
// ESTRUCTURA NORMALIZADA (la que usan todas las radios, también las nuevas):
//   - `query()` siempre devuelve lo mismo: { title, artist, program?: { title, artist } }.
//     `title/artist` es el TEMA y `program` es el programa al aire (si la fuente lo trae).
//   - Cada fuente puede devolver ese mismo formato o el viejo { title, artist, kind }.
//   - Una API puede traer los DOS datos de una sola llamada con `song` + `program`.
//   - Si la radio no tiene `meta`, o su fuente de tema falla, la app prueba sola el
//     ICY del propio stream (el título que manda la radio). Por eso una radio NUEVA
//     ya trae el tema sin configurar nada: alcanza con la URL del stream.
//   - El programa es opcional: si no hay grilla/API, se muestra solo el tema.
//
// MODO PRUEBA: tocá 3 veces seguidas el título "Tunerix" y se abre un panel que
// consulta TODAS las radios y muestra qué devuelve cada una (con botón Copiar).
(function () {
    const TIMEOUT = 6000;

    // HTTP nativo de Capacitor, usado de forma EXPLÍCITA (no hace falta activar
    // CapacitorHttp global, que parchea fetch/XHR y puede romper hls.js).
    const nativeHttp = () => (window.Capacitor && window.Capacitor.isNativePlatform &&
        window.Capacitor.isNativePlatform() && window.Capacitor.Plugins &&
        window.Capacitor.Plugins.CapacitorHttp) || null;

    // AbortController existe desde Chromium 66; la TV (Tizen 5.0) trae Chromium 63.
    // Sin este respaldo, la consulta de "qué suena" lanzaba un TypeError en la TV.
    function makeAbort() {
        if (window.AbortController) {
            const c = new AbortController();
            return { signal: c.signal, abort: function () { c.abort(); } };
        }
        return { signal: undefined, abort: function () {} };
    }

    async function getText(url, headers) {
        const nh = nativeHttp();
        if (nh) {
            try {
                const r = await nh.get({ url, headers, responseType: 'text', connectTimeout: TIMEOUT, readTimeout: TIMEOUT });
                if (r.status < 200 || r.status >= 300) throw new Error('HTTP ' + r.status);
                return typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
            } catch (e) {
                if (!/HTTP \d+/.test(e && e.message)) console.warn('[nowplaying] nativo falló, uso fetch:', e && e.message);
                else throw e;
            }
        }
        const ctl = makeAbort();
        const t = setTimeout(() => ctl.abort(), TIMEOUT);
        try {
            const res = await fetch(url, { signal: ctl.signal, cache: 'no-store', headers });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return await res.text();
        } finally { clearTimeout(t); }
    }

    // Firma HMAC-SHA256 que exige myTuner: key fija, mensaje "mytuner-radio.com:<path+query>",
    // resultado en base64url sin "=". Web Crypto está disponible en el WebView de la APK (https).
    const MYTUNER_KEY = 'd9af42d5-7ab2-4718-a1ef-790b537e6677';
    async function myTunerSig(path) {
        try {
            const enc = new TextEncoder();
            const key = await crypto.subtle.importKey('raw', enc.encode(MYTUNER_KEY),
                { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
            const buf = await crypto.subtle.sign('HMAC', key, enc.encode('mytuner-radio.com:' + path));
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
        } catch (e) { return null; }
    }

    // "Artista - Tema" -> { artist, title }
    function split(raw) {
        const i = raw.indexOf(' - ');
        return i > 0
            ? { artist: raw.slice(0, i).trim(), title: raw.slice(i + 3).trim() }
            : { artist: '', title: raw.trim() };
    }

    // Shoutcast devuelve entidades HTML (&apos;, &amp;) en los títulos
    function decodeEntities(s) {
        return s.replace(/&(apos|amp|quot|lt|gt|#39);/g, (_, e) => ({ apos: "'", '#39': "'", amp: '&', quot: '"', lt: '<', gt: '>' })[e]);
    }

    // `skip` puede venir como texto (stations.json / lista local) o como RegExp (lista remota revivida)
    function skipped(m, text) {
        return (m.skip || []).some(re => {
            if (typeof re === 'string') {
                try { re = new RegExp(re, 'i'); } catch (e) { return false; }
            }
            return re instanceof RegExp && re.test(text);
        });
    }

    // Extrae "StreamTitle" de los primeros bloques de metadatos ICY de un buffer de stream
    // (después de cada `metaint` bytes de audio viene 1 byte de largo/16 y el texto).
    function icyTitle(bytes, metaint, stationName) {
        const station = (stationName || '').trim().toLowerCase();
        let off = 0;
        for (let k = 0; k < 2; k++) {
            if (bytes.length < off + metaint + 1) return null;
            const len = bytes[off + metaint] * 16;
            if (len) {
                if (bytes.length < off + metaint + 1 + len) return null;
                const raw = new TextDecoder('utf-8').decode(bytes.subarray(off + metaint + 1, off + metaint + 1 + len));
                const mm = /StreamTitle='([\s\S]*?)';/.exec(raw);
                const title = mm ? mm[1].trim() : '';
                // Se descartan títulos vacíos, el nombre de la radio o textos técnicos (song_spot=…)
                if (title && title.toLowerCase() !== station && !/song_spot=|^text="/i.test(title)) {
                    return Object.assign(split(decodeEntities(title)), { via: 'icy' });
                }
            }
            off += metaint + 1 + len;
        }
        return null;
    }

    // Día y hora en Buenos Aires: las grillas de las radios argentinas están en esa zona horaria
    function nowAR() {
        const f = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Argentina/Buenos_Aires', hour12: false,
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
        });
        const p = {};
        f.formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
        const dow = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];   // lunes=1 … domingo=7
        return { iso: p.year + '-' + p.month + '-' + p.day, dow, mins: (+p.hour % 24) * 60 + +p.minute };
    }
    const toMin = s => { const [h, mi] = s.split(':'); return +h * 60 + +mi; };
    // ¿minuto del día dentro de [from, to)? Admite franjas que cruzan la medianoche
    const inSlot = (mins, from, to) => to > from ? mins >= from && mins < to : mins >= from || mins < to;

    // ASPENAAC.aac -> ['ASPENAAC', 'ASPEN']   |   AM790_56AAC -> ['AM790_56AAC','AM790_56','AM790']
    function mountVariants(base) {
        const out = [base];
        let cur = base;
        for (const re of [/_SC$/, /AAC$/, /_\d+$/]) {
            const next = cur.replace(re, '');
            if (next !== cur && next) { out.push(next); cur = next; }
        }
        return [...new Set(out)];
    }

    // ¿La URL es un stream progresivo (no HLS, no YouTube)? Es el único tipo del que
    // se puede leer el ICY con un pedido acotado (los .m3u8 son listas de segmentos).
    const isProgressive = u => !/\.m3u8(\?|$)/i.test(u) && !/\.ts(\?|$)/i.test(u) &&
        !/(^|\/\/)(www\.)?(youtube\.com|youtu\.be)\//i.test(u);

    // Lista de fuentes de la radio, en orden de prioridad. `meta` puede ser un objeto o una lista.
    // Las radios de StreamTheWorld suman automáticamente el título que viaja dentro del stream (ICY)
    // y la API de Triton, aunque ya tengan una grilla propia (así el tema actual nunca queda afuera).
    // CUALQUIER otra radio suma el ICY de su propio stream como último recurso: si ninguna API
    // dio el tema, se lee del stream. Así una radio nueva funciona sin configurar `meta`.
    function metaFor(st) {
        const list = [].concat(st.meta || []);
        const urls = [].concat(st.url || []);
        let stw = false;
        for (const u of urls) {
            const m = /streamtheworld\.com\/(?:api\/livestream-redirect\/)?(\w+)/i.exec(u);
            if (!m) continue;
            stw = true;
            if (!list.some(x => x.type === 'triton')) {
                // Si la radio tiene myTuner, Triton va justo después (myTuner suele tener el tema real).
                // Si no, Triton va al frente.
                const mtIdx = list.findIndex(x => x.type === 'mytuner');
                if (mtIdx >= 0) {
                    list.splice(mtIdx + 1, 0, { type: 'triton', mount: mountVariants(m[1]) });
                } else {
                    list.unshift({ type: 'triton', mount: mountVariants(m[1]) });
                }
            }
            if (!list.some(x => x.type === 'icy')) {
                // ICY va justo después de Triton (o de myTuner si no hay Triton).
                const trIdx = list.findIndex(x => x.type === 'triton');
                const icyIdx = trIdx >= 0 ? trIdx + 1 : (list.findIndex(x => x.type === 'mytuner') >= 0 ? list.findIndex(x => x.type === 'mytuner') + 1 : 0);
                list.splice(icyIdx, 0, { type: 'icy', url: u });
            }
            break;
        }
        // Cualquier radio no-TV que no tenga ya una fuente ICY propia: el título
        // que manda el propio stream es el tema real que suena. Se agrega al final
        // como fallback automático, para que ninguna radio se quede sin "ahora suena"
        // aunque su API de programa falle o devuelva algo que no es el tema actual.
        if (st.band !== 'tv' && !list.some(x => x.type === 'icy')) {
            for (const u of urls) {
                if (isProgressive(u)) list.push({ type: 'icy', url: u, auto: true });
            }
        }
        return list;
    }

    // ICY con caché: el título de un stream cambia cada varios minutos, no hace falta
    // bajar el mismo bloque en cada consulta (cada 15 s). Un fallo se recuerda un rato
    // para no reintentar radios que no mandan metadatos.
    const ICY_OK_MS = 30000;
    const ICY_FAIL_MS = 10 * 60000;
    const icyCache = new Map();     // url -> { at, value }
    const icyBusy = new Map();      // url -> promesa en curso

    // Título que la radio manda dentro del propio stream (ICY: Shoutcast/Icecast/StreamTheWorld).
    // - Web: se lee en streaming (el servidor tiene que permitir CORS y exponer icy-metaint).
    // - App: HTTP nativo con una descarga acotada (Range), porque un stream infinito no termina nunca.
    async function icyRead(m) {
        if (!window.TextDecoder) return null;
        const nh = nativeHttp();
        if (nh) {
            const r = await nh.get({
                url: m.url, headers: { 'Icy-MetaData': '1', Range: 'bytes=0-41000' },
                responseType: 'arraybuffer', connectTimeout: TIMEOUT, readTimeout: TIMEOUT,
            });
            const hk = Object.keys(r.headers || {}).find(k => k.toLowerCase() === 'icy-metaint');
            const metaint = hk ? parseInt(r.headers[hk], 10) : 0;
            const nk = Object.keys(r.headers || {}).find(k => k.toLowerCase() === 'icy-name');
            if (!metaint || typeof r.data !== 'string') return null;
            const bin = atob(r.data), bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return icyTitle(bytes, metaint, nk ? r.headers[nk] : '');
        }
        const ctl = makeAbort();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT + 3000);
        try {
            const res = await fetch(m.url, { headers: { 'Icy-MetaData': '1' }, signal: ctl.signal, cache: 'no-store' });
            const metaint = parseInt(res.headers.get('icy-metaint') || '0', 10);
            if (!res.ok || !metaint || !res.body) return null;
            const reader = res.body.getReader();
            let buf = new Uint8Array(0);
            // Lee hasta tener los dos primeros bloques de metadatos (el primero a veces viene vacío)
            while (buf.length < 2 * metaint + 4200) {
                const { value, done } = await reader.read();
                if (done) break;
                const nb = new Uint8Array(buf.length + value.length);
                nb.set(buf); nb.set(value, buf.length);
                buf = nb;
                if (icyTitle(buf, metaint, res.headers.get('icy-name') || '')) break;
            }
            return icyTitle(buf, metaint, res.headers.get('icy-name') || '');
        } finally {
            clearTimeout(timer);
            ctl.abort();
        }
    }

    async function icyCached(m) {
        const now = Date.now();
        const hit = icyCache.get(m.url);
        if (hit) {
            const ttl = hit.value ? ICY_OK_MS : ICY_FAIL_MS;
            if (now - hit.at < ttl) return hit.value;
        }
        if (icyBusy.has(m.url)) return icyBusy.get(m.url);
        const p = icyRead(m)
            .then(v => { icyCache.set(m.url, { at: Date.now(), value: v || null }); return v || null; })
            .catch(e => { icyCache.set(m.url, { at: Date.now(), value: null }); throw e; })
            .finally(() => icyBusy.delete(m.url));
        icyBusy.set(m.url, p);
        return p;
    }

    const fetchers = {
        // Devuelve { title, artist, via } o null
        async triton(m) {
            for (const mount of [].concat(m.mount)) {
                try {
                    const u = 'https://np.tritondigital.com/public/nowplaying?mountName=' +
                        encodeURIComponent(mount) + '&numberToFetch=1&eventType=track&rnd=' + Date.now();
                    const xml = new DOMParser().parseFromString(await getText(u), 'text/xml');
                    const prop = n => {
                        const el = xml.querySelector('property[name="' + n + '"]');
                        return el ? el.textContent.trim() : '';
                    };
                    const title = prop('cue_title');
                    if (title) return { title, artist: prop('track_artist_name'), via: mount };
                } catch (e) { /* prueba el siguiente mount */ }
            }
            return null;
        },
        async icecast(m) {
            const j = JSON.parse(await getText(m.url));
            let src = j.icestats && j.icestats.source;
            if (Array.isArray(src)) src = src.find(s => !m.mount || (s.listenurl || '').endsWith(m.mount)) || src[0];
            return src && src.title ? Object.assign(split(src.title), { via: 'icecast' }) : null;
        },
        async program(m) {
            const now = new Date();
            const hhmm = now.getHours() * 60 + now.getMinutes();
            const toMin = s => { const [h, mi] = s.split(':'); return +h * 60 + +mi; };
            const slot = (m.schedule || []).find(s =>
                s.days.includes(now.getDay()) && hhmm >= toMin(s.from) && hhmm < toMin(s.to));
            return slot ? { title: slot.title, artist: slot.artist || '', via: 'grilla' } : null;
        },
        // AzuraCast: /api/nowplaying/<slug> trae now_playing.song.text ("Artista - Tema")
        async azuracast(m) {
            const j = JSON.parse(await getText(m.url));
            const s = j.now_playing && j.now_playing.song;
            return s && s.text ? Object.assign(split(s.text), { via: 'azuracast' }) : null;
        },
        async shoutcast(m) {
            const j = JSON.parse(await getText(m.url));
            return j.songtitle ? Object.assign(split(decodeEntities(j.songtitle)), { via: 'shoutcast' }) : null;
        },
        async somafm(m) {
            const j = JSON.parse(await getText('https://somafm.com/songs/' + m.channel + '.json'));
            const s = j.songs && j.songs[0];
            return s && s.title ? { title: s.title, artist: s.artist || '', via: 'somafm' } : null;
        },
        async radioparadise(m) {
            const j = JSON.parse(await getText('https://api.radioparadise.com/api/now_playing?chan=' + (m.chan || 0)));
            return j.title ? { title: j.title, artist: j.artist || '', via: 'radioparadise' } : null;
        },
        async radioco(m) {
            const j = JSON.parse(await getText('https://public.radio.co/stations/' + m.id + '/status'));
            const t = j.current_track && j.current_track.title;
            return t ? Object.assign(split(t), { via: 'radio.co' }) : null;
        },
        async plaza(m) {
            const j = JSON.parse(await getText(m.url || 'https://api.plaza.one/status'));
            const s = j.song;
            return s && s.title ? { title: s.title, artist: s.artist || '', via: 'plaza' } : null;
        },
        // Fuente automática de tema: la usa cualquier radio que no tenga otra (ver metaFor).
        icy: icyCached,

        // cdnrad (panel.cdnrad.com): rds con el tema actual; si es un texto fijo de la emisora
        // (ej. "1070 AM") o está vacío, cae a la grilla del día con el programa y sus conductores.
        async cdnrad(m) {
            const j = JSON.parse(await getText(m.url));
            const text = ((j.now_playing || j.text || '') + '').trim();
            const placeholder = !text || skipped(m, text);
            if (!placeholder) return Object.assign(split(text), { via: 'rds' });
            if (!m.schedule) return null;
            const n = nowAR();
            const g = JSON.parse(await getText(m.schedule + '?date=' + n.iso + '&b=' + Math.floor(Date.now() / 60000)));
            // day_of_week: lunes=1 … sábado=6, domingo=0
            const slot = (g.programs || []).find(p => p.day_of_week % 7 === n.dow % 7 &&
                inSlot(n.mins, toMin(p.start_time), toMin(p.end_time) || 1440));
            return slot ? { title: slot.name, artist: slot.hosts || '', via: 'grilla', kind: 'program' } : null;
        },

        // JSON genérico. Dos formatos:
        //   NUEVO (una API con los dos datos):
        //     { type:'json', url,
        //       song:    { title:'ruta.tema',   artist:'ruta.autor',   split: true|false },
        //       program: { title:'ruta.prog',   artist:'ruta.conductor' } }
        //   VIEJO (compatible): { url, title:'ruta', artist:'ruta', split:true|false, kind:'program' }
        async json(m) {
            const j = JSON.parse(await getText(m.url));
            const at = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

            // Lee un bloque { title, artist, split } del JSON. Devuelve null si no hay título.
            const read = (cfg) => {
                if (!cfg || !cfg.title) return null;
                const raw = ((at(j, cfg.title) || '') + '').trim();
                if (!raw) return null;
                if (cfg.split) return split(decodeEntities(raw));
                return {
                    title: decodeEntities(raw),
                    artist: cfg.artist ? ((at(j, cfg.artist) || '') + '').trim() : '',
                };
            };

            // Formato nuevo: puede traer tema, programa o los dos en la misma respuesta.
            if (m.song || m.program) {
                const song = read(m.song);
                const program = read(m.program);
                if (!song && !program) return null;
                return {
                    via: 'json',
                    ...(song ? { song: { ...song, via: 'json' } } : {}),
                    ...(program ? { program: { ...program, via: 'json' } } : {}),
                };
            }

            // Formato viejo: un solo dato por API (tema o programa según `kind`).
            const title = ((at(j, m.title) || '') + '').trim();
            if (!title) return null;
            const r = m.split
                ? split(decodeEntities(title))
                : { title, artist: m.artist ? ((at(j, m.artist) || '') + '').trim() : '' };
            return Object.assign(r, { via: 'json', kind: m.kind });
        },

        // Radios hechas por Tadevel (Vale, La 750, D Sports…): programa al aire dentro de su vigencia
        async tadevel(m) {
            const j = JSON.parse(await getText(m.url));
            const np = j.nowPlaying2, p = np && np.program;
            if (!p || !p.name) return null;
            const now = Date.now();
            if (np.startDate && np.endDate && (now < Date.parse(np.startDate) || now > Date.parse(np.endDate))) return null;
            const name = p.name.trim();
            if (skipped(m, name)) return null;   // a veces solo trae el nombre de la radio
            return { title: name, artist: '', via: 'tadevel', kind: 'program' };
        },

        // iHeart (WLTW…): último tema emitido por el stream
        async iheart(m) {
            const j = JSON.parse(await getText('https://us.api.iheart.com/api/v3/live-meta/stream/' + m.stream + '/trackHistory?limit=1'));
            const t = j.data && j.data[0];
            return t && t.title ? { title: t.title, artist: t.artist || '', via: 'iheart' } : null;
        },

        // Grillas semanales de cada radio (programa al aire según el día y la hora de Buenos Aires)
        async bluefm(m) {
            const j = JSON.parse(await getText(m.url || 'https://bluefm.com.ar/wp-content/themes/bluefmtheme/json/programacion.json'));
            const n = nowAR();
            const day = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'][n.dow % 7];
            for (const s of Object.values(j[day] || {})) {
                const [a, b] = (s.schedule || '').split('-').map(x => x.trim());   // "06:00 - 09:00" (los from/to del JSON están mal cargados)
                if (a && b && inSlot(n.mins, toMin(a), toMin(b) || 1440)) return { title: s.name.trim(), artist: '', via: 'grilla', kind: 'program' };
            }
            return null;
        },
        async la990(m) {
            const j = JSON.parse(await getText(m.url || 'https://splendidam990.com/onair/programacion.json'));
            const n = nowAR(), h = Math.floor(n.mins / 60);
            const hit = (j || []).find(p => {
                const [a, b] = String(p.dia).split('-').map(Number);     // "1-5" = lunes a viernes, "6" = sábado
                return n.dow >= a && n.dow <= (b || a) && h >= p.hora_inicio && h < (p.hora_fin || 24);
            });
            return hit ? { title: hit.programa, artist: [hit.conduccion, hit.coconduccion].filter(Boolean).join(' '), via: 'grilla', kind: 'program' } : null;
        },
        async hermes(m) {   // La Tribu
            const j = JSON.parse(await getText(m.url));
            const n = nowAR(), h = n.mins / 60;
            const e = (j || []).find(x => x.dayOfWeek === n.dow && h >= x.hourStart && h < (x.hourEnd || 24));
            return e && e.activity ? { title: e.activity.name, artist: '', via: 'grilla', kind: 'program' } : null;
        },
        // LOS40 Argentina: "live-broadcast" devuelve la grilla del día con startTime/endTime.
        // Se elige el programa que está al aire ahora (y si no hay coincidencia, el primero).
        async los40(m) {
            const q = JSON.stringify({
                radioStationId: m.station || '035000',
                date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
                itemsPerPage: 8,
                imageCutCode: 'Rec_720x720',
                emissionType: 'Normal',
            });
            const j = JSON.parse(await getText('https://www.los40.com.ar/pf/api/v3/content/fetch/radio-api-live-broadcast?query=' +
                encodeURIComponent(q) + '&d=1041'));
            const list = Array.isArray(j) ? j : (j && Array.isArray(j.content) ? j.content : []);
            const now = Date.now();
            const onAir = x => {
                const a = Date.parse(x.startTime), b = Date.parse(x.endTime);
                return x.programName && isFinite(a) && isFinite(b) && now >= a && now < b;
            };
            const p = list.find(onAir) || list.find(x => x.programName);
            if (!p) return null;
            const title = p.programName.trim();
            if (skipped(m, title)) return null;
            const artist = String(p.presenterName || '').split(';').map(s => s.trim()).filter(Boolean).join(' / ');
            return { title, artist, via: 'los40', kind: 'program' };
        },

        // myTuner: tema actual + carátula. Cada pedido lleva una firma HMAC del path+query.
        async mytuner(m) {
            const id = m.radio || m.id;
            if (!id) return null;
            const path = '/api/v1/metadata-api/web/metadata?app_codename=mytuner_website&radio_id=' +
                encodeURIComponent(id) + '&time=' + Date.now();
            const sig = await myTunerSig(path);
            if (!sig) return null;
            const j = JSON.parse(await getText('https://metadata-api.mytuner.mobi' + path, {
                Authorization: 'HMAC mytuner_website:' + sig,
            }));
            const raw = j && j.radio_metadata && j.radio_metadata.metadata;
            if (!raw || typeof raw !== 'string') return null;
            const text = decodeEntities(raw.trim());
            if (!text || skipped(m, text)) return null;
            return Object.assign(split(text), { via: 'mytuner' });
        },
    };

    // Prueba las fuentes en orden y normaliza el resultado:
    //   { title, artist, program?: { title, artist } }
    // El TEMA gana sobre el programa; si además hay programa, viaja en r.program y la web
    // los muestra alternados. Una sola fuente puede devolver los dos ({ song, program }).
    async function query(st) {
        let song = null, program = null;

        const take = (r) => {
            if (!r) return;
            // Contenedor normalizado { song, program }: no tiene title propio.
            if (!r.title && (r.song || r.program)) {
                if (r.song && r.song.title && !song) song = Object.assign({}, r.song);
                if (r.program && r.program.title && !program) program = Object.assign({}, r.program);
                return;
            }
            if (!r.title) return;
            // Se clona: el ICY viene de la caché y no hay que mutar el objeto guardado
            // (el programa se agrega como propiedad del tema más abajo).
            if (r.kind === 'program') program = program || Object.assign({}, r);
            else song = song || Object.assign({}, r);
        };

        for (const m of metaFor(st)) {
            if (!fetchers[m.type] || (song && program)) continue;
            // Si ya hay tema, no hace falta gastar el fallback automático (ICY/Triton).
            if (song && m.auto) continue;
            try {
                const r = await fetchers[m.type](m);
                // Si encontró un mount que anda, lo recuerda para no probar todos cada vez
                if (r && m.auto && m.type === 'triton' && r.via) m.mount = [r.via];
                take(r);
            } catch (e) {
                // Las fuentes automáticas fallan seguido (CORS, radios sin ICY): no llenan el log.
                if (!m.auto) console.warn('[nowplaying]', st.name, m.type, e && e.message);
            }
        }
        if (song && program) song.program = { title: program.title, artist: program.artist };
        if (song) return song;
        // Solo programa: se marca como tal para que el reproductor lo trate como programa
        // (aunque la fuente nueva no lo haya etiquetado con kind:'program').
        return program ? Object.assign({}, program, { kind: 'program' }) : null;
    }

    window.createNowPlaying = function (onChange) {
        let timer = null, last = '', active = null, misses = 0;

        async function tick(st) {
            const r = await query(st);
            if (active !== st) return;                 // cambió de radio mientras esperaba
            if (!r || !r.title) {
                if (++misses >= 3) { clearInterval(timer); timer = null; }   // sin datos: deja de insistir
                return;
            }
            misses = 0;
            const key = r.artist + '|' + r.title + '|' + (r.program ? r.program.title : '');
            if (key === last) return;
            last = key;
            onChange(r, st);
        }

        return {
            start(st) {
                this.stop();
                active = st; last = ''; misses = 0;
                tick(st);
                timer = setInterval(() => tick(st), 15000);
            },
            stop() { if (timer) { clearInterval(timer); timer = null; } active = null; },
            // Consulta al TOQUE (la pide la APK cada 15 s vía tunerixNpTick): con la app en
            // segundo plano Chromium frena los setInterval y el tema/programa nuevo nunca
            // llegaba a la notificación de medios. Con esto el heartbeat sí refresca.
            tickNow() { if (active) tick(active); },
        };
    };

    // ---------- MODO PRUEBA ----------
    const isPatched = () => !/\[native code\]/.test(Function.prototype.toString.call(window.fetch));

    // Diagnóstico de un stream HLS: ¿baja el manifiesto? ¿el WebView puede bajar los segmentos?
    async function hlsDiag(st, url) {
        const out = [];
        const get = async (u, label) => {
            try {
                const res = await fetch(u, { cache: 'no-store' });
                out.push(label + '=' + res.status);
                return res.ok ? await res.text() : null;
            } catch (e) { out.push(label + '=BLOQUEADO(CORS/red)'); return null; }
        };
        let body = await get(url, 'manifiesto-webview');
        const nh = nativeHttp();
        if (!body && nh) {
            try {
                const r = await nh.get({ url, responseType: 'text', connectTimeout: TIMEOUT, readTimeout: TIMEOUT });
                out.push('manifiesto-nativo=' + r.status);
                body = typeof r.data === 'string' ? r.data : null;
            } catch (e) { out.push('manifiesto-nativo=ERR'); }
        }
        if (!body) return '✖ HLS ' + st.name + ' — ' + out.join(' ');
        const firstUri = (txt, base) => {
            const l = txt.split(/\r?\n/).find(x => x && x[0] !== '#');
            return l ? new URL(l.trim(), base).href : null;
        };
        let media = body, base = url;
        if (/#EXT-X-STREAM-INF/.test(body)) {
            out.push('tipo=master');
            const v = firstUri(body.slice(body.indexOf('#EXT-X-STREAM-INF')), url);
            if (!v) return '✖ HLS ' + st.name + ' — master sin variantes';
            media = await get(v, 'variante-webview'); base = v;
            if (!media) return '✖ HLS ' + st.name + ' — ' + out.join(' ');
        } else out.push('tipo=media');
        const seg = firstUri(media.slice(media.indexOf('#EXTINF') >= 0 ? media.indexOf('#EXTINF') : 0), base);
        if (!seg) return '✖ HLS ' + st.name + ' — sin segmentos ' + out.join(' ');
        out.push('ext=' + (seg.split('?')[0].split('.').pop()));
        try {
            const r = await fetch(seg, { cache: 'no-store' });
            out.push('segmento-webview=' + r.status);
            if (r.body && r.body.cancel) r.body.cancel();
        } catch (e) { out.push('segmento-webview=BLOQUEADO(CORS/red)'); }
        const ok = out.every(x => !/BLOQUEADO|=ERR|=[45]\d\d/.test(x));
        return (ok ? '✔' : '✖') + ' HLS ' + st.name + ' — ' + out.join(' ');
    }

    async function runProbe() {
        const old = document.getElementById('np-probe'); if (old) old.remove();
        const box = document.createElement('div');
        box.id = 'np-probe';
        box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0b0b12f2;color:#e8e8f0;font:12px/1.5 monospace;padding:16px;overflow:auto;white-space:pre-wrap';
        box.innerHTML = '<div style="display:flex;gap:8px;margin-bottom:12px;position:sticky;top:0">' +
            '<button id="np-copy" style="padding:8px 14px">Copiar</button>' +
            '<button id="np-close" style="padding:8px 14px">Cerrar</button></div>' +
            '<div style="display:flex;gap:8px;margin-bottom:12px"><input id="np-url" placeholder="Pegá una URL de stream (.m3u8 / .aac / .mp3)" ' +
            'style="flex:1;padding:8px;min-width:0"><button id="np-test" style="padding:8px 14px">Probar</button></div>' +
            '<div id="np-out">Consultando…</div>';
        document.body.appendChild(box);
        box.querySelector('#np-close').onclick = () => box.remove();
        box.querySelector('#np-test').onclick = () => {
            const url = box.querySelector('#np-url').value.trim();
            if (!url) return;
            box.remove();     // cierra el panel para ver el reproductor; volvé a abrirlo para leer el log
            window.dispatchEvent(new CustomEvent('tunerix:test-url', { detail: { url } }));
        };
        const out = box.querySelector('#np-out');

        const list = (window.STATIONS || []).filter(s => !s.disabled);
        const head = [
            '== ENTORNO ==',
            'plataforma: ' + ((window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || 'web'),
            'HTTP nativo disponible: ' + (nativeHttp() ? 'sí' : 'no'),
            'fetch parcheado por CapacitorHttp: ' + (isPatched() ? 'SÍ (puede romper hls.js)' : 'no'),
            'Hls.isSupported: ' + (window.Hls ? Hls.isSupported() : 'hls.js no cargó'),
            'WebView: ' + (/Chrome\/[\d.]+/.exec(navigator.userAgent) || ['?'])[0],
        ].join('\n');
        const logTxt = () => '\n\n== LOG DE REPRODUCCIÓN (más reciente al final) ==\n' +
            ((window.RADIO_LOG || []).join('\n') || '(vacío: tocá una radio y volvé a abrir el panel)');
        out.textContent = head + logTxt() + '\n\nConsultando radios…';

        const hlsUrls = [];
        list.forEach(st => [].concat(st.url).forEach(u => { if (/\.m3u8(\?|$)/i.test(u)) hlsUrls.push([st, u]); }));

        const [np, hlsLines] = await Promise.all([
            Promise.all(list.map(async st => {
                const m = metaFor(st);
                if (!m.length) return '·  ' + st.name + ' — sin fuente configurada';
                const r = await query(st);
                if (r) {
                    const prog = r.program ? ' · programa: ' + r.program.title + (r.program.artist ? ' (' + r.program.artist + ')' : '') : '';
                    return '✔ ' + st.name + ' [' + r.via + '] ' + (r.artist ? r.artist + ' – ' : '') + r.title + prog;
                }
                return '✖ ' + st.name + ' — sin datos (' + m.map(x => x.type === 'triton' ? 'triton: ' + [].concat(x.mount).join(', ') : x.type).join(' → ') + ')';
            })),
            Promise.all(hlsUrls.map(([st, u]) => hlsDiag(st, u))),
        ]);
        const text = head + logTxt() +
            '\n\n== STREAMS HLS ==\n' + (hlsLines.join('\n') || '(ninguno)') +
            '\n\n== TEMA / AUTOR POR RADIO ==\n' + np.join('\n');
        out.textContent = text;
        box.querySelector('#np-copy').onclick = () => navigator.clipboard && navigator.clipboard.writeText(text);
    }
    window.probeNowPlaying = runProbe;

    // 3 toques seguidos en el título abren el modo prueba
    const h1 = document.querySelector('header h1');
    if (h1) {
        let taps = 0, timer = null;
        h1.addEventListener('click', () => {
            taps++; clearTimeout(timer);
            timer = setTimeout(() => { taps = 0; }, 800);
            if (taps >= 3) { taps = 0; runProbe(); }
        });
    }
})();
