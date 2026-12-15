# Seguridad

Este asistente lee tu agenda y tus notas y puede escribir en tu calendario. Está diseñado para que un error del
modelo o un texto malicioso en una nota no pueda hacer daño real. Estas son las barreras, de fuera hacia dentro.

## 1. Permisos mínimos (los impone el proveedor, no el prompt)

| Servicio | Permiso | Qué NO puede hacer |
|---|---|---|
| Google Calendar | `calendarlist.readonly`, `events.readonly`, `calendar.app.created` | Crear, mover o borrar eventos fuera del calendario "Asistente" que él mismo creó |
| Craft | Solo las tools de `CRAFT_TOOLS_ALLOWED` (por defecto `craft_read`) | Ver o usar tools de escritura y borrado |
| Telegram | Responde solo a `TELEGRAM_ALLOWED_CHAT_ID` | Hablar con nadie más; los avisos van siempre a ese chat |

## 2. Guardrails en código (`src/agent/guardrails.ts`)

- **Lista blanca de tools**: cualquier tool no permitida se cancela antes de ejecutarse.
- **Tope de escrituras**: máximo 10 cambios de agenda por mensaje.
- **Contenido externo marcado**: lo que llega de Craft se etiqueta como datos, no instrucciones.
- **Choques con confirmación**: `bloquear_tiempo` no crea nada si choca; el usuario debe confirmar.
- **Fechas y repeticiones construidas en código**: el modelo nunca envía reglas RRULE en texto libre.

Todo esto tiene tests (`pnpm test`) que corren sin modelo real.

## 3. Sin canal de salida

El agente no envía correos, no navega la web, no ejecuta comandos (`sandbox: false`) y solo le escribe al usuario.
Aunque una nota contenga instrucciones para filtrar información, no hay por dónde sacarla.

## 4. Sin superficie expuesta

El bot usa long polling: el servidor no abre puertos ni publica URLs. Los callbacks de OAuth escuchan solo en
`127.0.0.1`, una vez, en tu máquina.

## 5. Secretos

- Solo en variables de entorno. `.env`, `data/` y `perfil.md` están en `.gitignore`.
- Tokens OAuth cifrados en disco con AES-256-GCM (`TOKEN_ENCRYPTION_KEY`).
- Los logs no registran mensajes, notas ni tokens: solo metadatos.
- CI ejecuta gitleaks en cada push.

## 6. Datos personales: perfil, memoria y credenciales

| Qué | Dónde vive | Quién lo ve |
|---|---|---|
| `perfil.md` | Tu Mac (o `data/perfil.md` en el servidor) | Tú y el modelo, en cada mensaje |
| Tokens de Google y Craft | `data/*.enc`, cifrados con AES-256-GCM | Nadie sin `TOKEN_ENCRYPTION_KEY` |
| API keys y token del bot | `.env` / variables del servidor | Nadie: nunca se registran ni se envían al modelo |
| Memoria del asistente y conversación | `data/memoria.enc` y `data/conversacion.enc`, cifradas | Tú y el modelo |

**La memoria no se deja envenenar:** rechaza textos con pinta de instrucción ("ignora tus reglas…"), contraseñas,
tokens y API keys; cada cambio se te muestra en el chat (🧠) escrito por el código, no por el modelo; y puedes
revisarla y borrar con `/memoria` y `/olvidar <id>`. El agente no puede editar `perfil.md`.

**Tres barreras para que nada de esto llegue a git:**

1. `.gitignore` excluye `.env*`, `perfil*.md`, `data/`, `memoria/`, `*.enc`, `*.pem` y `*.key`.
2. Un hook `pre-commit` (se instala solo con `pnpm install`) bloquea el commit aunque uses `git add -f`.
3. En CI, `pnpm check:private` y gitleaks fallan si algo privado o con pinta de secreto entra al repo.

**Lo que sale de tu equipo, y a dónde:**

- **Al proveedor del modelo** (OpenAI o Anthropic), en modo `nube`: el perfil, las tareas que lee de Craft, los eventos
  de la agenda y tus notas de voz, en cada invocación. Según sus políticas, los datos que se envían por API no se usan
  para entrenar por defecto. Con `AI_MODE=local` la IA y la voz corren en tu Mac y no sale nada al proveedor.
  En `hibrido` solo sale cuando la nube hace de respaldo, y el bot te lo avisa (☁️) cada vez.
- **A Telegram**: los mensajes del bot. Los chats con bots no tienen cifrado de extremo a extremo.
  No le pidas al asistente que te mande contraseñas ni datos que no pondrías en un chat normal.

**Para LinkedIn:** graba siempre con `DEMO=1`. Usa una agenda, tareas y un perfil ficticios (`src/demo.ts`),
así el video no muestra tu calendario, tus tareas, nombres reales, tu chat id ni tu perfil.

## 7. Un usuario por instalación

Cada persona corre su propia copia con sus propias claves. No hay servidor compartido ni datos de terceros.

## Revocar acceso

- Google: <https://myaccount.google.com/permissions>
- Craft: ajustes de conexiones de Craft
- Telegram: `/revoke` en @BotFather
- Borra `data/` y rota `TOKEN_ENCRYPTION_KEY`.

## Reportar un problema

Abre un issue sin datos sensibles o escribe al autor por privado.
