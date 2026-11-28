// Altura de referencia del fondo (micrófono): se mide UNA sola vez por sesión y queda fija.
// Antes se recalculaba (y con Math.max solo podía crecer) cada vez que cambiaba el viewport: al volver de
// la pantalla completa de la TV la APK muestra de nuevo las barras del sistema y durante un rato el viewport
// mide de más; ese valor transitorio quedaba pegado y el micrófono cambiaba de tamaño.
// Ahora solo se mide en vertical, sin TV en pantalla completa, sin teclado y con el viewport quieto
// (10 frames iguales). Una vez fijada no se toca más, salvo que cambie el ANCHO (otro tamaño de pantalla).
(function () {
    const root = document.documentElement;
    let frozenH = 0, frozenW = 0, timer = 0, token = 0;
    const apply = (h) => root.style.setProperty('--full-h', h + 'px');
    const isPortrait = () => window.innerHeight > window.innerWidth;
    const inFs = () => !!(document.body && document.body.classList.contains('tv-fs'));
    const typing = () => {
        const a = document.activeElement;
        return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
    };
    const blocked = () => !isPortrait() || inFs() || typing();

    function measure() {
        if (frozenH && window.innerWidth === frozenW) return;   // referencia válida: no se toca
        if (blocked()) return;                                  // se reintenta con el próximo evento
        const my = ++token;
        let lh = -1, lw = -1, still = 0;
        const t0 = performance.now();
        const tick = () => {
            if (my !== token || blocked()) return;
            const h = window.innerHeight, w = window.innerWidth;
            still = (h === lh && w === lw) ? still + 1 : 0;
            lh = h; lw = w;
            if (still >= 10) { frozenH = h; frozenW = w; apply(h); return; }
            if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }
    function schedule() { clearTimeout(timer); timer = setTimeout(measure, 200); }

    apply(window.innerHeight);                // valor provisorio para no dejar el fondo sin tamaño al arrancar
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    window.addEventListener('tunerix:measure', schedule);   // lo manda tv-panel al terminar de girar: ya no re-mide, solo reintenta si faltaba
    document.addEventListener('focusout', schedule);
    window.addEventListener('load', schedule);
    schedule();
})();

(function () {
    if (typeof STATIONS === 'undefined' || typeof Catalog === 'undefined' || typeof createPlayer === 'undefined' || typeof renderGrid === 'undefined' || typeof RadioStorage === 'undefined' || typeof TvPanel === 'undefined') {
        document.getElementById('grid').innerHTML = '<p class="empty">Falta cargar algún archivo JS. Revisá que existan js/data/stations.js, storage.js, player.js, ui.js y main.js (versión nueva) y abrí la consola (F12).</p>';
        return;
    }
    const audio = document.getElementById('audio-player');
    const favorites = RadioStorage.loadFavorites();
    let view = 'all';
    let lastState = 'idle';
    let query = '';                       // texto de la lupa

    // País activo (solo afecta Todas/FM/AM): el último elegido, o Argentina
    let regions = Catalog.regions();
    let region = RadioStorage.loadRegion();
    if (!regions.includes(region)) region = regions.includes(DEFAULT_REGION) ? DEFAULT_REGION : regions[0];

    const tabsEl = document.getElementById('tabs');
    const regionBtn = document.getElementById('region-btn');
    const regionMenu = document.getElementById('region-menu');
    const langBtn = document.getElementById('lang-btn');
    const langMenu = document.getElementById('lang-menu');
    const searchToggle = document.getElementById('search-toggle');
    const searchInput = document.getElementById('search-input');
    const searchClose = document.getElementById('search-close');

    // Idioma de la interfaz: el último elegido, o español
    const savedLang = RadioStorage.loadLang();
    I18N.set(I18N.LANGS[savedLang] ? savedLang : 'es');

    // Panel de TV (js/tv-panel.js): <video> de HLS o iframe de YouTube. Muestra/oculta el panel, el spinner de carga,
    // la pantalla completa y mantiene la distancia fija con la barra del reproductor.
    const video = document.getElementById('video-player');
    function syncTvVideo(state, station) { TvPanel.sync(state, station); }
    // ✕ del panel: cancela la carga o la reproducción de inmediato (aunque todavía esté cargando)
    TvPanel.init({ onClose: () => { if (player.current && player.current.band === 'tv') player.stop(); } });

    const player = createPlayer(
        audio,
        (state, station) => { lastState = state; renderPlayer(state, station); syncTvVideo(state, station); },
        (track, station) => renderTrack(track, station),
        video
    );

    renderPlayer('idle', null);   // bar visible desde el arranque con "Tunerix - Sintonizate"

    // App Android: si el servicio nativo ya estaba sonando (se cerró la pantalla pero no la radio), la recupera
    if (player.restore) player.restore();

    // Búsqueda sin acentos ni mayúsculas
    const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    function currentList() {
        let list;
        if (view === 'fm' || view === 'am' || view === 'online' || view === 'tv') list = Catalog.byBand(view, region);
        else if (view === 'favorites') list = Catalog.active().filter(s => favorites.has(s.id));
        else list = Catalog.byRegion(region);
        if (!query) return list;
        const q = norm(query);
        return list.filter(s => norm(s.name + ' ' + s.freq + ' ' + (s.genre || '') + ' ' + I18N.genre(s.genre || '')).includes(q));
    }

    function draw(animate) {
        renderGrid(currentList(), {
            favorites,
            animate,
            activeId: player.current ? player.current.id : null,
            onSelect: s => {
                closeSearch();
                player.current && s.id === player.current.id ? player.toggle() : player.play(s);
            },
            onFavorite: s => {
                favorites.has(s.id) ? favorites.delete(s.id) : favorites.add(s.id);
                RadioStorage.saveFavorites(favorites);
                view === 'favorites' ? draw(false) : markFavorite(s.id, favorites.has(s.id));
            },
            emptyMessage: query ? I18N.t('empty.search', { q: query })
                : view === 'favorites' ? '' : I18N.t('empty.none'),
        });
        if (player.current) renderPlayer(lastState, player.current);
    }

    // ---------- MENÚS: país e idioma ----------
    const menus = [
        { btn: regionBtn, el: regionMenu, render: () => renderRegionMenu(regions, region, pickRegion) },
        { btn: langBtn, el: langMenu, render: () => renderLangMenu(I18N.lang, pickLang) },
    ];
    function placeMenu(m) {
        const r = m.btn.getBoundingClientRect();
        const w = m.el.offsetWidth;
        const vw = document.documentElement.clientWidth;
        m.el.style.top = (r.bottom + 8) + 'px';
        m.el.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
    }
    function closeMenus() {
        for (const m of menus) {
            m.el.classList.add('hidden');
            m.btn.setAttribute('aria-expanded', 'false');
        }
    }
    function toggleMenu(m) {
        const wasOpen = !m.el.classList.contains('hidden');
        closeMenus();
        if (wasOpen) return;
        m.render();
        m.el.classList.remove('hidden');
        m.btn.setAttribute('aria-expanded', 'true');
        placeMenu(m);
    }
    for (const m of menus) {
        m.btn.addEventListener('click', e => { e.stopPropagation(); toggleMenu(m); });
    }
    document.addEventListener('click', e => {
        if (!menus.some(m => m.el.contains(e.target))) closeMenus();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
    window.addEventListener('resize', () => menus.forEach(m => { if (!m.el.classList.contains('hidden')) placeMenu(m); }));

    // ---------- PAÍS ----------
    function pickRegion(code) {
        closeMenus();
        if (code === region) return;
        region = code;
        RadioStorage.saveRegion(code);
        renderRegionButton(code);
        if (view === 'online' || view === 'favorites') {   // estas pestañas no dependen del país (la TV sí)
            view = 'all';
            document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === 'all'));
            markHeaderBtns();
        }
        draw(true);
    }
    renderRegionButton(region);

    // ---------- BARRA DE TABS RESPONSIVE ----------
    function fitTabs() {
        if (tabsEl.classList.contains('searching')) return;
        const overflows = () => tabsEl.scrollWidth > tabsEl.clientWidth + 1;
        tabsEl.classList.add('measuring');
        tabsEl.classList.remove('compact', 'tight');
        if (overflows()) {
            tabsEl.classList.add('compact');
            if (overflows()) tabsEl.classList.add('tight');
        }
        tabsEl.offsetWidth;
        requestAnimationFrame(() => tabsEl.classList.remove('measuring'));
    }
    window.addEventListener('resize', fitTabs);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTabs);

    // ---------- IDIOMA ----------
    function pickLang(code) {
        closeMenus();
        if (code === I18N.lang) return;
        RadioStorage.saveLang(code);
        I18N.set(code);
    }
    I18N.onChange(() => {
        renderRegionButton(region);
        draw(false);
        renderPlayer(lastState, player.current || null);
        fitTabs();
        requestAnimationFrame(() => { fitTabs(); setTimeout(fitTabs, 150); });
    });

    // ---------- LUPA ----------
    function openSearch() {
        closeMenus();
        tabsEl.classList.add('searching');
        searchToggle.setAttribute('aria-expanded', 'true');
        query = '';
        searchInput.value = '';
        searchInput.focus();
    }

    function closeSearch() {
        if (!tabsEl.classList.contains('searching')) return;
        tabsEl.classList.remove('searching');
        fitTabs();
        searchToggle.setAttribute('aria-expanded', 'false');
        searchInput.value = '';
        clearTimeout(searchTimer);
        if (query) { query = ''; draw(false); }
    }

    let searchTimer = 0;
    searchToggle.addEventListener('click', () => tabsEl.classList.contains('searching') ? closeSearch() : openSearch());
    searchClose.addEventListener('click', closeSearch);
    searchInput.addEventListener('input', () => {
        clearTimeout(searchTimer);
        query = searchInput.value.trim();
        searchTimer = setTimeout(() => draw(false), 100);
    });
    searchInput.addEventListener('keydown', e => { if (e.key === 'Escape') closeSearch(); });

    // ---------- TABS / PLAYER ----------
    const tvBtn = document.getElementById('tv-btn');
    const radioBtn = document.getElementById('radio-btn');
    function markHeaderBtns() {
        if (tvBtn) tvBtn.classList.toggle('active', view === 'tv');
        if (radioBtn) radioBtn.classList.toggle('active', ['all', 'fm', 'am', 'online'].includes(view));
    }
    function goTo(nextView, tabEl) {
        view = nextView;
        document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tabEl || t.dataset.view === nextView));
        markHeaderBtns();
        draw(true);
    }
    tabsEl.addEventListener('click', e => {
        const tab = e.target.closest('.tab'); if (!tab) return;
        if (view === tab.dataset.view) return;
        goTo(tab.dataset.view, tab);
    });
    if (tvBtn) tvBtn.addEventListener('click', () => {
        closeSearch();
        if (view === 'tv') return;
        goTo('tv', null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    if (radioBtn) radioBtn.addEventListener('click', () => {
        closeSearch();
        if (view === 'all') return;
        goTo('all', tabsEl.querySelector('.tab[data-view="all"]'));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    markHeaderBtns();
    document.getElementById('play-pause-btn').addEventListener('click', () => player.toggle());
    document.getElementById('volume').addEventListener('input', e => player.setVolume(e.target.value));

    // ---------- LISTA DE RADIOS EN LA NUBE ----------
    function applyStations() {
        regions = Catalog.regions();
        if (!regions.includes(region)) region = regions.includes(DEFAULT_REGION) ? DEFAULT_REGION : regions[0];
        renderRegionButton(region);
        draw(false);
    }
    if (window.RemoteStations) {
        RemoteStations.refresh(applyStations);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') RemoteStations.refresh(applyStations, { minMinutes: 10 });
        });
    }

    fitTabs();
    draw(true);
})();