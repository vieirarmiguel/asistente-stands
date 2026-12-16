#!/usr/bin/env bash
# Arranca TODO lo local con un solo comando (pnpm local):
#   1. LM Studio: servidor + modelo cargado (cerebro)
#   2. whisper.cpp: servidor de voz en segundo plano
#   3. El asistente (bot de Telegram + avisos)
# Ctrl+C lo apaga todo (lo que este script haya encendido). Pensado para macOS.
set -uo pipefail
cd "$(dirname "$0")/.."

# 'lms' se instala en ~/.lmstudio/bin y solo se añade al PATH de zsh; este script corre en bash.
[[ -d "$HOME/.lmstudio/bin" ]] && PATH="$HOME/.lmstudio/bin:$PATH"

# --- Lee una variable del .env sin ejecutarlo (evita sorpresas con caracteres raros) ---------
env_get() {
  local value
  value=$(grep -E "^[[:space:]]*$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- | sed -E 's/[[:space:]]+#.*$//; s/^[[:space:]]+|[[:space:]]+$//g; s/^"(.*)"$/\1/')
  echo "${value:-$2}"
}

AI_MODE=$(env_get AI_MODE nube)
LOCAL_MODEL_ID=$(env_get LOCAL_MODEL_ID "")
LOCAL_MODEL_KEY=$(env_get LOCAL_MODEL_KEY "$LOCAL_MODEL_ID")
LOCAL_CONTEXT=$(env_get LOCAL_CONTEXT 16384)
VOICE_LOCAL_URL=$(env_get VOICE_LOCAL_URL "http://127.0.0.1:8080")
WHISPER_MODEL_PATH=$(env_get WHISPER_MODEL_PATH "$HOME/modelos/ggml-large-v3-turbo-q5_0.bin")
WHISPER_PORT=${VOICE_LOCAL_URL##*:}
WHISPER_PORT=${WHISPER_PORT%%/*}

ok()   { printf '  \033[32m✔\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m⚠\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✖\033[0m %s\n' "$1"; exit 1; }
up()   { curl -s -o /dev/null -m 2 "$1"; }

echo "Modo de IA: $AI_MODE"
if [[ "$AI_MODE" == "nube" ]]; then
  echo "En modo nube no hay nada local que arrancar."
  exec pnpm start
fi
[[ -n "$LOCAL_MODEL_ID" ]] || fail "Falta LOCAL_MODEL_ID en .env"

# --- 1. LM Studio --------------------------------------------------------------------------------
echo "1/3 LM Studio"
command -v lms >/dev/null || fail "No encuentro 'lms'. Abre LM Studio una vez y ejecuta: ~/.lmstudio/bin/lms bootstrap"
lms server start >/dev/null 2>&1 || fail "No pude iniciar el servidor de LM Studio (¿está instalada la app?)"
ok "servidor encendido"
if lms ps 2>/dev/null | grep -q -- "$LOCAL_MODEL_ID"; then
  ok "modelo $LOCAL_MODEL_ID ya cargado"
else
  echo "    cargando $LOCAL_MODEL_KEY (contexto $LOCAL_CONTEXT)… la primera vez tarda"
  if lms load "$LOCAL_MODEL_KEY" --context-length "$LOCAL_CONTEXT" --identifier "$LOCAL_MODEL_ID" >/dev/null 2>&1; then
    ok "modelo cargado como $LOCAL_MODEL_ID"
  else
    warn "no pude cargarlo con 'lms load'. LM Studio lo cargará con el primer mensaje (más lento)."
    warn "Si el nombre no coincide, pon en .env LOCAL_MODEL_KEY con la clave que muestra 'lms ls'."
  fi
fi

# --- 2. whisper.cpp ------------------------------------------------------------------------------
echo "2/3 Voz (whisper.cpp)"
WHISPER_PID=""
if up "$VOICE_LOCAL_URL"; then
  ok "ya estaba corriendo en $VOICE_LOCAL_URL"
elif ! command -v whisper-server >/dev/null; then
  warn "no está instalado (brew install whisper.cpp ffmpeg). Sigo sin voz local."
elif [[ ! -f "$WHISPER_MODEL_PATH" ]]; then
  warn "no encuentro el modelo en $WHISPER_MODEL_PATH (ajusta WHISPER_MODEL_PATH). Sigo sin voz local."
else
  # Sin logs a disco: whisper imprime lo que transcribe y eso es privado.
  whisper-server -m "$WHISPER_MODEL_PATH" --convert -l es --host 127.0.0.1 --port "$WHISPER_PORT" >/dev/null 2>&1 &
  WHISPER_PID=$!
  for _ in $(seq 1 60); do up "$VOICE_LOCAL_URL" && break; sleep 1; done
  if up "$VOICE_LOCAL_URL"; then ok "escuchando en $VOICE_LOCAL_URL"; else warn "no arrancó a tiempo. Sigo sin voz local."; fi
fi

# --- Apagar lo que encendimos al salir ------------------------------------------------------------
cleanup() {
  echo
  echo "Apagando…"
  if [[ -n "$WHISPER_PID" ]]; then kill "$WHISPER_PID" 2>/dev/null && ok "whisper apagado"; fi
  if [[ "$(env_get STOP_LMSTUDIO_ON_EXIT 0)" == "1" ]]; then lms server stop >/dev/null 2>&1 && ok "LM Studio apagado"; fi
}
trap cleanup EXIT

# --- 3. Asistente --------------------------------------------------------------------------------
echo "3/3 Asistente (Ctrl+C para apagar todo)"
echo "    oficina en vivo: http://127.0.0.1:$(env_get OFFICE_PORT 4321)"
pnpm start
