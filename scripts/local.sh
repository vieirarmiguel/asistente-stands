#!/usr/bin/env bash
# Arranca TODO lo local con un solo comando (pnpm local):
#   1. El asistente (bot de Telegram + avisos) y la oficina en http://127.0.0.1:4321 (se abre sola)
#   2. LM Studio: servidor + modelo cargado (cerebro)
#   3. whisper.cpp: servidor de voz en segundo plano
# Si ya estaba encendido, solo abre la oficina.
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

OFFICE_PORT=$(env_get OFFICE_PORT 4321)
OFFICE_URL="http://127.0.0.1:$OFFICE_PORT"
abrir() { [[ "$(env_get OPEN_OFFICE 1)" == "1" && "$OFFICE_PORT" != "0" ]] && command -v open >/dev/null && open "$OFFICE_URL"; }

# ¿Ya está encendido? Entonces solo abre la oficina (evita dos bots a la vez).
if [[ "$OFFICE_PORT" != "0" ]] && up "$OFFICE_URL"; then
  ok "el asistente ya está encendido: abro la oficina"
  abrir
  exit 0
fi

echo "Modo de IA: $AI_MODE"
[[ "$AI_MODE" == "nube" || -n "$LOCAL_MODEL_ID" ]] || fail "Falta LOCAL_MODEL_ID en .env"

# --- Apagar lo que encendimos al salir (Ctrl+C o cerrar la ventana) ------------------------------
BOT_PID=""
WHISPER_PID=""
cleanup() {
  trap - EXIT INT TERM HUP
  echo
  echo "Apagando…"
  if [[ -n "$BOT_PID" ]]; then kill -TERM "$BOT_PID" 2>/dev/null && wait "$BOT_PID" 2>/dev/null; ok "asistente apagado"; fi
  if [[ -n "$WHISPER_PID" ]]; then kill "$WHISPER_PID" 2>/dev/null && ok "whisper apagado"; fi
  if [[ "$AI_MODE" != "nube" ]] && command -v lms >/dev/null; then
    # Por defecto se descarga el modelo del asistente para liberar la RAM (KEEP_MODEL_LOADED=1 lo deja cargado).
    # Solo ese modelo: si tienes otros cargados en LM Studio, no se tocan.
    if [[ "$(env_get KEEP_MODEL_LOADED 0)" != "1" ]] && lms ps 2>/dev/null | grep -q -- "$LOCAL_MODEL_ID"; then
      if lms unload "$LOCAL_MODEL_ID" >/dev/null 2>&1; then ok "modelo $LOCAL_MODEL_ID descargado (RAM liberada)"
      else warn "no pude descargar $LOCAL_MODEL_ID: quítalo en LM Studio o con 'lms unload --all'"; fi
    fi
    if [[ "$(env_get STOP_LMSTUDIO_ON_EXIT 0)" == "1" ]]; then
      lms server stop >/dev/null 2>&1 && ok "servidor de LM Studio apagado"
    fi
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

# --- 1. Asistente y oficina (primero, para ver cómo se enciende lo demás) ------------------------
echo "1/3 Asistente y oficina"
# node directo (no 'pnpm start') para que Ctrl+C le llegue limpio y apague bien
node --env-file-if-exists=.env --import tsx src/main.ts &
BOT_PID=$!
if [[ "$OFFICE_PORT" != "0" ]]; then
  for _ in $(seq 1 40); do up "$OFFICE_URL" && break; kill -0 "$BOT_PID" 2>/dev/null || fail "el asistente no arrancó (mira el error de arriba)"; sleep 0.5; done
  if up "$OFFICE_URL"; then ok "oficina en $OFFICE_URL"; abrir; else warn "la oficina no respondió; sigo"; fi
fi

if [[ "$AI_MODE" == "nube" ]]; then
  echo "Modo nube: no hay nada local que encender. Ctrl+C para apagar."
  wait "$BOT_PID"
  exit $?
fi

# --- 2. LM Studio --------------------------------------------------------------------------------
echo "2/3 LM Studio"
if ! command -v lms >/dev/null; then
  warn "No encuentro 'lms'. Abre LM Studio una vez y ejecuta: ~/.lmstudio/bin/lms bootstrap"
elif ! lms server start >/dev/null 2>&1; then
  warn "No pude iniciar el servidor de LM Studio (¿está instalada la app?)"
else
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
fi

# --- 3. whisper.cpp ------------------------------------------------------------------------------
echo "3/3 Voz (whisper.cpp)"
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

echo "Todo encendido. Ctrl+C (o cerrar esta ventana) apaga todo."
wait "$BOT_PID"
