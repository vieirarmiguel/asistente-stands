#!/usr/bin/env bash
# Genera la demo pública de la oficina: un solo HTML estático, sin IA, sin servidor y sin datos reales.
# Uso: pnpm exportar-demo [destino]   (por defecto dist/oficina-demo.html)
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${1:-dist/oficina-demo.html}"
mkdir -p "$(dirname "$DEST")"
sed -e 's|<meta name="oficina-publica" content="0">|<meta name="oficina-publica" content="1">|' \
    -e 's|<meta name="oficina-token" content="__OFICINA_TOKEN__">|<meta name="oficina-token" content="">|' \
    src/office/office.html > "$DEST"
grep -q 'name="oficina-publica" content="1"' "$DEST" || { echo "No pude activar el modo público"; exit 1; }
echo "✔ Demo pública en $DEST"
