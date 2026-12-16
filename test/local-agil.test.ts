// El modelo local no debe atascarse: historial ligero, resultados recortados, tope de consultas
// y, en híbrido, si tu Mac tarda demasiado (sin haber cambiado nada) se termina en la nube.
import type { Message, StreamOptions } from '@strands-agents/sdk'
import { TextBlock } from '@strands-agents/sdk'
import { describe, expect, it } from 'vitest'

import { Assistant, Colgado } from '../src/agent/assistant'
import { compactHistory, type StoredMessage } from '../src/agent/compact'
import { MAX_TOOL_CALLS_PER_INVOCATION, recortar } from '../src/agent/guardrails'
import { ScriptedModel, STRUCTURED_OUTPUT_TOOL, type ScriptedReply } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { inMemoryConversation } from '../src/memory/store'

process.env.LOG_SILENT = '1'

describe('historial ligero', () => {
  it('guarda solo lo conversado: sin llamadas ni resultados de herramientas', () => {
    const msgs: StoredMessage[] = [
      { role: 'user', content: [{ text: 'revisa mis tareas' }] },
      { role: 'assistant', content: [{ text: 'Voy a mirar.' }, { toolUse: { name: 'craft_read', toolUseId: '1', input: {} } }] },
      { role: 'user', content: [{ toolResult: { toolUseId: '1', status: 'success', content: [{ text: 'x'.repeat(50_000) }] } }] },
      { role: 'assistant', content: [{ text: 'Tienes 3 tareas.' }] },
    ]
    const c = compactHistory(msgs)
    expect(c).toEqual([
      { role: 'user', content: [{ text: 'revisa mis tareas' }] },
      { role: 'assistant', content: [{ text: 'Voy a mirar.' }, { text: 'Tienes 3 tareas.' }] },
    ])
    expect(JSON.stringify(c).length).toBeLessThan(300)
  })

  it('conserva el brief (salida estructurada) como texto', () => {
    const c = compactHistory([
      { role: 'user', content: [{ text: 'brief' }] },
      { role: 'assistant', content: [{ toolUse: { name: STRUCTURED_OUTPUT_TOOL, toolUseId: '1', input: { titular: 'Día de foco' } } }] },
    ])
    expect(JSON.stringify(c)).toContain('Día de foco')
  })

  it('se queda con los últimos mensajes y siempre empieza por ti', () => {
    const msgs: StoredMessage[] = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: [{ text: `m${i}` }],
    }))
    const c = compactHistory(msgs, 5)
    expect(c[0]!.role).toBe('user')
    expect(c.at(-1)!.content[0]!.text).toBe('m39')
    expect(c.length).toBeLessThanOrEqual(5)
  })

  it('el asistente guarda la conversación ya compactada', async () => {
    const conversation = inMemoryConversation()
    const model = new ScriptedModel([
      { tools: [{ name: 'calcular_hora', input: { sumarMinutos: 10 } }] },
      { text: 'Son las 10:10.' },
    ])
    const a = new Assistant({ config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv), model, profile: '-', calendar: null, craft: null, conversation })
    await a.chat('¿qué hora será en 10 min?')
    const guardado = JSON.stringify(conversation.load())
    expect(guardado).not.toContain('toolResult')
    expect(guardado).toContain('Son las 10:10.')
  })
})

describe('resultados y consultas acotados', () => {
  it('recorta resultados enormes con una nota', () => {
    const r = recortar([new TextBlock('a'.repeat(20_000))], 8_000)
    const t = (r[0]!.toJSON() as { text: string }).text
    expect(t.length).toBeLessThan(8_200)
    expect(t).toContain('recortado: 12000 caracteres más')
    const corto = [new TextBlock('ok')]
    expect(recortar(corto)).toBe(corto)
  })

  it(`corta bucles: más de ${MAX_TOOL_CALLS_PER_INVOCATION} consultas en un mensaje se cancelan`, async () => {
    const llamadas = Array.from({ length: MAX_TOOL_CALLS_PER_INVOCATION + 3 }, () => ({ name: 'calcular_hora', input: {} }))
    const model = new ScriptedModel([{ tools: llamadas }, { text: 'Listo.' }])
    const a = new Assistant({ config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv), model, profile: '-', calendar: null, craft: null })
    await a.chat('hora')
    const resultados = JSON.stringify(model.calls[1]!.messages)
    expect(resultados.match(/Ya hiciste/g)?.length).toBe(3)
  })
})

