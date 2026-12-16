// Flujo completo del brief sin tokens: modelo con guion + calendario en memoria.
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel, STRUCTURED_OUTPUT_TOOL } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'
import { localToInstant } from '../src/lib/time'

process.env.LOG_SILENT = '1'

const TZ = 'America/Caracas'
const config = loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv)

async function setup(script: ConstructorParameters<typeof ScriptedModel>[0]) {
  const api = new InMemoryCalendarApi()
  api.calendars.push({ id: 'f1', nombre: 'Fórmula 1' })
  api.seed({
    calendarId: 'f1',
    titulo: 'GP de Abu Dabi',
    inicio: localToInstant('2026-12-15T09:00', TZ),
    fin: localToInstant('2026-12-15T11:00', TZ),
  })
  const asistente = await api.createCalendar('Asistente')
  const model = new ScriptedModel(script)
  const assistant = new Assistant({
    config,
    model,
    profile: 'PM en una telco. Proyecto clave: lanzamiento de su portafolio.',
    calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
    craft: null,
    now: () => new Date('2026-12-15T10:00:00Z'),
  })
  return { api, model, assistant, asistente }
}

const brief = {
  titular: 'Día corto: F1 por la mañana, foco en el portafolio por la tarde',
  agenda: [{ hora: '09:00', titulo: 'GP de Abu Dabi' }],
  prioridades: [
    {
      tarea: 'Publicar caso de estudio en el portafolio',
      porQue: 'Lo prometiste para esta semana',
      como: 'hacer',
      primerPaso: 'Escribir el titular y 3 bullets',
    },
  ],
  bloquesSugeridos: [{ titulo: 'Portafolio', inicio: '2026-12-15T14:00', fin: '2026-12-15T15:30' }],
  alertas: [],
}

describe('Assistant', () => {
  it('genera el brief: consulta la agenda y devuelve el texto formateado', async () => {
    const { model, assistant } = await setup([
      { tools: [{ name: 'ver_agenda', input: { desde: '2026-12-15', hasta: '2026-12-16' } }] },
      { tools: [{ name: STRUCTURED_OUTPUT_TOOL, input: brief }] },
    ])

    const res = await assistant.brief()

    expect(res.toolsUsadas).toContain('ver_agenda')
    expect(res.text).toContain('PRIORIDADES')
    expect(res.text).toContain('Primer paso: Escribir el titular y 3 bullets')
    expect(res.text).toContain('14:00–15:30  Portafolio')
    // El system prompt lleva el perfil y la fecha local correcta
    expect(model.calls[0]!.systemPrompt).toContain('Proyecto clave')
    expect(model.calls[0]!.systemPrompt).toContain('Hoy es martes 2026-12-15')
    // Lo que el modelo vio de la agenda incluye el evento de F1 en hora local
    expect(JSON.stringify(model.calls[1]!.messages)).toContain('2026-12-15T09:00')
  })

  it('después del brief, "crea los bloques" funciona porque comparten conversación', async () => {
    const { api, model, assistant, asistente } = await setup([
      { tools: [{ name: STRUCTURED_OUTPUT_TOOL, input: brief }] },
      { tools: [{ name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Portafolio', inicio: '2026-12-15T14:00', fin: '2026-12-15T15:30' }] } }] },
      { text: 'Bloque creado: Portafolio de 14:00 a 15:30.' },
    ])

    await assistant.brief()
    await assistant.chat('crea los bloques')

    // El modelo ve el brief anterior al recibir "crea los bloques"
    expect(JSON.stringify(model.calls[1]!.messages)).toContain('Publicar caso de estudio')
    expect(api.events.filter((e) => e.calendarId === asistente).map((e) => e.titulo)).toEqual(['Portafolio'])
  })

  it('el chat crea una rutina recurrente en el calendario Asistente', async () => {
    const { api, assistant, asistente } = await setup([
      {
        tools: [
          {
            name: 'bloquear_tiempo',
            input: { bloques: [{ titulo: 'Gimnasio', inicio: '2026-12-16T07:00', fin: '2026-12-16T08:00', repetir: { frecuencia: 'diaria' } }] },
          },
        ],
      },
      { text: 'Listo: gimnasio todos los días de 7 a 8.' },
    ])

    const reply = await assistant.chat('Bloquéame el gimnasio todos los días de 7 a 8')

    expect(reply).toContain('gimnasio')
    const gym = api.events.filter((e) => e.titulo === 'Gimnasio')
    expect(gym).toHaveLength(1)
    expect(gym[0]!.calendarId).toBe(asistente)
  })

  it('sin Craft ni calendario solo tiene la hora y la memoria', async () => {
    const model = new ScriptedModel([{ text: 'hola' }])
    const assistant = new Assistant({ config, model, profile: '-', calendar: null, craft: null })
    await assistant.chat('hola')
    expect(model.calls[0]!.toolNames).toEqual(['calcular_hora', 'recordar', 'actualizar_recuerdo', 'olvidar'])
    expect(model.calls[0]!.systemPrompt).toContain('Craft no está conectado')
  })
})
