// Arma el asistente con lo que esté conectado. Lo que falte se avisa, no se inventa.
import { Assistant } from './agent/assistant'
import { createModel } from './agent/model'
import { loadProfile } from './agent/prompts'
import type { Config } from './config'
import { createCraftClient } from './integrations/craft'
import { createGoogleCalendar } from './integrations/google'
import { log } from './lib/log'

export async function bootstrap(config: Config) {
  const model = await createModel(config)

  const google = createGoogleCalendar(config)
  if (!google) log.warn('boot', 'Google Calendar sin conectar: ejecuta pnpm auth:google')

  const craft = createCraftClient(config)
  if (!craft) log.warn('boot', 'Craft sin conectar: ejecuta pnpm auth:craft')

  const assistant = new Assistant({
    config,
    model,
    profile: loadProfile(),
    calendar: google && { api: google.api, timeZone: config.USER_TIMEZONE, assistantCalendarId: google.assistantCalendarId },
    craft,
  })

  log.info('boot', 'asistente listo', { modelo: config.MODEL_PROVIDER, calendario: Boolean(google), craft: Boolean(craft) })
  return { assistant, craft }
}
