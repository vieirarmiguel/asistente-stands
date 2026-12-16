#!/usr/bin/env bash
# Crea ~/Applications/Oficina.app: un clic enciende el asistente (pnpm local) y abre la oficina.
# Si ya está encendido, solo abre la oficina. No abre puertos ni guarda secretos: es un atajo a pnpm local.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$(pwd)"
[[ "$(uname)" == "Darwin" ]] || { echo "Esto es para macOS."; exit 1; }

PORT=$(grep -E '^[[:space:]]*OFFICE_PORT=' .env 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d '[:space:]"' || true)
PORT=${PORT:-4321}
DEST="$HOME/Applications/Oficina.app"
mkdir -p "$HOME/Applications"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# Escapa la ruta para meterla en un texto de AppleScript
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

cat > "$TMP/oficina.applescript" <<EOF
set repo to "$(esc "$REPO")"
set oficina to "http://127.0.0.1:$PORT"
try
	do shell script "curl -s -o /dev/null -m 1 " & quoted form of oficina
	open location oficina
on error
	tell application "Terminal"
		activate
		do script "cd " & quoted form of repo & " && pnpm local"
	end tell
end try
EOF

rm -rf "$DEST"
osacompile -o "$DEST" "$TMP/oficina.applescript"
if [[ -f assets/oficina-icon.png ]]; then
  sips -s format icns assets/oficina-icon.png --out "$DEST/Contents/Resources/applet.icns" >/dev/null 2>&1 || true
  touch "$DEST"
fi

echo "✔ Creada $DEST"
echo "  Ábrela con Spotlight (Cmd+Espacio y escribe Oficina) o arrástrala al Dock."
echo "  La primera vez macOS pide permiso para que controle Terminal: acéptalo."
echo "  Si mueves la carpeta del proyecto, vuelve a ejecutar pnpm instalar-app."
