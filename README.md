# Asistente personal con Strands Agents

Un asistente que te conoce, lee tus tareas en **Craft** y tu **Google Calendar**, te dice qué priorizar y cómo
abordarlo, y bloquea tiempo en tu agenda. Te habla por **Telegram**: brief por la mañana, cierre por la noche y plan
el domingo.

> Inspirado en el taller de Strands de [midudev](https://github.com/midudev/strands-midu-demo) (un coach de running).
> Mismos conceptos de Strands, otro problema y código escrito desde cero.

## Qué hace

- **Brief diario** (06:30): agenda, top 3 prioridades con *cómo* hacerlas y primer paso, bloques sugeridos.
- **Chat**: "bloquéame el gimnasio todos los días de 7 a 8", "¿qué tengo el jueves?", "¿qué hago con X?".
- **Rutinas**: se crean una vez como eventos recurrentes en el calendario "Asistente".
- **Respeta tu vida**: partidos, F1 o tu fútbol son restricciones; nunca planifica encima.
- **Modelo híbrido**: Claude/OpenAI por API en producción, LM Studio en local, o un modelo falso para tests.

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

## Modelo híbrido

| `MODEL_PROVIDER` | Uso | Variables |
|---|---|---|
| `anthropic` | Producción | `ANTHROPIC_API_KEY`, `MODEL_ID` opcional |
| `openai` | Producción | `OPENAI_API_KEY`, `MODEL_ID` |
| `local` | LM Studio en tu Mac (demo 100% local) | `MODEL_ID` (id en LM Studio), `LOCAL_BASE_URL` |
| `fake` | Demo y tests sin tokens | — |

Para el modo local, usa un modelo con buen *tool calling* y arranca el servidor de LM Studio en el puerto 1234.

## Voz

Mándale una nota de voz por Telegram: la transcribe (`gpt-transcribe`, unos $0.0045 por minuto), te muestra lo que
entendió (🎙️) y actúa igual que con texto. Máximo 3 minutos por nota. Requiere `OPENAI_API_KEY`.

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
DEMO=1 MODEL_PROVIDER=local MODEL_ID=<modelo> pnpm cli   # 100% local, sin datos reales
```

Es el mismo agente, con las mismas tools y guardrails; solo cambian los datos (`src/demo.ts`).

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
3. Elige una licencia (MIT recomendada).
4. Graba la demo con `DEMO=1`: nunca con tu agenda o tus tareas reales.
5. Settings → General → Change visibility → Public.

## Despliegue (fase 3)

Imagen Docker incluida. Recomendado: una plataforma gestionada con volumen persistente (Railway, Fly.io) para no
mantener un servidor. Las variables de entorno van en el panel de la plataforma. Los tokens `data/*.enc` (generados en tu
Mac con `pnpm auth:*`) y tu perfil se copian al volumen privado `/app/data` (el perfil como `data/perfil.md`).

## Hoja de ruta

- [x] Fase 0–1: Telegram, Calendar, Craft (lectura), brief estructurado, guardrails, tests
- [ ] Fase 2: escribir tareas en Craft con confirmación, replanificar cuando algo se mueve
- [x] Memoria persistente y conversación que sobrevive a reinicios
- [ ] Fase 3: agentes Planificador y Asesor, despliegue, demo