/** Modelo que "se cuelga" (nunca termina) mientras no esté en la nube. */
class LentoEnLocal extends ScriptedModel {
  nube = false
  constructor(
    private readonly localScript: ScriptedReply[],
    cloudScript: ScriptedReply[],
  ) {
    super(cloudScript)
  }
  override async *stream(messages: Message[], options?: StreamOptions) {
    if (!this.nube) {
      const next = this.localScript.shift()
      if (!next) await new Promise(() => {}) // Mac atascado
      const tmp = new ScriptedModel([next!])
      yield* tmp.stream(messages, options)
      return
    }
    yield* super.stream(messages, options)
  }
}

describe('presupuesto de tu Mac en híbrido', () => {
  const config = loadConfig({ MODEL_PROVIDER: 'fake', LOCAL_BUDGET_MS: '80' } as unknown as NodeJS.ProcessEnv)

  it('si tu Mac se atasca y no cambió nada, lo termina en la nube y te lo dice', async () => {
    const model = new LentoEnLocal([], [{ text: 'Tienes 3 tareas en Craft.' }])
    const a = new Assistant({
      config,
      model,
      profile: '-',
      calendar: null,
      craft: null,
      useCloud: async (job) => {
        model.nube = true
        try {
          return await job()
        } finally {
          model.nube = false
        }
      },
    })
    const r = await a.chat('revisa mis tareas de craft')
    expect(r).toContain('Tienes 3 tareas en Craft.')
    expect(r).toContain('☁️ Tu Mac tardaba')
  })

  it('si ya había cambiado algo, NO reintenta (evita duplicar cambios) y avisa', async () => {
    const model = new LentoEnLocal([{ tools: [{ name: 'recordar', input: { tema: 'rutina', texto: 'Los viernes no hay reuniones' } }] }], [{ text: 'no debería' }])
    let nubeUsada = false
    const a = new Assistant({
      config,
      model,
      profile: '-',
      calendar: null,
      craft: null,
      useCloud: async (job) => {
        nubeUsada = true
        return job()
      },
    })
    await expect(a.chat('recuerda que los viernes no hay reuniones')).rejects.toBeInstanceOf(Colgado)
    expect(nubeUsada).toBe(false)
    expect(a.listMemory()).toHaveLength(1) // el cambio ocurrió una sola vez
  })
})

describe('tareas en una sola llamada', () => {
  it('ver_tareas lee Craft una vez y le da texto compacto al modelo', async () => {
    let lecturas = 0
    const model = new ScriptedModel([{ tools: [{ name: 'ver_tareas', input: {} }] }, { text: 'Tienes 2 tareas.' }])
    const a = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model,
      profile: '-',
      calendar: null,
      craft: null,
      readTasks: async () => {
        lecturas++
        return 'Activas:\n- Enviar propuesta (vence hoy)\n- Revisar métricas'
      },
    })
    expect(await a.chat('revisa mis tareas de craft')).toContain('Tienes 2 tareas.')
    expect(lecturas).toBe(1)
    expect(model.calls[0]!.toolNames).toContain('ver_tareas')
    expect(JSON.stringify(model.calls[1]!.messages)).toContain('Enviar propuesta')
  })

  it('el texto de Craft llega sin JSON escapado', async () => {
    const { textoMcp } = await import('../src/bootstrap')
    expect(textoMcp({ content: [{ type: 'text', text: '- Tarea "uno"\n\n\n\n- Tarea dos' }] })).toBe('- Tarea "uno"\n\n- Tarea dos')
  })

  it('pasado el tope de lectura por mensaje, le pide responder con lo que tiene', async () => {
    const enorme = 'x'.repeat(7_900)
    const model = new ScriptedModel([
      { tools: [1, 2, 3, 4].map(() => ({ name: 'ver_tareas', input: {} })) },
      { text: 'Resumen.' },
    ])
    const a = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model,
      profile: '-',
      calendar: null,
      craft: null,
      readTasks: async () => enorme,
    })
    await a.chat('tareas')
    expect(JSON.stringify(model.calls[1]!.messages)).toContain('Ya leíste mucho en este mensaje')
  })
})
