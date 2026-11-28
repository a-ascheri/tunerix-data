// ===========================================
// CONFIGURACIÓN GENERAL DE LA APP
// Punteros y flags que conviene tocar sin meterse en la lógica.
// ===========================================
window.TUNERIX = {
    // stations.json en el repo (RAW): fuente única de radios y endpoints.
    // Cambia acá si movés el repo o pasás a otro branches/hosting.
    stationsUrl: 'https://raw.githubusercontent.com/a-ascheri/tunerix-data/main/stations.json',

    // 🧪 PRUEBA: true → la app ARRANCA con solo 3 radios del respaldo local;
    // si ves el resto en la lista, el JSON remoto llegó bien. Terminada la
    // prueba, volvé a false y recompilá.
    pruebaSoloNube: false,
};
