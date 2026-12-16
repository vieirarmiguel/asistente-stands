# Asistente personal con Strands Agents

Un asistente que te conoce, lee tus tareas en **Craft** y tu **Google Calendar**, te dice qué priorizar y cómo
abordarlo, y bloquea tiempo en tu agenda. Te habla por **Telegram**: brief por la mañana, cierre por la noche y plan
el domingo.

> Inspirado en el taller de Strands de [midudev](https://github.com/midudev/strands-midu-demo) (un coach de running).
> Mismos conceptos de Strands, otro problema y código escrito desde cero, con IA como copiloto de código.

**Pruébalo sin instalar nada:** [demo interactiva de la oficina](https://vieirarmiguel.com/asistente/) (datos inventados, sin IA detrás).

## Qué hace

- **Brief diario** (06:30): agenda, top 3 prioridades con *cómo* hacerlas y primer paso, bloques sugeridos.
- **Chat**: "bloquéame el gimnasio todos los días de 7 a 8", "¿qué tengo el jueves?", "¿qué hago con X?".
- **Rutinas**: se crean una vez como eventos recurrentes en el calendario "Asistente".
- **Respeta tu vida**: partidos, F1 o tu fútbol son restricciones; nunca planifica encima.
- **IA local, en la nube o híbrida**: LM Studio + whisper.cpp en tu Mac, OpenAI/Anthropic por API, o local con respaldo en la nube.

## Arquitectura

```
Telegram (long polling) ─┐
Cron (brief/cierre/plan) ─┼─► Assistant (Strands Agent + guardrails)
CLI (pnpm cli) ──────────┘        ├─ tools propias: ver_agenda · bloquear_tiempo · quitar_bloque ─► Google Calendar API
                                  └─ McpClient (solo lectura) ───────────────────────────────────► Craft MCP
```

| Concepto de Strands | Dónde |
|---|---|
| `Agent` + system prompt + modelo intercambiable | `src/agent/assistant.ts`, `src/agent/model.ts` |
| `tool()` con Zod | `src/agent/tools/calendar.ts` |
| `McpClient` con OAuth y `toolFilters` | `src/integrations/craft.ts` |
| Salida estructurada | `src/agent/brief.ts` |
| Hooks como guardrails | `src/agent/guardrails.ts` |
| Modelo falso para tests | `src/agent/scripted-model.ts` |

## Puesta en marcha (fase 0, unos 30 minutos)

Requisitos: Node 22+ y pnpm (`corepack enable`).

```bash
pnpm install
cp .env.example .env
cp perfil.example.md perfil.md     # escríbelo con tus datos (no se sube a git)
pnpm gen:key                        # pega el resultado en TOKEN_ENCRYPTION_KEY
```

### 1. Telegram
1. En Telegram, habla con **@BotFather** → `/newbot` → copia el token en `TELEGRAM_BOT_TOKEN`.
2. `pnpm start` y envía `/start` a tu bot: te responde tu chat id.
3. Ponlo en `TELEGRAM_ALLOWED_CHAT_ID` y reinicia. Desde ahí solo te responde a ti.

### 2. Google Calendar
1. [Google Cloud Console](https://console.cloud.google.com/) → proyecto nuevo → habilita **Google Calendar API**.
2. **Google Auth Platform → Público**: tipo *Externo*. Añade los 3 scopes de `GOOGLE_SCOPES` (`src/integrations/calendar.ts`).
3. **Publica la app ("In production")**. En modo *Testing* el token caduca a los 7 días. No hace falta verificarla:
   la usas tú y verás un aviso de "app no verificada" una vez.
4. **Clientes → Crear → Aplicación de escritorio**. Copia id y secreto en `.env`.
5. `pnpm auth:google` → inicias sesión → crea el calendario "Asistente" y lista lo que puede leer.

### 3. Craft
```bash
pnpm auth:craft
```
Abre el login de Craft, eliges el espacio y aprueba. El script lista las tools del servidor y cuáles quedan
permitidas. Si los nombres no coinciden con `CRAFT_TOOLS_ALLOWED`, ajústalo.

### 4. Probar
```bash
pnpm cli            # chat en la terminal
pnpm cli hoy        # brief del día
pnpm start          # bot de Telegram + avisos programados
```

## Modos de IA: local, nube o híbrido

Una variable, `AI_MODE`, decide dónde piensa el asistente y dónde transcribe tu voz:

| `AI_MODE` | Cerebro | Voz | Si tu Mac está apagada | La IA ve tus datos en… |
|---|---|---|---|---|
| `nube` | OpenAI o Anthropic por API | OpenAI | Funciona | El proveedor de la nube |
| `local` | LM Studio en tu Mac | whisper.cpp en tu Mac | No responde | Solo tu Mac |
| `hibrido` | LM Studio → si no responde, la nube | whisper.cpp → si no, OpenAI | Responde la nube | Tu Mac; la nube solo cuando hace de respaldo |

En híbrido, cuando responde la nube te lo dice (☁️), para que siempre sepas si tus datos salieron de tu equipo.
Si el modelo local no empieza a responder en `LOCAL_TIMEOUT_MS` (90 s), usa la nube, y durante
`LOCAL_COOLDOWN_MS` (5 min) va directo a la nube para no esperar en cada mensaje. `/modo` (o `pnpm cli modo`)
muestra el modo y si LM Studio y whisper responden.

Para que el modelo local no se atasque:

- **Historial ligero**: entre mensajes solo se recuerda lo conversado (últimos 16 mensajes), no los resultados de herramientas. Si hace falta un dato otra vez, el agente lo vuelve a consultar.
- **Resultados recortados** a 8000 caracteres y **máximo 12 consultas** por mensaje (corta bucles).
- **Presupuesto de tu Mac** (`LOCAL_BUDGET_MS`, 2 min): en híbrido, si tu Mac se pasa y todavía no cambió nada, se cancela y lo termina la nube (☁️ te avisa). Si ya había cambiado algo, no reintenta, para no duplicar cambios.

Telegram, Google Calendar y Craft son servicios en la nube en cualquier modo: "local" se refiere a la IA.

**Ruteo por tarea en híbrido** (`HYBRID_HEAVY`, por defecto `nube`): lo pesado (presentación, investigación, análisis,
estrategia, propuesta, documento, post de LinkedIn o un mensaje muy largo) va a la nube; lo ligero (agenda,
recordatorios, preguntas rápidas) se queda gratis en tu Mac. Cada uso de la nube se avisa con ☁️ y su motivo.
`/nube <pedido>` y `/local <pedido>` lo fuerzan. Las reglas están en `src/agent/router.ts`.

**Brief en híbrido** (`HYBRID_BRIEF`, por defecto `nube`): en híbrido, el chat y las acciones van al modelo local y el
brief de la mañana a la nube, que tiene mejor criterio y tarda segundos. Con `HYBRID_BRIEF=local`, también el brief es local.

**Velocidad del brief:** el código lee la agenda y las tareas y se las entrega al modelo ya preparadas: una llamada en
lugar de 4 a 6. La agenda que ves la arma el código con los eventos reales (el modelo no puede inventarla), y los
bloques propuestos se filtran (pasados, solapados o en choque). En modelos con razonamiento (Qwen 3.5), desactiva
*thinking* en LM Studio: es lo que más acelera.

**Ocio:** los eventos de calendarios cuyo nombre contiene algo de `LEISURE_CALENDARS` (madrid, f1, fútbol…) llegan
marcados como ocio: planes opcionales, no compromisos de trabajo.

### Configurar lo local (una vez)

**Cerebro: LM Studio**
1. Descarga un modelo con buen *tool calling* (p. ej. Qwen 3.5 9B) y súbele el contexto a 16k o más.
2. Developer → Start Server (puerto 1234). Copia el identificador del modelo.

**Voz: whisper.cpp**
```bash
brew install whisper.cpp ffmpeg
mkdir -p ~/modelos && cd ~/modelos
curl -LO https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
whisper-server -m ~/modelos/ggml-large-v3-turbo-q5_0.bin --convert -l es --port 8080
```
`--convert` usa ffmpeg para leer las notas de voz de Telegram (OGG). Si tu Mac va justa, usa `ggml-small.bin`.

**`.env`**
```
AI_MODE=hibrido                 # local | nube | hibrido
LOCAL_MODEL_ID=qwen3.5-9b       # el identificador de LM Studio
CLOUD_PROVIDER=openai           # openai | anthropic
CLOUD_MODEL_ID=gpt-6-luna
OPENAI_API_KEY=sk-...
```

### Arrancar todo lo local con un comando

```bash
pnpm local
```

Enciende el servidor de LM Studio y carga el modelo, levanta whisper.cpp en segundo plano (sin logs: lo que
transcribe es privado) y arranca el asistente. `Ctrl+C` apaga lo que encendió. Si algo local falla, avisa y sigue:
en `hibrido` responde la nube. En modo `nube` solo arranca el asistente.

Para que LM Studio arranque solo al encender el Mac: Ajustes (Cmd+,) → activar el servidor al iniciar sesión.

El formato anterior (`MODEL_PROVIDER` + `MODEL_ID`) sigue funcionando. `MODEL_PROVIDER=fake` es la demo sin tokens.

## Voz

Mándale una nota de voz por Telegram: la transcribe (en tu Mac con whisper.cpp, o con `gpt-transcribe` en la nube,
unos $0.0045 por minuto), te muestra lo que entendió (🎙️) y actúa igual que con texto. Máximo 3 minutos por nota.

## Memoria

Dos capas, ambas cifradas en `data/` y fuera de git:

| Capa | Qué guarda | Quién la escribe |
|---|---|---|
| `perfil.md` | Quién eres, objetivos, rutinas, personas clave | Tú (el agente solo la lee) |
| Memoria | Lo que el agente aprende contigo: "Carlos es el proveedor", "los jueves juego fútbol" | El agente, con `recordar` / `actualizar_recuerdo` / `olvidar` |
| Conversación | Los últimos mensajes, para que "crea los bloques" tenga contexto | Automática; sobrevive a reinicios |

Cada vez que guarda algo te lo dice (🧠). En Telegram: `/memoria` para verla, `/olvidar <id>` para borrar,
`/reset` para empezar conversación nueva sin perder la memoria.

## Modo demo (para grabar o enseñar)

```bash
DEMO=1 pnpm cli          # chat con agenda, tareas y perfil ficticios
DEMO=1 pnpm cli hoy      # brief ficticio
DEMO=1 AI_MODE=local pnpm cli   # 100% local y sin datos reales
```

Es el mismo agente, con las mismas tools y guardrails; solo cambian los datos (`src/demo.ts`).

## La oficina (verlo trabajar en vivo)

### Encenderla con un clic

```bash
pnpm instalar-app   # una vez: crea ~/Applications/Oficina.app
```

Abre **Oficina** desde Spotlight o el Dock: arranca el asistente, abre la oficina en el navegador y luego enciende LM Studio (con el modelo) y whisper. En la oficina ves cómo se enciende cada pieza: la puerta (Telegram), la agenda, Craft, la memoria, tu Mac y la voz. Cuando todo está listo, el personaje te lo dice. Si ya estaba encendido, solo abre la oficina. Para apagar todo, Ctrl+C o cierra la ventana de Terminal: se apagan el asistente y whisper, y el modelo del asistente se descarga de LM Studio para liberar la RAM (`KEEP_MODEL_LOADED=1` lo deja cargado; `STOP_LMSTUDIO_ON_EXIT=1` además apaga el servidor de LM Studio).

La página solo **muestra** el estado (un vigía pregunta cada 3 s a LM Studio y whisper); no tiene botones que enciendan nada, así que ninguna web que visites puede arrancar procesos en tu Mac.

### Escribirle desde la oficina

Debajo del chat hay una caja para escribirle sin abrir Telegram (también /hoy, /cierre y /semana). Es el mismo asistente, la misma conversación y los mismos guardrails; los mensajes van de uno en uno, vengan de donde vengan. Tu mensaje y la respuesta se copian en Telegram con 💻 para que el historial del móvil quede completo (`OFFICE_MIRROR=0` lo apaga; `OFFICE_CHAT=0` quita la caja).

Cómo se evita que otra web abierta en tu navegador le escriba al asistente:

- La página lleva un **token secreto nuevo en cada arranque**; otras webs no pueden leerlo.
- El servidor solo acepta mensajes con **Origin** de la propia oficina, en **JSON** y con ese token.
- Exige **Host** `127.0.0.1`/`localhost` en todo, así el DNS rebinding no puede ni leer tu chat.
- Máximo 4000 caracteres y 3 mensajes en espera.

### Qué se ve

Mientras el bot corre, abre **http://127.0.0.1:4321** (`pnpm local` la abre sola; `OPEN_OFFICE=0` lo evita). Un personaje recorre la oficina según lo que el asistente hace de verdad:

- **Recepción**: llega tu mensaje de Telegram o nota de voz (y lo que entendió).
- **¿Dónde lo hago?**: el router decide. Ligero va al **escritorio de tu Mac** (modelo local, gratis); pesado va al **escritorio de la nube**.
- **Agenda, Craft, Memoria**: camina a cada una cuando usa sus herramientas y anuncia cada cambio.
- **Seguridad**: aparece cuando un guardrail frena algo (borrar en Craft, demasiados cambios, una acción que el modelo dijo haber hecho y no hizo).
- A la derecha, la conversación. Arriba, cuántas tareas hizo gratis en tu Mac y cuántas en la nube.

Seguridad: el servidor escucha **solo en 127.0.0.1** (no es accesible desde tu red ni desde internet), no tiene formularios y todo el texto se pinta como texto, nunca como HTML. `OFFICE_PORT=0` la apaga.

Para grabar el vídeo sin datos reales: `DEMO=1 pnpm local` (o `DEMO=1 pnpm start`) y escríbele al bot. Para ver solo la animación, sin bot: **http://127.0.0.1:4321/?demo=1** (guion con datos inventados).

## Tests (sin modelo, sin red, sin tokens)

```bash
pnpm test
```

Un modelo con guion (`ScriptedModel`) y un calendario en memoria ejercitan el agente real de Strands: brief completo,
rutinas recurrentes, choques de agenda, lista blanca de tools, tope de escrituras, contenido no confiable, allowlist de
Telegram y cifrado de tokens.

## Seguridad

Ver [SECURITY.md](SECURITY.md). Resumen: permisos mínimos impuestos por Google y Craft, guardrails en código con
tests, sin canal de salida, sin puertos abiertos, tokens cifrados, un usuario por instalación.

## Antes de hacer público el repo

1. `pnpm check:private` → debe decir "Ningún archivo privado en git".
2. CI en verde (incluye gitleaks sobre todo el historial).
3. Licencia: MIT (ver [LICENSE](LICENSE)).
4. Graba la demo con `DEMO=1`: nunca con tu agenda o tus tareas reales.
5. Settings → General → Change visibility → Public.

## Demo pública (sin IA)

`pnpm exportar-demo [ruta]` genera un HTML estático de la oficina en el que el visitante elige escenarios
(¿qué tengo hoy?, una presentación, una nota de voz, un intento de borrar Craft) y ve al agente trabajar.
No hay modelo ni servidor detrás: reproduce con datos inventados lo que hace el asistente real.
`?demo=1&video` en la oficina local es el encuadre 4:5 que se usó para grabar el vídeo.

## Despliegue (fase 3)

Imagen Docker incluida. Recomendado: una plataforma gestionada con volumen persistente (Railway, Fly.io) para no
mantener un servidor. Las variables de entorno van en el panel de la plataforma. Los tokens `data/*.enc` (generados en tu
Mac con `pnpm auth:*`) y tu perfil se copian al volumen privado `/app/data` (el perfil como `data/perfil.md`).

## Hoja de ruta

- [x] Fase 0–1: Telegram, Calendar, Craft (lectura), brief estructurado, guardrails, tests
- [ ] Fase 2: escribir tareas en Craft con confirmación, replanificar cuando algo se mueve
- [x] Memoria persistente y conversación que sobrevive a reinicios
- [ ] Fase 3: agentes Planificador y Asesor, despliegue, demo
