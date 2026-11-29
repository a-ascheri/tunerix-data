// ============================================================
// Proxy de Referer para Tunerix en Samsung Tizen TV — Cloudflare Worker
//
// Por qué: la TV descarta el header Referer y algunos canales (Telefe / Mediastream)
// rechazan la playlist sin él (403 "Referrer is not allowed").
//
// Uso desde la app:  https://<tu-worker>.workers.dev/?url=<destino>&referer=<referer>
// Solo pasan por acá playlists (.m3u8) y APIs; los segmentos de video van directo
// (js/tv-bridge.js no los manda al proxy), así que el consumo es mínimo.
//
// Publicarlo: ver docs/tizen-tv.md, sección "Proxy de Referer".
// ============================================================

// Hosts permitidos (no es un proxy abierto). Agregá acá los de otros canales si hace falta.
const ALLOWED_HOSTS = [/(^|\.)mdstrm\.com$/i];
// Referers permitidos.
const ALLOWED_REFERERS = [/^https:\/\/(www\.)?mitelefe\.com\//i];

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': '*',
};

export default {
    async fetch(request) {
        if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
        if (request.method !== 'GET') return new Response('Solo GET', { status: 405, headers: CORS });

        const self = new URL(request.url);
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

        const headers = new Headers({ 'User-Agent': request.headers.get('User-Agent') || 'Mozilla/5.0' });
        if (referer) {
            headers.set('Referer', referer);
            headers.set('Origin', new URL(referer).origin);
        }
        const upstream = await fetch(t.toString(), { headers, redirect: 'follow' });
        const type = upstream.headers.get('content-type') || '';
        const out = new Headers(CORS);
        if (type) out.set('Content-Type', type);
        out.set('Cache-Control', 'no-store');

        // Playlist: las URIs relativas se pasan a absolutas contra la URL REAL (no la del proxy),
        // así las variantes y segmentos se piden directo al CDN.
        if (/mpegurl/i.test(type) || /\.m3u8$/i.test(t.pathname)) {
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
        return new Response(upstream.body, { status: upstream.status, headers: out });
    },
};
