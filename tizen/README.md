# Tunerix para Samsung Tizen TV

Carpeta envoltorio para correr la misma app web (`../www`) como aplicación
nativa de Tizen TV, sin duplicar el código fuente.

## Estructura

```
tizen/
  config.xml        Manifiesto Tizen (id, permisos, perfil tv-samsung)
  icon.png          Ícono 512×512 de la app
  js/tizen-tv.js    Navegación con control remoto (flechas/Enter/Return)
  build.ps1         Copia ../www, inyecta el script y empaqueta el .wgt
  build/            Salida temporal (se regenera en cada build)
  Tunerix.wgt       Paquete firmado listo para instalar
```

`../www` sigue siendo la única fuente de verdad: el build copia esa carpeta y
solo agrega `config.xml`, `icon.png` y el script de control remoto.

## Requisitos

- Tizen Studio 6.1 **web-cli** instalado en `%USERPROFILE%\tizen-studio`
  (en este equipo quedó en `C:\Users\Asc\tizen-studio`)
- Un perfil de firma llamado `tunerix` (ver abajo)
- TV Samsung con *Developer mode* activo y la IP de esta PC cargada como
  *Host PC IP* (la TV debe reiniciarse después de cambiarla)

## Firma

### Certificado Tizen (prueba rápida)

```powershell
$tizen = "$env:USERPROFILE\tizen-studio\tools\ide\bin\tizen.bat"
& $tizen certificate -a tunerix -p tunerix123 -c AR -s "Buenos Aires" -ct CABA `
    -o Tunerix -u Dev -n Tunerix -e dev@tunerix.app -f tunerix
& $tizen security-profiles add -n tunerix `
    -a "$env:USERPROFILE\tizen-studio-data\keystore\author\tunerix.p12" -p tunerix123
```

### Distribuidor público (TV 2019–2020 / Tizen 4–5.5)

Para instalar en modo desarrollador **no hace falta certificado Samsung**: hay
que firmar con el distribuidor público que viene en el SDK (el distribuidor
por defecto es el de emulador y la TV lo rechaza).

```powershell
$pub = "$env:USERPROFILE\tizen-studio\tools\certificate-generator\certificates\distributor\sdk-public"
& $tizen security-profiles remove -n tunerix
& $tizen security-profiles add -n tunerix `
    -a "$env:USERPROFILE\tizen-studio-data\keystore\author\tunerix.p12" -p tunerix123 `
    -d "$pub\tizen-distributor-signer.p12" -dp tizenpkcs12passfordsigner `
    -dc "$pub\tizen-distributor-ca.cer"
& $tizen security-profiles set-active -n tunerix
```

El **alias del certificado** (`tunerix`) debe ser igual al `package` de
`config.xml` y el `id` debe empezar con ese alias (`tunerix.Tunerix`). Si no,
la TV responde `Author certificate not match`.

### Certificado Samsung (TV 2021+ / tienda)

En TVs más nuevas o para publicar en la tienda sí se necesita un certificado
Samsung. Se crea con **Certificate Manager** + **Samsung Certificate
Extension** e iniciando sesión con la cuenta Samsung.

## Modo desarrollador en la TV (serie 2019–2020)

1. Home → **Apps**.
2. Escribir **1 2 3 4 5** con el control: se abre la pantalla *Developer Mode*.
3. **Developer mode: ON**.
4. **Host PC IP**: la IP de esta PC (`10.0.0.200`).
5. Guardar. La TV se reinicia.
6. Después del reinicio, volver a abrir **Apps → 12345** y **dejar esa pantalla
   abierta durante la instalación**: en estos modelos el puerto `26101` solo
   escucha mientras el menú de desarrollador está visible.
7. Si no se reinicia sola, desenchufarla 60 segundos (el apagado con el control
   es solo standby).

## Build e instalación

```powershell
cd tizen
.\build.ps1 -Install -Launch
```

Parámetros útiles:

```powershell
.\build.ps1 -TizenStudio "$env:USERPROFILE\tizen-studio" -SecurityProfile "tunerix"
.\build.ps1 -Install -Target "10.0.0.199:26101"
```

## Notas

- El motor de radio nativo de la APK Android (Capacitor/ExoPlayer) no existe
  en Tizen: la app cae automáticamente al motor web (`<audio>` / `hls.js`).
- El botón *Return* cierra el panel de TV, la búsqueda o los menús; si no hay
  nada abierto, sale de la app.
- Los botones de play/pausa del control remoto se mapean al botón de la barra.
