// ============================================================
// Tunerix · interfaz para Samsung Tizen TV
//
// Navegación 100 % con el control remoto, estilo apps de streaming:
//   - Menú lateral (Buscar, Inicio, TV en vivo, FM, AM, Online, Favoritas, País)
//   - "Spotlight" arriba con la emisora enfocada y sus acciones
//   - Filas horizontales de tarjetas
//   - TV a pantalla completa con OSD; arriba/abajo (u OK) abren el menú del
//     reproductor con controles y la lista de canales del país.
//   - Pantalla "Sonando ahora" para radios + mini reproductor al seguir navegando
//
// Usa el MISMO motor que la APK (js/player.js, tv-resolvers, youtube-player, nowplaying)
// y los mismos datos (stations.json / lives.json desde GitHub).
// Escrito en ES2017 para el Chromium 63 de Tizen 5.0 (sin ?. ni ??, ni flatMap).
// ============================================================
(function () {
    'use strict';

    // ---------------------------------------------------------------- utilidades
    var $ = function (id) { return document.getElementById(id); };
    var CFG = window.TUNERIX || {};
    var KEY = {
        LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
        BACK: 10009, ESC: 27, BACKSPACE: 8,
        PLAYPAUSE: 10252, PLAY: 415, PAUSE: 19, STOP: 413,
        CH_UP: 427, CH_DOWN: 428, FF: 417, RW: 412,
        INFO: 457,
    };
    ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'ChannelUp', 'ChannelDown', 'MediaFastForward', 'MediaRewind', 'Info']
        .forEach(function (k) { try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* fuera de la TV */ } });

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function hexToRgb(hex) {
        var h = String(hex || '#bb5cff').replace('#', '');
        if (h.length === 3) h = h.replace(/(.)/g, '$1$1');
        var n = parseInt(h.slice(0, 6), 16);
        if (isNaN(n)) n = 0xbb5cff;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgba(hex, a) { var c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
    function regionName(code) { return (window.REGIONS && REGIONS[code]) || String(code || '').toUpperCase(); }
    function bandLabel(s) {
        return s.band === 'tv' ? 'TV en vivo' : s.band === 'fm' ? 'Radio FM' : s.band === 'am' ? 'Radio AM' : 'Radio online';
    }
    function isTv(s) { return !!s && s.band === 'tv'; }

    var toastT = 0;
    function toast(msg, ms) {
        var t = $('toast');
        t.textContent = msg;
        t.classList.remove('hidden');
        clearTimeout(toastT);
        toastT = setTimeout(function () { t.classList.add('hidden'); }, ms || 2500);
    }

    // ---------------------------------------------------------------- logos y banderas
    var artCache = {};   // id → url que cargó | '' si no hay imagen
    function logoUrl(s, cb) {
        if (artCache[s.id] !== undefined) { cb(artCache[s.id]); return; }
        var list = s.logo ? [s.logo] : ['png', 'svg', 'webp', 'jpg'].map(function (e) { return 'img/stations/' + s.id + '.' + e; });
        var i = 0;
        var img = new Image();
        img.onload = function () { artCache[s.id] = list[i]; cb(list[i]); };
        img.onerror = function () {
            i++;
            if (i < list.length) img.src = list[i];
            else { artCache[s.id] = ''; cb(''); }
        };
        img.src = list[0];
    }
    function paintLogo(el, s, emojiEl) {
        logoUrl(s, function (url) {
            if (url) el.style.backgroundImage = 'url("' + url + '")';
            else if (emojiEl) emojiEl.textContent = s.icon || '📻';
            else el.textContent = s.icon || '📻';
        });
    }
    function flagImg(code) {
        var name = norm(regionName(code)).replace(/\s+/g, '-');
        var img = new Image();
        img.alt = '';
        var tries = ['img/flags/' + name + '.png', 'img/flags/' + code + '.png'];
        var i = 0;
        img.onerror = function () { i++; if (i < tries.length) img.src = tries[i]; else img.style.visibility = 'hidden'; };
        img.src = tries[0];
        return img;
    }

    // ---------------------------------------------------------------- estado
    var favorites = RadioStorage.loadFavorites();
    var RECENT_KEY = 'tunerix.tv.recents';
    var recents = [];
    try { recents = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') || []; } catch (e) { recents = []; }

    var regions = Catalog.regions();
    var region = RadioStorage.loadRegion();
    if (regions.indexOf(region) < 0) region = regions.indexOf(DEFAULT_REGION) >= 0 ? DEFAULT_REGION : regions[0];

    var section = 'home';
    var zone = 'spot';            // side | spot | rows | search | np | tv | zap | modal
    var prevZone = 'rows';        // a dónde volver al salir del menú lateral
    var rows = [];                // [{ title, sub, items, square, col, el, track, cards }]
    var rowIdx = 0;
    var spotIdx = 0;
    var spotStation = null;
    var sideIdx = 1;

    // ---------------------------------------------------------------- reproductor
    var playerState = 'idle';
    var lastTrack = null;
    var tvList = [];              // canales para el zapping
    var npList = [];              // radios para ▲▼ en "Sonando ahora"
    var tvLoadT = 0;

    // Menú del reproductor de TV (controles + canales del país)
    var ytCtlIdx = 0, ytCtlActs = [], ytCtlBtns = [], ytCtlSig = '';
    var tvMenuRow = 0;            // 0 = controles, 1 = canales
    var tvChIdx = 0, tvChCards = [];
    var ytAd = false, ytAdDismissed = false, ytAuto = false;
    // Modo "iframe": el control remoto pasa a manejar el reproductor nativo de YouTube.
    var ytFrameT = 0, ytFrameSawAd = false, ytFocusOk = false, ytFocusT = 0, ytFocusBackT = 0;

    var player = createPlayer($('audio-player'), onState, onTrack, $('video-player'));
    var current = function () { return player.current; };

    // ---------------------------------------------------------------- menú lateral
    var ICONS = {
        search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
        home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
        tv: '<rect x="2.5" y="5" width="19" height="13.5" rx="2.5"/><path d="M8 2.5 12 5.6 16 2.5"/>',
        fm: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
        am: '<path d="M4 18 12 4l8 14M7 13h10"/><circle cx="12" cy="20" r="1"/>',
        online: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
        fav: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
        region: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    };
    var SIDE = [
        { id: 'search', label: 'Buscar' },
        { id: 'home', label: 'Inicio' },
        { id: 'tv', label: 'TV en vivo' },
        { id: 'fm', label: 'Radios FM' },
        { id: 'am', label: 'Radios AM' },
        { id: 'online', label: 'Radios online' },
        { id: 'fav', label: 'Mis favoritas' },
        { id: 'region', label: 'País' },
    ];
    function renderSide() {
        var ul = $('side-list');
        ul.innerHTML = '';
        SIDE.forEach(function (it, i) {
            var li = document.createElement('li');
            li.className = 'side-item' + (it.id === section ? ' current' : '');
            li.innerHTML = '<svg viewBox="0 0 24 24">' + ICONS[it.id] + '</svg><span>' + esc(it.label) + '</span>';
            it.el = li;
            ul.appendChild(li);
        });
        var reg = $('side-region');
        reg.innerHTML = '';
        reg.appendChild(flagImg(region));
        var sp = document.createElement('span');
        sp.textContent = regionName(region);
        reg.appendChild(sp);
    }

    // ---------------------------------------------------------------- filas
    function byGenre(list) {
        var map = {}, order = [];
        list.forEach(function (s) {
            var g = s.genre || 'Otros';
            if (!map[g]) { map[g] = []; order.push(g); }
            map[g].push(s);
        });
        return order.map(function (g) { return { genre: g, items: map[g] }; });
    }
    function activeById(id) {
        var all = Catalog.active();
        for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
        return null;
    }
    function buildRows() {
        var out = [];
        var push = function (title, items, opts) {
            if (!items || !items.length) return;
            out.push({ title: title, sub: (opts && opts.sub) || (items.length + ''), items: items, square: !!(opts && opts.square), col: 0 });
        };
        var tv = Catalog.byBand('tv', region);
        var fm = Catalog.byBand('fm', region);
        var am = Catalog.byBand('am', region);
        var on = Catalog.byBand('online', region);
        var favs = Catalog.active().filter(function (s) { return favorites.has(s.id); });
        if (section === 'home') {
            var rec = recents.map(activeById).filter(Boolean);
            push('Seguir viendo y escuchando', rec, { sub: '' });
            push('TV en vivo', tv);
            push('Tus favoritas', favs);
            push('Radios FM', fm, { square: true });
            push('Radios AM', am, { square: true });
            push('Radios online', on, { square: true });
        } else if (section === 'tv') {
            push('Todos los canales', tv);
            byGenre(tv).forEach(function (g) { if (g.items.length < tv.length) push(g.genre, g.items); });
        } else if (section === 'fm' || section === 'am' || section === 'online') {
            var list = section === 'fm' ? fm : section === 'am' ? am : on;
            var name = section === 'fm' ? 'Radios FM' : section === 'am' ? 'Radios AM' : 'Radios online';
            push(name + ' · ' + regionName(region), list, { square: true });
            byGenre(list).forEach(function (g) { if (g.items.length < list.length) push(g.genre, g.items, { square: true }); });
        } else if (section === 'fav') {
            push('Canales favoritos', favs.filter(isTv));
            push('Radios favoritas', favs.filter(function (s) { return !isTv(s); }), { square: true });
        }
        return out;
    }

    function cardEl(s, square) {
        var c = document.createElement('div');
        c.className = 'card' + (square ? ' square' : '');
        c.setAttribute('data-id', s.id);
        var accent = s.accent || '#bb5cff';
        c.innerHTML =
            '<div class="card-art">' +
                '<div class="card-tint" style="background:linear-gradient(135deg,' + rgba(accent, 1) + ' 0%,' + rgba(accent, .8) + ' 55%,' + rgba(accent, .45) + ' 100%)"></div>' +
                '<div class="card-logo"></div><div class="card-emoji"></div>' +
                (isTv(s) ? '<span class="card-badge">EN VIVO</span>' : '') +
                (favorites.has(s.id) ? '<span class="card-fav">★</span>' : '') +
                '<span class="card-playing"></span>' +
            '</div>' +
            '<div class="card-name">' + esc(s.name) + '</div>' +
            '<div class="card-sub">' + esc(isTv(s) ? (s.genre || 'TV') : [s.freq, s.genre].filter(Boolean).join(' · ')) + '</div>';
        paintLogo(c.querySelector('.card-logo'), s, c.querySelector('.card-emoji'));
        return c;
    }

    function renderRows(keepId) {
        var wrap = $('rows');
        wrap.innerHTML = '';
        rows = buildRows();
        if (!rows.length) {
            var msg = section === 'fav'
                ? 'Todavía no tenés favoritas. Elegí una radio o canal y marcá ★ Favorita.'
                : 'No hay emisoras para ' + regionName(region) + ' en esta sección. Probá otro país desde el menú.';
            wrap.innerHTML = '<div class="row"><div class="empty-row">' + esc(msg) + '</div></div>';
        }
        rows.forEach(function (r, ri) {
            var row = document.createElement('div');
            row.className = 'row' + (r.square ? '' : '');
            row.innerHTML = '<div class="row-title">' + esc(r.title) + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</div>';
            var track = document.createElement('div');
            track.className = 'row-track';
            r.cards = r.items.map(function (s, ci) {
                var c = cardEl(s, r.square);
                if (keepId && s.id === keepId && rowIdx === ri) r.col = ci;
                track.appendChild(c);
                return c;
            });
            row.appendChild(track);
            r.el = row; r.track = track; r.x = null;
            row.style.height = rowHeight(r) + 'px';
            wrap.appendChild(row);
        });
        if (rowIdx >= rows.length) rowIdx = Math.max(0, rows.length - 1);
        lastY = null;
        markPlaying();
    }

    function rowHeight(r) { return r.square ? 440 : 410; }
    var lastY = null;
    function layoutRows() {
        var y = 0;
        for (var i = 0; i < rowIdx && i < rows.length; i++) y += rowHeight(rows[i]);
        if (y !== lastY) { $('rows').style.transform = 'translate3d(0,' + (-y) + 'px,0)'; lastY = y; }
        rows.forEach(function (r) {
            var x = -r.col * ((r.square ? 260 : 400) + 28);
            if (r.x !== x) { r.track.style.transform = 'translate3d(' + x + 'px,0,0)'; r.x = x; }
        });
    }

    // ---------------------------------------------------------------- spotlight
    function spotActions(s) {
        if (!s) return [];
        var playingThis = current() && current().id === s.id && (playerState === 'playing' || playerState === 'loading');
        var main = isTv(s)
            ? { id: 'play', label: 'Ver ahora', icon: '<path d="M8 5v14l11-7z"/>', primary: true }
            : playingThis
                ? { id: 'open', label: 'Sonando ahora', icon: '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>', primary: true }
                : { id: 'play', label: 'Escuchar', icon: '<path d="M8 5v14l11-7z"/>', primary: true };
        var fav = favorites.has(s.id)
            ? { id: 'fav', label: 'En favoritas', icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>', on: true }
            : { id: 'fav', label: 'Agregar a favoritas', icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="none" stroke="currentColor" stroke-width="2"/>' };
        return [main, fav];
    }
    function renderSpot(s) {
        spotStation = s || null;
        var acts = $('spot-actions');
        if (!s) {
            $('spot-kicker').textContent = '';
            $('spot-title').textContent = 'Tunerix';
            $('spot-meta').innerHTML = '';
            $('spot-desc').textContent = 'Radios y canales en vivo.';
            acts.innerHTML = '';
            setBackdrop(null);
            return;
        }
        var isCur = current() && current().id === s.id;
        $('spot-kicker').textContent = isCur && playerState !== 'idle' ? 'Sonando ahora' : bandLabel(s);
        $('spot-title').textContent = s.name;
        var meta = [];
        if (isTv(s)) meta.push('<span class="live">EN VIVO</span>');
        if (!isTv(s) && s.freq) meta.push(esc(s.freq));
        if (s.genre) meta.push(esc(s.genre));
        meta.push(esc(regionName(Catalog.regionOf(s))));
        $('spot-meta').innerHTML = meta.join('<span class="dot"></span>');
        var desc;
        if (isCur && lastTrack && lastTrack.title) desc = '♪ ' + lastTrack.title + (lastTrack.artist ? ' — ' + lastTrack.artist : '');
        else if (isTv(s)) desc = 'Señal en vivo de ' + s.name + '. Mirala a pantalla completa y cambiá de canal con ▲ ▼.';
        else desc = 'Escuchá ' + s.name + ' en vivo mientras seguís navegando.';
        $('spot-desc').textContent = desc;
        acts.innerHTML = '';
        spotActions(s).forEach(function (a) {
            var b = document.createElement('div');
            b.className = 'btn' + (a.primary ? ' primary' : '') + (a.on ? ' on' : '');
            b.setAttribute('data-act', a.id);
            b.innerHTML = '<svg viewBox="0 0 24 24">' + a.icon + '</svg>' + esc(a.label);
            acts.appendChild(b);
        });
        setBackdrop(s);
    }
    // El spotlight repinta media pantalla: se actualiza recién cuando el foco se queda quieto.
    var spotT = 0, spotWanted = null;
    function scheduleSpot(s) {
        spotWanted = s;
        clearTimeout(spotT);
        if (spotStation === s) return;
        spotT = setTimeout(function () { if (spotWanted !== spotStation) renderSpot(spotWanted); }, 350);
    }
    function setBackdrop(s) {
        var logo = document.querySelector('.backdrop-logo');
        logo.style.backgroundImage = '';
        if (s) logoUrl(s, function (url) { if (spotStation === s && url) logo.style.backgroundImage = 'url("' + url + '")'; });
    }

    // ---------------------------------------------------------------- foco
    var focusedEl = null;
    function setFocusEl(el) {
        if (focusedEl && focusedEl !== el) focusedEl.classList.remove('focus');
        focusedEl = el;
        if (el) el.classList.add('focus');
    }
    function focusedStation() {
        var r = rows[rowIdx];
        return r ? r.items[r.col] : null;
    }
    function refreshFocus() {
        var side = $('side');
        side.classList.toggle('open', zone === 'side');
        if (zone === 'side') {
            setFocusEl(SIDE[sideIdx].el);
        } else if (zone === 'rows') {
            var r = rows[rowIdx];
            if (!r) { zone = 'side'; return refreshFocus(); }
            layoutRows();
            setFocusEl(r.cards[r.col]);
            scheduleSpot(r.items[r.col]);
        } else if (zone === 'spot') {
            layoutRows();
            var fs = focusedStation();
            if (fs && spotStation !== fs) { clearTimeout(spotT); renderSpot(fs); }
            var btns = $('spot-actions').children;
            if (!btns.length) { zone = rows.length ? 'rows' : 'side'; return refreshFocus(); }
            if (spotIdx >= btns.length) spotIdx = btns.length - 1;
            setFocusEl(btns[spotIdx]);
        } else if (zone === 'search') {
            searchFocus();
        } else if (zone === 'np') {
            var nb = $('np-actions').children;
            if (npIdx >= nb.length) npIdx = nb.length - 1;
            setFocusEl(nb[npIdx]);
        } else if (zone === 'modal') {
            modalFocus();
        } else {
            setFocusEl(null);
        }
    }

    // ---------------------------------------------------------------- secciones
    function showSection(id) {
        if (id === 'region') { openModal(); return; }
        section = id;
        SIDE.forEach(function (it) { if (it.el) it.el.classList.toggle('current', it.id === section); });
        if (id === 'search') {
            $('browse').classList.add('hidden');
            $('search').classList.remove('hidden');
            renderSearch();
            zone = 'search'; sZone = 'kb';
            refreshFocus();
            return;
        }
        $('search').classList.add('hidden');
        $('browse').classList.remove('hidden');
        rowIdx = 0;
        renderRows();
        if (rows.length) { zone = 'rows'; renderSpot(focusedStation()); }
        else { renderSpot(null); zone = 'side'; }
        refreshFocus();
    }

    // ---------------------------------------------------------------- favoritas / recientes
    function toggleFav(s) {
        if (!s) return;
        if (favorites.has(s.id)) { favorites.delete(s.id); toast('Quitada de favoritas'); }
        else { favorites.add(s.id); toast('★ Agregada a favoritas'); }
        RadioStorage.saveFavorites(favorites);
        var marks = document.querySelectorAll('.card[data-id="' + s.id + '"] .card-art');
        for (var i = 0; i < marks.length; i++) {
            var f = marks[i].querySelector('.card-fav');
            if (favorites.has(s.id) && !f) { f = document.createElement('span'); f.className = 'card-fav'; f.textContent = '★'; marks[i].appendChild(f); }
            else if (!favorites.has(s.id) && f) f.parentNode.removeChild(f);
        }
    }
    function addRecent(s) {
        recents = [s.id].concat(recents.filter(function (id) { return id !== s.id; })).slice(0, 12);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(recents)); } catch (e) {}
    }

    // ---------------------------------------------------------------- reproducir
    function play(s, list) {
        if (!s) return;
        addRecent(s);
        if (isTv(s)) {
            // El menú del reproductor muestra TODOS los canales de TV del país elegido.
            tvList = Catalog.byBand('tv', region);
            openTv(s);
        } else {
            npList = (list && list.filter(function (x) { return !isTv(x); }).length) ? list.filter(function (x) { return !isTv(x); }) : Catalog.byBand(s.band, region);
            if (!(current() && current().id === s.id && (playerState === 'playing' || playerState === 'loading'))) {
                lastTrack = null;
                player.play(s);
            }
            openNp(s);
        }
    }
    function listOfFocusedRow() { var r = rows[rowIdx]; return r ? r.items : null; }

    function onState(state, station) {
        playerState = state;
        markPlaying();
        renderMini();
        if (!$('np').classList.contains('hidden')) renderNpStatus();
        if (isTv(station) && !$('tv').classList.contains('off')) tvStateUi(state, station);
        if (zone === 'spot' || zone === 'rows') {
            if (spotStation && station && spotStation.id === station.id) { var keep = spotIdx; renderSpot(spotStation); spotIdx = keep; refreshFocus(); }
        }
    }
    function onTrack(track, station) {
        lastTrack = track;
        if (!$('np').classList.contains('hidden')) renderNpTrack();
        renderMini();
        if (zone === 'rows' && spotStation && station && spotStation.id === station.id) renderSpot(spotStation);
    }
    function markPlaying() {
        var cur = current();
        var els = document.querySelectorAll('.card-playing');
        for (var i = 0; i < els.length; i++) els[i].innerHTML = '';
        if (!cur || (playerState !== 'playing' && playerState !== 'loading')) return;
        var mine = document.querySelectorAll('.card[data-id="' + cur.id + '"] .card-playing');
        for (var j = 0; j < mine.length; j++) mine[j].innerHTML = '<span class="eq"><i></i><i></i><i></i><i></i></span>';
    }

    // ---------------------------------------------------------------- mini reproductor
    function renderMini() {
        var cur = current();
        var show = cur && !isTv(cur) && playerState !== 'idle' && $('np').classList.contains('hidden');
        var m = $('mini');
        m.classList.toggle('hidden', !show);
        if (!show) return;
        var logo = $('mini-logo');
        if (logo.getAttribute('data-id') !== cur.id) { logo.setAttribute('data-id', cur.id); logo.style.backgroundImage = ''; logo.textContent = ''; paintLogo(logo, cur); }
        $('mini-status').textContent = statusText(playerState);
        $('mini-name').textContent = cur.name;
        $('mini-track').textContent = lastTrack && lastTrack.title ? lastTrack.title + (lastTrack.artist ? ' — ' + lastTrack.artist : '') : (cur.freq || '');
        m.querySelector('.eq').classList.toggle('paused', playerState !== 'playing');
    }
    function statusText(st) {
        return st === 'playing' ? 'En vivo' : st === 'loading' ? 'Conectando…' : st === 'paused' ? 'En pausa' : st === 'error' ? 'Sin señal' : '';
    }

    // ---------------------------------------------------------------- "Sonando ahora"
    var npIdx = 0;
    var npStation = null;
    function openNp(s) {
        npStation = s;
        $('np').classList.remove('hidden');
        $('np').style.setProperty('--accent', s.accent || '#bb5cff');
        $('np-bg').style.background = 'radial-gradient(closest-side,' + (s.accent || '#bb5cff') + ', transparent 70%)';
        var logo = $('np-logo');
        logo.style.backgroundImage = ''; logo.textContent = '';
        paintLogo(logo, s);
        $('np-name').textContent = s.name;
        $('np-meta').textContent = [s.freq, s.genre, regionName(Catalog.regionOf(s))].filter(Boolean).join('  ·  ');
        renderNpActions();
        renderNpStatus();
        renderNpTrack();
        zone = 'np'; npIdx = 0;
        renderMini();
        refreshFocus();
    }
    function renderNpActions() {
        var s = npStation;
        var a = $('np-actions');
        var on = playerState === 'playing' || playerState === 'loading';
        a.innerHTML =
            '<div class="btn primary" data-act="toggle"><svg viewBox="0 0 24 24">' + (on ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>') + '</svg>' + (on ? 'Pausar' : 'Reanudar') + '</div>' +
            '<div class="btn' + (favorites.has(s.id) ? ' on' : '') + '" data-act="fav"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"' + (favorites.has(s.id) ? '' : ' fill="none" stroke="currentColor" stroke-width="2"') + '/></svg>' + (favorites.has(s.id) ? 'En favoritas' : 'Favorita') + '</div>' +
            '<div class="btn" data-act="back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5"/></svg>Seguir navegando</div>';
        if (zone === 'np') refreshFocus();
    }
    function renderNpStatus() {
        var st = $('np-status');
        st.innerHTML = '<span class="eq' + (playerState === 'playing' ? '' : ' paused') + '"><i></i><i></i><i></i><i></i></span>' + esc(statusText(playerState) || 'Listo');
        if (npStation) {
            var on = playerState === 'playing' || playerState === 'loading';
            var b = $('np-actions').querySelector('[data-act="toggle"]');
            if (b && (b.textContent.indexOf('Pausar') >= 0) !== on) renderNpActions();
        }
        if (playerState === 'error') $('np-track').innerHTML = '<small>La radio no responde ahora. Probá con ▲ ▼ otra emisora.</small>';
    }
    function renderNpTrack() {
        var t = $('np-track');
        if (lastTrack && lastTrack.title) t.innerHTML = esc(lastTrack.title) + (lastTrack.artist ? '<small>' + esc(lastTrack.artist) + '</small>' : '');
        else t.innerHTML = '<small>' + esc(npStation && npStation.genre ? npStation.genre + ' en vivo' : 'En vivo') + '</small>';
    }
    function closeNp() {
        $('np').classList.add('hidden');
        zone = rows.length ? 'rows' : 'side';
        if (section === 'search') zone = 'search';
        renderMini();
        if (spotStation) renderSpot(spotStation);
        refreshFocus();
    }
    function npStep(d) {
        if (!npList.length || !npStation) return;
        var i = npList.indexOf(npStation);
        var next = npList[(i + d + npList.length) % npList.length];
        lastTrack = null;
        addRecent(next);
        player.play(next);
        openNp(next);
    }

    // ---------------------------------------------------------------- TV a pantalla completa
    var osdT = 0;
    var tvStation = null;
    function openTv(s) {
        tvStation = s;
        ytMuted = false;
        ytLoaded = false;
        clearTimeout(ytLoadedT);
        lastProgress = 0;
        clearTimeout(errT);
        var tv = $('tv');
        tv.classList.remove('off');
        $('tv-error').classList.add('hidden');
        $('zap').classList.add('hidden');
        hideYtCtl();
        clearTimeout(ytFrameT);
        clearTimeout(ytFocusT);
        clearTimeout(ytFocusBackT);
        ytAd = false; ytAdDismissed = false; ytAuto = false; ytCtlIdx = 0;
        tvMenuRow = 0; tvChIdx = Math.max(0, tvList.indexOf(s));
        renderTvHints(s);
        zone = 'tv';
        setFocusEl(null);
        renderOsd(s);
        showOsd(6000);
        tv.classList.add('loading');
        clearTimeout(tvLoadT);
        tvLoadT = setTimeout(function () {
            if (tvStation === s && playerState !== 'playing' && !videoAlive() && !(s.youtube && ytLoaded)) tvError(s, 'timeout');
        }, 30000);
        player.play(s);
        renderMini();
    }
    function renderOsd(s) {
        var logo = $('osd-logo');
        logo.style.backgroundImage = ''; logo.textContent = '';
        paintLogo(logo, s);
        $('osd-name').textContent = s.name;
        $('osd-meta').textContent = [s.genre, regionName(Catalog.regionOf(s))].filter(Boolean).join('  ·  ');
        var i = tvList.indexOf(s);
        $('osd-num').textContent = i >= 0 ? (i + 1) + ' / ' + tvList.length : '';
    }
    function showOsd(ms) {
        var o = $('osd');
        o.classList.add('show');
        clearTimeout(osdT);
        osdT = setTimeout(function () { if (playerState === 'playing' && zone !== 'ytctl') o.classList.remove('show'); }, ms || 4000);
    }
    // YouTube cargó el video (llegó el título). En la TV, desde https, a veces reproduce sin
    // avisar "reproduciendo": en ese caso no se muestra el cartel por tiempo de espera
    // (solo ante un error real de YouTube) y la ruedita se saca a los pocos segundos.
    var ytLoaded = false, ytLoadedT = 0;
    window.addEventListener('tunerix:yt-loaded', function () {
        if (!tvStation || !tvStation.youtube || ytLoaded) return;
        ytLoaded = true;
        clearTimeout(ytLoadedT);
        ytLoadedT = setTimeout(function () {
            if (tvStation && tvStation.youtube && playerState !== 'playing') {
                clearTimeout(tvLoadT);
                $('tv').classList.remove('loading');
            }
        }, 8000);
    });

    // YouTube arrancó silenciado porque el navegador no dejó activar el sonido solo (autoplay).
    var ytMuted = false;
    window.addEventListener('tunerix:yt-muted', function (e) {
        ytMuted = !!(e && e.detail);
        if (ytMuted && tvStation) toast('Sin sonido: pulsá OK para activar el audio', 5000);
        else if (!ytMuted && tvStation) toast('🔊 Sonido activado', 2000);
    });

    // El cartel de error depende de la reproducción REAL, no solo del estado del motor:
    // los motores reportan errores transitorios (reintentos de hls.js, primera URL de
    // Telefe, error del canal anterior al hacer zapping) y después arrancan solos.
    var lastProgress = 0;     // última vez que el video avanzó (ms)
    var errT = 0;
    function videoAlive() { return Date.now() - lastProgress < 4000; }
    function tvOk() {
        clearTimeout(errT); clearTimeout(tvLoadT);
        $('tv-error').classList.add('hidden');
        $('tv').classList.remove('loading');
    }
    $('video-player').addEventListener('timeupdate', function () {
        var v = this;
        if ($('tv').classList.contains('off') || v.paused) return;
        if (v.__last !== v.currentTime) {
            v.__last = v.currentTime;
            lastProgress = Date.now();
            if (!$('tv-error').classList.contains('hidden') || $('tv').classList.contains('loading')) tvOk();
        }
    });
    function tvStateUi(state, s) {
        var tv = $('tv');
        tv.classList.toggle('loading', state === 'loading' && !videoAlive());
        if (state === 'playing') { lastProgress = Date.now(); tvOk(); showOsd(3500); }
        if (state === 'paused') { $('osd').classList.add('show'); clearTimeout(osdT); }
        if (state === 'error') {
            // Se espera unos segundos: si en ese tiempo el video avanza o el motor se recupera, no se muestra nada.
            clearTimeout(errT);
            errT = setTimeout(function () {
                if (tvStation === s && playerState !== 'playing' && !videoAlive()) tvError(s, 'error');
            }, 6000);
        }
    }
    function tvError(s, kind) {
        $('tv').classList.remove('loading');
        var why;
        var yt = !!(s && s.youtube);
        var needsRef = !!(s && s.headers && Object.keys(s.headers).some(function (k) { return k.toLowerCase() === 'referer'; }));
        if (yt && !CFG.ytHostUrl) why = 'Los canales de YouTube necesitan la página del reproductor publicada (ver docs/tv).';
        else if (yt) why = 'YouTube no respondió. Revisá que la página del reproductor (' + CFG.ytHostUrl.replace(/^https?:\/\//, '').split('#')[0] + ') esté publicada con GitHub Pages.';
        else if (needsRef && !CFG.refererProxy) why = 'Este canal exige un proxy de Referer que todavía no está configurado (ver docs/tv).';
        else why = kind === 'timeout' ? 'La señal tardó demasiado en responder.' : 'La señal no está disponible en este momento.';
        $('tv-error-why').textContent = why;
        $('tv-error').classList.remove('hidden');
        $('osd').classList.add('show');
        clearTimeout(osdT);
    }
    function closeTv() {
        clearTimeout(tvLoadT);
        clearTimeout(ytFrameT);
        clearTimeout(ytFocusT);
        clearTimeout(ytFocusBackT);
        if (player.yt && player.yt.blurIframe) player.yt.blurIframe();
        hideYtCtl();
        ytAd = false; ytAdDismissed = false; ytAuto = false;
        player.stop();
        $('tv').classList.add('off');
        $('tv').classList.remove('loading');
        $('zap').classList.add('hidden');
        tvStation = null;
        zone = section === 'search' ? 'search' : (rows.length ? 'rows' : 'side');
        if (spotStation) renderSpot(spotStation);
        refreshFocus();
    }

    // ---------------------------------------------------------------- menú del reproductor
    function tvMenuActive() {
        return !!(tvStation && !$('tv').classList.contains('off'));
    }
    function ytActive() {
        return !!(tvStation && tvStation.youtube && player.yt && !$('tv').classList.contains('off'));
    }
    function ytState() {
        try { return player.yt.getState(); } catch (e) { return null; }
    }
    function qualityLabel(q) {
        var map = {
            highres: '4K', hd2160: '2160p', hd1440: '1440p', hd1080: '1080p', hd720: '720p',
            large: '480p', medium: '360p', small: '240p', tiny: '144p',
            auto: 'Auto', default: 'Auto'
        };
        return map[q] || (q ? String(q) : 'Auto');
    }
    function renderTvHints(s) {
        var h = $('osd-hints');
        if (!h) return;
        if (s && s.youtube) {
            h.innerHTML = '<span><kbd>OK / ▲ ▼</kbd> Menú</span><span><kbd>◀ ▶</kbd> ±10 s</span><span><kbd>Volver</kbd> Salir</span>';
        } else {
            h.innerHTML = '<span><kbd>OK / ▲ ▼</kbd> Menú</span><span><kbd>Volver</kbd> Salir</span>';
        }
    }

    // Fila de canales del país. tvList siempre contiene todos los canales de TV del país.
    function tvChannels() {
        return (tvList && tvList.length) ? tvList : Catalog.byBand('tv', region);
    }
    function renderTvChannels() {
        var list = tvChannels();
        var row = $('yt-ch-row');
        row.innerHTML = '';
        tvChCards = list.map(function (s) {
            var c = cardEl(s, false);
            row.appendChild(c);
            return c;
        });
        tvChIdx = Math.max(0, list.indexOf(tvStation));
        if (tvChIdx >= list.length) tvChIdx = Math.max(0, list.length - 1);
        $('yt-ch-title').textContent = 'Canales de TV · ' + regionName(region);
        tvChFocus();
        markPlaying();
    }
    function tvChFocus() {
        $('yt-ch-row').style.transform = 'translateX(' + (-Math.max(0, tvChIdx - 1) * 324) + 'px)';
    }
    function ytCtlFocus() {
        for (var i = 0; i < ytCtlBtns.length; i++) ytCtlBtns[i].classList.toggle('focus', i === ytCtlIdx);
    }
    function tvMenuFocus() {
        if (tvMenuRow === 0) {
            for (var i = 0; i < ytCtlBtns.length; i++) ytCtlBtns[i].classList.toggle('focus', i === ytCtlIdx);
            setFocusEl(ytCtlBtns[ytCtlIdx] || null);
        } else {
            for (var j = 0; j < ytCtlBtns.length; j++) ytCtlBtns[j].classList.remove('focus');
            setFocusEl(tvChCards[tvChIdx] || null);
        }
        tvChFocus();
    }
    function ytCtlBuild(st) {
        st = st || {};
        var acts = [];
        if (tvStation && tvStation.youtube) {
            if (st.ad) acts.push({ act: 'skip', label: 'Saltar anuncio', ad: true });
            acts.push({ act: 'toggle', label: (st.state === 1 || st.state === 3) ? 'Pausa' : 'Reproducir' });
            acts.push({ act: 'back10', label: '« 10 s' });
            acts.push({ act: 'fwd10', label: '10 s »' });
            var capOn = !!(st && st.cap);
            acts.push({ act: 'captions', label: capOn ? 'Subtítulos: ON' : 'Subtítulos: OFF' });
            acts.push({ act: 'quality', label: 'Calidad: ' + qualityLabel(st.quality) });
        } else {
            acts.push({ act: 'toggle', label: (playerState === 'playing' && tvStation && !tvStation.youtube) ? 'Pausa' : 'Reproducir' });
            acts.push({ act: 'reload', label: 'Reintentar' });
        }
        ytCtlActs = acts;
        var row = $('yt-ctl-row');
        row.innerHTML = '';
        ytCtlBtns = acts.map(function (a) {
            var b = document.createElement('div');
            b.className = 'yt-btn' + (a.ad ? ' ad' : '');
            b.textContent = a.label;
            row.appendChild(b);
            return b;
        });
        if (ytCtlIdx >= ytCtlBtns.length) ytCtlIdx = ytCtlBtns.length - 1;
        if (ytCtlIdx < 0) ytCtlIdx = 0;
        if (tvMenuRow === 0) ytCtlFocus();
    }
    function ytCtlRefresh(st, force) {
        st = st || {};
        var sig = [st.ad ? 1 : 0, st.state, st.muted ? 1 : 0, st.quality || '',
            tvStation && tvStation.youtube ? 1 : 0, playerState, st.cap ? 1 : 0].join('|');
        if (force || sig !== ytCtlSig) {
            ytCtlSig = sig;
            // Si estaba enfocado "Saltar anuncio" y el anuncio terminó, pasa a Pausa/Reproducir.
            if (!st.ad && ytCtlActs[ytCtlIdx] && ytCtlActs[ytCtlIdx].act === 'skip') ytCtlIdx = 0;
            ytCtlBuild(st);
        }
    }
    function openYtCtl(focusSkip) {
        if (!tvMenuActive()) return;
        var st = ytState() || {};
        ytAd = !!st.ad;
        if (focusSkip && st.ad) ytCtlIdx = 0;
        tvMenuRow = 0;
        $('yt-ctl').classList.remove('hidden');
        $('osd').classList.add('show', 'menu');
        clearTimeout(osdT);
        zone = 'ytctl';
        setFocusEl(null);
        ytCtlSig = '';
        ytCtlRefresh(st, true);
        renderTvChannels();
        tvMenuFocus();
    }
    function hideYtCtl() {
        $('yt-ctl').classList.add('hidden');
        $('osd').classList.remove('menu');
        ytCtlSig = '';
        ytCtlActs = [];
        ytCtlBtns = [];
        tvChCards = [];
    }
    function closeYtCtl() {
        if (ytAd) ytAdDismissed = true;
        hideYtCtl();
        if (zone === 'ytctl') zone = 'tv';
        ytAuto = false;
        showOsd(2500);
    }

    // ---------------------------------------------------------------- control nativo de YouTube
    // Pasa el foco al iframe del reproductor de YouTube (lo hace la página alojada, que es
    // la única que puede enfocar su iframe interno). Sirve para usar los controles NATIVOS,
    // incluido el botón "Saltar" de los anuncios.
    function enterYtFrame() {
        if (!ytActive()) { toast('El reproductor de YouTube todavía no está listo'); return; }
        if (!player.yt.focusIframe) { toast('Actualizá la página del reproductor de YouTube'); return; }
        var st = ytState() || {};
        ytFrameSawAd = !!st.ad;       // si entró por un anuncio, al terminar vuelve solo
        ytFocusOk = false;
        hideYtCtl();
        $('osd').classList.remove('show', 'menu');
        clearTimeout(osdT);
        zone = 'ytframe';
        setFocusEl(null);
        ytAdDismissed = true;         // no reabrir el menú del anuncio al volver
        ytAuto = false;
        toast('◀ ▶ ▲ ▼ controlan YouTube · Volver para salir', 5000);
        player.yt.focusIframe();
        clearTimeout(ytFocusT);
        // En la TV el foco en iframe cross-origin es poco fiable: damos más tiempo
        // y NO salimos solos si falla. El usuario decide con Volver.
        ytFocusT = setTimeout(function () {
            if (zone === 'ytframe' && !ytFocusOk) {
                toast('Foco en YouTube inestable: usá Volver para volver al menú', 4000);
            }
        }, 5000);
        clearTimeout(ytFrameT);
        ytFrameT = setTimeout(function () { exitYtFrame(true); }, 120000);   // tope de seguridad
    }
    function exitYtFrame(auto) {
        clearTimeout(ytFrameT);
        clearTimeout(ytFocusT);
        if (zone !== 'ytframe') return;
        if (player.yt && player.yt.blurIframe) player.yt.blurIframe();
        zone = 'tv';
        // Devolver el foco al documento de la app (el iframe lo tenía). Se hace dos veces:
        // ya, y un instante después, porque la página alojada procesa el 'blur' por
        // postMessage de forma asíncrona y podría volver a quedarse con el foco.
        function grabFocus() {
            try { $('tv').focus(); } catch (e) {}
        }
        grabFocus();
        clearTimeout(ytFocusBackT);
        ytFocusBackT = setTimeout(grabFocus, 180);
        if (!auto) toast('Volviste a Tunerix', 1800);
        showOsd(2500);
    }
    window.addEventListener('tunerix:yt-focus', function (e) {
        if (e && e.detail) ytFocusOk = true;
    });
    // En Tizen el "Volver" también llega como tizenhwkey; con el foco dentro del iframe
    // este evento sigue siendo de la app, así que sirve para salir del modo YouTube.
    document.addEventListener('tizenhwkey', function (e) {
        if (e && e.keyName === 'back' && zone === 'ytframe') exitYtFrame(false);
    });
    function tvChSelect() {
        var list = tvChannels();
        var s = list[tvChIdx];
        hideYtCtl();
        zone = 'tv';
        ytAuto = false;
        if (s && s !== tvStation) { addRecent(s); openTv(s); }
        else showOsd(2500);
    }
    function ytCtlAct(act) {
        if (!tvMenuActive()) return;
        if (act === 'toggle') { player.toggle(); }
        else if (act === 'reload') { openTv(tvStation); return; }
        if (!ytActive()) {
            setTimeout(function () {
                if (zone === 'ytctl' && tvMenuActive()) ytCtlRefresh({}, true);
            }, 450);
            return;
        }
        if (act === 'skip') {
            player.yt.skipAd();
            // Si el anuncio sigue, YouTube lo marcó como no saltable: avisar en vez de fingir.
            setTimeout(function () {
                if (!ytActive()) return;
                var s2 = ytState() || {};
                if (s2.ad) toast('YouTube no permite saltar este anuncio');
                else if (zone === 'ytctl') ytCtlRefresh(s2, true);
            }, 1700);
            return;
        }
        if (act === 'back10') player.yt.seekBy(-10);
        else if (act === 'fwd10') player.yt.seekBy(10);
        else if (act === 'captions') {
            player.yt.toggleCaptions();
            setTimeout(function () {
                if (zone === 'ytctl' && tvMenuActive()) ytCtlRefresh(ytState() || {}, true);
            }, 450);
            return;
        }
        else if (act === 'quality') {
            var qs = player.yt.getQualities() || [];
            var order = ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny', 'default'];
            var avail = order.filter(function (q) { return q === 'default' || qs.indexOf(q) >= 0; });
            if (!avail.length) avail = ['default'];
            var cur = (ytState() || {}).quality || 'default';
            var i = avail.indexOf(cur);
            var next = avail[(i + 1) % avail.length];
            player.yt.setQuality(next);
            // Algunos reproductores embebidos ignoran el cambio: si no se aplicó, avisar.
            setTimeout(function () {
                if (!ytActive()) return;
                var s2 = ytState() || {};
                if (next !== 'default' && s2.quality && s2.quality !== next) {
                    toast('Este reproductor no permite cambiar la calidad');
                }
                if (zone === 'ytctl') ytCtlRefresh(s2, true);
            }, 3000);
            return;
        }
        setTimeout(function () {
            if (zone === 'ytctl' && tvMenuActive()) ytCtlRefresh(ytState() || {}, true);
        }, 450);
    }
    function ytPoll() {
        // Modo YouTube nativo: la app no recibe teclas, pero sigue leyendo el estado por
        // postMessage. Si el anuncio termina (o se salta), devuelve el control a Tunerix.
        if (zone === 'ytframe') {
            if (!tvMenuActive() || !ytActive()) { exitYtFrame(true); return; }
            var fs = ytState() || {};
            if (ytFrameSawAd && !fs.ad) { exitYtFrame(true); return; }
            ytAd = !!fs.ad;
            return;
        }
        if (!tvMenuActive()) {
            if (zone === 'ytctl') closeYtCtl();
            return;
        }
        if (!ytActive()) {
            if (zone === 'ytctl') ytCtlRefresh({}, false);
            return;
        }
        var st = ytState();
        if (!st) return;
        // Si el video ya tiene sonido (por cualquier vía), se limpia el aviso de autoplay mudo.
        if (st.muted === false) ytMuted = false;
        if (st.ad) {
            var wasAd = ytAd;
            ytAd = true;
            if (!wasAd) {
                ytAdDismissed = false;
                if (zone === 'ytctl') { ytCtlIdx = 0; tvMenuRow = 0; ytCtlRefresh(st, true); tvMenuFocus(); }
            }
            if (zone !== 'ytctl' && !ytAdDismissed) {
                ytAuto = true;
                openYtCtl(true);
            } else if (zone === 'ytctl') {
                ytCtlRefresh(st, false);
            }
            showOsd(4000);
        } else {
            if (ytAd) {
                ytAd = false;
                if (zone === 'ytctl' && ytAuto) { closeYtCtl(); return; }
                if (zone === 'ytctl') { ytCtlIdx = 0; ytCtlRefresh(st, true); tvMenuFocus(); }
            }
            ytAdDismissed = false;
            if (zone === 'ytctl') ytCtlRefresh(st, false);
        }
    }
    setInterval(ytPoll, 900);

    // ---------------------------------------------------------------- búsqueda
    var KB = [];
    (function () {
        var chars = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
        for (var i = 0; i < chars.length; i += 6) KB.push(chars.slice(i, i + 6).map(function (c) { return { k: c, label: c }; }));
        KB.push([{ k: ' ', label: 'Espacio', wide: true }, { k: '\b', label: '⌫ Borrar', wide: true }]);
    })();
    var query = '', sZone = 'kb', kbR = 0, kbC = 0, resIdx = 0, resItems = [], resCards = [];
    function renderSearch() {
        var kb = $('keyboard');
        kb.innerHTML = '';
        KB.forEach(function (row) {
            row.forEach(function (key) {
                var d = document.createElement('div');
                d.className = 'key' + (key.wide ? ' wide' : '');
                d.textContent = key.label;
                key.el = d;
                kb.appendChild(d);
            });
        });
        renderResults();
    }
    function renderResults() {
        $('search-text').textContent = query;
        var q = norm(query).trim();
        var box = $('search-results');
        box.innerHTML = '';
        resItems = q ? Catalog.active().filter(function (s) {
            return norm(s.name + ' ' + (s.freq || '') + ' ' + (s.genre || '') + ' ' + regionName(Catalog.regionOf(s))).indexOf(q) >= 0;
        }).slice(0, 12) : [];
        $('search-title').textContent = !q ? 'Escribí el nombre de una radio o canal'
            : resItems.length ? 'Resultados para "' + query + '"' : 'No encontramos nada con "' + query + '"';
        resCards = resItems.map(function (s) { var c = cardEl(s, false); box.appendChild(c); return c; });
        markPlaying();
        if (resIdx >= resItems.length) resIdx = Math.max(0, resItems.length - 1);
    }
    function searchFocus() {
        if (sZone === 'res' && resCards.length) setFocusEl(resCards[resIdx]);
        else { sZone = 'kb'; setFocusEl(KB[kbR][kbC].el); }
    }
    function searchKey(code) {
        if (sZone === 'kb') {
            var wideRow = KB[kbR].length === 2;
            if (code === KEY.LEFT) { if (kbC > 0) kbC--; else { prevZone = 'search'; zone = 'side'; } }
            else if (code === KEY.RIGHT) {
                if (kbC < KB[kbR].length - 1) kbC++;
                else if (resCards.length) { sZone = 'res'; resIdx = 0; }
            } else if (code === KEY.UP) {
                if (kbR > 0) { var wasWide = wideRow; kbR--; if (wasWide) kbC = kbC * 3; }
            } else if (code === KEY.DOWN) {
                if (kbR < KB.length - 1) { kbR++; if (KB[kbR].length === 2) kbC = kbC < 3 ? 0 : 1; }
                else if (resCards.length) { sZone = 'res'; resIdx = 0; }
            } else if (code === KEY.ENTER) {
                var k = KB[kbR][kbC].k;
                if (k === '\b') query = query.slice(0, -1);
                else if (query.length < 30) query += k;
                renderResults();
            } else if (code === KEY.BACKSPACE) { query = query.slice(0, -1); renderResults(); }
        } else {
            var cols = 3;
            if (code === KEY.LEFT) { if (resIdx % cols === 0) { sZone = 'kb'; kbC = KB[kbR].length - 1; } else resIdx--; }
            else if (code === KEY.RIGHT) { if (resIdx % cols < cols - 1 && resIdx < resItems.length - 1) resIdx++; }
            else if (code === KEY.UP) { if (resIdx >= cols) resIdx -= cols; }
            else if (code === KEY.DOWN) { if (resIdx + cols < resItems.length) resIdx += cols; }
            else if (code === KEY.ENTER) { play(resItems[resIdx], resItems); return; }
        }
        refreshFocus();
    }

    // ---------------------------------------------------------------- país
    var modalIdx = 0, modalItems = [];
    function openModal() {
        var ul = $('modal-list');
        ul.innerHTML = '';
        regions = Catalog.regions();
        modalItems = regions.map(function (code) {
            var li = document.createElement('li');
            li.className = 'modal-item' + (code === region ? ' current' : '');
            li.appendChild(flagImg(code));
            li.appendChild(document.createTextNode(regionName(code)));
            ul.appendChild(li);
            return li;
        });
        modalIdx = Math.max(0, regions.indexOf(region));
        $('modal').classList.remove('hidden');
        prevZone = zone === 'modal' ? prevZone : zone;
        zone = 'modal';
        refreshFocus();
    }
    function modalFocus() {
        $('modal-list').style.transform = 'translateY(' + (-Math.max(0, modalIdx - 4) * 78) + 'px)';
        setFocusEl(modalItems[modalIdx]);
    }
    function closeModal(pick) {
        $('modal').classList.add('hidden');
        if (pick && regions[modalIdx] && regions[modalIdx] !== region) {
            region = regions[modalIdx];
            RadioStorage.saveRegion(region);
            renderSide();
            toast('País: ' + regionName(region));
            showSection(section === 'search' || section === 'region' ? 'home' : section);
            return;
        }
        zone = 'side';
        refreshFocus();
    }

    // ---------------------------------------------------------------- diagnóstico en pantalla
    // La TV no permite `sdb shell`, así que este panel muestra en el propio televisor
    // lo que normalmente se vería en la consola: estado del reproductor y RADIO_LOG.
    // Se abre/cierra con la tecla INFO del control.
    var diagEl = null, diagTimer = 0;

    function mediaInfo(el) {
        if (!el) return '—';
        var err = el.error ? el.error.code + '/' + (el.error.message || '') : 'no';
        return 'ready=' + el.readyState + ' net=' + el.networkState +
            ' paused=' + el.paused + ' err=' + err +
            ' src=' + (el.currentSrc || el.src || '—');
    }
    function diagText() {
        var cur = current();
        var log = window.RADIO_LOG || [];
        var lines = [
            'TUNERIX · diagnóstico',
            'hora: ' + new Date().toLocaleTimeString(),
            'UA: ' + navigator.userAgent,
            'zona: ' + zone + '  sección: ' + section + '  región: ' + region,
            'estado reproductor: ' + playerState,
            'emisora: ' + (cur ? cur.name + ' (' + cur.id + ', ' + cur.band + ')' : '—'),
            'Hls: ' + (window.Hls ? ('sí' + (window.Hls.version ? ' v' + window.Hls.version : '')) : 'NO'),
            'audio: ' + mediaInfo($('audio-player')),
            'video: ' + mediaInfo($('video-player')),
            '',
            'RADIO_LOG (' + log.length + '):'
        ];
        var tail = log.slice(-14);
        if (!tail.length) lines.push('  (vacío)');
        for (var i = 0; i < tail.length; i++) lines.push('  ' + tail[i]);
        lines.push('');
        lines.push('INFO: cerrar');
        return lines.join('\n');
    }
    function toggleDiag() {
        if (!diagEl) {
            diagEl = document.createElement('div');
            diagEl.id = 'tv-diag';
            diagEl.className = 'hidden';
            diagEl.style.cssText = 'position:fixed;left:40px;top:40px;width:1400px;max-height:940px;' +
                'overflow:hidden;background:rgba(0,0,0,.9);color:#a8ffb8;' +
                'font:22px/1.32 monospace;padding:26px 32px;border-radius:16px;z-index:9999;' +
                'white-space:pre-wrap;word-break:break-all;pointer-events:none;' +
                'border:2px solid rgba(168,255,184,.4)';
            document.body.appendChild(diagEl);
        }
        var show = diagEl.classList.contains('hidden');
        if (show) {
            diagEl.classList.remove('hidden');
            diagEl.textContent = diagText();
            diagTimer = setInterval(function () { diagEl.textContent = diagText(); }, 1000);
        } else {
            diagEl.classList.add('hidden');
            clearInterval(diagTimer);
            diagTimer = 0;
        }
    }

    // ---------------------------------------------------------------- teclado del control
    var backArmed = 0;
    function exitApp() {
        try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* fuera de la TV */ }
    }
    function isPlayKey(c) { return c === KEY.PLAYPAUSE || c === KEY.PLAY || c === KEY.PAUSE; }

    var frameBusy = false, busyT = 0;
    function markBusy() {
        frameBusy = true;
        clearTimeout(busyT);
        busyT = setTimeout(function () { frameBusy = false; }, 150);   // tope por si el navegador no dibuja
        requestAnimationFrame(function () { requestAnimationFrame(function () { frameBusy = false; }); });
    }
    document.addEventListener('keydown', function (e) {
        var code = e.keyCode;
        if (code === KEY.INFO) { toggleDiag(); return; }
        if ([KEY.LEFT, KEY.UP, KEY.RIGHT, KEY.DOWN, KEY.ENTER, KEY.BACK, KEY.BACKSPACE].indexOf(code) >= 0) e.preventDefault();
        // Flechas: si la TV todavía no terminó de dibujar el movimiento anterior, se descarta
        // (así mantener apretada una flecha no deja una cola de movimientos atrasados).
        var arrow = code >= 37 && code <= 40;
        if (arrow && frameBusy) return;
        if (arrow) markBusy();

        // Teclas de reproducción: funcionan en cualquier pantalla
        if (isPlayKey(code)) {
            if (current()) {
                if (code === KEY.PLAY && playerState === 'playing') return;
                if (code === KEY.PAUSE && playerState !== 'playing') return;
                player.toggle();
                if (zone === 'tv') showOsd(3000);
            }
            return;
        }
        if (code === KEY.STOP) {
            if (zone === 'tv' || zone === 'ytctl' || zone === 'ytframe') closeTv();
            else if (current()) { player.stop(); renderMini(); }
            return;
        }
        var back = code === KEY.BACK || code === KEY.ESC;

        switch (zone) {
            case 'tv':
                if (back) { closeTv(); return; }
                // Arriba/abajo ya no cambian de canal: abren el menú del reproductor (igual que OK).
                if (code === KEY.UP || code === KEY.DOWN || code === KEY.CH_UP || code === KEY.CH_DOWN) {
                    openYtCtl(false); return;
                }
                if (tvStation && tvStation.youtube) {
                    if (code === KEY.LEFT) { player.yt.seekBy(-10); showOsd(2500); return; }
                    if (code === KEY.RIGHT) { player.yt.seekBy(10); showOsd(2500); return; }
                    if (code === KEY.ENTER) {
                        if (!$('tv-error').classList.contains('hidden')) { openTv(tvStation); return; }
                        // Arrancó silenciado por la política de autoplay: OK activa el audio.
                        if (ytMuted) {
                            try { window.dispatchEvent(new CustomEvent('tunerix:yt-cmd', { detail: { cmd: 'unmute' } })); } catch (e2) {}
                            ytMuted = false;
                            showOsd(3000); return;
                        }
                        var yst = ytState() || {};
                        openYtCtl(!!yst.ad);
                        return;
                    }
                    showOsd(3000);
                    return;
                }
                if (code === KEY.ENTER) {
                    if (!$('tv-error').classList.contains('hidden')) { openTv(tvStation); return; }
                    if (ytMuted && tvStation && tvStation.youtube) {
                        try { window.dispatchEvent(new CustomEvent('tunerix:yt-cmd', { detail: { cmd: 'unmute' } })); } catch (e2) {}
                        showOsd(3000); return;
                    }
                    openYtCtl(false);
                    return;
                }
                showOsd(3000);
                return;

            case 'ytframe':
                // En Tizen el D-pad NO navega dentro del iframe cross-origin de YouTube.
                // Cualquier flecha (o Volver) devuelve al MENÚ (ytctl), donde sí
                // funcionan los controles (incluye botón "Saltar anuncio" por API).
                if (back || code === KEY.UP || code === KEY.DOWN || code === KEY.LEFT || code === KEY.RIGHT || code === KEY.CH_UP || code === KEY.CH_DOWN) {
                    exitYtFrame(false);
                    // Abrir el menú directamente para que el usuario tenga "Saltar anuncio" a mano
                    if (tvMenuActive() && ytActive()) openYtCtl(false);
                    return;
                }
                // Enter/Space/Play/Pause no los manejamos acá: si YouTube los recibe, bien;
                // si no, el usuario usa Volver/flechas para volver al menú.
                return;

            case 'ytctl':
                if (back) { closeYtCtl(); return; }
                // ▲ desde la fila de controles entra al reproductor NATIVO de YouTube.
                if (code === KEY.UP || code === KEY.CH_UP) {
                    if (tvMenuRow === 0) { enterYtFrame(); return; }
                    tvMenuRow = 0; tvMenuFocus(); return;
                }
                if (code === KEY.DOWN || code === KEY.CH_DOWN) { tvMenuRow = 1; tvMenuFocus(); return; }
                if (code === KEY.LEFT) {
                    if (tvMenuRow === 0) {
                        if (ytCtlBtns.length) ytCtlIdx = (ytCtlIdx - 1 + ytCtlBtns.length) % ytCtlBtns.length;
                        ytAuto = false;
                    } else if (tvChIdx > 0) tvChIdx--;
                    tvMenuFocus(); return;
                }
                if (code === KEY.RIGHT) {
                    if (tvMenuRow === 0) {
                        if (ytCtlBtns.length) ytCtlIdx = (ytCtlIdx + 1) % ytCtlBtns.length;
                        ytAuto = false;
                    } else if (tvChIdx < tvChCards.length - 1) tvChIdx++;
                    tvMenuFocus(); return;
                }
                if (code === KEY.ENTER) {
                    if (tvMenuRow === 1) { tvChSelect(); return; }
                    var ya = ytCtlActs[ytCtlIdx];
                    if (ya) { ytAuto = false; ytCtlAct(ya.act); }
                    return;
                }
                return;

            case 'np':
                if (back) { closeNp(); return; }
                if (code === KEY.UP || code === KEY.CH_UP) { npStep(-1); return; }
                if (code === KEY.DOWN || code === KEY.CH_DOWN) { npStep(1); return; }
                var nb = $('np-actions').children;
                if (code === KEY.LEFT) { if (npIdx > 0) npIdx--; refreshFocus(); return; }
                if (code === KEY.RIGHT) { if (npIdx < nb.length - 1) npIdx++; refreshFocus(); return; }
                if (code === KEY.ENTER) {
                    var act = nb[npIdx] && nb[npIdx].getAttribute('data-act');
                    if (act === 'toggle') { player.toggle(); }
                    else if (act === 'fav') { toggleFav(npStation); renderNpActions(); }
                    else if (act === 'back') closeNp();
                }
                return;

            case 'modal':
                if (back) { closeModal(false); return; }
                if (code === KEY.UP) { if (modalIdx > 0) modalIdx--; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (modalIdx < modalItems.length - 1) modalIdx++; refreshFocus(); return; }
                if (code === KEY.ENTER) closeModal(true);
                return;

            case 'side':
                if (back) {
                    if (section !== 'home') { sideIdx = 1; showSection('home'); return; }
                    if (Date.now() - backArmed < 2500) { exitApp(); return; }
                    backArmed = Date.now();
                    toast('Pulsá Volver otra vez para salir de Tunerix');
                    return;
                }
                if (code === KEY.UP) { if (sideIdx > 0) sideIdx--; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (sideIdx < SIDE.length - 1) sideIdx++; refreshFocus(); return; }
                if (code === KEY.RIGHT) {
                    if (section === 'search') zone = 'search';
                    else if (rows.length) zone = prevZone === 'spot' ? 'spot' : 'rows';
                    refreshFocus();
                    return;
                }
                if (code === KEY.ENTER) { showSection(SIDE[sideIdx].id); return; }
                return;

            case 'search':
                if (back) {
                    if (sZone === 'res') { sZone = 'kb'; refreshFocus(); return; }
                    if (query) { query = query.slice(0, -1); renderResults(); refreshFocus(); return; }
                    zone = 'side'; refreshFocus(); return;
                }
                searchKey(code);
                return;

            case 'spot':
                if (back || code === KEY.LEFT && spotIdx === 0) { prevZone = 'spot'; zone = 'side'; refreshFocus(); return; }
                if (code === KEY.LEFT) { spotIdx--; refreshFocus(); return; }
                if (code === KEY.RIGHT) { if (spotIdx < $('spot-actions').children.length - 1) spotIdx++; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (rows.length) { zone = 'rows'; refreshFocus(); } return; }
                if (code === KEY.ENTER) {
                    var btn = $('spot-actions').children[spotIdx];
                    var a = btn && btn.getAttribute('data-act');
                    if (a === 'play') play(spotStation, listOfFocusedRow());
                    else if (a === 'open') { npList = listOfFocusedRow() || [spotStation]; openNp(spotStation); }
                    else if (a === 'fav') { toggleFav(spotStation); renderSpot(spotStation); refreshFocus(); }
                }
                return;

            case 'rows':
                var r = rows[rowIdx];
                if (back) { prevZone = 'rows'; zone = 'side'; refreshFocus(); return; }
                if (!r) return;
                if (code === KEY.LEFT) {
                    if (r.col > 0) r.col--;
                    else { prevZone = 'rows'; zone = 'side'; }
                    refreshFocus(); return;
                }
                if (code === KEY.RIGHT) { if (r.col < r.items.length - 1) { r.col++; refreshFocus(); } return; }
                if (code === KEY.UP) {
                    if (rowIdx > 0) rowIdx--;
                    else { zone = 'spot'; spotIdx = 0; }
                    refreshFocus(); return;
                }
                if (code === KEY.DOWN) { if (rowIdx < rows.length - 1) { rowIdx++; refreshFocus(); } return; }
                if (code === KEY.ENTER) { play(r.items[r.col], r.items); return; }
                return;
        }
    });

    // La app pasa a segundo plano (botón Home): se corta la TV; la radio sigue si el sistema lo permite
    document.addEventListener('visibilitychange', function () {
        if (document.hidden && tvStation) closeTv();
        if (!document.hidden && window.RemoteStations) RemoteStations.refresh(applyStations, { minMinutes: 10 });
    });

    // ---------------------------------------------------------------- datos remotos
    function applyStations() {
        regions = Catalog.regions();
        if (regions.indexOf(region) < 0) region = regions.indexOf(DEFAULT_REGION) >= 0 ? DEFAULT_REGION : regions[0];
        if (zone === 'rows' || zone === 'spot' || zone === 'side') {
            var keep = focusedStation();
            renderSide();
            if (section !== 'search') renderRows(keep && keep.id);
            refreshFocus();
        }
    }

    // ---------------------------------------------------------------- arranque
    document.documentElement.style.setProperty('--accent', '#bb5cff');
    renderSide();
    renderRows();
    renderSpot(focusedStation());
    zone = rows.length ? 'spot' : 'side';
    refreshFocus();
    if (window.RemoteStations) RemoteStations.refresh(applyStations);

    // Acceso para diagnóstico (consola / build de prueba)
    window.TunerixTV = {
        player: player,
        diag: toggleDiag,
        state: function () { var f = focusedStation(); return { zone: zone, section: section, region: region, row: rowIdx, col: rows[rowIdx] ? rows[rowIdx].col : -1, focus: f && f.id, playerState: playerState, current: current() && current().id }; },
        open: function (id) { var s = activeById(id); if (s) play(s); return !!s; },
    };
})();
