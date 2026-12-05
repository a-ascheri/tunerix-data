// ============================================================
// Proxy de Referer para Tunerix en Samsung Tizen TV — Cloudflare Worker
//
// Por qué: la TV descarta el header Referer y algunos canales (Telefe / Mediastream)
// rechazan la playlist sin él (403 "Referrer is not allowed").
//
// Diseño (barato para la cuota de Cloudflare):
//   - El Worker solo mueve TEXTO: token (Lambda), access y playlists .m3u8 (unos KB).
//   - Los segmentos .ts los descarga el cliente DIRECTO del CDN, sin pasar por acá.
//   - Para que eso funcione, el Worker pide el playlist con el MISMO User-Agent que
//     manda el cliente. Mediastream ata la sesión al UA; así los segmentos directos
//     (que llevan ese mismo UA) responden 200.
//   - El token de la Lambda se cachea unos segundos: varios usuarios que abren el
//     mismo canal comparten una sola petición aguas arriba.
//
// Uso desde la app:  https://<tu-worker>.workers.dev/?url=<destino>&referer=<referer>
//
// Publicarlo: ver docs/tizen-tv.md, sección "Proxy de Referer".
// ============================================================

// Hosts permitidos (no es un proxy abierto). Agregá acá los de otros canales si hace falta.
const ALLOWED_HOSTS = [
    /(^|\.)mdstrm\.com$/i,
    /(^|\.)lambda-url\.us-east-1\.on\.aws$/i,
];
// Referers permitidos.
const ALLOWED_REFERERS = [/^https:\/\/(www\.)?mitelefe\.com\//i];
// Token de Telefe: la Lambda es la que entrega el token (el endpoint /access ya no lo hace).
const TOKEN_HOST = /(^|\.)lambda-url\.us-east-1\.on\.aws$/i;
const TOKEN_TTL = 60;   // segundos que se reutiliza el token entre usuarios

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': '*',
};

const isPlaylist = (type, url) => /mpegurl/i.test(type) || /\.m3u8$/i.test(url.pathname);

export default {
    async fetch(request, env, ctx) {
        if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
        if (request.method !== 'GET') return new Response('Solo GET', { status: 405, headers: CORS });

        const self = new URL(request.url);

        // Diagnóstico temporal: país/colo desde donde sale el fetch del Worker.
        if (self.searchParams.get('debug') === '1') {
            const out2 = {};
            try { out2.trace = await (await fetch('https://www.cloudflare.com/cdn-cgi/trace')).text(); } catch (e) { out2.traceError = e.message; }
            try { out2.country = await (await fetch('https://api.country.is')).text(); } catch (e) { out2.countryError = e.message; }
            return new Response(JSON.stringify(out2), { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
        }

        const target = self.searchParams.get('url');
        const referer = self.searchParams.get('referer') || '';
        let t;
        try { t = new URL(target); } catch (e) { return new Response('Falta url válida', { status: 400, headers: CORS }); }
        if (!/^https?:$/.test(t.protocol) || !ALLOWED_HOSTS.some(r => r.test(t.hostname))) {
            return new Response('Host no permitido', { status: 403, headers: CORS });
        }
        if (referer && !ALLOWED_REFERERS.some(r => r.test(referer))) {
            return new Response('Referer no permitido', { status: 403, headers: CORS });
        }

        const cacheable = TOKEN_HOST.test(t.hostname);
        const cache = caches.default;
        if (cacheable) {
            const hit = await cache.match(request);
            if (hit) return hit;
        }

        // Mismo UA que el cliente: la sesión de Mediastream queda atada a ese UA y los
        // segmentos directos del reproductor usan exactamente el mismo.
        const headers = new Headers();
        const ua = request.headers.get('User-Agent');
        if (ua) headers.set('User-Agent', ua);
        if (referer) {
            headers.set('Referer', referer);
            headers.set('Origin', new URL(referer).origin);
        }

        const upstream = await fetch(t.toString(), { headers, redirect: 'follow' });
        const type = upstream.headers.get('content-type') || '';
        const out = new Headers(CORS);
        if (type) out.set('Content-Type', type);
        out.set('Cache-Control', cacheable ? 'public, max-age=' + TOKEN_TTL : 'no-store');

        // Playlist: las URIs relativas se pasan a ABSOLUTAS contra la URL real (tras el 302).
        // Las variantes y los segmentos se piden directo al CDN, con el mismo UA del cliente.
        if (isPlaylist(type, t)) {
            const base = upstream.url || t.toString();
            const abs = (u) => { try { return new URL(u, base).toString(); } catch (e) { return u; } };
            const body = (await upstream.text()).split('\n').map((line) => {
                const l = line.trim();
                if (!l) return line;
                if (l[0] === '#') return line.replace(/URI="([^"]+)"/g, (m, u) => 'URI="' + abs(u) + '"');
                return abs(l);
            }).join('\n');
            return new Response(body, { status: upstream.status, headers: out });
        }

        const res = new Response(upstream.body, { status: upstream.status, headers: out });
        if (cacheable && upstream.ok) ctx.waitUntil(cache.put(request, res.clone()));
        return res;
    },
};
