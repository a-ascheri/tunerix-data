# Tunerix para Samsung Tizen TV

Versión de Tunerix para televisores Samsung, **solo radios** (FM, AM y online), con
una interfaz pensada para el control remoto y la estética de la app Android (fondo
oscuro con micrófono de marca, tarjetas con acento por emisora, verde menta para el
foco, vidrio con desenfoque y barra flotante). El menú lateral está retraído por
defecto sin barra: solo quedan sueltos a la izquierda el micrófono de marca (1.5×,
alineado en altura con el logo TUNERIX) y, debajo a 30 px, la bandera del país
(1.5×); se abre con **◀** en la primera radio (soltando y volviendo a pulsar) o
con **Atrás**, se cierra con **▶**, y **Atrás** con el menú abierto pide
confirmación antes de salir; si se cancela, vuelve a la sección donde estaba sin
reabrir el menú. En **Buscar**, en cambio, **Atrás** abre el menú y
un segundo **Atrás** con el menú abierto vuelve a **Inicio**. El menú desplegado
es transparente (sin fondo, borde ni vidrio) y, al abrirse, el micrófono y la
bandera se desvanecen con una transición. En **Buscar** el campo muestra el
placeholder **Ingresá nombre o género**; la lupa y la tecla **Borrar** usan SVG
inline (no dependen de glifos de la TV), y la búsqueda arranca con el mismo
margen izquierdo que la info de la radio y se corre con el menú igual que el
contenido principal. Los resultados se ven de a 6 radios (3×2, tarjetas más
chicas); si hay más, se desplazan arriba/abajo con las flechas del control y
una flecha debajo de la tarjeta central indica que hay más resultados.
Al abrir la app se muestra el mismo splash que la app Android: fondo `#0b0b12`,
micrófono blanco centrado y **Tunerix** blanco debajo. Los scripts de la app se
cargan después del primer pintado para minimizar el cartel nativo *Tunerix
cargando* de Samsung (que no se puede quitar del todo en algunos modelos) y el
splash se desvanece recién cuando la pantalla ya está armada completa (menú,
filas, spotlight y foco), sin la pantalla intermedia de fondo + logo a medio
cargar.
Reusa el motor y los datos de `../app/www`.

Secciones del menú: **Buscar, Inicio, Radios FM, Radios AM, Radios online,
Seguir escuchando, Mis favoritas, País e Idioma** (6 idiomas, igual que la app
Android). La etiqueta **Todas** ya no está en el menú para no confundirla con
Radios FM / Radios AM; queda solo como fila de contenido en Inicio, que muestra
las filas Todas, Radios FM, Radios AM, Radios online y
Seguir escuchando (al final, hasta 10 radios). Al volver a abrir la app se
recuerda el último país elegido para las filas, y la última radio escuchada queda
en el spotlight lista para **Escuchar**, aunque pertenezca a otro país. Al elegir
un país o un idioma, el selector se cierra y la pantalla vuelve a donde estaba
(debajo del menú), sin volver a expandir el menú. El menú
lateral tiene el micrófono de marca con **SINTONIZATE**, es transparente (sin
fondo ni borde, sin atenuar el resto de la pantalla) y al abrirse el contenido
principal (spotlight, botones, etiquetas y filas) se corre a la derecha lo que
crece el menú (de 96 a 440 px) manteniendo siempre 96 px de separación con el
menú, mientras el logo de la esquina y el mini reproductor quedan fijos. Los botones de acción del
spotlight y de Sonando ahora usan el mismo fondo que las cards de radios (blanco
al enfocar). Los modales se ajustan al alto de su contenido (con
tope de pantalla y lista desplazable) y el cuadro de salida es sólido. En
**Sonando ahora** las radios del contexto se eligen con tarjetas debajo de la
información y los botones (◀ ▶ / OK; ▼ baja y ▲ sube), sin cambiar de radio con
▲ ▼ ni leyendas al pie; ese slider muestra 5 tarjetas completas entre márgenes
simétricos de 150 px, se corre de a una tarjeta y se frena al final sin cortar
tarjetas en los bordes;
**Volver** sigue cerrando la pantalla para navegar con el mini reproductor. La etiqueta roja del spotlight dice siempre **EN VIVO**.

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
    css/splash-tv.css splash de arranque (fondo oscuro + micrófono + Tunerix)
    js/tv-app.js      navegación con el control remoto (solo radios)
    js/tv-splash.js   carga los scripts tras el primer pintado y maneja el splash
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
