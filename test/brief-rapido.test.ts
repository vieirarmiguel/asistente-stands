// Brief rápido: 1 llamada al modelo, agenda real puesta por el código, ocio marcado, híbrido por tarea.
import { describe, expect, it } from 'vitest'

import { isLeisure } from '../src/agent/agenda'
import { Assistant } from '../src/agent/assistant'
import { FallbackModel } from '../src/agent/fallback-model'
import { ScriptedModel } from '../src/agent/scripted-model'
import { createCalendarTools } from '../src/agent/tools/calendar'
import { Notices } from '../src/ai'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'
import { localToInstant } from '../src/lib/time'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'
const NOW = () => new Date('2026-12-16T12:00:00Z') // 08:00 en Caracas
const config = loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv)

async function calendario() {
  const api = new InMemoryCalendarApi()
  api.calendars.push({ id: 'rm', nombre: 'Real Madrid' })
  api.seed({ calendarId: 'rm', titulo: 'Madrid vs Valencia', inicio: localToInstant('2026-12-16T15:00', TZ), fin: localToInstant('2026-12-16T17:00', TZ) })
  api.seed({ calendarId: 'primary', titulo: 'Cena', inicio: localToInstant('2026-12-17T19:30', TZ), fin: localToInstant('2026-12-17T22:00', TZ) })
  const asistente = await api.createCalendar('Asistente')
  return { api, asistente }
}

const briefInventado = {
  titular: 'Día de cierres',
  agenda: [{ hora: '10:00', titulo: 'Reunión inventada' }],
  prioridades: [{ tarea: 'Seguimiento a Carlos', porQue: 'SLA', como: 'dar_seguimiento', primerPaso: 'Escribirle' }],
  bloquesSugeridos: [{ titulo: 'Q4', inicio: '2026-12-16T17:15', fin: '2026-12-16T18:00' }],
  alertas: [],
}

describe('brief local en una sola llamada', () => {
  it('el código precarga agenda y tareas; el modelo solo redacta', async () => {
    const { api, asistente } = await calendario()
    const model = new ScriptedModel([{ text: '```json\n' + JSON.stringify(briefInventado) + '\n```' }])
    const assistant = new Assistant({
      config,
      model,
      profile: '-',
      calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
      craft: null,
      readTasks: async () => '- [ ] Seguimiento a Carlos por SLA',
      briefFormat: 'json',
      now: NOW,
    })

    const { text } = await assistant.brief()

    expect(model.calls).toHaveLength(1) // antes: 4 a 6 llamadas
    const prompt = JSON.stringify(model.calls[0]!.messages)
    expect(prompt).toContain('Seguimiento a Carlos por SLA')
    expect(prompt).toContain('[ocio]')
    // La agenda que ve el usuario es la real, no la del modelo
    expect(text).toContain('15:00–17:00  Madrid vs Valencia (ocio)')
    expect(text).not.toContain('Reunión inventada')
    expect(text).toContain('17:15–18:00  Q4')
  })
})

describe('ocio marcado en los datos', () => {
  it('reconoce calendarios de ocio por nombre', () => {
    expect(isLeisure('Real Madrid', config.LEISURE_CALENDARS)).toBe(true)
    expect(isLeisure('Fórmula 1', config.LEISURE_CALENDARS)).toBe(true)
    expect(isLeisure('miguel@gmail.com', config.LEISURE_CALENDARS)).toBe(false)
  })

  it('ver_agenda devuelve ocio: true en esos eventos', async () => {
    const { api, asistente } = await calendario()
    const tools = createCalendarTools({ api, timeZone: TZ, assistantCalendarId: async () => asistente, leisure: config.LEISURE_CALENDARS })
    const r = (await tools.verAgenda.invoke({ desde: '2026-12-16', hasta: '2026-12-17' })) as { eventos: Array<{ titulo: string; ocio?: boolean }> }
    expect(r.eventos.find((e) => e.titulo === 'Madrid vs Valencia')?.ocio).toBe(true)
    expect(r.eventos.find((e) => e.titulo === 'Cena')?.ocio).toBeUndefined()
  })
})

describe('híbrido por tarea', () => {
  it('el brief va a la nube y el chat sigue en local', async () => {
    const { api, asistente } = await calendario()
    const local = new ScriptedModel([{ text: 'hola desde tu Mac' }])
    const nube = new ScriptedModel([{ tools: [{ name: 'strands_structured_output', input: briefInventado }] }])
    const notices = new Notices()
    const model = new FallbackModel(local, nube, {
      timeoutMs: 1000,
      cooldownMs: 0,
      onFallback: () => notices.push('fallback'),
      onForced: () => notices.push('☁️ Brief preparado en la nube'),
    })
    const assistant = new Assistant({
      config,
      model,
      profile: '-',
      calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
      craft: null,
      readTasks: async () => '-',
      notices,
      routeBrief: (job) => model.usingFallback(job),
      now: NOW,
    })

    const { text } = await assistant.brief()
    const chat = await assistant.chat('hola')

    expect(nube.calls).toHaveLength(1)
    expect(text).toContain('☁️ Brief preparado en la nube')
    expect(chat).toBe('hola desde tu Mac')
    expect(local.calls).toHaveLength(1)
  })
})
