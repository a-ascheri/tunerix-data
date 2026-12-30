# Tunerix en Samsung Tizen TV — guía completa

Guía paso a paso para compilar, firmar e instalar Tunerix en un televisor Samsung
(Tizen) desde cero. Está escrita a partir de lo que realmente funcionó con la TV de
prueba: Samsung 2020, modelo `4300`, Tizen 5.5, en `10.0.0.199`.

> **Nota (dic 2026):** la app Tizen quedó **solo para radios**. Los canales de
> TV/YouTube se quitaron porque en la TV el control remoto no puede operar los
> controles nativos del iframe de YouTube (incluido "Saltar anuncio") y la API
> pública de YouTube no expone esa función. Las secciones 7 y 8 quedan como
> referencia histórica y ya no se usan en la app.

> **Resumen de lo importante**
> - La firma **no se puede saltear**, ni siquiera en modo desarrollador.
> - El certificado genérico de Tizen **no sirve**: la TV pide un **certificado Samsung**.
> - El certificado Samsung queda atado al **DUID** de cada TV. El DUID se obtiene
>   con `sdb` y **no** es el `uuid:` que muestra la TV en la red.
> - El `package` de `tizen/config.xml` tiene que tener **exactamente 10 caracteres
>   alfanuméricos** (hoy `tunerixApp`).

---

## Índice

