// Si el modelo o una herramienta se cuelga, el bot no se queda mudo: cancela, avisa y sigue funcionando.
import { Model, type BaseModelConfig, type Message, type ModelStreamEvent, type StreamOptions } from '@strands-agents/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'

process.env.LOG_SILENT = '1'

/** Se cuelga en la primera llamada; después responde normal. */
class HangsOnceModel extends Model<BaseModelConfig> {
  private calls = 0
  private readonly ok = new ScriptedModel([{ text: 'Ahora sí respondo.' }])
  updateConfig() {}
  getConfig() {
    return { modelId: 'hang' }
  }
  stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    this.calls++
    if (this.calls === 1) {
      return {
        [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<ModelStreamEvent>>(() => {}) }),
      }
    }
    return this.ok.stream(messages, options)
  }
}

afterEach(() => vi.useRealTimers())

describe('vigilante de respuestas colgadas', () => {
  it('cancela tras el límite, avisa, y el siguiente mensaje funciona', async () => {
    vi.useFakeTimers()
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake', INVOCATION_TIMEOUT_MS: '10000' } as NodeJS.ProcessEnv),
      model: new HangsOnceModel(),
      profile: '-',
      calendar: null,
      craft: null,
    })

    const colgado = assistant.chat('bloquéame tres cosas')
    const resultado = expect(colgado).rejects.toThrow(/cancelé el pedido/)
    await vi.advanceTimersByTimeAsync(10_001)
    await resultado

    vi.useRealTimers()
    expect(await assistant.chat('¿sigues ahí?')).toBe('Ahora sí respondo.')
  })
})
