// ===========================================
// CATÁLOGO — PAÍSES Y FILTROS
// La lista de emisoras vive en js/data/stations.js (respaldo local) y en
// stations.json del repo (fuente única, la baja js/remote-stations.js).
// Este archivo solo los CONSUME: agregar/quitar radios NO es acá.
// ===========================================

// ===========================================
// region: código de país en minúsculas (ar, uy, cl…). Las FM/AM que no lo
//         declaran son 'ar'. Las 'tv' y 'online' también llevan país (la solapa TV y Online siguen al país elegido).
// Bandera: img/flags/<nombre del país>.png (argentina.png, estados-unidos.png) o <código>.png (ar.png)
// Un país aparece en el selector si tiene al menos una radio FM/AM, un canal de TV o una online activa.
// ===========================================
window.REGIONS = {
    ar: 'Argentina', uy: 'Uruguay', cl: 'Chile', py: 'Paraguay', bo: 'Bolivia', br: 'Brasil',
    pe: 'Perú', co: 'Colombia', ve: 'Venezuela', ec: 'Ecuador', mx: 'México',
    us: 'Estados Unidos', es: 'España', gb: 'Reino Unido', pt: 'Portugal', ru: 'Rusia', cn: 'China',
    it: 'Italia', fr: 'Francia', de: 'Alemania',
    ca: 'Canadá', jp: 'Japón', gr: 'Grecia',
};
window.DEFAULT_REGION = 'ar';

// ===========================================
// Filtros que usa la app. Bandas válidas: 'fm' | 'am' | 'online' | 'tv'
//   - fm/am:  radios de un país (ar, us…). Entran en Todas y en su pestaña.
//   - online: con país (region). En la pestaña Online, filtrada por el país elegido.
//   - tv:     canales de TV (HLS .m3u8 o YouTube) de un país. Solo en la pestaña TV, filtrada por país.
// ===========================================
window.Catalog = {
    // Activas (disabled: true queda fuera), en el orden del array
    active() { return STATIONS.filter(s => !s.disabled); },

    // País de una emisora; online ahora SÍ tiene país (region) y se filtra en la pestaña Online
    regionOf(s) {
        return s.region || DEFAULT_REGION;
    },

    // Países con radios FM/AM o canales de TV activos, en el orden de REGIONS
    regions() {
        const have = new Set(this.active().map(s => this.regionOf(s)).filter(Boolean));
        return Object.keys(REGIONS).filter(c => have.has(c));
    },

    // FM/AM de un país (online y tv fuera: tienen su propia pestaña)
    byRegion(region) { return this.active().filter(s => s.band !== 'tv' && this.regionOf(s) === region); },

    // Emisoras por banda: online TAMBIÉN respeta el país elegido; fm, am y tv lo respetan
    byBand(band, region) {
        if (band === 'online') return this.active().filter(s => s.band === 'online' && this.regionOf(s) === region);
        if (band === 'tv') return this.active().filter(s => s.band === 'tv' && this.regionOf(s) === region);
        return this.byRegion(region).filter(s => s.band === band);
    },
};
