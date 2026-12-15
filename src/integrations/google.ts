// Cliente OAuth de Google y el calendario "Asistente".
// El refresh token se obtiene una vez con `pnpm auth:google` y se guarda cifrado.
import { OAuth2Client } from 'google-auth-library'

import { requireVars, type Config } from '../config'
import { SecureJsonFile } from '../lib/secure-store'

import { GoogleCalendarApi, type CalendarApi } from './calendar'

export const GOOGLE_REDIRECT_URL = 'http://127.0.0.1:8766/callback'

interface GoogleAuth {
  refreshToken: string
  assistantCalendarId: string
}

export const googleStore = (config: Config) =>
  new SecureJsonFile<GoogleAuth>(config.DATA_DIR, 'google-auth', config.TOKEN_ENCRYPTION_KEY)

export function createOAuthClient(config: Config) {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = requireVars(
    config,
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    'Google Calendar',
  )
  return new OAuth2Client({ clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, redirectUri: GOOGLE_REDIRECT_URL })
}

/** Devuelve la API de calendario lista para usar, o null si aún no se hizo el login. */
export function createGoogleCalendar(config: Config): { api: CalendarApi; assistantCalendarId: () => Promise<string> } | null {
  const store = googleStore(config)
  const saved = store.read()
  if (!saved.refreshToken) return null

  const client = createOAuthClient(config)
  client.setCredentials({ refresh_token: saved.refreshToken })
  // Si Google rota el refresh token, lo guardamos.
  client.on('tokens', (tokens) => {
    if (tokens.refresh_token) store.update({ refreshToken: tokens.refresh_token })
  })

  const api = new GoogleCalendarApi(client)
  return { api, assistantCalendarId: assistantCalendarResolver(api, store, config) }
}

/** El calendario "Asistente" se crea una sola vez (por la app, para que el scope app.created le deje escribir). */
export function assistantCalendarResolver(api: CalendarApi, store: SecureJsonFile<GoogleAuth>, config: Config) {
  let pending: Promise<string> | undefined
  return () => {
    pending ??= (async () => {
      const saved = store.read().assistantCalendarId
      if (saved) return saved
      const id = await api.createCalendar(config.ASSISTANT_CALENDAR_NAME, config.USER_TIMEZONE)
      store.update({ assistantCalendarId: id })
      return id
    })().catch((err) => {
      pending = undefined
      throw err
    })
    return pending
  }
}
