#!/usr/bin/env bash
# Renders the PWA icons in public/icons from icon.svg and maskable.svg (R14-A07) with headless
# Chrome, which loads the Figtree font from Google Fonts. Change the two SVGs, then run:
#   bash frontend/scripts/icons/make-icons.sh
# The current icon is B3 "Two leaves" (picked 2026-12-21); all options: docs/design/icon-options.html.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../public/icons"
chrome="${CHROME:-google-chrome}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for f in icon maskable; do
  {
    printf '<!doctype html><html><head><link href="https://fonts.googleapis.com/css2?family=Figtree:wght@800&display=block" rel="stylesheet">'
    printf '<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style></head><body>'
    cat "$here/$f.svg"
    printf '</body></html>'
  } > "$tmp/$f.html"
done
render() { "$chrome" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=5000 \
  --window-size="$2,$2" --screenshot="$out/$3" "file://$tmp/$1.html" >/dev/null 2>&1; }
render icon 512 pwa-512.png
render icon 192 pwa-192.png
render icon 180 apple-touch-icon.png
render icon 32 favicon-32.png
render maskable 512 pwa-maskable-512.png
echo "Icons written to $out"
