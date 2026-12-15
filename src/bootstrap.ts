// Arma el asistente con lo que esté conectado. Lo que falte se avisa, no se inventa.
import { Assistant } from './agent/assistant'
import { describeAi, Notices, resolveAi } from './ai'
import { createModel } from './agent/model'
import { loadProfile } from './agent/prompts'
import type { Config } from './config'
import { createDemo } from './demo'
import { createCraftClient } from './integrations/craft'
import { createGoogleCalendar } from './integrations/google'
import { log } from './lib/log'
import { encryptedConversation, encryptedMemory, MemoryStore } from './memory/store'

export async function bootstrap(config: Config) {
  const notices = new Notices()
  const model = await createModel(config, notices)
  log.info('boot', `IA → ${describeAi(resolveAi(config))}`)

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
    })
    log.info('boot', 'MODO DEMO: datos ficticios')
    return { assistant, craft: null, notices }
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
  })

  log.info('boot', 'asistente listo', { calendario: Boolean(google), craft: Boolean(craft) })
  return { assistant, craft, notices }
}
