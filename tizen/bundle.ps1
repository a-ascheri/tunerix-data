# ============================================================
# Tunerix · arma el bundle de la TV (app\www + tv-ui)
# ------------------------------------------------------------
# Lo usan build.ps1 (para el .wgt) y dev.ps1 (para probar en
# local). Así los dos parten exactamente del mismo contenido.
# ============================================================
param(
    [Parameter(Mandatory = $true)]
    [string]$OutDir
)

$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
$src = Join-Path $repo "app\www"

if (-not (Test-Path $src)) { throw "No existe la carpeta www: $src" }

Write-Host "== Limpiando build =="
if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutDir | Out-Null

Write-Host "== Copiando motor y datos (app\www) =="
Copy-Item -Path (Join-Path $src "*") -Destination $OutDir -Recurse -Force

Write-Host "== Agregando interfaz para TV (tv-ui) =="
Copy-Item -Path (Join-Path $here "tv-ui\*") -Destination $OutDir -Recurse -Force
Copy-Item -Path (Join-Path $here "config.xml") -Destination $OutDir -Force
Copy-Item -Path (Join-Path $here "icon.png") -Destination $OutDir -Force

# Estilos/scripts de la UI móvil que la TV no usa
foreach ($f in @("css\base.css", "css\cards.css", "css\player.css", "css\motion.css", "css\splash.css",
                 "js\main.js", "js\ui.js", "js\tv-panel.js", "js\splash.js",
                 "js\tv-resolvers.js", "js\youtube-player.js")) {
    $p = Join-Path $OutDir $f
    if (Test-Path $p) { Remove-Item $p -Force }
}

Write-Host "Bundle listo: $OutDir"
