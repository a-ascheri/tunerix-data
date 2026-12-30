// SPLASH de arranque para Tizen TV (mismo estilo que la app Android).
// 1) Apenas se parsea el HTML se muestra el fondo negro + micrófono + "Tunerix".
// 2) Recién cuando el splash ya está pintado (load) se cargan los scripts de la
//    app, para que el círculo nativo "cargando" de la TV dure lo mínimo posible.
// 3) tv-app.js avisa con TunerixTVSplash.ready() cuando la pantalla ya está
//    completa; ahí se espera el mínimo visible y se desvanece el splash.
(function () {
    'use strict';

    var MIN_VISIBLE_MS = 2000;        // mínimo visible desde que arranca el splash
    var EXTRA_AFTER_READY_MS = 350;   // respiro extra con la app ya armada
    var HARD_CAP_MS = 7000;           // tope de seguridad si algo no avisa ready
    var FADE_MS = 450;                // sincronizado con la transición de CSS
    var BLACK_MS = 250;               // arranque en negro puro antes de mostrar la marca

    var el = document.getElementById('app-splash');
    var mic = el ? el.querySelector('.splash-brand-mic') : null;
    var text = el ? el.querySelector('.splash-brand-text') : null;
    var startedAt = Date.now();
    var appReady = false, hidden = false, loadingScripts = false;

    // Mismo orden de dependencias que tenía index.html (el motor se comparte con Android).
    var APP_SCRIPTS = [
        'js/data/stations.js',
        'js/config.js',
        'js/data/catalog.js',
        'js/remote-stations.js',
        'js/storage.js',
        'js/i18n.js',
        'js/vendor/hls.min.js',
        'js/nowplaying.js',
        'js/player.js',
        'js/tv-app.js'
    ];

    function showBrand() {
        if (mic) mic.classList.add('mic-in');
        if (text) text.classList.add('text-in');
    }

    function reveal() {
        if (hidden || !el) return;
        hidden = true;
        el.classList.add('splash-hide');
        document.documentElement.classList.remove('splash-open');
        setTimeout(function () {
            if (el && el.parentNode) el.parentNode.removeChild(el);
            el = null; mic = null; text = null;
        }, FADE_MS + 60);
    }

    function loadAppScripts() {
        if (loadingScripts) return;
        loadingScripts = true;
        for (var i = 0; i < APP_SCRIPTS.length; i++) {
            var s = document.createElement('script');
            s.src = APP_SCRIPTS[i];
            s.async = false;   // descarga en paralelo pero ejecuta en este orden
            document.body.appendChild(s);
        }
    }

    function onLoad() {
        loadAppScripts();
        setTimeout(reveal, HARD_CAP_MS);
    }

    // Lo llama tv-app.js cuando ya armó todos los componentes de la pantalla.
    window.TunerixTVSplash = {
        ready: function () {
            if (appReady || hidden || !el) return;
            appReady = true;
            var elapsed = Date.now() - startedAt;
            var wait = Math.max(0, MIN_VISIBLE_MS - elapsed) + EXTRA_AFTER_READY_MS;
            setTimeout(function () {
                var done = false;
                function go() {
                    if (done) return;
                    done = true;
                    reveal();
                }
                // Dos frames para que la app pinte completa antes de desvanecer; si rAF
                // está pausado (TV en segundo plano o headless), un tope evita que el
                // splash quede trabado hasta el HARD_CAP.
                if (window.requestAnimationFrame) {
                    requestAnimationFrame(function () { requestAnimationFrame(go); });
                    setTimeout(go, 120);
                } else {
                    go();
                }
            }, wait);
        }
    };

    if (BLACK_MS > 0) setTimeout(showBrand, BLACK_MS);
    else showBrand();

    if (document.readyState === 'complete') onLoad();
    else window.addEventListener('load', onLoad);
})();
