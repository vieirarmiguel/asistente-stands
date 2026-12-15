// Los tres modos de IA y el respaldo automático del híbrido.
import { describe, expect, it, vi } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { FallbackModel } from '../src/agent/fallback-model'
import { ScriptedModel } from '../src/agent/scripted-model'
import { Notices, resolveAi } from '../src/ai'
import { withFallback } from '../src/channels/voice'
import { loadConfig } from '../src/config'
import { Model, type BaseModelConfig, type ModelStreamEvent } from '@strands-agents/sdk'

process.env.LOG_SILENT = '1'
const env = (e: Record<string, string>) => loadConfig(e as NodeJS.ProcessEnv)

/** Un "LM Studio" que no está encendido. */
class DownModel extends Model<BaseModelConfig> {
  updateConfig() {}
  getConfig() {
    return { modelId: 'down' }
  }
  // eslint-disable-next-line require-yield
  async *stream(): AsyncIterable<ModelStreamEvent> {
    throw new Error('connect ECONNREFUSED 127.0.0.1:1234')
  }
}

/** Un modelo local que se queda pensando sin responder. */
class HangingModel extends DownModel {
  // eslint-disable-next-line require-yield
  async *stream(): AsyncIterable<ModelStreamEvent> {
    await new Promise(() => {})
  }
}

describe('resolveAi', () => {
  it('nube, local e híbrido', () => {
    expect(resolveAi(env({ AI_MODE: 'nube', OPENAI_API_KEY: 'k' }))).toMatchObject({
      mode: 'nube',
      cloud: { provider: 'openai', modelId: 'gpt-6-luna' },
    })
    expect(resolveAi(env({ AI_MODE: 'local', LOCAL_MODEL_ID: 'qwen3.5-9b' }))).toMatchObject({
      mode: 'local',
      local: { modelId: 'qwen3.5-9b', baseUrl: 'http://localhost:1234/v1' },
    })
    const h = resolveAi(env({ AI_MODE: 'hibrido', LOCAL_MODEL_ID: 'qwen', OPENAI_API_KEY: 'k', CLOUD_MODEL_ID: 'gpt-6.1-terra' }))
    expect(h.local?.modelId).toBe('qwen')
    expect(h.cloud?.modelId).toBe('gpt-6.1-terra')
  })

  it('el .env de antes sigue funcionando', () => {
    expect(resolveAi(env({ MODEL_PROVIDER: 'openai', MODEL_ID: 'gpt-6-luna', OPENAI_API_KEY: 'k' }))).toMatchObject({
      mode: 'nube',
      cloud: { provider: 'openai', modelId: 'gpt-6-luna' },
    })
    expect(resolveAi(env({ MODEL_PROVIDER: 'local', MODEL_ID: 'qwen' })).local?.modelId).toBe('qwen')
    expect(resolveAi(env({ MODEL_PROVIDER: 'fake' })).mode).toBe('fake')
  })

  it('falla claro si falta algo', () => {
    expect(() => resolveAi(env({ AI_MODE: 'local' }))).toThrow(/LOCAL_MODEL_ID/)
    expect(() => resolveAi(env({ AI_MODE: 'hibrido', LOCAL_MODEL_ID: 'q' }))).toThrow(/API_KEY/)
  })
})

describe('híbrido: local primero, nube de respaldo', () => {
  function assistantWith(primary: Model, cloud: ScriptedModel, opts: { timeoutMs?: number } = {}) {
    const notices = new Notices()
    let t = 0
    const model = new FallbackModel(primary, cloud, {
      timeoutMs: opts.timeoutMs ?? 1_000,
      cooldownMs: 60_000,
      now: () => t,
      onFallback: (r) => notices.push(`☁️ Respondí con la nube: el modelo local ${r}.`),
    })
    const assistant = new Assistant({
      config: env({ MODEL_PROVIDER: 'fake' }),
      model,
      profile: '-',
      calendar: null,
      craft: null,
      notices,
    })
    return { assistant, advance: (ms: number) => (t += ms) }
  }

  it('si LM Studio está apagado, responde la nube y lo avisa', async () => {
    const cloud = new ScriptedModel([{ text: 'Hola desde la nube' }])
    const { assistant } = assistantWith(new DownModel(), cloud)
    const r = await assistant.chat('hola')
    expect(r).toContain('Hola desde la nube')
    expect(r).toContain('☁️ Respondí con la nube')
  })

  it('si el local no empieza a responder a tiempo, responde la nube', async () => {
    const cloud = new ScriptedModel([{ text: 'Respuesta rápida' }])
    const { assistant } = assistantWith(new HangingModel(), cloud, { timeoutMs: 50 })
    const r = await assistant.chat('hola')
    expect(r).toContain('Respuesta rápida')
    expect(r).toContain('sin respuesta')
  })

  it('si el local responde, la nube no se toca y no hay aviso', async () => {
    const local = new ScriptedModel([{ text: 'Hola desde tu Mac' }])
    const cloud = new ScriptedModel([])
    const { assistant } = assistantWith(local, cloud)
    const r = await assistant.chat('hola')
    expect(r).toBe('Hola desde tu Mac')
    expect(cloud.calls).toHaveLength(0)
  })

  it('tras un fallo va directo a la nube un rato (no espera el timeout cada vez)', async () => {
    const down = new DownModel()
    const spy = vi.spyOn(down, 'stream')
    const cloud = new ScriptedModel([{ text: 'uno' }, { text: 'dos' }])
    const { assistant, advance } = assistantWith(down, cloud)
    await assistant.chat('a')
    advance(10_000)
    await assistant.chat('b')
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('voz híbrida', () => {
  it('whisper local primero; si falla, OpenAI y aviso', async () => {
    const aviso = vi.fn()
    const t = withFallback(
      async () => {
        throw new Error('ECONNREFUSED')
      },
      async () => 'texto de la nube',
      aviso,
    )
    expect(await t(Buffer.alloc(0), 'a.ogg')).toBe('texto de la nube')
    expect(aviso).toHaveBeenCalledOnce()
  })
})
