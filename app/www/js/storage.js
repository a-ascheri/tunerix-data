// Persistencia de favoritas. Si algún día hay backend/cuenta, solo se cambia este archivo.
window.RadioStorage = (() => {
    const KEY = 'radio-mvp:favorites';
    const REGION_KEY = 'radio-mvp:region';
    const LANG_KEY = 'radio-mvp:lang';
    return {
        loadLang() {
            try { return localStorage.getItem(LANG_KEY); } catch (e) { return null; }
        },
        saveLang(code) {
            try { localStorage.setItem(LANG_KEY, code); } catch (e) {}
        },
        loadRegion() {
            try { return localStorage.getItem(REGION_KEY); } catch (e) { return null; }
        },
        saveRegion(code) {
            try { localStorage.setItem(REGION_KEY, code); } catch (e) {}
        },
        loadFavorites() {
            try { return new Set(JSON.parse(localStorage.getItem(KEY)) || []); }
            catch (e) { return new Set(); }
        },
        saveFavorites(set) {
            try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch (e) {}
        },
    };
})();
