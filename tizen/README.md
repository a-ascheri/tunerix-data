# Tunerix para Samsung Tizen TV

Versión de Tunerix para televisores Samsung, **solo radios** (FM, AM y online), con
una interfaz pensada para el control remoto y la estética de la app Android (fondo
oscuro con micrófono de marca, tarjetas con acento por emisora, verde menta para el
foco, vidrio con desenfoque y barra flotante). El menú lateral está oculto por
defecto: se abre con **◀** en la primera radio (soltando y volviendo a pulsar) o con
**Atrás**, se cierra con **▶**, y **Atrás** con el menú abierto pide confirmación
antes de salir. Reusa el motor y los datos de `../app/www`.

Secciones del menú: **Buscar, Inicio, Todas, Radios FM, Radios AM, Radios online,
Seguir escuchando, Mis favoritas, País e Idioma** (6 idiomas, igual que la app
Android). Inicio muestra las filas Todas, Radios FM, Radios AM, Radios online y
Seguir escuchando (al final, hasta 10 radios). La última radio escuchada queda
seleccionada en el spotlight al volver a abrir la app, lista para **Escuchar**.

> Los canales de TV/YouTube se quitaron de la app Tizen: el control remoto no puede
> operar los controles nativos del iframe de YouTube (saltar anuncios incluido) y la
> API pública de YouTube no expone esa función.

📖 **Guía completa** (qué instalar, cómo crear el certificado Samsung, compilar e
instalar): [`../docs/tizen-tv.md`](../docs/tizen-tv.md)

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
    js/tv-app.js      navegación con el control remoto (solo radios)
  build.sh          Build + firma + instalación (macOS/Linux)
  build.ps1         Lo mismo para Windows
  bundle.ps1        Arma el contenido de build/ (lo usan build.ps1 y dev.ps1)
  dev.ps1           Sirve build/ en local para probar sin TV
  dev-server.js     Servidor estático mínimo (Node.js, sin dependencias)
  build/            Salida temporal (no se versiona)
  Tunerix.wgt       Paquete firmado (no se versiona)
```

## Estado

| Tipo | Ejemplo | Estado |
|---|---|---|
| Radios (FM/AM/online) | Blue, Aspen | ✅ funcionan |
| Canales de TV / YouTube | TN, América, Telefe… | ❌ no se muestran en la app Tizen (ver nota arriba) |
