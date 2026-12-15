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

## 6. Un usuario por instalación

Cada persona corre su propia copia con sus propias claves. No hay servidor compartido ni datos de terceros.

## Revocar acceso

- Google: <https://myaccount.google.com/permissions>
- Craft: ajustes de conexiones de Craft
- Telegram: `/revoke` en @BotFather
- Borra `data/` y rota `TOKEN_ENCRYPTION_KEY`.

## Reportar un problema

Abre un issue sin datos sensibles o escribe al autor por privado.
