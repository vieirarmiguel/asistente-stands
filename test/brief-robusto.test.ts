// El brief no puede fallar por formato, ni mostrar bloques imposibles.
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { cleanSuggestions, extractJson, type Brief } from '../src/agent/brief'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'
import { localToInstant } from '../src/lib/time'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'
const NOW = () => new Date('2026-12-15T19:41:00Z') // 15:41 en Caracas

const base: Brief = {
  titular: 'Martes de cierres',
  agenda: [{ hora: '15:00', titulo: 'Partido' }],
  prioridades: [{ tarea: 'Seguimiento a Carlos', porQue: 'SLA', como: 'dar_seguimiento', primerPaso: 'Escribirle' }],
  bloquesSugeridos: [],
  alertas: [],
}

describe('extractJson', () => {
  it('lee JSON entre razonamiento y bloques de código', () => {
    const t = '<think>pienso mucho {no}</think>Aquí está:\n```json\n{"a": 1}\n```\nListo.'
    expect(extractJson(t)).toEqual({ a: 1 })
    expect(extractJson('texto {"b": 2} más texto')).toEqual({ b: 2 })
    expect(extractJson('sin json')).toBeNull()
    expect(extractJson('{roto')).toBeNull()
  })
})

describe('cleanSuggestions', () => {
  it('descarta bloques pasados, solapados entre sí o que chocan con la agenda', () => {
    const brief: Brief = {
      ...base,
      bloquesSugeridos: [
        { titulo: 'Pasado', inicio: '2026-12-15T09:00', fin: '2026-12-15T13:00' },
        { titulo: 'Bueno', inicio: '2026-12-15T17:15', fin: '2026-12-15T18:00' },
        { titulo: 'Solapa al bueno', inicio: '2026-12-15T17:30', fin: '2026-12-15T18:30' },
        { titulo: 'Choca con la cena', inicio: '2026-12-15T19:00', fin: '2026-12-15T20:00' },
      ],
    }
    const r = cleanSuggestions(brief, { ahora: '2026-12-15T15:41', ocupado: [{ inicio: '2026-12-15T19:30', fin: '2026-12-15T22:00' }] })
    expect(r.brief.bloquesSugeridos.map((b) => b.titulo)).toEqual(['Bueno'])
    expect(r.descartados).toBe(3)
  })
})

function assistantWith(model: ScriptedModel, api?: InMemoryCalendarApi) {
  return new Assistant({
    config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
    model,
    profile: '-',
    calendar: api ? { api, timeZone: TZ, assistantCalendarId: async () => 'x' } : null,
    craft: null,
    now: NOW,
  })
}

describe('brief con modelos locales', () => {
  it('si el modelo no usa el formato (como Qwen en LM Studio), lee el JSON de su texto', async () => {
    const model = new ScriptedModel([
      { text: 'Hoy toca Carlos.' }, // no entrega el formato
      { text: 'Te lo resumo en prosa.' }, // tampoco cuando Strands insiste → StructuredOutputError
      { text: `<think>ordeno</think>\n\`\`\`json\n${JSON.stringify(base)}\n\`\`\`` }, // nuestro rescate
    ])
    const { brief, text } = await assistantWith(model).brief()
    expect(brief?.titular).toBe('Martes de cierres')
    expect(text).toContain('PRIORIDADES')
    expect(text).toContain('Seguimiento a Carlos')
  })

  it('si no hay forma de leer el formato, muestra el resumen tal cual (no falla)', async () => {
    const model = new ScriptedModel([{ text: 'a' }, { text: 'b' }, { text: 'Hoy: seguimiento a Carlos y presentación Q4.' }])
    const { brief, text } = await assistantWith(model).brief()
    expect(brief).toBeNull()
    expect(text).toContain('Hoy: seguimiento a Carlos y presentación Q4.')
    expect(text).toContain('📝')
  })

  it('el brief filtra bloques imposibles y lo dice', async () => {
    const api = new InMemoryCalendarApi()
    api.seed({ calendarId: 'primary', titulo: 'Cena', inicio: localToInstant('2026-12-15T19:30', TZ), fin: localToInstant('2026-12-15T22:00', TZ) })
    const conBloques: Brief = {
      ...base,
      bloquesSugeridos: [
        { titulo: 'Q4', inicio: '2026-12-15T09:00', fin: '2026-12-15T13:00' },
        { titulo: 'Q4 tarde', inicio: '2026-12-15T17:15', fin: '2026-12-15T18:00' },
        { titulo: 'Choca', inicio: '2026-12-15T20:00', fin: '2026-12-15T20:30' },
      ],
    }
    const model = new ScriptedModel([{ tools: [{ name: 'strands_structured_output', input: conBloques }] }])
    const { text } = await assistantWith(model, api).brief()
    expect(text).toContain('17:15–18:00  Q4 tarde')
    expect(text).not.toContain('09:00–13:00')
    expect(text).toContain('🛡️ Descarté 2 bloque(s)')
  })
})
