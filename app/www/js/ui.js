// Todo lo que toca el DOM vive acá.
const STATUS = { loading: 'st.loading', playing: 'st.playing', paused: 'st.paused', error: 'st.error', idle: 'st.idle' };   // claves de i18n.js


// Logo de cada emisora: img/stations/<id>.<ext>. Prueba varias extensiones
// y, si no hay ninguna, muestra el emoji de respaldo.
const LOGO_EXTS = ['png', 'svg', 'webp', 'jpg', 'jpeg'];
function setLogo(el, s) {
    const candidates = s.logo ? [s.logo] : LOGO_EXTS.map(e => `img/stations/${s.id}.${e}`);
    let i = 0;
    const img = new Image();
    img.alt = s.name;
    img.draggable = false;
    img.decoding = 'async';   // decodifica el PNG fuera del hilo principal
    img.onerror = () => {
        i++;
        if (i < candidates.length) img.src = candidates[i];
        else { img.remove(); el.textContent = s.icon; }
    };
    img.src = candidates[0];
    el.appendChild(img);
}

const $ = id => document.getElementById(id);
const grid = $('grid'), bar = $('player-bar');

// Bandera de un país: img/flags/<nombre>.<ext> (argentina.png, estados-unidos.png) o <código>.<ext> (ar.png).
// Si no hay imagen, muestra el código (AR, UY…)
const FLAG_EXTS = ['png', 'svg', 'webp', 'jpg', 'jpeg'];
function flagCandidates(code) {
    const name = ((window.REGIONS && REGIONS[code]) || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const bases = [...new Set([name.replace(/\s+/g, '-'), name.replace(/\s+/g, ''), code].filter(Boolean))];
    return bases.flatMap(b => FLAG_EXTS.map(e => `img/flags/${b}.${e}`));
}
function setFlag(el, code) {
    el.textContent = '';
    const candidates = flagCandidates(code);
    let i = 0;
    const img = new Image();
    img.alt = (window.REGIONS && REGIONS[code]) || code;
    img.draggable = false;
    img.onerror = () => {
        i++;
        if (i < candidates.length) img.src = candidates[i];
        else { img.remove(); el.textContent = code.toUpperCase(); }
    };
    img.src = candidates[0];
    el.appendChild(img);
}

// Botón "País" + bandera del país activo
window.renderRegionButton = function (code) {
    setFlag($('region-flag'), code);
    $('region-btn').title = I18N.t('region') + ': ' + I18N.regionName(code);
};

// Lista de países (fuera del nav, posicionada bajo el botón)
window.renderRegionMenu = function (codes, current, onPick) {
    const menu = $('region-menu');
    menu.innerHTML = '';
    for (const code of codes) {
        const b = document.createElement('button');
        b.className = 'region-item' + (code === current ? ' selected' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', code === current);
        b.innerHTML = '<span class="flag"></span><span class="region-name"></span>';
        b.querySelector('.region-name').textContent = I18N.regionName(code);
        setFlag(b.querySelector('.flag'), code);
        b.addEventListener('click', () => onPick(code));
        menu.appendChild(b);
    }
};

// Lista de idiomas: cada uno con su nombre propio (English, Deutsch, 中文…) y su código
window.renderLangMenu = function (current, onPick) {
    const menu = $('lang-menu');
    menu.innerHTML = '';
    for (const [code, name] of Object.entries(I18N.LANGS)) {
        const b = document.createElement('button');
        b.className = 'region-item' + (code === current ? ' selected' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', code === current);
        b.innerHTML = '<span class="flag"></span><span class="region-name"></span>';
        b.querySelector('.flag').textContent = code.toUpperCase();
        b.querySelector('.region-name').textContent = name;
        b.addEventListener('click', () => onPick(code));
        menu.appendChild(b);
    }
};

window.renderGrid = function (stations, { favorites, activeId, animate, onSelect, onFavorite, emptyMessage }) {
    grid.classList.toggle('animate-in', !!animate);   // motion.css: stagger solo cuando la lista se arma de cero
    grid.innerHTML = '';
    if (!stations.length) {
        // Estado vacío: mensaje según contexto (favoritas de una, sin resultados de búsqueda)
        const p = document.createElement('p');
        p.className = 'empty';
        p.textContent = emptyMessage || I18N.t('empty.fav');
        grid.appendChild(p);
        return;
    }
    for (const [i, s] of stations.entries()) {
        const card = document.createElement('article');
        card.className = 'radio-card' + (s.id === activeId ? ' active' : '');
        card.dataset.id = s.id;
        card.style.setProperty('--accent', s.accent);
        card.style.setProperty('--i', i);   // usado por motion.css para el stagger
        const fav = favorites.has(s.id);
        card.innerHTML = `
            <button class="card-main" aria-label="${I18N.t('play', { name: s.name })}">
                <span class="freq">${s.band === 'tv' ? 'TV' : s.freq}</span>
                <span class="icon"></span>
                <span class="name">${s.name}</span>
                <span class="genre">${I18N.genre(s.genre)}</span>
                <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            </button>
            <button class="fav-btn${fav ? ' on' : ''}" aria-label="${I18N.t('fav')}" aria-pressed="${fav}">${fav ? '★' : '☆'}</button>`;
        setLogo(card.querySelector('.icon'), s);
        card.querySelector('.card-main').addEventListener('click', () => onSelect(s));
        card.querySelector('.fav-btn').addEventListener('click', () => onFavorite(s));
        grid.appendChild(card);
    }
};

// Cambia solo la estrella de una card (evita redibujar toda la grilla)
window.markFavorite = function (id, on) {
    const b = grid.querySelector(`.radio-card[data-id="${id}"] .fav-btn`);
    if (!b) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    b.textContent = on ? '★' : '☆';
};

window.renderPlayer = function (state, station) {
    document.body.dataset.state = state;
    document.body.dataset.player = station ? 'active' : 'idle';   // player.css: modo completo vs mensaje "Selecciona una radio"
    if (!station) {
        $('current-station').textContent = I18N.t('idle.title');
        return;
    }
    bar.classList.remove('hidden');
    $('status-label').textContent = I18N.t(STATUS[state]);
    $('current-station').textContent = `${station.name} · ${station.freq}`;
    bar.style.setProperty('--accent', station.accent);
    grid.querySelectorAll('.radio-card').forEach(c => {
        const isCurrent = c.dataset.id === station.id;
        c.classList.toggle('active', isCurrent);
        c.classList.toggle('is-playing', isCurrent && state === 'playing');
        c.classList.toggle('is-loading', isCurrent && state === 'loading');
    });
};

// Tema / autor que suena ahora en la radio (null = limpiar)
// Tema / autor que suena ahora en la radio (null = limpiar).
// Si la radio además tiene programa en la grilla (track.program), se alternan con un fundido.
let trackSwapTimer = 0, trackFadeTimer = 0;
window.renderTrack = function (track, station) {
    const el = $('track-info');
    if (!el) return;
    clearInterval(trackSwapTimer);
    clearTimeout(trackFadeTimer);
    el.classList.remove('fading');
    const fmt = t => (t && t.title ? (t.artist ? t.artist + ' – ' : '') + t.title : '');
    const song = fmt(track), prog = fmt(track && track.program);
    el.textContent = song || prog;
    if (!song || !prog || song === prog) return;
    let showSong = true;
    trackSwapTimer = setInterval(() => {
        el.classList.add('fading');                           // desaparece…
        trackFadeTimer = setTimeout(() => {
            showSong = !showSong;
            el.textContent = showSong ? song : prog;          // …y aparece el otro texto
            el.classList.remove('fading');
        }, 400);
    }, 5000);
};
