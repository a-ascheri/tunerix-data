#!/usr/bin/env node
// ============================================================
// HERRAMIENTA: stations.js → stations.json
//
// Si editás la lista en www/js/data/stations.js desde la PC,
// corré esto para regenerar el stations.json del repo:
//
//    node tools/stations-to-json.js
//
// Subí el stations.json resultante al repo de GitHub
// (mismo archivo que la app baja vía js/remote-stations.js).
//
// Detalles que maneja solo:
//   - Corre stations.js en una "página" de mentira y toma window.STATIONS.
//   - Las RegExp de meta.skip (imposibles en JSON) pasan a texto plano;
//     revive() en remote-stations.js las reconstruye de ese formato.
//   - Avisa si una radio rompe las reglas del validador de la app.
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'www', 'js', 'data', 'stations.js');
const OUT = path.join(ROOT, 'stations.json');

// Corre stations.js como si fuera el navegador y tomó window.STATIONS
const sandbox = { window: {}, console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'stations.js' });
const stations = sandbox.window.STATIONS;

if (!Array.isArray(stations) || stations.length === 0) {
    console.error('ERROR: window.STATIONS quedó vacío o ausente en www/js/data/stations.js');
    process.exit(1);
}

// JSON-friendly: RegExp → texto (fuente), funciones/undefined fuera
function jsonify(x) {
    if (x === undefined || typeof x === 'function') return null;
    if (x instanceof RegExp) return x.source;
    if (Array.isArray(x)) return x.map(jsonify).filter(v => v !== null);
    if (x && typeof x === 'object') {
        const o = {};
        for (const k of Object.keys(x)) {
            const v = jsonify(x[k]);
            if (v !== null && v !== undefined) o[k] = v;
        }
        return o;
    }
    return x;
}

// Chequeos suaves (los fuertes los hace la app al bajar el JSON)
const warnings = [];
const seen = new Set();
stations.forEach((s, i) => {
    if (!s || typeof s !== 'object') { warnings.push((i + 1) + ': no es un objeto'); return; }
    if (!/^[a-z0-9_-]{1,30}$/.test(s.id || '')) warnings.push((i + 1) + ': id inválido (' + s.id + ')');
    if (seen.has(s.id)) warnings.push((i + 1) + ': id repetido (' + s.id + ')');
    seen.add(s.id);
    if (!['fm', 'am', 'online', 'tv'].includes(s.band)) warnings.push((i + 1) + ': band fuera de fm/am/online/tv (' + s.band + ')');
    if (!/^#[0-9a-f]{3,8}$/i.test(s.accent || '')) warnings.push((i + 1) + ': accent falta o inválido (' + s.id + ')');
    [].concat(s.url || []).forEach(u => { if (!/^https?:\/\/\S+$/i.test(u || '')) warnings.push((i + 1) + ': url inválida (' + u + ')'); });
});

const list = stations.map(jsonify);
// Una radio por línea: diffs prolijos en GitHub
const body = list.map(s => JSON.stringify(s)).join(',\n  ');
fs.writeFileSync(OUT, '[\n  ' + body + '\n]\n', 'utf8');

if (warnings.length) {
    console.warn('Avisos (revisalos, la app los descarta si son graves):');
    for (const w of warnings) console.warn('  - ' + w);
}
console.log('OK → stations.json (' + list.length + ' radios) en ' + OUT);
