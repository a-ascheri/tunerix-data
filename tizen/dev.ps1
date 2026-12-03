# ============================================================
# Tunerix · probar la versión de TV en la PC
# ------------------------------------------------------------
# Arma el mismo bundle que el .wgt (app\www + tv-ui) y lo sirve
# por HTTP para abrirlo en el navegador con las DevTools.
#
# Uso:
#   .\dev.ps1                 -> arma el bundle y abre el navegador
#   .\dev.ps1 -Port 9000      -> usa otro puerto
#   .\dev.ps1 -NoOpen         -> no abre el navegador solo
#   .\dev.ps1 -NoBundle       -> sirve el build actual sin rearmarlo
#
# No instala nada: solo necesita Node.js en el PATH.
# ============================================================
param(
    [int]$Port = 8085,
    [switch]$NoOpen,
    [switch]$NoBundle
)

$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $here "build"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "No encontré Node.js en el PATH. Instalalo desde https://nodejs.org y volvé a intentar."
}

if (-not $NoBundle) {
    & (Join-Path $here "bundle.ps1") -OutDir $out
} elseif (-not (Test-Path $out)) {
    throw "No existe '$out'. Corré .\dev.ps1 sin -NoBundle la primera vez."
}

$url = "http://127.0.0.1:$Port/"
Write-Host "== Servidor local =="
if (-not $NoOpen) {
    Write-Host "Abriendo $url"
    Start-Process $url
}

& node (Join-Path $here "dev-server.js") $out $Port
