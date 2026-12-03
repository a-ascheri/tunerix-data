// ===========================================
// IDIOMAS DE LA INTERFAZ — español (base) + inglés, portugués, alemán, ruso, chino.
//
// Qué se traduce: textos de la app, géneros y nombres de países.
// Qué NO: nombres de emisoras ni títulos de canciones.
//
// Agregar/corregir un texto: editá DICT (una clave por texto, una columna por idioma).
// Agregar un género nuevo: si queda sin traducir se muestra tal cual está en stations.js.
// Agregar un idioma: sumalo a LANGS y creá su bloque en DICT y en GENRES.
// ===========================================
window.I18N = (() => {
    const LANGS = { es: 'Español', en: 'English', pt: 'Português', de: 'Deutsch', ru: 'Русский', zh: '中文' };
    const BASE = 'es';

    const DICT = {
        es: {
            live: 'En vivo', region: 'País', 'region.pick': 'Elegir país',
            'tab.all': 'Todas', 'tab.fm': 'FM', 'tab.am': 'AM', 'tab.online': 'Online', 'tab.tv': 'TV', 'tab.fav': '★ Favoritas',
            search: 'Buscar radio', 'search.ph': 'Buscar radio…', 'search.close': 'Cerrar búsqueda',
            lang: 'Idioma', 'lang.pick': 'Elegir idioma',
            volume: 'Volumen', playpause: 'Play / Pausa',
            'idle.title': 'Tunerix - Sintonizate', tagline: 'Tus Sintonías sin pausas',
            'st.loading': 'Cargando…', 'st.playing': 'Reproduciendo', 'st.paused': 'Pausado', 'st.error': 'Stream no disponible', 'st.idle': 'Listo',
            'empty.fav': 'Todavía no tenés favoritas. Tocá ☆ en una radio.',
            'empty.none': 'No hay radios en esta sección.',
            'empty.search': 'Ninguna radio coincide con “{q}”.',
            play: 'Reproducir {name}', fav: 'Favorita',
        },
        en: {
            live: 'Live', region: 'Country', 'region.pick': 'Choose country',
            'tab.all': 'All', 'tab.online': 'Online', 'tab.tv': 'TV', 'tab.fav': '★ Favorites',
            search: 'Search radio', 'search.ph': 'Search radio…', 'search.close': 'Close search',
            lang: 'Language', 'lang.pick': 'Choose language',
            volume: 'Volume', playpause: 'Play / Pause',
            'idle.title': 'Tunerix - Tune in', tagline: 'Your stations, non-stop',
            'st.loading': 'Loading…', 'st.playing': 'Playing', 'st.paused': 'Paused', 'st.error': 'Stream unavailable', 'st.idle': 'Ready',
            'empty.fav': 'You have no favorites yet. Tap ☆ on a station.',
            'empty.none': 'No stations in this section.',
            'empty.search': 'No station matches “{q}”.',
            play: 'Play {name}', fav: 'Favorite',
        },
        pt: {
            live: 'Ao vivo', region: 'País', 'region.pick': 'Escolher país',
            'tab.all': 'Todas', 'tab.online': 'Online', 'tab.tv': 'TV', 'tab.fav': '★ Favoritas',
            search: 'Buscar rádio', 'search.ph': 'Buscar rádio…', 'search.close': 'Fechar busca',
            lang: 'Idioma', 'lang.pick': 'Escolher idioma',
            volume: 'Volume', playpause: 'Play / Pausa',
            'idle.title': 'Tunerix - Sintonize', tagline: 'Suas estações sem pausas',
            'st.loading': 'Carregando…', 'st.playing': 'Tocando', 'st.paused': 'Pausado', 'st.error': 'Stream indisponível', 'st.idle': 'Pronto',
            'empty.fav': 'Você ainda não tem favoritas. Toque em ☆ em uma rádio.',
            'empty.none': 'Não há rádios nesta seção.',
            'empty.search': 'Nenhuma rádio corresponde a “{q}”.',
            play: 'Reproduzir {name}', fav: 'Favorita',
        },
        de: {
            live: 'Live', region: 'Land', 'region.pick': 'Land wählen',
            'tab.all': 'Alle', 'tab.online': 'Online', 'tab.tv': 'TV', 'tab.fav': '★ Favoriten',
            search: 'Sender suchen', 'search.ph': 'Sender suchen…', 'search.close': 'Suche schließen',
            lang: 'Sprache', 'lang.pick': 'Sprache wählen',
            volume: 'Lautstärke', playpause: 'Play / Pause',
            'idle.title': 'Tunerix - Einschalten', tagline: 'Deine Sender ohne Pause',
            'st.loading': 'Lädt…', 'st.playing': 'Läuft', 'st.paused': 'Pausiert', 'st.error': 'Stream nicht verfügbar', 'st.idle': 'Bereit',
            'empty.fav': 'Du hast noch keine Favoriten. Tippe bei einem Sender auf ☆.',
            'empty.none': 'Keine Sender in diesem Bereich.',
            'empty.search': 'Kein Sender passt zu „{q}“.',
            play: '{name} abspielen', fav: 'Favorit',
        },
        ru: {
            live: 'В эфире', region: 'Страна', 'region.pick': 'Выбрать страну',
            'tab.all': 'Все', 'tab.online': 'Онлайн', 'tab.tv': 'ТВ', 'tab.fav': '★ Избранное',
            search: 'Поиск радио', 'search.ph': 'Поиск радио…', 'search.close': 'Закрыть поиск',
            lang: 'Язык', 'lang.pick': 'Выбрать язык',
            volume: 'Громкость', playpause: 'Воспроизведение / Пауза',
            'idle.title': 'Tunerix - Настройтесь', tagline: 'Ваши станции без пауз',
            'st.loading': 'Загрузка…', 'st.playing': 'Играет', 'st.paused': 'Пауза', 'st.error': 'Поток недоступен', 'st.idle': 'Готово',
            'empty.fav': 'В избранном пока ничего нет. Нажмите ☆ на станции.',
            'empty.none': 'В этом разделе нет станций.',
            'empty.search': 'Нет станций по запросу «{q}».',
            play: 'Слушать {name}', fav: 'Избранное',
        },
        zh: {
            live: '直播', region: '国家', 'region.pick': '选择国家',
            'tab.all': '全部', 'tab.online': '在线', 'tab.tv': '电视', 'tab.fav': '★ 收藏',
            search: '搜索电台', 'search.ph': '搜索电台…', 'search.close': '关闭搜索',
            lang: '语言', 'lang.pick': '选择语言',
            volume: '音量', playpause: '播放 / 暂停',
            'idle.title': 'Tunerix - 收听', tagline: '你的电台，永不停播',
            'st.loading': '加载中…', 'st.playing': '正在播放', 'st.paused': '已暂停', 'st.error': '无法连接信号', 'st.idle': '就绪',
            'empty.fav': '你还没有收藏。点击电台上的 ☆ 即可收藏。',
            'empty.none': '此分类下没有电台。',
            'empty.search': '没有匹配“{q}”的电台。',
            play: '播放 {name}', fav: '收藏',
        },
    };

    // Géneros: la clave es el texto tal cual está en stations.js (español).
    // Solo se listan los idiomas donde cambia; el resto muestra la clave.
    const GENRES = {
        Pop: { ru: 'Поп', zh: '流行' },
        Rock: { ru: 'Рок', zh: '摇滚' },
        Hits: { pt: 'Sucessos', ru: 'Хиты', zh: '热门金曲' },
        Noticias: { en: 'News', pt: 'Notícias', de: 'Nachrichten', ru: 'Новости', zh: '新闻' },
        Deportes: { en: 'Sports', pt: 'Esportes', de: 'Sport', ru: 'Спорт', zh: '体育' },
        Variada: { en: 'Variety', de: 'Vielfalt', ru: 'Разное', zh: '综合' },
        'Pública': { en: 'Public', de: 'Öffentlich', ru: 'Общественное', zh: '公共' },
        Latina: { en: 'Latin', de: 'Latin', ru: 'Латино', zh: '拉丁' },
        Tango: { ru: 'Танго', zh: '探戈' },
        Alternativa: { en: 'Alternative', de: 'Alternativ', ru: 'Альтернатива', zh: '另类' },
        'Clásica': { en: 'Classical', pt: 'Clássica', de: 'Klassik', ru: 'Классика', zh: '古典' },
        Folklore: { en: 'Folk', pt: 'Folclore', ru: 'Фолк', zh: '民谣' },
        'Romántica': { en: 'Romantic', pt: 'Romântica', de: 'Romantisch', ru: 'Романтика', zh: '浪漫' },
        Infantiles: { en: 'Kids', pt: 'Infantil', de: 'Kinder', ru: 'Детское', zh: '儿童' },
        'Electrónica': { en: 'Electronic', pt: 'Eletrônica', de: 'Elektronisch', ru: 'Электроника', zh: '电子' },
        'Ecléctica': { en: 'Eclectic', pt: 'Eclética', de: 'Eklektisch', ru: 'Эклектика', zh: '多元' },
        Chill: { ru: 'Чилл', zh: '放松' },
        Ambient: { ru: 'Эмбиент', zh: '氛围' },
        Calm: { pt: 'Calmo', de: 'Ruhig', ru: 'Спокойная', zh: '平静' },
        House: { ru: 'Хаус', zh: '浩室' },
        'Acid Jazz': { ru: 'Эсид-джаз', zh: '酸爵士' },
        'J-Pop': { ru: 'Джей-поп' },
        Metal: { ru: 'Метал', zh: '金属' },
        Lounge: { ru: 'Лаунж', zh: '休闲' },
        Soul: { ru: 'Соул', zh: '灵魂乐' },
        Oldies: { pt: 'Antigas', ru: 'Ретро', zh: '经典老歌' },
        // ===== NUEVOS (BBC, España, Portugal, Rusia, China) =====
        'Noticias / Hablada': { en: 'News / Talk', pt: 'Notícias / Falada', de: 'Nachrichten / Talk', ru: 'Новости / Разговорная', zh: '新闻 / 脱口秀' },
        'Pop / Top 40': { en: 'Pop / Top 40', pt: 'Pop / Top 40', de: 'Pop / Top 40', ru: 'Поп / Топ-40', zh: '流行 / Top 40' },
        'Noticias / Magazine': { en: 'News / Magazine', pt: 'Notícias / Revista', de: 'Nachrichten / Magazin', ru: 'Новости / Журнал', zh: '新闻 / 杂志' },
        'Pop / Hits': { en: 'Pop / Hits', pt: 'Pop / Sucessos', de: 'Pop / Hits', ru: 'Поп / Хиты', zh: '流行 / 热门' },
        'Adult Contemporary': { en: 'Adult Contemporary', pt: 'Adulto Contemporâneo', de: 'Adult Contemporary', ru: 'Взрослая современная', zh: '成人当代' },
        'Clásica / Cultura': { en: 'Classical / Culture', pt: 'Clássica / Cultura', de: 'Klassik / Kultur', ru: 'Классика / Культура', zh: '古典 / 文化' },
        'Noticias / Deportes': { en: 'News / Sports', pt: 'Notícias / Esportes', de: 'Nachrichten / Sport', ru: 'Новости / Спорт', zh: '新闻 / 体育' },
        'Noticias / Música Portuguesa': { en: 'News / Portuguese Music', pt: 'Notícias / Música Portuguesa', de: 'Nachrichten / Portugiesische Musik', ru: 'Новости / Португальская музыка', zh: '新闻 / 葡萄牙音乐' },
        'Pop / Dance': { en: 'Pop / Dance', pt: 'Pop / Dance', de: 'Pop / Dance', ru: 'Поп / Дэнс', zh: '流行 / 舞曲' },
        'Pop Ruso': { en: 'Russian Pop', pt: 'Pop Russo', de: 'Russischer Pop', ru: 'Русский поп', zh: '俄罗斯流行' },
        'Noticias / Cultura': { en: 'News / Culture', pt: 'Notícias / Cultura', de: 'Nachrichten / Kultur', ru: 'Новости / Культура', zh: '新闻 / 文化' },
        'Música Tradicional China': { en: 'Traditional Chinese Music', pt: 'Música Tradicional Chinesa', de: 'Traditionelle Chinesische Musik', ru: 'Традиционная китайская музыка', zh: '中国传统音乐' },
    };

    let lang = BASE;
    const listeners = [];

    function t(key, vars) {
        let s = (DICT[lang] && DICT[lang][key]) || DICT[BASE][key] || key;
        if (vars) for (const k in vars) s = s.replace('{' + k + '}', vars[k]);
        return s;
    }

    function genre(g) {
        const m = GENRES[g];
        return (m && m[lang]) || g;
    }

    // Nombre del país en el idioma activo (el navegador/WebView ya los trae); si no, el de REGIONS
    function regionName(code) {
        try {
            const n = new Intl.DisplayNames([lang], { type: 'region' }).of(code.toUpperCase());
            if (n) return n;
        } catch (e) { /* sin Intl.DisplayNames */ }
        return (window.REGIONS && REGIONS[code]) || code;
    }

    // Aplica los textos a los elementos marcados en el HTML:
    // data-i18n (texto) · data-i18n-title · data-i18n-label (aria-label) · data-i18n-ph (placeholder)
    function apply() {
        document.documentElement.lang = lang;
        document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
        document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
        document.querySelectorAll('[data-i18n-label]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nLabel)); });
        document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    }

    function set(code) {
        if (!LANGS[code]) code = BASE;
        lang = code;
        apply();
        listeners.forEach(fn => fn(code));
    }

    return {
        LANGS, t, genre, regionName, apply, set,
        get lang() { return lang; },
        onChange(fn) { listeners.push(fn); },
    };
})();
