// Tareas de trabajo en horario laboral sin pedir permiso, y cada cambio de agenda visible (📅).
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'

async function setup(script: ConstructorParameters<typeof ScriptedModel>[0]) {
  const api = new InMemoryCalendarApi()
  const asistente = await api.createCalendar('Asistente')
  const model = new ScriptedModel(script)
  const assistant = new Assistant({
    config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
    model,
    profile: 'Horario laboral: lunes a viernes de 8:00 a 17:00.',
    calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
    craft: null,
    now: () => new Date('2026-12-16T12:32:00Z'), // 08:32 en Caracas
  })
  return { api, model, assistant }
}

describe('horario laboral', () => {
  it('el prompt dice que el trabajo va dentro y que una hora pedida se crea sin permiso', async () => {
    const { model, assistant } = await setup([{ text: 'ok' }])
    await assistant.chat('hola')
    const p = model.calls[0]!.systemPrompt
    expect(p).toContain('las tareas del trabajo')
    expect(p).toContain('créalo directamente')
    expect(p).not.toContain('trátalo como OCUPADO')
  })
})

describe('cambios de agenda visibles', () => {
  it('cada bloque creado se informa por código: si el modelo omite uno, se nota', async () => {
    const { api, assistant } = await setup([
      {
        tools: [
          { name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Presentación casos de uso', inicio: '2026-12-16T09:00', fin: '2026-12-16T10:00' }] } },
          { name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Post de LinkedIn', inicio: '2026-12-16T10:00', fin: '2026-12-16T11:00' }] } },
        ],
      },
      { text: 'Listo, los dos bloques.' },
    ])

    const r = await assistant.chat('Marca 9 a 10 para la presentación y 10 a 11 para el post de LinkedIn')

    expect(api.events.map((e) => e.titulo)).toEqual(['Presentación casos de uso', 'Post de LinkedIn'])
    expect(r).toContain('📅 Creé: Presentación casos de uso · 2026-12-16 09:00–10:00')
    expect(r).toContain('📅 Creé: Post de LinkedIn · 2026-12-16 10:00–11:00')
  })

  it('el pedido que falló con Qwen: tres bloques en UNA llamada → tres 📅', async () => {
    const { api, assistant } = await setup([
      {
        tools: [
          {
            name: 'bloquear_tiempo',
            input: {
              bloques: [
                { titulo: 'Presentación casos de uso', inicio: '2026-12-16T09:00', fin: '2026-12-16T10:00' },
                { titulo: 'Post de LinkedIn', inicio: '2026-12-16T10:00', fin: '2026-12-16T11:00' },
                { titulo: 'Almuerzo con Lilian', inicio: '2026-12-16T12:00', fin: '2026-12-16T14:00' },
              ],
            },
          },
        ],
      },
      { text: 'Listo.' },
    ])
    const r = await assistant.chat('9 a 10 presentación, 10 a 11 post, 12 a 2 almuerzo con Lilian')
    expect(api.events).toHaveLength(3)
    expect(r.match(/📅 Creé/g)).toHaveLength(3)
  })

  it('si el modelo dice "listo" sin crear nada, no aparece ningún 📅', async () => {
    const { assistant } = await setup([{ text: 'Listo, bloque creado.' }])
    const r = await assistant.chat('bloquéame 9 a 10')
    expect(r).not.toContain('📅')
  })
})
