# Tunerix para Samsung Tizen TV

Versión de Tunerix para televisores Samsung, con una interfaz pensada para el
control remoto (menú lateral, spotlight, filas de tarjetas, TV a pantalla completa
con zapping). Reusa el motor y los datos de `../app/www`.

📖 **Guía completa** (qué instalar, cómo crear el certificado Samsung, compilar,
instalar, YouTube y Telefe): [`../docs/tizen-tv.md`](../docs/tizen-tv.md)

## Uso rápido

```bash
# macOS / Linux, con la TV prendida y en modo desarrollador
./build.sh --install --launch
```

```powershell
# Windows
.\build.ps1 -Install -Launch
```

Valores por defecto: perfil de firma `tunerix3-samsung`, TV `10.0.0.199:26101`.

## Probar en la PC

```powershell
cd tizen
.\dev.ps1
```

Arma en `tizen\build` el mismo contenido que el `.wgt` y lo sirve en
`http://127.0.0.1:8085/` para abrirlo con las DevTools. Requiere Node.js.
Opciones: `-Port`, `-NoOpen`, `-NoBundle` (ver la guía).

## Estructura

```
tizen/
  config.xml        Manifiesto: package "tunerixApp" (tienen que ser 10 caracteres), perfil tv-samsung
  icon.png          Ícono 512×512
  tv-ui/            Interfaz para TV (reemplaza el index.html de la app móvil)
    index.html
    css/tv.css
    js/tv-app.js      navegación con el control remoto
    js/tv-bridge.js   puente de YouTube y de Referer para Tizen
    js/tv-config.js   URL de la página de YouTube y del proxy de Referer
  build.sh          Build + firma + instalación (macOS/Linux)
  build.ps1         Lo mismo para Windows
  bundle.ps1        Arma el contenido de build/ (lo usan build.ps1 y dev.ps1)
  dev.ps1           Sirve build/ en local para probar sin TV
  dev-server.js     Servidor estático mínimo (Node.js, sin dependencias)
  build/            Salida temporal (no se versiona)
  Tunerix.wgt       Paquete firmado (no se versiona)
```

## Estado de los canales en la TV

| Tipo | Ejemplo | Estado |
|---|---|---|
| Radios (FM/AM/online) | Blue, Aspen | ✅ funcionan |
| TV HLS directo | Canal Trece | ✅ funciona |
| TV de YouTube | TN, América, C5N… | ⏳ funcionan cuando `docs/tv/yt.html` esté publicada con GitHub Pages ([guía, paso 7](../docs/tizen-tv.md#7-canales-de-youtube-página-del-reproductor)) |
| Telefe | Telefe | ⏳ funciona cuando esté publicado el proxy de Referer ([guía, paso 8](../docs/tizen-tv.md#8-telefe-proxy-de-referer)) |
