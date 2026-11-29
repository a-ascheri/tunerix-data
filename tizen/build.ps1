# ============================================================
# Tunerix · build + install para Samsung Tizen TV
# ------------------------------------------------------------
# Uso:
#   .\build.ps1                     -> empaqueta Tunerix.wgt
#   .\build.ps1 -Install            -> empaqueta e instala en la TV
#   .\build.ps1 -Install -Launch    -> además la abre
#
# Requiere Tizen Studio (CLI) y un perfil de firma ya creado.
# Ver tizen\README.md.
# ============================================================
param(
    [string]$TizenStudio = "$env:USERPROFILE\tizen-studio",
    [string]$SecurityProfile = "tunerix",
    [switch]$Install,
    [switch]$Launch,
    [string]$Target = "10.0.0.199:26101"
)

$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
$src = Join-Path $repo "www"
$out = Join-Path $here "build"
$wgt = Join-Path $here "Tunerix.wgt"
$appId = "tunerix.Tunerix"

if (-not (Test-Path $src)) { throw "No existe la carpeta www: $src" }

Write-Host "== Limpiando build =="
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Path $out | Out-Null

Write-Host "== Copiando www =="
Copy-Item -Path (Join-Path $src "*") -Destination $out -Recurse -Force

Copy-Item -Path (Join-Path $here "config.xml") -Destination $out -Force
if (Test-Path (Join-Path $here "icon.png")) {
    Copy-Item -Path (Join-Path $here "icon.png") -Destination $out -Force
}

Write-Host "== Agregando navegación de control remoto =="
$jsDir = Join-Path $out "js"
New-Item -ItemType Directory -Force -Path $jsDir | Out-Null
Copy-Item -Path (Join-Path $here "js\tizen-tv.js") -Destination (Join-Path $jsDir "tizen-tv.js") -Force

$index = Join-Path $out "index.html"
$html = Get-Content -Path $index -Raw
if ($html -notmatch "js/tizen-tv\.js") {
    $html = $html -replace "</body>", "    <script src=`"js/tizen-tv.js`"></script>`r`n</body>"
    Set-Content -Path $index -Value $html -Encoding UTF8 -NoNewline
}

Write-Host "== Empaquetando .wgt =="
if (Test-Path $wgt) { Remove-Item $wgt -Force }

$tizen = Join-Path $TizenStudio "tools\ide\bin\tizen.bat"
if (-not (Test-Path $tizen)) {
    throw "No encontré tizen.bat en '$tizen'. Pasá la ruta con -TizenStudio."
}

& $tizen package -t wgt -s $SecurityProfile -o $here -- $out
if ($LASTEXITCODE -ne 0) { throw "tizen package falló (código $LASTEXITCODE)" }

if (-not (Test-Path $wgt)) {
    $found = Get-ChildItem -Path $here -Filter "*.wgt" |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($found) { $wgt = $found.FullName } else { throw "No se generó ningún .wgt" }
}
Write-Host "WGT listo: $wgt"

if ($Install) {
    $sdb = Join-Path $TizenStudio "tools\sdb.exe"
    if (Test-Path $sdb) {
        Write-Host "== sdb connect $Target =="
        & $sdb connect $Target
    }

    Write-Host "== Instalando en $Target =="
    & $tizen install -n $wgt -s $Target
    if ($LASTEXITCODE -ne 0) {
        Write-Host "== Reintentando con -t =="
        & $tizen install -n $wgt -t $Target
    }
    if ($LASTEXITCODE -ne 0) { throw "tizen install falló (código $LASTEXITCODE)" }

    if ($Launch) {
        Write-Host "== Abriendo $appId =="
        & $tizen run -p $appId -s $Target
    }
}
