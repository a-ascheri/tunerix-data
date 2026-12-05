// ============================================================
// Configuración propia de la versión Samsung Tizen TV.
// Se carga DESPUÉS de js/config.js y le agrega campos a window.TUNERIX.
// ============================================================
(function () {
    var T = window.TUNERIX = window.TUNERIX || {};

    // Página que aloja el reproductor de YouTube (docs/tv/yt.html publicada con GitHub Pages).
    // Por qué hace falta: la app de Tizen corre en file:// y YouTube rechaza los embeds sin
    // Referer (error 153). Desde una página https el embed funciona y le habla a la app por postMessage.
    // Vacío = se usa la API de YouTube directa (en Tizen falla con 153).
    // Se publica con GitHub Pages de este repo (Settings → Pages → main, carpeta /docs).
    // El ?v= fuerza a la TV a bajar la versión nueva y no usar una copia vieja en caché.
    // (La página igual lee el videoId del #v=..., así que el orden ?v=...#v=... funciona.)
    T.ytHostUrl = 'https://a-ascheri.github.io/tunerix-data/tv/yt.html?v=20261210';

    // Solo para pruebas locales: ?yt=http://127.0.0.1:8090/yt.html
    // En la TV (file://) no hay query string, así que sigue usando la página publicada.
    try {
        var ytq = /[?&]yt=([^&]+)/.exec(location.search);
        if (ytq) T.ytHostUrl = decodeURIComponent(ytq[1]);
    } catch (e) {}

    // Proxy que agrega el Referer que exigen algunos canales (Telefe / Mediastream).
    // La TV descarta el header Referer de los pedidos, así que sin esto Telefe responde 403.
    // Código listo para Cloudflare Workers en docs/tv/referer-proxy-worker.js.
    // Formato: URL base; la app pide  <refererProxy>?url=<destino>&referer=<referer>
    // Vacío = desactivado (Telefe queda como "no disponible").
    T.refererProxy = 'https://tunerix-referer.tunerix-tv.workers.dev/';
    // Hosts que se piden por el proxy (el resto sale directo). Deben coincidir con ALLOWED_HOSTS del Worker.
    T.refererProxyHosts = ['mdstrm.com', 'lambda-url.us-east-1.on.aws'];

    // Solo para pruebas locales: ?proxy=http://127.0.0.1:8092/
    try {
        var pq = /[?&]proxy=([^&]+)/.exec(location.search);
        if (pq) T.refererProxy = decodeURIComponent(pq[1]);
    } catch (e) {}
})();
