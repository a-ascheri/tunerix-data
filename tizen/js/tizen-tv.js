/* ============================================================
   Tunerix · adaptación para Samsung Tizen TV
   ------------------------------------------------------------
   La app original está pensada para mouse/touch. Este script
   agrega navegación espacial con el control remoto (flechas +
   Enter + Return) y atajos de reproducción, sin tocar el código
   de www/: se inyecta solamente en la copia que empaqueta
   tizen/build.ps1.
   ============================================================ */
(function () {
    'use strict';

    // ---------- Códigos de tecla del control Samsung ----------
    var KEY = {
        LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40,
        ENTER: 13,
        BACK: 10009,          // Return / Atrás en Tizen
        PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252
    };

    // ---------- Registro de teclas multimedia (Tizen) ----------
    function registerTvKeys() {
        try {
            if (!window.tizen || !tizen.tvinputdevice) return;
            var keys = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
                        'MediaFastForward', 'MediaRewind', 'MediaTrackPrevious',
                        'MediaTrackNext', 'Info'];
            keys.forEach(function (k) {
                try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* no soportada */ }
            });
        } catch (e) { /* fuera de Tizen */ }
    }

    // ---------- Anillo de foco visible ----------
    var style = document.createElement('style');
    style.textContent = [
        '.tv-focus {',
        '  outline: 3px solid #2dd4bf !important;',
        '  outline-offset: 3px !important;',
        '  box-shadow: 0 0 0 7px rgba(45,212,191,.16), 0 0 26px rgba(45,212,191,.40) !important;',
        '}',
        '.radio-card.tv-focus { transform: translateY(-2px) scale(1.015); }',
        'button:focus, input:focus, a:focus { outline: none; }',
        '.tv-focus::-webkit-slider-thumb { box-shadow: 0 0 0 5px rgba(45,212,191,.35); }'
    ].join('\n');
    document.head.appendChild(style);

    var FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    var current = null;
    var lastMove = 0;

    function isVisible(el) {
        if (!el || el.disabled) return false;
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        var r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        var p = el;
        while (p && p !== document.body) {
            if (p.classList && p.classList.contains('hidden')) return false;
            p = p.parentElement;
        }
        return true;
    }

    function panelOpen() {
        var w = document.getElementById('tv-video-wrap');
        return !!(w && !w.classList.contains('hidden'));
    }

    function scopeElements() {
        if (panelOpen()) {
            return ['tv-fs-btn', 'tv-video-close']
                .map(function (id) { return document.getElementById(id); })
                .filter(isVisible);
        }
        return Array.prototype.slice.call(document.querySelectorAll(FOCUSABLE)).filter(isVisible);
    }

    function firstFocusable() {
        var active = document.querySelector('.radio-card.active .card-main');
        if (isVisible(active)) return active;
        var first = document.querySelector('#grid .radio-card .card-main');
        if (isVisible(first)) return first;
        var list = scopeElements();
        return list.length ? list[0] : null;
    }

    function setFocus(el, scroll) {
        if (!el) return;
        if (current && current !== el) current.classList.remove('tv-focus');
        current = el;
        el.classList.add('tv-focus');
        try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
        if (scroll !== false) {
            try { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } catch (e) {}
        }
    }

    function move(dir) {
        var list = scopeElements();
        if (!list.length) return;
        if (!current || list.indexOf(current) === -1) { setFocus(list[0]); return; }

        var cr = current.getBoundingClientRect();
        var cx = cr.left + cr.width / 2;
        var cy = cr.top + cr.height / 2;
        var best = null, bestScore = Infinity;

        for (var i = 0; i < list.length; i++) {
            var el = list[i];
            if (el === current) continue;
            var r = el.getBoundingClientRect();
            var x = r.left + r.width / 2;
            var y = r.top + r.height / 2;
            var dx = x - cx, dy = y - cy;
            var main, cross;

            if (dir === 'left') { if (dx > -1) continue; main = -dx; cross = Math.abs(dy); }
            else if (dir === 'right') { if (dx < 1) continue; main = dx; cross = Math.abs(dy); }
            else if (dir === 'up') { if (dy > -1) continue; main = -dy; cross = Math.abs(dx); }
            else { if (dy < 1) continue; main = dy; cross = Math.abs(dx); }

            // Cuanto más alineado (cross chico) y más cerca (main chico), mejor.
            var score = main + cross * 2.2;
            if (score < bestScore) { bestScore = score; best = el; }
        }

        if (best) setFocus(best);
    }

    // ---------- Atrás / Return ----------
    function closeMenus() {
        ['region-menu', 'lang-menu'].forEach(function (id) {
            var m = document.getElementById(id);
            if (m && !m.classList.contains('hidden')) {
                m.classList.add('hidden');
                var btn = document.getElementById(id === 'region-menu' ? 'region-btn' : 'lang-btn');
                if (btn) btn.setAttribute('aria-expanded', 'false');
            }
        });
    }

    function anyMenuOpen() {
        return ['region-menu', 'lang-menu'].some(function (id) {
            var m = document.getElementById(id);
            return m && !m.classList.contains('hidden');
        });
    }

    function goBack() {
        if (panelOpen()) {
            var close = document.getElementById('tv-video-close');
            if (close) close.click();
            return true;
        }
        var tabs = document.getElementById('tabs');
        if (tabs && tabs.classList.contains('searching')) {
            var sc = document.getElementById('search-close');
            if (sc) sc.click();
            return true;
        }
        if (anyMenuOpen()) { closeMenus(); return true; }
        return false;
    }

    function exitApp() {
        try {
            if (window.tizen && tizen.application) {
                tizen.application.getCurrentApplication().exit();
                return;
            }
        } catch (e) {}
        try { window.close(); } catch (e) {}
    }

    // ---------- Teclas ----------
    function isTextInput(el) {
        if (!el || !el.tagName) return false;
        var t = (el.getAttribute('type') || '').toLowerCase();
        return el.tagName === 'TEXTAREA' ||
            (el.tagName === 'INPUT' && ['text', 'search', 'email', 'password', 'number', 'tel', 'url', ''].indexOf(t) !== -1);
    }

    function isRange(el) {
        return !!(el && el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'range');
    }

    function bumpRange(el, delta) {
        var min = parseFloat(el.min || '0');
        var max = parseFloat(el.max || '1');
        var step = parseFloat(el.step || '0.05');
        var v = Math.min(max, Math.max(min, (parseFloat(el.value) || 0) + delta * step));
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function onKeyDown(e) {
        var code = e.keyCode || e.which;
        var key = e.key || '';
        var el = document.activeElement;

        // Atrás / Return
        if (code === KEY.BACK || key === 'Back' || key === 'BrowserBack' || code === 461) {
            e.preventDefault();
            e.stopPropagation();
            if (!goBack()) exitApp();
            return;
        }

        // Play / Pausa desde el control
        if (code === KEY.PLAY_PAUSE || code === KEY.PLAY || code === KEY.PAUSE ||
            key === 'MediaPlayPause' || key === 'MediaPlay' || key === 'MediaPause') {
            var pp = document.getElementById('play-pause-btn');
            if (pp) { e.preventDefault(); pp.click(); }
            return;
        }

        // Enter: activar el elemento enfocado (los botones ya son <button>)
        if (code === KEY.ENTER || key === 'Enter') {
            if (isTextInput(el)) return;   // que el teclado virtual haga lo suyo
            if (current) {
                e.preventDefault();
                current.click();
            }
            return;
        }

        var dir = null;
        if (code === KEY.LEFT || key === 'ArrowLeft') dir = 'left';
        else if (code === KEY.RIGHT || key === 'ArrowRight') dir = 'right';
        else if (code === KEY.UP || key === 'ArrowUp') dir = 'up';
        else if (code === KEY.DOWN || key === 'ArrowDown') dir = 'down';
        if (!dir) return;

        // En un campo de texto las flechas mueven el cursor.
        if (isTextInput(el)) return;

        // En el volumen, izquierda/derecha ajustan el valor.
        if (isRange(el) && (dir === 'left' || dir === 'right')) {
            e.preventDefault();
            bumpRange(el, dir === 'right' ? 1 : -1);
            return;
        }

        e.preventDefault();
        var now = Date.now();
        if (now - lastMove < 70) return;   // evita saltos por repetición
        lastMove = now;
        move(dir);
    }

    // ---------- Observadores ----------
    function watchPanel() {
        var wrap = document.getElementById('tv-video-wrap');
        if (!wrap) return;
        new MutationObserver(function () {
            if (panelOpen()) {
                var close = document.getElementById('tv-video-close');
                if (close) setFocus(close, false);
            } else {
                var f = firstFocusable();
                if (f) setFocus(f, false);
            }
        }).observe(wrap, { attributes: true, attributeFilter: ['class'] });
    }

    function watchGrid() {
        var grid = document.getElementById('grid');
        if (!grid) return;
        new MutationObserver(function () {
            if (panelOpen()) return;
            if (!current || !isVisible(current)) {
                var f = firstFocusable();
                if (f) setFocus(f, false);
            }
        }).observe(grid, { childList: true });
    }

    function start() {
        registerTvKeys();
        document.addEventListener('keydown', onKeyDown, true);
        watchPanel();
        watchGrid();
        setTimeout(function () {
            if (!current) {
                var f = firstFocusable();
                if (f) setFocus(f, false);
            }
        }, 900);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
