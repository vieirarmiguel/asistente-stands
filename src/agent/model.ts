// Crea el modelo según el modo de IA (ver src/ai.ts). El agente no sabe ni le importa cuál es.
import type { Model } from '@strands-agents/sdk'

import { resolveAi, type AiPlan, type Notices } from '../ai'
import type { Config } from '../config'
import { office } from '../office/bus'

import { ToolChoiceCompatModel } from './compat-model'
import { FallbackModel } from './fallback-model'

async function cloudModel(cloud: NonNullable<AiPlan['cloud']>): Promise<Model> {
  if (cloud.provider === 'anthropic') {
    const { AnthropicModel } = await import('@strands-agents/sdk/models/anthropic')
    return new AnthropicModel({ apiKey: cloud.apiKey, modelId: cloud.modelId })
  }
  const { OpenAIModel } = await import('@strands-agents/sdk/models/openai')
  return new OpenAIModel({ apiKey: cloud.apiKey, modelId: cloud.modelId })
}

async function localModel(local: NonNullable<AiPlan['local']>): Promise<Model> {
  // LM Studio expone una API compatible con OpenAI (chat completions), pero no acepta forzar una
  // herramienta concreta: el adaptador lo traduce (lo necesita el brief).
  const { OpenAIModel } = await import('@strands-agents/sdk/models/openai')
  return new ToolChoiceCompatModel(
    new OpenAIModel({ api: 'chat', apiKey: 'lm-studio', modelId: local.modelId, clientConfig: { baseURL: local.baseUrl } }),
  )
}

export async function createModel(config: Config, notices?: Notices): Promise<Model> {
  const plan = resolveAi(config)
  switch (plan.mode) {
    case 'fake': {
      const { ScriptedModel } = await import('./scripted-model')
      return new ScriptedModel([])
    }
    case 'nube':
      return cloudModel(plan.cloud!)
    case 'local':
      return localModel(plan.local!)
    case 'hibrido':
      return new FallbackModel(await localModel(plan.local!), await cloudModel(plan.cloud!), {
        timeoutMs: config.LOCAL_TIMEOUT_MS,
        cooldownMs: config.LOCAL_COOLDOWN_MS,
        onFallback: (reason) => {
          notices?.push(`☁️ Respondí con la nube: el modelo local ${reason}.`)
          office.publish({ t: 'cerebro', cerebro: 'nube', motivo: `el modelo local ${reason}` })
        },
        // El aviso de cada uso de la nube lo pone quien la pide (brief o ruteo por tarea).
      })
  }
}
