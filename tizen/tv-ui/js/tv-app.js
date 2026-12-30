// ============================================================
// Tunerix · interfaz para Samsung Tizen TV
//
// Navegación 100 % con el control remoto, estilo apps de streaming:
//   - Menú lateral (Buscar, Inicio, FM, AM, Online, Seguir escuchando, Favoritas, País, Idioma)
//   - "Spotlight" arriba con la emisora enfocada y sus acciones
//   - Filas horizontales de tarjetas
//   - Pantalla "Sonando ahora" para radios + mini reproductor al seguir navegando
//
// Solo radios: los canales de TV/YouTube se quitaron porque en Samsung Tizen el
// control remoto no puede operar los controles nativos del iframe de YouTube y la
// API pública no permite saltar anuncios de forma fiable.
//
// Usa el MISMO motor que la APK (js/player.js, nowplaying) y los mismos datos
// (stations.json desde GitHub).
// Escrito en ES2017 para el Chromium 63 de Tizen 5.0 (sin ?. ni ??, ni flatMap).
// ============================================================
(function () {
    'use strict';

    // Vidrio del menú: si el motor soporta backdrop-filter (Chromium 76+) se usa
    // translúcido + blur; si no (Tizen 5.0 / Chromium 63), queda un gris sólido.
    (function () {
        var ok = false;
        try {
            ok = !!(window.CSS && CSS.supports &&
                (CSS.supports('backdrop-filter', 'blur(2px)') || CSS.supports('-webkit-backdrop-filter', 'blur(2px)')));
        } catch (e) { ok = false; }
        var m = /Chrome\/(\d+)/.exec(navigator.userAgent || '');
        if (m && parseInt(m[1], 10) < 76) ok = false;
        if (ok) document.documentElement.classList.add('has-blur');
    })();

    // ---------------------------------------------------------------- utilidades
    var $ = function (id) { return document.getElementById(id); };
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

    // ---------------------------------------------------------------- textos (6 idiomas, como la app Android)
    var TV_STR = {
        es: {
            navSearch: 'Buscar', navHome: 'Inicio', navFm: 'Radios FM', navAm: 'Radios AM',
            navOnline: 'Radios online', navRecent: 'Seguir escuchando', navFav: 'Mis favoritas',
            navRegion: 'País', navLang: 'Idioma',
            bandFm: 'Radio FM', bandAm: 'Radio AM', bandOnline: 'Radio online',
            rowAll: 'Todas', rowFm: 'Radios FM', rowAm: 'Radios AM',
            rowOnline: 'Radios online', rowFmRegion: 'Radios FM · {region}', rowAmRegion: 'Radios AM · {region}',
            rowOnlineRegion: 'Radios online · {region}', rowRecent: 'Seguir escuchando', rowFav: 'Radios favoritas',
            emptyFav: 'Todavía no tenés favoritas. Elegí una radio y marcá ★ Favorita.',
            emptyRecent: 'Todavía no escuchaste ninguna radio. Elegí una y empezá a escuchar.',
            emptyNone: 'No hay emisoras para {region} en esta sección. Probá otro país desde el menú.',
            spotNow: 'Sonando ahora', spotLive: 'En vivo', spotListen: 'Escuchar', spotFavAdd: 'Agregar a favoritas',
            spotFavOn: 'En favoritas', spotDesc: 'Escuchá {name} en vivo mientras seguís navegando.',
            spotIdleDesc: 'Radios en vivo.',
            statusPlaying: 'En vivo', statusLoading: 'Conectando…', statusPaused: 'En pausa',
            statusError: 'Sin señal', statusIdle: 'Listo',
            npPause: 'Pausar', npResume: 'Reanudar', npFav: 'Favorita', npFavOn: 'En favoritas',
            npGenreLive: '{genre} en vivo', npLive: 'En vivo',
            npError: 'La radio no responde ahora. Elegí otra emisora de la lista.',
            modalRegionTitle: 'Elegí el país', modalLangTitle: 'Elegí el idioma',
            exitTitle: '¿Querés salir de Tunerix?',
            exitText: 'La radio se detendrá y volverás al inicio de la TV.',
            exitCancel: 'Cancelar', exitExit: 'Salir',
            toastFavOff: 'Quitada de favoritas', toastFavOn: '★ Agregada a favoritas',
            toastRegion: 'País: {name}', toastLang: 'Idioma: {name}',
            searchHint: 'Ingresá nombre o género', searchFor: 'Resultados para "{q}"',
            searchNone: 'No encontramos nada con "{q}"',
            kbSpace: 'Espacio', kbDel: 'Borrar'
        },
        en: {
            navSearch: 'Search', navHome: 'Home', navFm: 'FM stations', navAm: 'AM stations',
            navOnline: 'Online stations', navRecent: 'Continue listening', navFav: 'My favorites',
            navRegion: 'Country', navLang: 'Language',
            bandFm: 'FM Radio', bandAm: 'AM Radio', bandOnline: 'Online radio',
            rowAll: 'All', rowFm: 'FM stations', rowAm: 'AM stations',
            rowOnline: 'Online stations', rowFmRegion: 'FM stations · {region}', rowAmRegion: 'AM stations · {region}',
            rowOnlineRegion: 'Online stations · {region}', rowRecent: 'Continue listening', rowFav: 'Favorite stations',
            emptyFav: 'You have no favorites yet. Pick a station and mark ★ Favorite.',
            emptyRecent: 'You have not listened to any station yet. Pick one and start listening.',
            emptyNone: 'No stations for {region} in this section. Try another country from the menu.',
            spotNow: 'Now playing', spotLive: 'Live', spotListen: 'Listen', spotFavAdd: 'Add to favorites',
            spotFavOn: 'In favorites', spotDesc: 'Listen to {name} live while you keep browsing.',
            spotIdleDesc: 'Live radio.',
            statusPlaying: 'Live', statusLoading: 'Connecting…', statusPaused: 'Paused',
            statusError: 'No signal', statusIdle: 'Ready',
            npPause: 'Pause', npResume: 'Resume', npFav: 'Favorite', npFavOn: 'In favorites',
            npGenreLive: '{genre} live', npLive: 'Live',
            npError: 'The station is not responding right now. Choose another station from the list.',
            modalRegionTitle: 'Choose country', modalLangTitle: 'Choose language',
            exitTitle: 'Leave Tunerix?',
            exitText: 'Playback will stop and you will return to the TV home screen.',
            exitCancel: 'Cancel', exitExit: 'Exit',
            toastFavOff: 'Removed from favorites', toastFavOn: '★ Added to favorites',
            toastRegion: 'Country: {name}', toastLang: 'Language: {name}',
            searchHint: 'Enter name or genre', searchFor: 'Results for "{q}"',
            searchNone: 'Nothing found for "{q}"',
            kbSpace: 'Space', kbDel: 'Delete'
        },
        pt: {
            navSearch: 'Buscar', navHome: 'Início', navFm: 'Rádios FM', navAm: 'Rádios AM',
            navOnline: 'Rádios online', navRecent: 'Continuar ouvindo', navFav: 'Minhas favoritas',
            navRegion: 'País', navLang: 'Idioma',
            bandFm: 'Rádio FM', bandAm: 'Rádio AM', bandOnline: 'Rádio online',
            rowAll: 'Todas', rowFm: 'Rádios FM', rowAm: 'Rádios AM',
            rowOnline: 'Rádios online', rowFmRegion: 'Rádios FM · {region}', rowAmRegion: 'Rádios AM · {region}',
            rowOnlineRegion: 'Rádios online · {region}', rowRecent: 'Continuar ouvindo', rowFav: 'Rádios favoritas',
            emptyFav: 'Você ainda não tem favoritas. Escolha uma rádio e marque ★ Favorita.',
            emptyRecent: 'Você ainda não ouviu nenhuma rádio. Escolha uma e comece a ouvir.',
            emptyNone: 'Não há rádios para {region} nesta seção. Tente outro país no menu.',
            spotNow: 'Tocando agora', spotLive: 'Ao vivo', spotListen: 'Ouvir', spotFavAdd: 'Adicionar às favoritas',
            spotFavOn: 'Nas favoritas', spotDesc: 'Ouça {name} ao vivo enquanto continua navegando.',
            spotIdleDesc: 'Rádios ao vivo.',
            statusPlaying: 'Ao vivo', statusLoading: 'Conectando…', statusPaused: 'Pausado',
            statusError: 'Sem sinal', statusIdle: 'Pronto',
            npPause: 'Pausar', npResume: 'Retomar', npFav: 'Favorita', npFavOn: 'Nas favoritas',
            npGenreLive: '{genre} ao vivo', npLive: 'Ao vivo',
            npError: 'A rádio não responde agora. Escolha outra emissora da lista.',
            modalRegionTitle: 'Escolher país', modalLangTitle: 'Escolher idioma',
            exitTitle: 'Sair do Tunerix?',
            exitText: 'A reprodução será interrompida e você voltará à tela inicial da TV.',
            exitCancel: 'Cancelar', exitExit: 'Sair',
            toastFavOff: 'Removida das favoritas', toastFavOn: '★ Adicionada às favoritas',
            toastRegion: 'País: {name}', toastLang: 'Idioma: {name}',
            searchHint: 'Digite nome ou gênero', searchFor: 'Resultados para "{q}"',
            searchNone: 'Nada encontrado para "{q}"',
            kbSpace: 'Espaço', kbDel: 'Apagar'
        },
        de: {
            navSearch: 'Suche', navHome: 'Start', navFm: 'FM-Sender', navAm: 'AM-Sender',
            navOnline: 'Online-Sender', navRecent: 'Weiterhören', navFav: 'Meine Favoriten',
            navRegion: 'Land', navLang: 'Sprache',
            bandFm: 'FM-Radio', bandAm: 'AM-Radio', bandOnline: 'Online-Radio',
            rowAll: 'Alle', rowFm: 'FM-Sender', rowAm: 'AM-Sender',
            rowOnline: 'Online-Sender', rowFmRegion: 'FM-Sender · {region}', rowAmRegion: 'AM-Sender · {region}',
            rowOnlineRegion: 'Online-Sender · {region}', rowRecent: 'Weiterhören', rowFav: 'Lieblingssender',
            emptyFav: 'Du hast noch keine Favoriten. Wähle einen Sender und markiere ★ Favorit.',
            emptyRecent: 'Du hast noch keinen Sender gehört. Wähle einen aus und starte.',
            emptyNone: 'Keine Sender für {region} in diesem Bereich. Wähle ein anderes Land im Menü.',
            spotNow: 'Läuft jetzt', spotLive: 'Live', spotListen: 'Anhören', spotFavAdd: 'Zu Favoriten hinzufügen',
            spotFavOn: 'In Favoriten', spotDesc: 'Höre {name} live, während du weiter stöberst.',
            spotIdleDesc: 'Live-Radio.',
            statusPlaying: 'Live', statusLoading: 'Verbinde…', statusPaused: 'Pausiert',
            statusError: 'Kein Signal', statusIdle: 'Bereit',
            npPause: 'Pause', npResume: 'Fortsetzen', npFav: 'Favorit', npFavOn: 'In Favoriten',
            npGenreLive: '{genre} live', npLive: 'Live',
            npError: 'Der Sender antwortet gerade nicht. Wähle einen anderen Sender aus der Liste.',
            modalRegionTitle: 'Land wählen', modalLangTitle: 'Sprache wählen',
            exitTitle: 'Tunerix verlassen?',
            exitText: 'Die Wiedergabe wird gestoppt und du kehrst zum TV-Startbildschirm zurück.',
            exitCancel: 'Abbrechen', exitExit: 'Beenden',
            toastFavOff: 'Aus Favoriten entfernt', toastFavOn: '★ Zu Favoriten hinzugefügt',
            toastRegion: 'Land: {name}', toastLang: 'Sprache: {name}',
            searchHint: 'Name oder Genre eingeben', searchFor: 'Ergebnisse für "{q}"',
            searchNone: 'Nichts gefunden für "{q}"',
            kbSpace: 'Leertaste', kbDel: 'Löschen'
        },
        ru: {
            navSearch: 'Поиск', navHome: 'Главная', navFm: 'FM-радио', navAm: 'AM-радио',
            navOnline: 'Онлайн-радио', navRecent: 'Продолжить слушать', navFav: 'Избранное',
            navRegion: 'Страна', navLang: 'Язык',
            bandFm: 'FM-радио', bandAm: 'AM-радио', bandOnline: 'Онлайн-радио',
            rowAll: 'Все', rowFm: 'FM-радио', rowAm: 'AM-радио',
            rowOnline: 'Онлайн-радио', rowFmRegion: 'FM-радио · {region}', rowAmRegion: 'AM-радио · {region}',
            rowOnlineRegion: 'Онлайн-радио · {region}', rowRecent: 'Продолжить слушать', rowFav: 'Избранные радио',
            emptyFav: 'В избранном пока ничего нет. Выберите радио и нажмите ★.',
            emptyRecent: 'Вы ещё не слушали радио. Выберите станцию и начните слушать.',
            emptyNone: 'Нет радио для {region} в этом разделе. Попробуйте другую страну в меню.',
            spotNow: 'Сейчас играет', spotLive: 'В эфире', spotListen: 'Слушать', spotFavAdd: 'Добавить в избранное',
            spotFavOn: 'В избранном', spotDesc: 'Слушайте {name} в эфире, продолжая просматривать.',
            spotIdleDesc: 'Радио в эфире.',
            statusPlaying: 'В эфире', statusLoading: 'Подключение…', statusPaused: 'Пауза',
            statusError: 'Нет сигнала', statusIdle: 'Готово',
            npPause: 'Пауза', npResume: 'Продолжить', npFav: 'В избранное', npFavOn: 'В избранном',
            npGenreLive: '{genre} в эфире', npLive: 'В эфире',
            npError: 'Радио сейчас не отвечает. Выберите другое радио из списка.',
            modalRegionTitle: 'Выбрать страну', modalLangTitle: 'Выбрать язык',
            exitTitle: 'Выйти из Tunerix?',
            exitText: 'Воспроизведение остановится, и вы вернётесь на главный экран ТВ.',
            exitCancel: 'Отмена', exitExit: 'Выйти',
            toastFavOff: 'Удалено из избранного', toastFavOn: '★ Добавлено в избранное',
            toastRegion: 'Страна: {name}', toastLang: 'Язык: {name}',
            searchHint: 'Введите название или жанр', searchFor: 'Результаты для "{q}"',
            searchNone: 'Ничего не найдено по "{q}"',
            kbSpace: 'Пробел', kbDel: 'Стереть'
        },
        zh: {
            navSearch: '搜索', navHome: '首页', navFm: 'FM 电台', navAm: 'AM 电台',
            navOnline: '在线电台', navRecent: '继续收听', navFav: '我的收藏',
            navRegion: '国家', navLang: '语言',
            bandFm: 'FM 电台', bandAm: 'AM 电台', bandOnline: '在线电台',
            rowAll: '全部', rowFm: 'FM 电台', rowAm: 'AM 电台',
            rowOnline: '在线电台', rowFmRegion: 'FM 电台 · {region}', rowAmRegion: 'AM 电台 · {region}',
            rowOnlineRegion: '在线电台 · {region}', rowRecent: '继续收听', rowFav: '收藏电台',
            emptyFav: '你还没有收藏。选择电台并标记 ★ 收藏。',
            emptyRecent: '你还没有听过任何电台。选择一个开始收听。',
            emptyNone: '{region} 此分类下没有电台。请在菜单中选择其他国家。',
            spotNow: '正在播放', spotLive: '直播', spotListen: '收听', spotFavAdd: '添加到收藏',
            spotFavOn: '已收藏', spotDesc: '在继续浏览时收听 {name} 直播。',
            spotIdleDesc: '直播电台。',
            statusPlaying: '直播', statusLoading: '连接中…', statusPaused: '已暂停',
            statusError: '无信号', statusIdle: '就绪',
            npPause: '暂停', npResume: '继续', npFav: '收藏', npFavOn: '已收藏',
            npGenreLive: '{genre} 直播', npLive: '直播',
            npError: '电台暂时没有响应。请从列表中选择其他电台。',
            modalRegionTitle: '选择国家', modalLangTitle: '选择语言',
            exitTitle: '退出 Tunerix？',
            exitText: '播放将停止，您将返回电视主屏幕。',
            exitCancel: '取消', exitExit: '退出',
            toastFavOff: '已从收藏中移除', toastFavOn: '★ 已添加到收藏',
            toastRegion: '国家：{name}', toastLang: '语言：{name}',
            searchHint: '输入名称或类型', searchFor: '“{q}”的搜索结果',
            searchNone: '未找到与“{q}”匹配的内容',
            kbSpace: '空格', kbDel: '删除'
        }
    };
    function langCode() {
        return (window.I18N && I18N.lang && TV_STR[I18N.lang]) ? I18N.lang : 'es';
    }
    function tr(key, vars) {
        var dict = TV_STR[langCode()] || TV_STR.es;
        var s = dict[key] != null ? dict[key] : (TV_STR.es[key] != null ? TV_STR.es[key] : key);
        if (vars) for (var k in vars) s = s.replace('{' + k + '}', vars[k]);
        return s;
    }
    function genreLabel(g) {
        if (!g) return '';
        try { if (window.I18N && I18N.genre) return I18N.genre(g); } catch (e) {}
        return g;
    }
    function hexToRgb(hex) {
        var h = String(hex || '#bb5cff').replace('#', '');
        if (h.length === 3) h = h.replace(/(.)/g, '$1$1');
        var n = parseInt(h.slice(0, 6), 16);
        if (isNaN(n)) n = 0xbb5cff;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgba(hex, a) { var c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
    function setAccent(el, hex) {
        var accent = hex || '#bb5cff';
        el.style.setProperty('--accent', accent);
        el.style.setProperty('--accent-soft', rgba(accent, .22));
        el.style.setProperty('--accent-border', rgba(accent, .55));
        el.style.setProperty('--accent-glow', rgba(accent, .35));
    }
    function regionName(code) {
        if (window.I18N && I18N.regionName) {
            try { var n = I18N.regionName(code); if (n) return n; } catch (e) {}
        }
        return (window.REGIONS && REGIONS[code]) || String(code || '').toUpperCase();
    }
    function bandLabel(s) {
        return s.band === 'fm' ? tr('bandFm') : s.band === 'am' ? tr('bandAm') : tr('bandOnline');
    }
    function isTv(s) { return !!s && s.band === 'tv'; }
    // Países que tienen al menos una radio activa (excluye países que solo tengan TV).
    function activeRegions() {
        var have = {};
        Catalog.active().forEach(function (s) { if (!isTv(s)) have[Catalog.regionOf(s)] = true; });
        return Catalog.regions().filter(function (code) { return have[code]; });
    }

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
    var savedLang = null;
    try { savedLang = RadioStorage.loadLang(); } catch (e) { savedLang = null; }
    if (window.I18N) I18N.set(I18N.LANGS[savedLang] ? savedLang : 'es');

    var favorites = RadioStorage.loadFavorites();
    var RECENT_KEY = 'tunerix.tv.recents';
    var LAST_KEY = 'tunerix.tv.last';
    var RECENT_MAX = 10;
    var recents = [];
    try { recents = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') || []; } catch (e) { recents = []; }

    var regions = activeRegions();
    var region = RadioStorage.loadRegion();
    if (regions.indexOf(region) < 0) region = regions.indexOf(DEFAULT_REGION) >= 0 ? DEFAULT_REGION : regions[0];
    var lastId = null;
    try { lastId = localStorage.getItem(LAST_KEY); } catch (e) { lastId = null; }
    var lastStation = lastId ? activeById(lastId) : null;

    var section = 'home';
    var zone = 'spot';            // side | spot | rows | search | np | modal | exit | empty
    var prevZone = 'rows';        // a dónde volver al cerrar el menú lateral
    var rows = [];                // [{ title, sub, items, col, el, track, cards }]
    var rowIdx = 0;
    var spotIdx = 0;
    var spotStation = null;
    var heroLast = false;         // el spotlight muestra la última radio aunque no sea del país elegido
    var sideIdx = 1;

    // ---------------------------------------------------------------- reproductor
    var playerState = 'idle';
    var lastTrack = null;
    var npList = [];              // radios que se muestran como tarjetas en "Sonando ahora"

    var player = createPlayer($('audio-player'), onState, onTrack);
    var current = function () { return player.current; };

    // ---------------------------------------------------------------- menú lateral
    var ICONS = {
        search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
        home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
        fm: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
        am: '<path d="M4 18 12 4l8 14M7 13h10"/><circle cx="12" cy="20" r="1"/>',
        online: '<circle cx="12" cy="12" r="3"/><path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7"/>',
        recent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
        fav: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
        region: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
        lang: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    };
    var SIDE = [
        { id: 'search', key: 'navSearch' },
        { id: 'home', key: 'navHome' },
        { id: 'fm', key: 'navFm' },
        { id: 'am', key: 'navAm' },
        { id: 'online', key: 'navOnline' },
        { id: 'recent', key: 'navRecent' },
        { id: 'fav', key: 'navFav' },
        { id: 'region', key: 'navRegion' },
        { id: 'lang', key: 'navLang' },
    ];
    function renderSide() {
        var ul = $('side-list');
        ul.innerHTML = '';
        SIDE.forEach(function (it, i) {
            var li = document.createElement('li');
            li.className = 'side-item' + (it.id === section ? ' current' : '');
            li.innerHTML = '<svg viewBox="0 0 24 24">' + ICONS[it.id] + '</svg><span>' + esc(tr(it.key)) + '</span>';
            it.el = li;
            ul.appendChild(li);
        });
        var reg = $('side-region');
        reg.innerHTML = '';
        reg.appendChild(flagImg(region));
        var sp = document.createElement('span');
        sp.textContent = regionName(region);
        reg.appendChild(sp);
        var fl = $('side-float-flag');
        if (fl) { fl.innerHTML = ''; fl.appendChild(flagImg(region)); }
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
        for (var i = 0; i < all.length; i++) if (all[i].id === id && !isTv(all[i])) return all[i];
        return null;
    }
    function allStations() {
        return Catalog.byRegion(region).filter(function (s) { return !isTv(s); });
    }
    function recentStations() {
        return recents.map(activeById).filter(function (s) { return s && !isTv(s); }).slice(0, RECENT_MAX);
    }
    function buildRows() {
        var out = [];
        var push = function (title, items, opts) {
            if (!items || !items.length) return;
            out.push({ title: title, sub: (opts && opts.sub) || (items.length + ''), items: items, col: 0 });
        };
        var regName = regionName(region);
        var fm = Catalog.byBand('fm', region);
        var am = Catalog.byBand('am', region);
        var on = Catalog.byBand('online', region);
        var all = allStations();
        var favs = Catalog.active().filter(function (s) { return !isTv(s) && favorites.has(s.id); });
        if (section === 'home') {
            // Orden pedido: Todas, Radios FM, Radios AM, Radios online y Seguir escuchando al final.
            push(tr('rowAll'), all);
            push(tr('rowFm'), fm);
            push(tr('rowAm'), am);
            push(tr('rowOnline'), on);
            push(tr('rowRecent'), recentStations(), { sub: '' });
        } else if (section === 'fm' || section === 'am' || section === 'online') {
            var list = section === 'fm' ? fm : section === 'am' ? am : on;
            var key = section === 'fm' ? 'rowFmRegion' : section === 'am' ? 'rowAmRegion' : 'rowOnlineRegion';
            push(tr(key, { region: regName }), list);
            byGenre(list).forEach(function (g) { if (g.items.length < list.length) push(genreLabel(g.genre), g.items); });
        } else if (section === 'recent') {
            push(tr('rowRecent'), recentStations(), { sub: '' });
        } else if (section === 'fav') {
            push(tr('rowFav'), favs);
        }
        return out;
    }

    function cardEl(s) {
        var c = document.createElement('div');
        c.className = 'card';
        c.setAttribute('data-id', s.id);
        setAccent(c, s.accent);
        c.innerHTML =
            '<span class="card-freq">' + esc(s.freq || bandLabel(s)) + '</span>' +
            '<span class="card-fav"' + (favorites.has(s.id) ? '' : ' hidden') + '>★</span>' +
            '<div class="card-art">' +
                '<div class="card-logo"></div><div class="card-emoji"></div>' +
            '</div>' +
            '<div class="card-name">' + esc(s.name) + '</div>' +
            '<div class="card-sub">' + esc(genreLabel(s.genre) || bandLabel(s)) + '</div>' +
            '<span class="card-playing"></span>';
        paintLogo(c.querySelector('.card-logo'), s, c.querySelector('.card-emoji'));
        return c;
    }

    function renderRows(keepId) {
        var wrap = $('rows');
        wrap.innerHTML = '';
        rows = buildRows();
        $('browse').classList.toggle('is-empty', !rows.length);
        if (!rows.length) {
            var msg = section === 'fav' ? tr('emptyFav')
                : section === 'recent' ? tr('emptyRecent')
                : tr('emptyNone', { region: regionName(region) });
            wrap.innerHTML = '<div class="row"><div class="empty-row">' + esc(msg) + '</div></div>';
            wrap.style.transform = 'translate3d(0,0,0)';
            lastY = 0;
        }
        rows.forEach(function (r, ri) {
            var row = document.createElement('div');
            row.className = 'row';
            row.innerHTML = '<div class="row-title">' + esc(r.title) + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</div>';
            var track = document.createElement('div');
            track.className = 'row-track';
            r.cards = r.items.map(function (s, ci) {
                var c = cardEl(s);
                if (keepId && s.id === keepId && rowIdx === ri) r.col = ci;
                track.appendChild(c);
                return c;
            });
            row.appendChild(track);
            r.el = row; r.track = track; r.x = null;
            row.style.height = ROW_H + 'px';
            wrap.appendChild(row);
        });
        if (rowIdx >= rows.length) rowIdx = Math.max(0, rows.length - 1);
        if (rows.length) lastY = null;
        markPlaying();
    }

    var CARD_W = 300, CARD_GAP = 30, ROW_H = 440;
    var lastY = null;
    function layoutRows() {
        var y = 0;
        for (var i = 0; i < rowIdx && i < rows.length; i++) y += ROW_H;
        if (y !== lastY) { $('rows').style.transform = 'translate3d(0,' + (-y) + 'px,0)'; lastY = y; }
        rows.forEach(function (r) {
            var x = -r.col * (CARD_W + CARD_GAP);
            if (r.x !== x) { r.track.style.transform = 'translate3d(' + x + 'px,0,0)'; r.x = x; }
        });
    }

    // ---------------------------------------------------------------- spotlight
    function spotActions(s) {
        if (!s) return [];
        var playingThis = current() && current().id === s.id && (playerState === 'playing' || playerState === 'loading');
        var main = playingThis
            ? { id: 'open', label: tr('spotNow'), icon: '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' }
            : { id: 'play', label: tr('spotListen'), icon: '<path d="M8 5v14l11-7z"/>' };
        var fav = favorites.has(s.id)
            ? { id: 'fav', label: tr('spotFavOn'), icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>', on: true }
            : { id: 'fav', label: tr('spotFavAdd'), icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="none" stroke="currentColor" stroke-width="2"/>' };
        return [main, fav];
    }
    function renderSpot(s) {
        spotStation = s || null;
        var acts = $('spot-actions');
        if (!s) {
            $('spot-kicker').textContent = '';
            $('spot-title').textContent = 'Tunerix';
            $('spot-meta').innerHTML = '';
            $('spot-desc').textContent = tr('spotIdleDesc');
            acts.innerHTML = '';
            setBackdrop(null);
            return;
        }
        var isCur = current() && current().id === s.id;
        // Etiqueta roja del spotlight: siempre "En vivo" (efecto sala de radio en emisión).
        $('spot-kicker').textContent = tr('spotLive');
        $('spot-title').textContent = s.name;
        var meta = [];
        if (s.freq) meta.push(esc(s.freq));
        if (s.genre) meta.push(esc(genreLabel(s.genre)));
        meta.push(esc(regionName(Catalog.regionOf(s))));
        $('spot-meta').innerHTML = meta.join('<span class="dot"></span>');
        var desc;
        if (isCur && lastTrack && lastTrack.title) desc = '♪ ' + lastTrack.title + (lastTrack.artist ? ' — ' + lastTrack.artist : '');
        else desc = tr('spotDesc', { name: s.name });
        $('spot-desc').textContent = desc;
        acts.innerHTML = '';
        spotActions(s).forEach(function (a) {
            var b = document.createElement('div');
            b.className = 'btn' + (a.on ? ' on' : '');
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
        setAccent(document.documentElement, s && s.accent);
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
        var sideOn = zone === 'side';   // el cartel de salida tapa el menú, igual que el modal de país/idioma
        $('side').classList.toggle('open', sideOn);
        if (zone === 'side') {
            if (sideIdx < 0) sideIdx = 0;
            if (sideIdx >= SIDE.length) sideIdx = SIDE.length - 1;
            setFocusEl(SIDE[sideIdx].el);
        } else if (zone === 'rows') {
            var r = rows[rowIdx];
            if (!r) { zone = rows.length ? 'rows' : 'empty'; return refreshFocus(); }
            layoutRows();
            setFocusEl(r.cards[r.col]);
            scheduleSpot(r.items[r.col]);
        } else if (zone === 'spot') {
            layoutRows();
            var fs = focusedStation();
            if (fs && !heroLast && spotStation !== fs) { clearTimeout(spotT); renderSpot(fs); }
            var btns = $('spot-actions').children;
            if (!btns.length) { zone = rows.length ? 'rows' : 'empty'; return refreshFocus(); }
            if (spotIdx >= btns.length) spotIdx = btns.length - 1;
            setFocusEl(btns[spotIdx]);
        } else if (zone === 'search') {
            searchFocus();
        } else if (zone === 'np') {
            if (npArea === 'cards' && npCards.length) {
                if (npCardIdx >= npCards.length) npCardIdx = npCards.length - 1;
                layoutNpCards();
                setFocusEl(npCards[npCardIdx]);
            } else {
                var nb = $('np-actions').children;
                if (npIdx >= nb.length) npIdx = nb.length - 1;
                setFocusEl(nb[npIdx]);
            }
        } else if (zone === 'modal') {
            modalFocus();
        } else if (zone === 'exit') {
            exitFocus();
        } else {
            setFocusEl(null);
        }
    }

    // Abre el menú lateral (oculto por defecto) guardando desde dónde se abrió.
    function openSide(fromZone) {
        if (zone === 'side') return;
        prevZone = fromZone || (zone === 'spot' || zone === 'rows' || zone === 'search' || zone === 'empty' ? zone : 'rows');
        var cur = -1;
        SIDE.forEach(function (it, i) { if (it.id === section) cur = i; });
        if (cur >= 0) sideIdx = cur;
        zone = 'side';
        refreshFocus();
    }
    function closeSide() {
        if (section === 'search') zone = 'search';
        else if (prevZone === 'empty' || !rows.length) zone = 'empty';
        else zone = prevZone === 'spot' ? 'spot' : 'rows';
        refreshFocus();
    }

    // ---------------------------------------------------------------- secciones
    function showSection(id) {
        if (id === 'region' || id === 'lang') { openModal(id); return; }
        heroLast = false;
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
        spotIdx = 0;
        renderRows();
        if (rows.length) { zone = 'rows'; renderSpot(focusedStation()); }
        else { zone = 'empty'; renderSpot(null); }
        refreshFocus();
    }

    // ---------------------------------------------------------------- favoritas / recientes
    function toggleFav(s) {
        if (!s) return;
        if (favorites.has(s.id)) { favorites.delete(s.id); toast(tr('toastFavOff')); }
        else { favorites.add(s.id); toast(tr('toastFavOn')); }
        RadioStorage.saveFavorites(favorites);
        var marks = document.querySelectorAll('.card[data-id="' + s.id + '"] .card-fav');
        for (var i = 0; i < marks.length; i++) marks[i].hidden = !favorites.has(s.id);
    }
    function addRecent(s) {
        recents = [s.id].concat(recents.filter(function (id) { return id !== s.id; })).slice(0, RECENT_MAX);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(recents)); } catch (e) {}
    }
    function setLast(s) {
        if (!s) return;
        try { localStorage.setItem(LAST_KEY, s.id); } catch (e) {}
    }

    // ---------------------------------------------------------------- reproducir
    function npListFor(s, list) {
        var arr = (list || []).filter(function (x) { return !isTv(x); });
        if (arr.indexOf(s) < 0) arr = Catalog.byBand(s.band, Catalog.regionOf(s)).filter(function (x) { return !isTv(x); });
        return arr.length ? arr : [s];
    }
    function play(s, list) {
        if (!s || isTv(s)) return;
        addRecent(s);
        setLast(s);
        npList = npListFor(s, list);
        if (!(current() && current().id === s.id && (playerState === 'playing' || playerState === 'loading'))) {
            lastTrack = null;
            player.play(s);
        }
        openNp(s);
    }
    function listOfFocusedRow() { var r = rows[rowIdx]; return r ? r.items : null; }

    function onState(state, station) {
        playerState = state;
        markPlaying();
        renderMini();
        if (!$('np').classList.contains('hidden')) renderNpStatus();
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
        var active = cur && (playerState === 'playing' || playerState === 'loading');
        var cards = document.querySelectorAll('.card');
        for (var i = 0; i < cards.length; i++) {
            var isCur = !!active && cards[i].getAttribute('data-id') === cur.id;
            var loading = isCur && playerState === 'loading';
            cards[i].classList.toggle('playing', isCur);
            cards[i].classList.toggle('loading', loading);
            var pl = cards[i].querySelector('.card-playing');
            if (pl) pl.innerHTML = loading
                ? '<span class="spinner"></span>'
                : (isCur ? '<span class="eq"><i></i><i></i><i></i><i></i></span>' : '');
        }
    }

    // ---------------------------------------------------------------- mini reproductor
    function renderMini() {
        var cur = current();
        var show = cur && playerState !== 'idle' && $('np').classList.contains('hidden');
        var m = $('mini');
        m.classList.toggle('hidden', !show);
        if (!show) return;
        setAccent(m, cur.accent);
        m.setAttribute('data-state', playerState);
        var logo = $('mini-logo');
        if (logo.getAttribute('data-id') !== cur.id) { logo.setAttribute('data-id', cur.id); logo.style.backgroundImage = ''; logo.textContent = ''; paintLogo(logo, cur); }
        $('mini-status').textContent = statusText(playerState);
        $('mini-name').textContent = cur.name;
        $('mini-track').textContent = lastTrack && lastTrack.title ? lastTrack.title + (lastTrack.artist ? ' — ' + lastTrack.artist : '') : (cur.freq || '');
        m.querySelector('.eq').classList.toggle('paused', playerState !== 'playing');
    }
    function statusText(st) {
        return st === 'playing' ? tr('statusPlaying') : st === 'loading' ? tr('statusLoading')
            : st === 'paused' ? tr('statusPaused') : st === 'error' ? tr('statusError')
            : st === 'idle' ? tr('statusIdle') : '';
    }

    // ---------------------------------------------------------------- "Sonando ahora"
    var npIdx = 0;
    var npStation = null;
    var npArea = 'actions';       // actions | cards
    var npCardIdx = 0;
    var npCards = [];
    function openNp(s, keepNav) {
        npStation = s;
        $('np').classList.remove('hidden');
        setAccent($('np'), s.accent);
        var logo = $('np-logo-art');
        logo.style.backgroundImage = ''; logo.textContent = '';
        paintLogo(logo, s);
        $('np-name').textContent = s.name;
        $('np-meta').textContent = [s.freq, genreLabel(s.genre), regionName(Catalog.regionOf(s))].filter(Boolean).join('  ·  ');
        if (!keepNav) {
            npArea = 'actions';
            npIdx = 0;
            npCardIdx = Math.max(0, npList.indexOf(s));
        }
        renderNpPicker();
        renderNpActions();
        renderNpStatus();
        renderNpTrack();
        zone = 'np';
        renderMini();
        refreshFocus();
    }
    function renderNpActions() {
        var s = npStation;
        var a = $('np-actions');
        var on = playerState === 'playing' || playerState === 'loading';
        a.innerHTML =
            '<div class="btn" data-act="toggle" data-mode="' + (on ? 'pause' : 'play') + '"><svg viewBox="0 0 24 24">' + (on ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>') + '</svg>' + (on ? tr('npPause') : tr('npResume')) + '</div>' +
            '<div class="btn' + (favorites.has(s.id) ? ' on' : '') + '" data-act="fav"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"' + (favorites.has(s.id) ? '' : ' fill="none" stroke="currentColor" stroke-width="2"') + '/></svg>' + (favorites.has(s.id) ? tr('npFavOn') : tr('npFav')) + '</div>';
        if (zone === 'np') refreshFocus();
    }
    function renderNpStatus() {
        var st = $('np-status');
        $('np').setAttribute('data-state', playerState);
        var ind = playerState === 'loading'
            ? '<span class="spinner"></span>'
            : '<span class="eq' + (playerState === 'playing' ? '' : ' paused') + '"><i></i><i></i><i></i><i></i></span>';
        st.innerHTML = ind + esc(statusText(playerState) || tr('statusIdle'));
        if (npStation) {
            var mode = (playerState === 'playing' || playerState === 'loading') ? 'pause' : 'play';
            var b = $('np-actions').querySelector('[data-act="toggle"]');
            if (b && b.getAttribute('data-mode') !== mode) renderNpActions();
        }
        if (playerState === 'error') $('np-track').innerHTML = '<small>' + esc(tr('npError')) + '</small>';
    }
    function renderNpTrack() {
        var t = $('np-track');
        if (lastTrack && lastTrack.title) t.innerHTML = esc(lastTrack.title) + (lastTrack.artist ? '<small>' + esc(lastTrack.artist) + '</small>' : '');
        else t.innerHTML = '<small>' + esc(npStation && npStation.genre ? tr('npGenreLive', { genre: genreLabel(npStation.genre) }) : tr('npLive')) + '</small>';
    }
    function renderNpPicker() {
        var track = $('np-picker-track');
        track.innerHTML = '';
        npCards = [];
        npList.forEach(function (s) {
            var c = cardEl(s);
            npCards.push(c);
            track.appendChild(c);
        });
        if (npCardIdx >= npCards.length) npCardIdx = Math.max(0, npCards.length - 1);
        layoutNpCards();
        markPlaying();
    }
    // Selector de "Sonando ahora": 5 tarjetas de 300 px + 4 separaciones de
    // 30 px = 1620 px, exactamente el ancho entre los márgenes de 150 px.
    // Se desplaza de a una tarjeta (330 px) como las filas de Inicio y se frena
    // al final para que las últimas 5 queden completas contra el margen derecho.
    var NP_CARD_W = CARD_W, NP_CARD_GAP = CARD_GAP;
    function layoutNpCards() {
        var track = $('np-picker-track');
        if (!track) return;
        var viewport = $('np-picker-viewport');
        var vw = viewport ? viewport.clientWidth : 0;
        var total = npCards.length ? npCards.length * (NP_CARD_W + NP_CARD_GAP) - NP_CARD_GAP : 0;
        var x = npCardIdx * (NP_CARD_W + NP_CARD_GAP);
        var maxX = vw ? Math.max(0, total - vw) : x;
        if (x > maxX) x = maxX;
        track.style.transform = 'translate3d(' + (-x) + 'px,0,0)';
    }
    function closeNp() {
        $('np').classList.add('hidden');
        heroLast = false;
        zone = rows.length ? 'rows' : 'empty';
        if (section === 'search') zone = 'search';
        renderMini();
        if (spotStation) renderSpot(spotStation);
        refreshFocus();
    }
    function npPlayAt(i) {
        if (i < 0 || i >= npList.length) return;
        var next = npList[i];
        if (!next || isTv(next)) return;
        npCardIdx = i;
        // Si ya es la radio actual, Enter reanuda si está en pausa/error; si suena, no reinicia.
        if (current() && current().id === next.id) {
            if (playerState !== 'playing' && playerState !== 'loading') player.toggle();
            return;
        }
        lastTrack = null;
        addRecent(next);
        setLast(next);
        player.play(next);
        openNp(next, true);
    }

    // ---------------------------------------------------------------- búsqueda
    var KB = [];
    var KB_ICONS = {
        del: '<path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="M12.5 10l5 5M17.5 10l-5 5"/>'
    };
    (function () {
        var chars = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
        for (var i = 0; i < chars.length; i += 6) KB.push(chars.slice(i, i + 6).map(function (c) { return { k: c, label: c }; }));
        KB.push([{ k: ' ', key: 'kbSpace', wide: true }, { k: '\b', key: 'kbDel', wide: true, icon: 'del' }]);
    })();
    var query = '', sZone = 'kb', kbR = 0, kbC = 0, resIdx = 0, resItems = [], resCards = [];
    // Resultados en grilla de 3 columnas × 2 filas visibles (6 radios); si hay más
    // se desplaza en vertical de a una fila y se muestra la flecha abajo.
    var SEARCH_COLS = 3, SEARCH_VISIBLE_ROWS = 2, SEARCH_ROW_GAP = 28, SEARCH_CARD_H = 287;
    var searchScrollRow = 0, renderedQuery = null;
    function renderSearch() {
        var kb = $('keyboard');
        $('search-placeholder').textContent = tr('searchHint');
        kb.innerHTML = '';
        KB.forEach(function (row) {
            row.forEach(function (key) {
                var d = document.createElement('div');
                d.className = 'key' + (key.wide ? ' wide' : '') + (key.icon ? ' key-icon' : '');
                if (key.icon) {
                    d.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + KB_ICONS[key.icon] + '</svg><span>' + esc(tr(key.key)) + '</span>';
                } else {
                    d.textContent = key.key ? tr(key.key) : key.label;
                }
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
            return !isTv(s) && norm(s.name + ' ' + (s.freq || '') + ' ' + (s.genre || '') + ' ' + genreLabel(s.genre) + ' ' + regionName(Catalog.regionOf(s))).indexOf(q) >= 0;
        }).slice(0, 12) : [];
        if (q !== renderedQuery) { renderedQuery = q; resIdx = 0; searchScrollRow = 0; }
        $('search-field').classList.toggle('empty', !query);
        var title = $('search-title');
        if (!q) {
            title.hidden = true;
            title.textContent = '';
        } else {
            title.hidden = false;
            title.textContent = resItems.length ? tr('searchFor', { q: query }) : tr('searchNone', { q: query });
        }
        resCards = resItems.map(function (s) { var c = cardEl(s); box.appendChild(c); return c; });
        markPlaying();
        if (resIdx >= resItems.length) resIdx = Math.max(0, resItems.length - 1);
        layoutSearchResults();
    }
    function layoutSearchResults() {
        var track = $('search-results');
        var vp = $('search-results-viewport');
        var more = $('search-more');
        if (!track || !vp) return;
        var count = resCards.length;
        var totalRows = Math.ceil(count / SEARCH_COLS);
        var cardH = (count && resCards[0].offsetHeight) ? resCards[0].offsetHeight : SEARCH_CARD_H;
        var maxRow = Math.max(0, totalRows - SEARCH_VISIBLE_ROWS);
        var focusRow = Math.floor(resIdx / SEARCH_COLS);
        if (focusRow < searchScrollRow) searchScrollRow = focusRow;
        if (focusRow >= searchScrollRow + SEARCH_VISIBLE_ROWS) searchScrollRow = focusRow - SEARCH_VISIBLE_ROWS + 1;
        if (searchScrollRow > maxRow) searchScrollRow = maxRow;
        if (searchScrollRow < 0) searchScrollRow = 0;
        // Alto exacto de 2 filas (con su separación) para no cortar tarjetas.
        vp.style.height = (cardH * SEARCH_VISIBLE_ROWS + SEARCH_ROW_GAP) + 'px';
        var y = searchScrollRow * (cardH + SEARCH_ROW_GAP);
        track.style.transform = 'translate3d(0,' + (-y) + 'px,0)';
        // La flecha solo se muestra si hay más radios abajo de las 6 visibles.
        if (more) more.classList.toggle('hidden', !(count > SEARCH_VISIBLE_ROWS * SEARCH_COLS && searchScrollRow < maxRow));
    }
    function searchFocus() {
        layoutSearchResults();
        if (sZone === 'res' && resCards.length) setFocusEl(resCards[resIdx]);
        else { sZone = 'kb'; setFocusEl(KB[kbR][kbC].el); }
    }
    function searchKey(code) {
        if (sZone === 'kb') {
            var wideRow = KB[kbR].length === 2;
            if (code === KEY.LEFT) { if (kbC > 0) kbC--; else { openSide('search'); return; } }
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
            var cols = SEARCH_COLS;
            if (code === KEY.LEFT) { if (resIdx % cols === 0) { sZone = 'kb'; kbC = KB[kbR].length - 1; } else resIdx--; }
            else if (code === KEY.RIGHT) { if (resIdx % cols < cols - 1 && resIdx < resItems.length - 1) resIdx++; }
            else if (code === KEY.UP) { if (resIdx >= cols) resIdx -= cols; }
            else if (code === KEY.DOWN) { if (resIdx + cols < resItems.length) resIdx += cols; }
            else if (code === KEY.ENTER) { play(resItems[resIdx], resItems); return; }
        }
        refreshFocus();
    }

    // ---------------------------------------------------------------- país / idioma
    var modalIdx = 0, modalItems = [], modalCodes = [], modalType = 'region';
    function openModal(type) {
        modalType = type === 'lang' ? 'lang' : 'region';
        var ul = $('modal-list');
        ul.innerHTML = '';
        if (modalType === 'lang') {
            var langs = window.I18N ? Object.keys(I18N.LANGS) : ['es'];
            var curLang = (window.I18N && I18N.lang) || 'es';
            modalCodes = langs;
            modalItems = langs.map(function (code) {
                var li = document.createElement('li');
                li.className = 'modal-item' + (code === curLang ? ' current' : '');
                var badge = document.createElement('span');
                badge.className = 'modal-code';
                badge.textContent = code.toUpperCase();
                li.appendChild(badge);
                li.appendChild(document.createTextNode((I18N.LANGS && I18N.LANGS[code]) || code));
                ul.appendChild(li);
                return li;
            });
            modalIdx = Math.max(0, langs.indexOf(curLang));
            $('modal-title').textContent = tr('modalLangTitle');
        } else {
            regions = activeRegions();
            modalCodes = regions;
            modalItems = regions.map(function (code) {
                var li = document.createElement('li');
                li.className = 'modal-item' + (code === region ? ' current' : '');
                li.appendChild(flagImg(code));
                li.appendChild(document.createTextNode(regionName(code)));
                ul.appendChild(li);
                return li;
            });
            modalIdx = Math.max(0, regions.indexOf(region));
            $('modal-title').textContent = tr('modalRegionTitle');
        }
        $('modal').classList.remove('hidden');
        // Ojo: no pisar prevZone (el modal se abre desde el menú). Así al cerrar
        // País/Idioma sabemos si volver al spotlight, a las filas, a la búsqueda o al vacío.
        zone = 'modal';
        refreshFocus();
    }
    function modalFocus() {
        var wrap = $('modal-list-wrap');
        var viewH = wrap ? wrap.clientHeight : 0;
        var offset = Math.max(0, modalIdx - 4) * 78;
        // No desplazar más de lo que mide la lista: si no, queda un hueco debajo.
        var maxOffset = viewH ? Math.max(0, modalItems.length * 78 - viewH) : offset;
        if (offset > maxOffset) offset = maxOffset;
        $('modal-list').style.transform = 'translateY(' + (-offset) + 'px)';
        setFocusEl(modalItems[modalIdx]);
    }
    // Cierra País/Idioma o el cartel de salida volviendo a la pantalla que estaba
    // debajo del menú (spotlight, filas, búsqueda o vacía), sin reabrirlo.
    function returnToScreen() {
        $('modal').classList.add('hidden');
        $('exit-modal').classList.add('hidden');
        if (section === 'search') zone = 'search';
        else if (!rows.length) zone = 'empty';
        else zone = prevZone === 'spot' ? 'spot' : 'rows';
        refreshFocus();
    }
    function closeModal(pick) {
        if (pick && modalCodes[modalIdx]) {
            if (modalType === 'lang') {
                var code = modalCodes[modalIdx];
                if (code !== ((window.I18N && I18N.lang) || 'es')) {
                    RadioStorage.saveLang(code);
                    if (window.I18N) I18N.set(code);
                    applyLanguage();
                    toast(tr('toastLang', { name: (I18N.LANGS && I18N.LANGS[code]) || code }));
                }
                returnToScreen();
                return;
            }
            if (modalCodes[modalIdx] !== region) {
                region = modalCodes[modalIdx];
                RadioStorage.saveRegion(region);
                renderSide();
                if (section === 'search') {
                    if (!$('search').classList.contains('hidden')) renderSearch();
                } else {
                    var keep = focusedStation();
                    renderRows(keep && keep.id);
                    if (heroLast && lastStation) renderSpot(lastStation);
                    else if (rows.length) renderSpot(focusedStation());
                    else renderSpot(null);
                }
                toast(tr('toastRegion', { name: regionName(region) }));
            }
            returnToScreen();
            return;
        }
        returnToScreen();
    }

    // Aplica el idioma elegido a todo lo que está en pantalla (menú, filas, spotlight, NP, mini, textos fijos).
    function applyLanguage() {
        renderSide();
        updateStaticTexts();
        if (!$('search').classList.contains('hidden')) renderSearch();
        if (section !== 'search') {
            var keep = focusedStation();
            renderRows(keep && keep.id);
            if (heroLast && lastStation) renderSpot(lastStation);
            else if (rows.length) renderSpot(focusedStation());
            else renderSpot(null);
        }
        if (npStation && !$('np').classList.contains('hidden')) {
            $('np-name').textContent = npStation.name;
            $('np-meta').textContent = [npStation.freq, genreLabel(npStation.genre), regionName(Catalog.regionOf(npStation))].filter(Boolean).join('  ·  ');
            renderNpPicker();
            renderNpActions();
            renderNpStatus();
            renderNpTrack();
        }
        renderMini();
    }
    function updateStaticTexts() {
        var searchPh = $('search-placeholder'); if (searchPh) searchPh.textContent = tr('searchHint');
        var exitTitle = $('exit-title'); if (exitTitle) exitTitle.textContent = tr('exitTitle');
        var exitText = $('exit-text'); if (exitText) exitText.textContent = tr('exitText');
        var exitCancel = $('exit-cancel'); if (exitCancel) exitCancel.textContent = tr('exitCancel');
        var exitExit = $('exit-exit'); if (exitExit) exitExit.textContent = tr('exitExit');
        var modalTitle = $('modal-title');
        if (modalTitle && !$('modal').classList.contains('hidden')) {
            modalTitle.textContent = tr(modalType === 'lang' ? 'modalLangTitle' : 'modalRegionTitle');
        }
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

    // ---------------------------------------------------------------- confirmación de salida
    var exitIdx = 0;
    function exitBtns() { return $('exit-modal').querySelectorAll('.exit-btn'); }
    function exitFocus() {
        var btns = exitBtns();
        if (!btns.length) return;
        if (exitIdx >= btns.length) exitIdx = btns.length - 1;
        setFocusEl(btns[exitIdx]);
    }
    function openExitDialog() {
        exitIdx = 0;   // arranca en "Cancelar"
        $('exit-modal').classList.remove('hidden');
        zone = 'exit';
        refreshFocus();
    }
    function closeExitDialog() {
        returnToScreen();
    }
    function exitApp() {
        try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* fuera de la TV */ }
    }
    function exitAction() {
        var btns = exitBtns();
        var act = btns[exitIdx] && btns[exitIdx].getAttribute('data-act');
        if (act === 'exit') exitApp();
        else closeExitDialog();
    }

    // ---------------------------------------------------------------- teclado del control
    var lastBackTs = 0;
    var leftEdgeLock = false;   // frena el ◀ mantenido en la primera radio antes de abrir el menú
    // Atrás: desde cualquier sección abre el menú. Con el menú abierto, en
    // Buscar un segundo Atrás vuelve a Inicio; en el resto pide confirmación
    // para salir. En "Sonando ahora" primero cierra esa pantalla.
    function handleBack() {
        var now = Date.now();
        if (now - lastBackTs < 150) return;   // evita duplicado keydown + tizenhwkey
        lastBackTs = now;
        if (zone === 'exit') { closeExitDialog(); return; }
        if (zone === 'np') { closeNp(); return; }
        if (zone === 'modal') { closeModal(false); return; }
        if (zone === 'search') { openSide('search'); return; }
        if (zone === 'side') {
            if (section === 'search') showSection('home');
            else openExitDialog();
            return;
        }
        if (zone === 'spot') { openSide('spot'); return; }
        if (zone === 'rows') { openSide('rows'); return; }
        if (zone === 'empty') { openSide('empty'); return; }
        openSide('rows');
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
        if (document.documentElement.classList.contains('splash-open')) return;   // todavía está el splash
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
            }
            return;
        }
        if (code === KEY.STOP) {
            if (current()) { player.stop(); renderMini(); }
            return;
        }
        var back = code === KEY.BACK || code === KEY.ESC;
        if (back) { handleBack(); return; }

        switch (zone) {
            case 'exit':
                if (code === KEY.LEFT || code === KEY.RIGHT) {
                    var ebtns = exitBtns();
                    if (ebtns.length) {
                        if (code === KEY.LEFT) exitIdx = Math.max(0, exitIdx - 1);
                        else exitIdx = Math.min(ebtns.length - 1, exitIdx + 1);
                        refreshFocus();
                    }
                    return;
                }
                if (code === KEY.ENTER) { exitAction(); return; }
                return;

            case 'np':
                if (npArea === 'cards') {
                    if (code === KEY.LEFT) { if (npCardIdx > 0) { npCardIdx--; refreshFocus(); } return; }
                    if (code === KEY.RIGHT) { if (npCardIdx < npCards.length - 1) { npCardIdx++; refreshFocus(); } return; }
                    if (code === KEY.UP) { npArea = 'actions'; refreshFocus(); return; }
                    if (code === KEY.ENTER) { npPlayAt(npCardIdx); return; }
                    return;
                }
                var nb = $('np-actions').children;
                if (code === KEY.LEFT) { if (npIdx > 0) { npIdx--; refreshFocus(); } return; }
                if (code === KEY.RIGHT) { if (npIdx < nb.length - 1) { npIdx++; refreshFocus(); } return; }
                if (code === KEY.DOWN) { if (npCards.length) { npArea = 'cards'; refreshFocus(); } return; }
                if (code === KEY.ENTER) {
                    var act = nb[npIdx] && nb[npIdx].getAttribute('data-act');
                    if (act === 'toggle') { player.toggle(); }
                    else if (act === 'fav') { toggleFav(npStation); renderNpActions(); }
                }
                return;

            case 'modal':
                if (code === KEY.UP) { if (modalIdx > 0) modalIdx--; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (modalIdx < modalItems.length - 1) modalIdx++; refreshFocus(); return; }
                if (code === KEY.ENTER) closeModal(true);
                return;

            case 'side':
                if (code === KEY.UP) { if (sideIdx > 0) sideIdx--; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (sideIdx < SIDE.length - 1) sideIdx++; refreshFocus(); return; }
                // ◀ no cierra el menú (límite físico): solo ▶ vuelve a la sección/slider.
                if (code === KEY.LEFT) return;
                if (code === KEY.RIGHT) { closeSide(); return; }
                if (code === KEY.ENTER) { showSection(SIDE[sideIdx].id); return; }
                return;

            case 'search':
                searchKey(code);
                return;

            case 'empty':
                if (code === KEY.LEFT) {
                    if (e.repeat || leftEdgeLock) return;
                    openSide('empty');
                }
                return;

            case 'spot':
                if (code === KEY.LEFT) {
                    if (spotIdx === 0) {
                        if (e.repeat || leftEdgeLock) return;
                        openSide('spot'); return;
                    }
                    spotIdx--;
                    if (spotIdx === 0) leftEdgeLock = true;
                    refreshFocus(); return;
                }
                if (code === KEY.RIGHT) { if (spotIdx < $('spot-actions').children.length - 1) spotIdx++; refreshFocus(); return; }
                if (code === KEY.DOWN) { if (rows.length) { heroLast = false; zone = 'rows'; refreshFocus(); } return; }
                if (code === KEY.ENTER) {
                    var btn = $('spot-actions').children[spotIdx];
                    var a = btn && btn.getAttribute('data-act');
                    if (a === 'play') play(spotStation, listOfFocusedRow());
                    else if (a === 'open') { npList = npListFor(spotStation, listOfFocusedRow()); openNp(spotStation); }
                    else if (a === 'fav') { toggleFav(spotStation); renderSpot(spotStation); refreshFocus(); }
                }
                return;

            case 'rows':
                var r = rows[rowIdx];
                if (!r) return;
                if (code === KEY.LEFT) {
                    if (r.col > 0) {
                        r.col--;
                        // al llegar a la primera radio, el botón mantenido frena acá (no abre el menú)
                        if (r.col === 0) leftEdgeLock = true;
                        refreshFocus(); return;
                    }
                    if (e.repeat || leftEdgeLock) return;   // seguir apretado en la primera radio
                    openSide('rows'); return;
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

    // Al soltar ◀ se limpia la bandera: recién con una nueva pulsación se puede abrir el menú.
    document.addEventListener('keyup', function (e) {
        if (e.keyCode === KEY.LEFT) leftEdgeLock = false;
    });

    // La radio sigue sonando si el sistema lo permite al pasar a segundo plano
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && window.RemoteStations) RemoteStations.refresh(applyStations, { minMinutes: 10 });
    });

    // Tecla física "Volver" en Tizen TV (llega como tizenhwkey, no keydown)
    document.addEventListener('tizenhwkey', function (e) {
        if (!e || e.keyName !== 'back') return;
        if (document.documentElement.classList.contains('splash-open')) return;   // todavía está el splash
        handleBack();
    });

    // ---------------------------------------------------------------- datos remotos
    function applyStations() {
        regions = activeRegions();
        if (regions.indexOf(region) < 0) region = regions.indexOf(DEFAULT_REGION) >= 0 ? DEFAULT_REGION : regions[0];
        if (zone === 'rows' || zone === 'spot' || zone === 'side' || zone === 'empty') {
            var keep = focusedStation();
            renderSide();
            if (section !== 'search') {
                renderRows(keep && keep.id);
                if (!rows.length) {
                    if (zone !== 'side' && zone !== 'exit' && zone !== 'modal') zone = 'empty';
                    renderSpot(null);
                } else if (zone === 'empty') {
                    zone = 'rows';
                    renderSpot(focusedStation());
                }
            }
            refreshFocus();
        }
    }

    // ---------------------------------------------------------------- arranque
    setAccent(document.documentElement, '#bb5cff');
    updateStaticTexts();
    renderSide();
    renderRows();
    // El país guardado manda para las filas. La última radio escuchada queda en el
    // spotlight lista para "Escuchar", aunque pertenezca a otro país.
    if (lastStation && rows.length) {
        var r0 = rows[0];
        for (var li = 0; li < r0.items.length; li++) {
            if (r0.items[li].id === lastStation.id) { r0.col = li; break; }
        }
    }
    spotIdx = 0;
    heroLast = !!(lastStation && focusedStation() !== lastStation);
    renderSpot(lastStation || focusedStation());
    zone = (rows.length || lastStation) ? 'spot' : 'empty';
    refreshFocus();
    if (window.RemoteStations) RemoteStations.refresh(applyStations);

    // Acceso para diagnóstico (consola / build de prueba)
    window.TunerixTV = {
        player: player,
        diag: toggleDiag,
        state: function () {
            var f = focusedStation();
            return {
                zone: zone, section: section, region: region, row: rowIdx,
                col: rows[rowIdx] ? rows[rowIdx].col : -1,
                focus: (zone === 'spot' && spotStation) ? spotStation.id : (f && f.id),
                sideOpen: $('side').classList.contains('open'),
                exitOpen: !$('exit-modal').classList.contains('hidden'),
                modalOpen: !$('modal').classList.contains('hidden'),
                lang: (window.I18N && I18N.lang) || 'es',
                npArea: zone === 'np' ? npArea : null,
                npCard: zone === 'np' ? npCardIdx : -1,
                npCards: zone === 'np' ? npCards.length : 0,
                playerState: playerState, current: current() && current().id
            };
        },
        back: handleBack,
        open: function (id) { var s = activeById(id); if (s) play(s); return !!s; },
    };

    // La pantalla ya está completa (menú, filas, spotlight, foco): tv-splash.js puede desvanecer el splash.
    if (window.TunerixTVSplash && window.TunerixTVSplash.ready) window.TunerixTVSplash.ready();
})();
