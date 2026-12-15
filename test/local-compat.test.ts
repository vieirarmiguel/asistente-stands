// El brief en modo local: LM Studio no acepta forzar una herramienta concreta.
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { adaptToolChoice, ToolChoiceCompatModel } from '../src/agent/compat-model'
import { ScriptedModel, STRUCTURED_OUTPUT_TOOL } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { toPlainText } from '../src/lib/plain-text'

process.env.LOG_SILENT = '1'

const brief = {
  titular: 'Día de foco',
  agenda: [],
  prioridades: [{ tarea: 'Presentación Q4', porQue: 'Vence el viernes', como: 'preparar_presentacion', primerPaso: 'Abrir el borrador' }],
  bloquesSugeridos: [],
  alertas: [],
}

describe('compatibilidad con LM Studio', () => {
  it('traduce "usa esta herramienta" a "required" con solo esa herramienta', () => {
    const specs = [
      { name: 'ver_agenda', description: '', inputSchema: {} },
      { name: STRUCTURED_OUTPUT_TOOL, description: '', inputSchema: {} },
    ]
    const out = adaptToolChoice({ toolSpecs: specs as never, toolChoice: { tool: { name: STRUCTURED_OUTPUT_TOOL } } })
    expect(out?.toolChoice).toEqual({ any: {} })
    expect(out?.toolSpecs?.map((s) => s.name)).toEqual([STRUCTURED_OUTPUT_TOOL])
    expect(adaptToolChoice({ toolChoice: { auto: {} } })?.toolChoice).toEqual({ auto: {} })
  })

  it('el brief funciona aunque el modelo local no entregue el formato a la primera', async () => {
    const inner = new ScriptedModel([
      { text: 'Hoy tienes la presentación Q4.' }, // el modelo responde en texto, sin el formato
      { tools: [{ name: STRUCTURED_OUTPUT_TOOL, input: brief }] }, // Strands insiste: ahora sí
    ])
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model: new ToolChoiceCompatModel(inner),
      profile: '-',
      calendar: null,
      craft: null,
    })

    const { text } = await assistant.brief()

    expect(text).toContain('Presentación Q4')
    // Lo que llegó al "LM Studio": nunca una herramienta forzada por nombre
    const forzada = inner.calls.find((c) => c.toolChoice && 'tool' in c.toolChoice)
    expect(forzada).toBeUndefined()
    const reintento = inner.calls[1]!
    expect(reintento.toolChoice).toEqual({ any: {} })
    expect(reintento.toolNames).toEqual([STRUCTURED_OUTPUT_TOOL])
  })
})

describe('texto plano para Telegram', () => {
  it('quita el markdown que los modelos usan igual', () => {
    const md = '**Mañana, miércoles:**\n\n*   **Agenda:** Cena\n* Bloque\n# Título\n---\nUsa `pnpm` y *ojo*'
    expect(toPlainText(md)).toBe('Mañana, miércoles:\n\n• Agenda: Cena\n• Bloque\nTítulo\n\nUsa pnpm y ojo')
  })
  it('no toca el brief ni las líneas de memoria', () => {
    const t = 'PRIORIDADES\n1. Algo  [Hacer]\n• 14:00–15:30  Portafolio\n\n🧠 Guardé: x (ab12)'
    expect(toPlainText(t)).toBe(t)
  })
})

describe('ocio no es trabajo', () => {
  it('el prompt lo dice explícito', async () => {
    const model = new ScriptedModel([{ text: 'ok' }])
    const a = new Assistant({ config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv), model, profile: '-', calendar: null, craft: null })
    await a.chat('hola')
    expect(model.calls[0]!.systemPrompt).toContain('eventos de ocio')
    expect(model.calls[0]!.systemPrompt).toContain('sin markdown')
  })
})