1. [Qué hay que instalar](#1-qué-hay-que-instalar)
2. [Activar el modo desarrollador en la TV](#2-activar-el-modo-desarrollador-en-la-tv)
3. [Conectar la PC con la TV](#3-conectar-la-pc-con-la-tv)
4. [Obtener el DUID de la TV](#4-obtener-el-duid-de-la-tv)
5. [Crear el certificado Samsung](#5-crear-el-certificado-samsung)
6. [Compilar e instalar](#6-compilar-e-instalar)
7. [Canales de YouTube: página del reproductor](#7-canales-de-youtube-página-del-reproductor)
8. [Telefe: proxy de Referer](#8-telefe-proxy-de-referer)
9. [Errores frecuentes](#9-errores-frecuentes)
10. [Cómo está armada la app de TV](#10-cómo-está-armada-la-app-de-tv)

---

## 1. Qué hay que instalar

### 1.1 Tizen Studio CLI (obligatorio)

Es la línea de comandos de Samsung: empaqueta (`tizen package`), instala
(`tizen install`) y se conecta con la TV (`sdb`). **No hace falta el IDE completo.**

| Sistema | Instalador |
|---|---|
| macOS   | https://download.tizen.org/sdk/Installer/tizen-studio_6.1/web-cli_Tizen_Studio_6.1_macos-64.bin |
| Windows | https://download.tizen.org/sdk/Installer/tizen-studio_6.1/web-cli_Tizen_Studio_6.1_windows-64.exe |
| Linux   | https://download.tizen.org/sdk/Installer/tizen-studio_6.1/web-cli_Tizen_Studio_6.1_ubuntu-64.bin |

Pesa unos 280 MB. Trae su propio Java, así que no hace falta instalarlo aparte.

**macOS / Linux:**

```bash
chmod +x web-cli_Tizen_Studio_6.1_macos-64.bin
./web-cli_Tizen_Studio_6.1_macos-64.bin --accept-license ~/tizen-studio
```

**Windows:** ejecutar el `.exe` e instalar en `C:\Users\<usuario>\tizen-studio`.

Queda así:

```
~/tizen-studio/tools/ide/bin/tizen     (tizen.bat en Windows)
~/tizen-studio/tools/sdb               (sdb.exe en Windows)
```

### 1.2 Certificate Manager + Samsung Certificate Extension (obligatorio, una sola vez)

Con esto se crea el certificado Samsung. Es una app con ventana, porque hace falta
iniciar sesión con una cuenta Samsung.

**Opción A: con el gestor de paquetes (simple, pero lento).**

```bash
~/tizen-studio/package-manager/package-manager-cli.bin install --accept-license Certificate-Manager cert-add-on
```

> ⚠️ Esta opción baja como dependencias los add-ons de varias versiones de Tizen
> (unos **2,4 GB**) y el progreso casi no se mueve. Puede tardar 20 minutos o más.
> Correrlo en una terminal aparte y no cortarlo.

**Opción B: a mano (rápida, unos 100 MB).** Fue la que usamos en macOS.

1. Bajar los dos paquetes:
   - Certificate Manager:
     `http://download.tizen.org/sdk/tizenstudio/official/binary/certificate-manager-product_1.3.11_macos-64.zip`
     (en Windows o Linux, cambiar `macos-64` por `windows-64` o `ubuntu-64`)
   - Samsung Certificate Extension: se descarga desde el repositorio de extensiones
     de Samsung. La forma más fácil es arrancar la Opción A y, apenas aparece en
     `~/.package-manager/extension-cache/*/*/tizen-certificate-extension_*.zip`,
     cortar el gestor. Ese zip trae adentro `binary/cert-add-on_<versión>_<so>.zip`.
2. Descomprimir el Certificate Manager:
   ```bash
   unzip certificate-manager-product_1.3.11_macos-64.zip 'data/*' -d cm
   ditto cm/data/tools/certificate-manager ~/tizen-studio/tools/certificate-manager
   ```
3. Descomprimir la extensión **dentro** de la app:
   ```bash
   unzip cert-add-on_2.0.75_macos-64.zip 'data/tools/*' -d ca
   ditto ca/data/tools/certificate-manager/Certificate-manager.app \
         ~/tizen-studio/tools/certificate-manager/certificate-manager.app
   ```
4. Registrar el plugin. Agregar esta línea al final de
   `certificate-manager.app/Contents/Eclipse/configuration/org.eclipse.equinox.simpleconfigurator/bundles.info`:
   ```
   org.tizen.common.cert,1.0.0.202510211034,plugins/org.tizen.common.cert_1.0.0.202510211034.jar,4,false
   ```
   (Ajustar la versión si cambió: es el nombre del `.jar` que quedó en `plugins/`.)
5. En macOS, quitar la cuarentena y abrir:
   ```bash
   xattr -dr com.apple.quarantine ~/tizen-studio/tools/certificate-manager
   open ~/tizen-studio/tools/certificate-manager/certificate-manager.app
   ```

Los avisos `Could not install bundle ... already installed` del log son normales.

### 1.3 Cuenta Samsung

Hace falta una cuenta Samsung gratuita: https://account.samsung.com.
El certificado sale a nombre de esa cuenta.

---

## 2. Activar el modo desarrollador en la TV

1. Averiguar la IP de la PC:
   - macOS: `ipconfig getifaddr en0` (o `en1` si estás por Wi-Fi)
   - Windows: `ipconfig` (dirección IPv4)
   - Linux: `hostname -I`
2. En la TV: **Home → Apps**.
3. Con el control, escribir **1 2 3 4 5**. Se abre *Developer Mode*.
4. **Developer mode: ON** y, en **Host PC IP**, la IP de la PC.
5. Aceptar y **reiniciar la TV**. Si no se reinicia sola, desenchufarla 60 segundos:
   apagarla con el control es solo standby.

Para verificar qué IP tiene cargada la TV, desde la PC:

```bash
curl -s http://10.0.0.199:8001/api/v2/ | grep -o '"developerIP":"[^"]*"'
```

> La TV solo acepta conexiones de desarrollo de **esa** IP. Si la PC cambia de IP
> (DHCP), hay que volver a cargarla.

---

## 3. Conectar la PC con la TV

```bash
~/tizen-studio/tools/sdb connect 10.0.0.199:26101
~/tizen-studio/tools/sdb devices
# 10.0.0.199:26101    device    4300     ← conectado
```

Si dice `failed to connect`:
- La TV tiene que estar **prendida**, no en standby. `ping 10.0.0.199` tiene que responder.
- Reiniciar el servidor de sdb: `sdb kill-server` y volver a hacer `connect`.
- Revisar que la *Host PC IP* de la TV sea la IP actual de la PC (paso 2).

---

## 4. Obtener el DUID de la TV

```bash
~/tizen-studio/tools/sdb -s 10.0.0.199:26101 shell 0 getduid
# P7CI6YW6VK5YK
```

> ⚠️ **No uses** el `uuid:c440cba6-…` que aparece en `http://<tv>:8001/api/v2/`.
> Es otro identificador. Con ese, la TV rechaza el paquete con
> `Invalid format of certificate in signature`.

Para que el certificado sirva en varias TVs, se pueden cargar varios DUID al crearlo.

---

## 5. Crear el certificado Samsung

1. Abrir el **Certificate Manager** (ver 1.2).
2. Tocar **+** (nuevo perfil).
3. Tipo de certificado: **Samsung**.
4. Tipo de dispositivo: **TV**.
5. Nombre del perfil: por ejemplo `tunerix3-samsung`.
6. **Author certificate:**
   - Primera vez: *Create a new author certificate*, con nombre de autor `Tunerix` y una contraseña.
   - Si ya existe uno: *Use an existing author certificate* y elegir
     `~/SamsungCertificate/<perfil>/author.p12`.
   - Iniciar sesión con la cuenta Samsung en la ventana del navegador que se abre.
7. **Distributor certificate:**
   - Privilegio **Public**.
   - **DUID:** el del paso 4 (`P7CI6YW6VK5YK`), sin `uuid:` ni otros prefijos.
     Si la TV está conectada por `sdb`, el asistente también puede leerlo solo.
8. Terminar. Se crea `~/SamsungCertificate/<perfil>/` con `author.p12` y
   `distributor.p12`, y el perfil queda registrado en
   `~/tizen-studio-data/profile/profiles.xml`.

Para verificar que el DUID quedó bien:

```bash
openssl x509 -in ~/SamsungCertificate/tunerix3-samsung/distributor.crt -noout -ext subjectAltName
# URI:URN:tizen:deviceid=P7CI6YW6VK5YK   ← tiene que ser el DUID de sdb
```

**Vencimiento:** el certificado dura un año (el actual vence el 29/11/2027).
Para renovarlo se repite este paso.

> **Qué NO funciona (ya probado):**
> - Certificado "Tizen" con el distribuidor público del SDK (`sdk-public/tizen-distributor-signer.p12`):
>   está vencido desde 2022.
> - Certificado "Tizen" con el distribuidor `-new`: la TV responde `Invalid certificate chain`.

---

## 6. Compilar e instalar

### macOS / Linux

```bash
cd tizen
./build.sh                    # solo genera tizen/Tunerix.wgt
./build.sh --install --launch # genera, instala en la TV y la abre
```

Variables opcionales:

```bash
PROFILE=otro-perfil TARGET=10.0.0.50:26101 TIZEN_STUDIO=/ruta/tizen-studio ./build.sh --install
```

### Windows (PowerShell)

```powershell
cd tizen
.\build.ps1 -Install -Launch
.\build.ps1 -SecurityProfile "otro-perfil" -Target "10.0.0.50:26101"
```

### Qué hace el build

1. En Windows, arma el bundle con `tizen/bundle.ps1` (el mismo que usa `dev.ps1`):
   copia `app/www` (motor de reproducción, datos e imágenes: la fuente única).
2. Encima copia `tizen/tv-ui/`, la interfaz para TV, que reemplaza `index.html`.
3. Agrega `tizen/config.xml` y `tizen/icon.png`.
4. Firma con el perfil Samsung y genera `tizen/Tunerix.wgt`.

### Probar en local (sin TV)

Sirve para revisar la interfaz, la navegación con teclado y la reproducción en el
navegador de la PC, con las DevTools abiertas. Usa el mismo bundle que el `.wgt`.

```powershell
cd tizen
.\dev.ps1
```

Abre `http://127.0.0.1:8085/`. Opciones:

```powershell
.\dev.ps1 -Port 9000   # otro puerto
.\dev.ps1 -NoOpen      # no abre el navegador solo
.\dev.ps1 -NoBundle    # sirve el build actual, sin rearmarlo
```

La navegación es con el teclado: flechas para moverse, **Enter** para entrar,
**Backspace** para volver. En la consola del navegador, `window.RADIO_LOG` muestra
el registro del reproductor y `window.TunerixTV.state()` el estado de la interfaz.

> En local se pierden dos cosas propias de la TV: YouTube necesita la página
> `docs/tv/yt.html` publicada y Telefe necesita el proxy de Referer. Para validar
> eso hay que instalar en el televisor.


### Comandos sueltos

```bash
TZ=~/tizen-studio/tools/ide/bin/tizen
$TZ install -n tizen/Tunerix.wgt -s 10.0.0.199:26101
$TZ run -p tunerixApp.Tunerix -s 10.0.0.199:26101
$TZ uninstall -p tunerixApp.Tunerix -s 10.0.0.199:26101
```

---

## 7. Canales de YouTube: página del reproductor

> **Ya no se usa en la app actual (solo radios).** Se deja documentado como
> referencia histórica.

**Problema:** la app de la TV corre en `file://`, sin origen web. YouTube rechaza
esos embeds con **error 153** (falta el Referer). Afecta a 11 de los 13 canales.

**Solución:** el reproductor de YouTube se carga dentro de una página `https`
(`docs/tv/yt.html`), que le habla a la app por `postMessage`. El puente está en
`tizen/tv-ui/js/tv-bridge.js` y `js/youtube-player.js` no cambia. Ya está probado
en la TV: funciona.

**Publicarla (lo tiene que hacer el dueño del repo):**

1. GitHub → repositorio `tunerix-data` → **Settings → Pages**.
2. *Source*: **Deploy from a branch**. *Branch*: `main`. *Folder*: **`/docs`**. Guardar.
3. En un par de minutos queda en:
   `https://a-ascheri.github.io/tunerix-data/tv/yt.html`
4. Esa es la URL que ya tiene `tizen/tv-ui/js/tv-config.js` (`ytHostUrl`). Si el
   repo cambia de dueño o de nombre, actualizar esa línea y recompilar.

Para probar que está publicada: abrir
`https://a-ascheri.github.io/tunerix-data/tv/yt.html#v=cb12KmMMDJA` en un navegador.
Tiene que aparecer el video de TN.

---

## 8. Telefe: proxy de Referer

> **Ya no se usa en la app actual (solo radios).** Se deja documentado como
> referencia histórica.

**Problema:** el servidor de Telefe (Mediastream) solo entrega la playlist si el
pedido trae `Referer: https://www.mitelefe.com/`. La TV **descarta** ese header
(probado: ni `fetch` ni `XMLHttpRequest` lo mandan). Sin proxy, Telefe responde
`403 Referrer is not allowed`.

**No es CORS:** en la app instalada de Tizen los pedidos cross-origin funcionan
(probado con GitHub, Canal Trece y la Lambda del token de Telefe).

**Solución:** un proxy mínimo que agrega el Referer. Además, Mediastream **ata la
sesión al User-Agent**: el segmento solo responde si se pide con el mismo UA con el
que se creó la sesión. Por eso el Worker usa siempre `User-Agent: Mozilla/5.0` y
reescribe las URIs del playlist para que las variantes, los segmentos y las claves
también pasen por el Worker. Así el UA y el Referer quedan idénticos en toda la cadena.

El token de Telefe sale de una Lambda (`*.lambda-url.us-east-1.on.aws`) que responde
con CORS solo para `https://www.mitelefe.com`; el Worker también la proxea para que
la app pueda leer el token.

**Publicarlo en Cloudflare Workers (gratis):**

Opción rápida con Wrangler (recomendada):

```bash
npx wrangler login
npx wrangler deploy --config docs/tv/wrangler.toml
```

Wrangler imprime la URL del Worker, por ejemplo `https://tunerix-referer.<cuenta>.workers.dev/`.
Después:

1. En `tizen/tv-ui/js/tv-config.js`:
   ```js
   T.refererProxy = 'https://tunerix-referer.<cuenta>.workers.dev/';
   ```
2. Recompilar e instalar (`.\build.ps1 -Install -Launch ...`).

Opción manual: **Workers & Pages → Create → Create Worker**, pegar
`docs/tv/referer-proxy-worker.js` y **Deploy**.

El Worker solo mueve texto (token y `.m3u8`, unos pocos KB por apertura). Los
segmentos `.ts` los descarga la TV directo del CDN, así no consume transferencia
de video en Cloudflare. El token se cachea 60 s para que varios usuarios que abren
el mismo canal compartan una sola petición.

Prueba rápida del worker:

```bash
curl -s "https://tunerix-referer.<cuenta>.workers.dev/?url=https%3A%2F%2Fmdstrm.com%2Fapi%2Flive-stream%2F6a024684fd4ca6a938f3a118%2Faccess&referer=https%3A%2F%2Fwww.mitelefe.com%2F"
# → {"status":"OK", ...}
```

Si otro canal necesitara Referer, hay que agregar su host en **dos** lugares:
`ALLOWED_HOSTS` (y `ALLOWED_REFERERS`) del worker, y `refererProxyHosts` en `tv-config.js`.

---

## 9. Errores frecuentes

| Mensaje | Causa | Solución |
|---|---|---|
| `install failed[118, -19], reason: Parsing error` | El `package` de `config.xml` no tiene 10 caracteres alfanuméricos | Usar exactamente 10 (`tunerixApp`) e `id="tunerixApp.Tunerix"` |
| `install failed[118, -12] … Invalid certificate chain` | Certificado Tizen genérico | Crear un certificado **Samsung** (paso 5) |
| `install failed[118, -12] … Invalid format of certificate in signature` | El DUID del certificado no es el de la TV | Regenerar el distribuidor con el DUID de `sdb shell 0 getduid` |
| `failed to connect to remote target` | TV apagada o en standby, IP distinta o sdb trabado | Prender la TV, revisar la Host PC IP, `sdb kill-server` |
| `There is no connected target` | No se hizo `sdb connect` | `sdb connect <ip>:26101` |
| Canal de YouTube: "No se pudo reproducir" | La página `tv/yt.html` no está publicada | Paso 7 |
| Telefe: "exige un proxy de Referer" | `refererProxy` vacío | Paso 8 |
| Radio queda en "Conectando…" y nunca suena | El motor usaba APIs que no existen en Chromium 63 (`flatMap`, `AbortController`) | Actualizar `app/www/js/player.js` y `nowplaying.js`; el error queda en `RADIO_LOG` |

> En la TV, la tecla **INFO** del control abre un panel de diagnóstico con la versión
> del navegador, el estado del reproductor y las últimas líneas de `RADIO_LOG`.
> Vuelve a pulsar INFO para cerrarlo.

---

## 10. Cómo está armada la app de TV

```
app/www/                 Motor y datos compartidos con la APK (no se duplican)
  js/player.js             reproductor (radio, HLS)
  js/remote-stations.js    stations.json desde GitHub (y lives.json, ya no usado en Tizen)
tizen/
  config.xml               manifiesto (package tunerixApp, perfil tv-samsung)
  tv-ui/index.html         interfaz para TV (solo radios)
  tv-ui/css/tv.css         estilos 1920×1080, compatibles con Chromium 63
  tv-ui/css/splash-tv.css  splash de arranque (fondo #0b0b12, micrófono blanco y Tunerix)
  tv-ui/img/bg-tv.jpg      fondo estilo Android ya horneado (degradé + micrófono)
  tv-ui/js/tv-app.js       navegación con el control remoto, secciones, idioma y última radio
  tv-ui/js/tv-splash.js    carga los scripts tras el primer pintado y maneja el splash
  build.sh / build.ps1     build + firma + instalación
docs/tv/                   referencia histórica de TV/YouTube (no se empaqueta)
```

**Arranque y splash:** al abrir la app se ve el mismo splash que la app Android
(fondo `#0b0b12`, micrófono blanco centrado y **Tunerix** blanco debajo, en
mayúsculas y con letter-spacing). `index.html` solo trae el esqueleto del splash
para que el primer pintado sea inmediato; `tv-splash.js` inyecta los scripts de
la app recién en `load` (en el mismo orden de dependencias) y `tv-app.js` avisa
con `TunerixTVSplash.ready()` cuando el menú, las filas, el spotlight y el foco
ya están completos. Así se minimiza el cartel nativo *Tunerix cargando* de
Samsung (que no se puede eliminar del todo en todos los modelos) y desaparece la
pantalla intermedia de fondo + logo a medio armar: el splash se desvanece
directamente hacia la app completa. Durante el splash se ignoran las teclas y
*Atrás*. Si por algún motivo la app no avisa que está lista, a los 7 s el splash
se quita igual como tope de seguridad.

**Secciones y datos recordados:** el menú lateral tiene Buscar, Inicio,
Radios FM, Radios AM, Radios online, Seguir escuchando, Mis favoritas, País e
Idioma. **Todas** ya no está en el menú (se superponía con Radios FM y Radios
AM): queda solo como fila de contenido en Inicio. Arriba del menú va el micrófono
de marca con **SINTONIZATE** en color
Tunerix. El menú desplegado es transparente (sin fondo, borde ni vidrio): las
secciones, la marca y el país quedan directamente sobre el fondo de la app. Cuando
el menú está retraído no hay barra: quedan sueltos el micrófono de marca (1.5× el
del menú, 51×78 px, alineado en altura con el logo TUNERIX) arriba a la izquierda
y, debajo, la bandera del país (1.5×, 57×37.5 px) separada por 30 px (la misma
distancia que hay entre EN VIVO y el título de la radio); al abrirlo se
desvanecen y corren con la transición del panel, y al cerrarlo vuelven. La
búsqueda tiene teclado en pantalla, placeholder localizado (**Ingresá nombre o
género**) dentro del campo, lupa y tecla **Borrar** con SVG inline (no dependen
de glifos de la fuente de la TV); sus componentes arrancan con el mismo margen
izquierdo que la información de la radio (192 px) y, al abrir el menú desde
Buscar, se desplazan con el mismo `translate3d` que `#browse` (hasta 536 px,
conservando 96 px desde el borde del menú) para no quedar tapados. Los
resultados muestran 6 radios visibles en una grilla de 3×2 con tarjetas
proporcionalmente más chicas (280×287, dentro del borde derecho del logo
TUNERIX); si hay más de 6, la grilla se desplaza en vertical con ▲ ▼ y una
flecha debajo de la tarjeta central avisa que hay más abajo (se oculta al
llegar al final). Inicio
arma las filas Todas, Radios FM, Radios AM, Radios online y Seguir
escuchando (siempre al final, hasta 10 radios). Elegir un país guarda la región y
tanto al elegir como al cancelar el selector de País o Idioma se cierra el menú y
la pantalla vuelve a donde estaba debajo (sin volver a expandir el menú). Lo mismo
ocurre al cancelar el cartel de confirmación de salida. En `localStorage` la
app guarda `tunerix.tv.recents` (últimas 10 radios),
`tunerix.tv.last` (última radio: al arrancar queda en el spotlight lista para
**Escuchar**, sin autoplay, aunque sea de un país distinto al elegido) y
`radio-mvp:lang` / `radio-mvp:region` / `radio-mvp:favorites` (compartidas con
la app Android). Los idiomas disponibles son los mismos de `I18N.LANGS`. Los
botones de acción del spotlight y de "Sonando ahora" usan el mismo fondo
degradado que las cards de radios y pasan a blanco al enfocar; el resto de los
botones (por ejemplo Cancelar) mantienen el gris oscuro y la única excepción es
**Salir**, que conserva el rojo. Los modales de
País e Idioma toman el alto de su contenido hasta un máximo de 920 px (el alto
del selector de países); si hay más opciones, la lista se desplaza y se recorta
en su propia zona (nunca se monta sobre el título). El cuadro de confirmación de
salida es **sólido** (`#1b1b23`), sin opacidad/blur propio, para que se vea bien
en la TV aunque no soporte vidrio. En **Sonando ahora** se muestran los botones
Pausar/Reanudar y Favorita y, debajo, las tarjetas de las radios del mismo
contexto (la fila, sección o búsqueda desde la que se eligió la emisora). Las
radios se cambian con ◀ ▶ y OK sobre esas tarjetas; ▲ ▼ ya no cambian de canal
(▼ baja a las tarjetas y ▲ vuelve a los botones) y no hay leyendas al pie. Ese
slider no corta tarjetas: entran 5 completas (300 px y separación de 30 px,
1620 px en total) entre márgenes simétricos de 150 px y se desplaza de a una
tarjeta (330 px) como las filas de Inicio; al llegar al final se frena para que
las últimas 5 queden completas contra el margen derecho. El recorte del borde
derecho se mantiene solo en las filas de Inicio. La
etiqueta roja del spotlight dice siempre **EN VIVO** (sala de radio en emisión),
sin importar la banda, el foco ni el estado del reproductor.

**Navegador de la TV:** Tizen 5.0 usa **Chromium 63** (aunque la documentación de
Samsung a veces diga 5.5). No soporta `?.`, `??`, `flatMap`, `AbortController`,
`gap` en flexbox, `aspect-ratio`, `color-mix`, `inset`, `clamp`/`min()`/`max()`,
`:focus-visible` ni `backdrop-filter` sin prefijo. Por eso la UI móvil se veía rota
en la TV y la interfaz `tv-ui` está escrita sin nada de eso. El desenfoque de
vidrio se declara con `-webkit-backdrop-filter` y `backdrop-filter`. El menú
lateral es transparente (sin fondo ni blur). Los modales detectan si el motor
soporta `backdrop-filter` (Chromium 76+): si no (Tizen 5.0 / Chromium 63), `html`
no lleva `.has-blur` y los modales usan un **gris sólido** opaco; nunca quedan
translúcidos sin blur mezclándose con lo de abajo. El cuadro de salida es sólido
siempre. El
motor compartido (`app/www/js`) también tiene que respetar las APIs faltantes: si
se usa una más nueva, el `play()` queda en silencio en "loading" y la radio nunca
arranca.

**Rendimiento (medido en la TV de prueba):** el procesador de la TV es muy lento
para *pintar*, aunque el JavaScript corre rápido (3 ms por tecla). Con degradés
radiales de pantalla completa, sombras difusas y tarjetas que se agrandan con
animación, cada flecha tardaba hasta **1,5 s** en dibujarse. Sin esos efectos,
el peor cuadro baja a unos **30–70 ms**. La estética Android se mantiene con un
fondo estático ya horneado (`tv-ui/img/bg-tv.jpg`) en lugar de recalcular
degradés, y con foco por borde/color en vez de sombras o escalas animadas.
Reglas para tocar `tv.css` y `tv-app.js`:

- Nada de `radial-gradient` grandes, `box-shadow` con blur ni `text-shadow`
  (salvo el `.np-bg` de la pantalla "Sonando ahora", que es estática).
- Nada de `transform: scale()` animado en las tarjetas; el foco es un borde.
- Las tarjetas usan borde verde menta, línea de acento y fondo translúcido con
  degradé suave, sin sombras difusas.
- El vidrio (blur) se aplica en **pocos contenedores**, no por tarjeta:
  `.rows-viewport` (una sola capa para todas las filas), mini reproductor,
  modales y resultados de búsqueda. Si en alguna TV el blur hiciera lenta la
  navegación, se puede quitar `backdrop-filter` de `tv.css` sin tocar el resto
  del diseño (quedan los fondos translúcidos). El menú lateral no usa blur.
- El menú lateral está siempre montado y se muestra/oculta con opacidad,
  `translateX` y `visibility` (~0.22 s), sin `display:none`, para animar sin
  forzar layout. Es transparente (sin fondo, borde ni vidrio) y no atenúa el
  fondo: las secciones quedan directamente sobre la app. Al abrirse, el
  contenido de `#browse` (kicker EN VIVO, info de la radio, botones, etiquetas y
  filas de tarjetas) se desplaza con un `translate3d` sobre `.browse` (~0.22 s)
  desde 96 px hasta 440 px (el ancho del menú desplegado), conservando siempre
  los mismos 96 px de aire entre el borde izquierdo del menú y el contenido; el
  logo de arriba a la derecha, el mini reproductor y el fondo quedan fijos. Los
  iconos sueltos del menú retraído (micrófono y bandera) se desvanecen con
  opacidad y un `translate3d` al abrir el menú.
- Mover filas solo con `translate3d` sobre capas con `will-change: transform`.
- No animar `width`, `height`, `left` ni `top` (fuerzan recalcular el layout en cada cuadro).
- Lo que repinta media pantalla (el spotlight) se actualiza con retardo (350 ms),
  cuando el foco se queda quieto.
- Las flechas repetidas se descartan mientras la TV no terminó de dibujar el
  movimiento anterior. Así no se arma una cola de movimientos atrasados.
- El spinner de carga es CSS puro (`@keyframes spin`) y reemplaza a las barras
  del ecualizador en tarjetas, mini reproductor y pantalla "Sonando ahora"
  mientras la radio está conectando.

**Controles:**

| Pantalla | Tecla | Acción |
|---|---|---|
| Navegación | ◀ ▶ ▲ ▼ / OK | Moverse / abrir |
| Navegación (cualquier sección) | Volver | Abre el menú lateral (oculto por defecto) |
| Buscar | Volver | Abre el menú lateral (aunque haya texto o resultados) |
| Buscar (menú abierto) | Volver | Cierra el menú y vuelve a la sección Inicio |
| Slider (primera radio) | ◀ | Frena en la primera radio; recién al soltar y volver a pulsar abre el menú |
| Menú lateral | ▲ ▼ / OK | Moverse / entrar a la sección |
| Menú lateral | ◀ | No hace nada (límite físico: no cierra el menú) |
| Menú lateral | ▶ | Cierra el menú y vuelve a la sección o slider |
| Menú lateral (resto) | Volver | Pide confirmación para salir (Cancelar / Salir); al cancelar vuelve a la sección sin reabrir el menú |
| Sección vacía (favoritas) | ◀ o Volver | Abre el menú lateral |
| Sección vacía (favoritas) | ▶ | Vuelve a la sección vacía |
| País / Idioma | ▲ ▼ / OK | Elegir y confirmar: aplica el país o idioma y vuelve a la pantalla anterior sin reabrir el menú (Volver cancela y también vuelve) |
| Confirmar salida | ◀ ▶ / OK | Elegir Cancelar (por defecto, vuelve a la sección sin reabrir el menú) o Salir |
| Radio (botones) | ◀ ▶ / OK | Pausar / Reanudar o Favorita |
| Radio (botones) | ▼ | Bajar a las tarjetas de radios |
| Radio (tarjetas) | ◀ ▶ / OK | Moverse entre tarjetas / reproducir la elegida |
| Radio (tarjetas) | ▲ | Volver a los botones |
| Radio | Volver | Cierra Sonando ahora (sigue sonando) |
| Cualquiera | ⏯ Play/Pausa | Pausar / reanudar |
| Cualquiera | INFO | Abrir / cerrar el panel de diagnóstico |
