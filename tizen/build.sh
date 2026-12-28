#!/usr/bin/env bash
# Tunerix · build + install para Samsung Tizen TV (macOS / Linux)
# Uso: ./build.sh [--install] [--launch]
# Variables: TIZEN_STUDIO (def. ~/tizen-studio), PROFILE (def. tunerix3-samsung), TARGET (def. 10.0.0.199:26101)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../app/www"
OUT="$HERE/build"
TS="${TIZEN_STUDIO:-$HOME/tizen-studio}"
PROFILE="${PROFILE:-tunerix3-samsung}"
TARGET="${TARGET:-10.0.0.199:26101}"
APP_ID="tunerixApp.Tunerix"
TZ="$TS/tools/ide/bin/tizen"
INSTALL=0; LAUNCH=0
for a in "$@"; do case "$a" in --install) INSTALL=1;; --launch) LAUNCH=1;; esac; done

# 1) Motor + datos + imágenes de la app web (fuente única: app/www)
rm -rf "$OUT" && mkdir -p "$OUT"
cp -R "$SRC/." "$OUT/"
# 2) Interfaz para TV encima (reemplaza index.html y agrega css/tv.css + js/tv-*.js)
cp -R "$HERE/tv-ui/." "$OUT/"
cp "$HERE/config.xml" "$HERE/icon.png" "$OUT/"
# Estilos/scripts de la UI móvil que la TV no usa
rm -f "$OUT"/css/base.css "$OUT"/css/cards.css "$OUT"/css/player.css "$OUT"/css/motion.css "$OUT"/css/splash.css \
      "$OUT"/js/main.js "$OUT"/js/ui.js "$OUT"/js/tv-panel.js "$OUT"/js/splash.js \
      "$OUT"/js/tv-resolvers.js "$OUT"/js/youtube-player.js

rm -f "$HERE"/*.wgt
"$TZ" package -t wgt -s "$PROFILE" -o "$HERE" -- "$OUT"
WGT="$(ls -t "$HERE"/*.wgt | head -1)"
echo "WGT listo: $WGT"

if [ "$INSTALL" = 1 ]; then
  "$TS/tools/sdb" connect "$TARGET"
  "$TZ" install -n "$WGT" -s "$TARGET"
  [ "$LAUNCH" = 1 ] && "$TZ" run -p "$APP_ID" -s "$TARGET"
fi
