// Configuración validada al arrancar. Si falta algo crítico, la app no arranca:
// mejor un error claro que un bot abierto a cualquiera.
// Las variables se cargan con `node --env-file-if-exists=.env` (ver package.json).
import { z } from 'zod'

const schema = z.object({
  // Modo demo: datos ficticios para grabar el video sin exponer nada tuyo
  DEMO: z.enum(['0', '1']).default('0').transform((v) => v === '1'),
  // Perfil privado (fuera de git). En el servidor: dentro del volumen data/
  PERFIL_PATH: z.string().optional(),

  // Modelo: el switch híbrido
  MODEL_PROVIDER: z.enum(['anthropic', 'openai', 'local', 'fake']).default('anthropic'),
  MODEL_ID: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  LOCAL_BASE_URL: z.string().url().default('http://localhost:1234/v1'), // LM Studio

  // Voz: transcripción de notas de voz (usa OPENAI_API_KEY)
  VOICE_MODEL: z.string().default('gpt-transcribe'),

  // Telegram: solo responde a este chat
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_ALLOWED_CHAT_ID: z.coerce.number().int().optional(),

  // Google Calendar (cliente OAuth de tipo "Desktop app")
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  ASSISTANT_CALENDAR_NAME: z.string().default('Asistente'),

  // Craft (MCP oficial). craft_write pasa por la lista blanca de src/agent/craft-policy.ts
  CRAFT_MCP_URL: z.string().url().default('https://mcp.craft.do/my/mcp'),
  CRAFT_TOOLS_ALLOWED: z.string().default('craft_read,craft_write'),

  // Cifrado de tokens en disco: 32 bytes en base64 (pnpm gen:key)
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  DATA_DIR: z.string().default('data'),

  // Horarios de los avisos (cron, zona horaria del usuario)
  USER_TIMEZONE: z.string().default('America/Caracas'),
  CRON_MORNING: z.string().default('30 6 * * *'),
  CRON_EVENING: z.string().default('0 21 * * 0-4'),
  CRON_WEEKLY: z.string().default('0 18 * * 0'),
})

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Una línea vacía en .env (`VAR=`) llega como "". La tratamos como "no definida":
  // si no, z.coerce.number("") da 0 y el bot quedaría autorizado para un chat inexistente.
  const defined = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''))
  return schema.parse(defined)
}

/** Lanza un error legible si faltan variables para una pieza concreta. */
export function requireVars<K extends keyof Config>(config: Config, keys: K[], para: string): { [P in K]-?: NonNullable<Config[P]> } {
  const faltan = keys.filter((k) => config[k] === undefined || config[k] === '')
  if (faltan.length) throw new Error(`Faltan variables para ${para}: ${faltan.join(', ')} (revisa .env)`)
  return config as unknown as { [P in K]-?: NonNullable<Config[P]> }
}

export const config = loadConfig()
