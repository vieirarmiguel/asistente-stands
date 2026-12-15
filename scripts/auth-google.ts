// Fase 0 · Login con Google (una vez, en tu Mac). Guarda el refresh token cifrado y crea el calendario "Asistente".
import { randomBytes } from 'node:crypto'

import { config } from '../src/config'
import { GOOGLE_SCOPES } from '../src/integrations/calendar'
import { assistantCalendarResolver, createGoogleCalendar, createOAuthClient, googleStore } from '../src/integrations/google'

import { openInBrowser, waitForOAuthCode } from './oauth-callback'

const client = createOAuthClient(config)
const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync()
const state = randomBytes(16).toString('hex')

openInBrowser(
  client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // fuerza a Google a devolver refresh token
    scope: GOOGLE_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256' as never,
  }),
)

const code = await waitForOAuthCode(8766, () => state)
const { tokens } = await client.getToken({ code, codeVerifier })
if (!tokens.refresh_token) throw new Error('Google no devolvió refresh token. Revoca el acceso en myaccount.google.com/permissions y repite.')

const store = googleStore(config)
store.update({ refreshToken: tokens.refresh_token })

const google = createGoogleCalendar(config)!
const calendarios = await google.api.listCalendars()
const asistenteId = await assistantCalendarResolver(google.api, store, config)()

console.log('\n✔ Google conectado. Calendarios que el asistente puede LEER:')
for (const c of calendarios) console.log(`  • ${c.nombre}`)
console.log(`\n✔ Calendario donde puede ESCRIBIR: "${config.ASSISTANT_CALENDAR_NAME}" (${asistenteId.slice(0, 12)}…)`)
console.log(`  Token guardado cifrado en ${store.path}`)
