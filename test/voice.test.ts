import { describe, expect, it, vi } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel } from '../src/agent/scripted-model'
import { handleVoice, MAX_VOICE_SECONDS } from '../src/channels/voice'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'

describe('notas de voz', () => {
  it('transcribe y actúa: "bloquéame el gym en 10 minutos" crea el bloque', async () => {
    const api = new InMemoryCalendarApi()
    const asistente = await api.createCalendar('Asistente')
    const model = new ScriptedModel([
      { tools: [{ name: 'calcular_hora', input: { sumarMinutos: 10 } }] },
      { tools: [{ name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Gimnasio', inicio: '2026-12-15T10:21', fin: '2026-12-15T11:21' }] } }] },
      { text: 'Listo, gimnasio de 10:21 a 11:21.' },
    ])
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model,
      profile: '-',
      calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
      craft: null,
      now: () => new Date('2026-12-15T14:11:00Z'),
    })
    const transcribe = vi.fn(async () => 'Bloquéame el gimnasio en 10 minutos por una hora')

    const respuesta = await handleVoice({
      duration: 4,
      download: async () => Buffer.from('ogg'),
      transcribe,
      chat: (t) => assistant.chat(t),
    })

    expect(respuesta).toContain('🎙️ "Bloquéame el gimnasio en 10 minutos por una hora"')
    expect(respuesta).toContain('Listo, gimnasio')
    expect(api.events.map((e) => e.titulo)).toEqual(['Gimnasio'])
  })

  it('rechaza notas demasiado largas sin gastar en transcribir', async () => {
    const transcribe = vi.fn(async () => 'x')
    const r = await handleVoice({ duration: MAX_VOICE_SECONDS + 1, download: async () => Buffer.alloc(0), transcribe, chat: async () => '' })
    expect(r).toContain('máximo')
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('si no entiende el audio, lo dice y no actúa', async () => {
    const chat = vi.fn(async () => 'no debería')
    const r = await handleVoice({ duration: 3, download: async () => Buffer.alloc(0), transcribe: async () => '  ', chat })
    expect(r).toContain('No entendí')
    expect(chat).not.toHaveBeenCalled()
  })
})
