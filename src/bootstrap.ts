// Arma el asistente con lo que esté conectado. Lo que falte se avisa, no se inventa.
import { Assistant } from './agent/assistant'
import { describeAi, Notices, resolveAi } from './ai'
import { FallbackModel } from './agent/fallback-model'
import { createModel } from './agent/model'
import { loadProfile } from './agent/prompts'
import type { Config } from './config'
import type { McpClient } from '@strands-agents/sdk'
import { createDemo } from './demo'
import { createCraftClient } from './integrations/craft'
import { createGoogleCalendar } from './integrations/google'
import { log } from './lib/log'
import { encryptedConversation, encryptedMemory, MemoryStore } from './memory/store'

/** Lee tareas activas y próximas de Craft llamando a craft_read directamente (sin el modelo). */
/** Texto plano de un resultado MCP (sin el JSON escapado, que gasta muchos más tokens). */
export function textoMcp(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> })?.content
  if (Array.isArray(content)) {
    const texto = content.map((c) => (typeof c.text === 'string' ? c.text : JSON.stringify(c))).join('\n')
    return texto.replace(/\n{3,}/g, '\n\n').trim()
  }
  return JSON.stringify(result)
}

function craftTasksReader(craft: McpClient) {
  return async () => {
    const tool = (await craft.listTools()).find((t) => t.name === 'craft_read')
    if (!tool) return '(Craft no expone craft_read)'
    const partes = await Promise.all(
      ['tasks list --scope active', 'tasks list --scope upcoming'].map(async (command) => textoMcp(await craft.callTool(tool, { command }))),
    )
    return `Activas:\n${partes[0]}\n\nPróximas:\n${partes[1]}`
  }
}

export async function bootstrap(config: Config) {
  const notices = new Notices()
  const model = await createModel(config, notices)
  const plan = resolveAi(config)
  log.info('boot', `IA → ${describeAi(plan)}${plan.mode === 'hibrido' ? ` · brief en ${config.HYBRID_BRIEF}` : ''}`)

  // Cómo se hace el brief según el modo de IA
  const brain = plan.mode === 'nube' ? ('nube' as const) : ('local' as const)
  const briefLocal = plan.mode === 'local' || (plan.mode === 'hibrido' && config.HYBRID_BRIEF === 'local')
  const briefFormat = briefLocal ? ('json' as const) : ('structured' as const)
  const useCloud =
    model instanceof FallbackModel && config.HYBRID_HEAVY === 'nube'
      ? <T>(job: () => Promise<T>) => model.usingFallback(job)
      : undefined
  const routeBrief =
    model instanceof FallbackModel && config.HYBRID_BRIEF === 'nube'
      ? <T,>(job: () => Promise<T>) => {
          notices.push('☁️ Brief preparado en la nube (HYBRID_BRIEF=nube); el chat sigue en local.')
          return model.usingFallback(job)
        }
      : undefined

  if (config.DEMO) {
    // Datos ficticios: no toca Google, Craft, tu perfil ni tu memoria (todo vive en RAM).
    const demo = createDemo(config.USER_TIMEZONE)
    const assistant = new Assistant({
      config,
      model,
      profile: demo.profile,
      calendar: { api: demo.api, timeZone: config.USER_TIMEZONE, assistantCalendarId: demo.assistantCalendarId },
      craft: null,
      extraTools: [demo.craftRead],
      notices,
      readTasks: demo.readTasks,
      briefFormat,
      routeBrief,
      useCloud,
      brain,
    })
    log.info('boot', 'MODO DEMO: datos ficticios')
    return { assistant, craft: null, notices, plan, piezas: { agenda: true, craft: true, demo: true } }
  }

  const google = createGoogleCalendar(config)
  if (!google) log.warn('boot', 'Google Calendar sin conectar: ejecuta pnpm auth:google')

  const craft = createCraftClient(config)
  if (!craft) log.warn('boot', 'Craft sin conectar: ejecuta pnpm auth:craft')

  const assistant = new Assistant({
    config,
    model,
    profile: loadProfile(config.PERFIL_PATH),
    calendar: google && { api: google.api, timeZone: config.USER_TIMEZONE, assistantCalendarId: google.assistantCalendarId },
    craft,
    // Memoria y conversación cifradas en data/ (fuera de git). Sobreviven a reinicios.
    memory: new MemoryStore(encryptedMemory(config.DATA_DIR, config.TOKEN_ENCRYPTION_KEY)),
    conversation: encryptedConversation(config.DATA_DIR, config.TOKEN_ENCRYPTION_KEY),
    notices,
    readTasks: craft ? craftTasksReader(craft) : undefined,
    briefFormat,
    routeBrief,
    useCloud,
    brain,
  })

  log.info('boot', 'asistente listo', { calendario: Boolean(google), craft: Boolean(craft) })
  return { assistant, craft, notices, plan, piezas: { agenda: Boolean(google), craft: Boolean(craft), demo: false } }
}
