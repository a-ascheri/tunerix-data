// SPLASH: secuencia de arranque.
// 1. Pantalla negra sin nada (BLACK_MS)
// 2. Aparece el micrófono + "Tunerix" debajo (fade in)
// 3. Se mantiene visible hasta que la app esté lista y se cumpla el mínimo
// 4. Desvanecido hacia la app principal
(function () {
    const MIN_VISIBLE_MS = 2600;      // mínimo total visible desde el arranque
    const EXTRA_AFTER_LOAD_MS = 1000; // segundo extra después del 'load' completo
    const HARD_CAP_MS = 8000;         // tope de seguridad
    const FADE_MS = 700;              // duración del desvanecido (sincronizado con CSS)
    const BLACK_MS = 600;             // cuánto se queda la pantalla negra sin nada

    const el = document.getElementById('app-splash');
    if (!el) return;

    const mic = el.querySelector('.splash-brand-mic');
    const text = el.querySelector('.splash-brand-text');

    let hidden = false;
    const hide = function () {
        if (hidden) return;
        hidden = true;
        el.classList.add('splash-hide');
        // La app vuelve a permitir scroll mientras el splash se desvanece
        document.documentElement.classList.remove('splash-open');
        // Al terminar el desvanecido el elemento se quita del DOM
        setTimeout(() => el.remove(), FADE_MS + 60);
    };

    // 'load' + 1 segundo extra, o el mínimo garantizado desde el arranque
    const whenReady = Promise.all([
        new Promise(function (resolve) {
            if (document.readyState === 'complete') { setTimeout(resolve, EXTRA_AFTER_LOAD_MS); return; }
            window.addEventListener('load', function () { setTimeout(resolve, EXTRA_AFTER_LOAD_MS); }, { once: true });
        }),
        new Promise(function (resolve) { setTimeout(resolve, MIN_VISIBLE_MS); })
    ]);

    // Fase 1: pantalla negra sin nada durante BLACK_MS
    setTimeout(function () {
        // Fase 2: aparece micrófono + texto "Tunerix"
        if (mic) mic.classList.add('mic-in');
        if (text) text.classList.add('text-in');
    }, BLACK_MS);

    // Fase 3: desvanecer cuando la app esté lista y se haya cumplido el mínimo
    whenReady.then(hide);

    // Tope de seguridad: si algo traba el 'load', se va igual
    setTimeout(hide, HARD_CAP_MS);
})();
