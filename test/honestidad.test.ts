// "Dijo que lo hizo, pero no lo hizo": el código lo detecta y avisa.
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { claimsAction, HONESTY_WARNING } from '../src/agent/honesty'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'

describe('claimsAction', () => {
  it.each([
    'He borrado el bloque "Hacer el post en LinkedIn" de hoy',
    'Sí, ya bloqueé el post para LinkedIn',
    'Listo, creé los tres bloques',
    'Lo eliminé de tu calendario',
    'Guardé que Lilian es tu amiga',
    'He agendado el almuerzo',
  ])('detecta: %s', (t) => expect(claimsAction(t)).toBe(true))

  it.each(['¿Quieres que bloquee de 9 a 10?', 'Puedo crear el bloque si me confirmas', 'Hoy tienes la presentación Q4'])(
    'no confunde propuestas: %s',
    (t) => expect(claimsAction(t)).toBe(false),
  )
})

async function setup(script: ConstructorParameters<typeof ScriptedModel>[0]) {
  const api = new InMemoryCalendarApi()
  const asistente = await api.createCalendar('Asistente')
  const assistant = new Assistant({
    config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
    model: new ScriptedModel(script),
    profile: '-',
    calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
    craft: null,
    now: () => new Date('2026-12-16T13:00:00Z'),
  })
  return { api, asistente, assistant }
}

describe('aviso de honestidad', () => {
  it('avisa si afirma un borrado que no ocurrió (lo que pasó con Qwen)', async () => {
    const { assistant } = await setup([{ text: 'He borrado el bloque "Hacer el post en LinkedIn" de hoy (10:00 - 11:00).' }])
    expect(await assistant.chat('Quita el bloque del post')).toContain(HONESTY_WARNING)
  })

  it('no avisa si el cambio sí ocurrió', async () => {
    const { assistant } = await setup([
      { tools: [{ name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Post', inicio: '2026-12-16T10:00', fin: '2026-12-16T11:00' }] } }] },
      { text: 'Listo, creé el bloque del post.' },
    ])
    const r = await assistant.chat('bloquea 10 a 11 el post')
    expect(r).toContain('📅 Creé: Post')
    expect(r).not.toContain('⚠️')
  })
})
