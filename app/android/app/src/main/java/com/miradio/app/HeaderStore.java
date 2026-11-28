package com.miradio.app;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * Buzón de headers HTTP por ítem (Referer, User-Agent, etc.).
 *
 * JS manda `headers` en cada play() → el plugin los deja acá → el servicio los lee
 * EN CADA createDataSource() (cuando Exo arma el downloader para el ítem actual).
 * Así cada media item viaja con SUS headers: Telefe exige Referer propio, las radios
 * van sin ellos y no se contaminan entre sí.
 *
 * Mismo proceso, hilos distintos: volatile + copias defensivas.
 */
public final class HeaderStore {

    private static volatile Map<String, String> headers = Collections.emptyMap();

    private HeaderStore() {}

    /** Reemplaza el set de headers (null o vacío = limpiar). */
    public static void set(Map<String, String> h) {
        if (h == null || h.isEmpty()) {
            headers = Collections.emptyMap();
        } else {
            headers = new HashMap<>(h);   // copia: nadie del afuera muta el map vivo
        }
    }

    /** Snapshot por copia: lo que devuelve NO cambia si después llega otro set(). */
    public static Map<String, String> get() {
        Map<String, String> h = headers;
        return h.isEmpty() ? Collections.emptyMap() : new HashMap<>(h);
    }
}
