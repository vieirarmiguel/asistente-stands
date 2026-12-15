// El switch híbrido: el mismo agente corre con un modelo por API, con LM Studio en tu Mac
// o con un modelo falso (tests, cero tokens). Solo cambia MODEL_PROVIDER.
import type { Model } from '@strands-agents/sdk'

import { requireVars, type Config } from '../config'

export async function createModel(config: Config): Promise<Model> {
  switch (config.MODEL_PROVIDER) {
    case 'anthropic': {
      const { ANTHROPIC_API_KEY } = requireVars(config, ['ANTHROPIC_API_KEY'], 'el modelo de Anthropic')
      const { AnthropicModel } = await import('@strands-agents/sdk/models/anthropic')
      return new AnthropicModel({ apiKey: ANTHROPIC_API_KEY, modelId: config.MODEL_ID ?? 'claude-sonnet-5-5' })
    }

    case 'openai': {
      const { OPENAI_API_KEY, MODEL_ID } = requireVars(config, ['OPENAI_API_KEY', 'MODEL_ID'], 'el modelo de OpenAI')
      const { OpenAIModel } = await import('@strands-agents/sdk/models/openai')
      return new OpenAIModel({ apiKey: OPENAI_API_KEY, modelId: MODEL_ID })
    }

    case 'local': {
      // LM Studio expone una API compatible con OpenAI. Usamos chat completions, que es lo que soporta.
      const { MODEL_ID } = requireVars(config, ['MODEL_ID'], 'el modelo local (id del modelo en LM Studio)')
      const { OpenAIModel } = await import('@strands-agents/sdk/models/openai')
      return new OpenAIModel({
        api: 'chat',
        apiKey: 'lm-studio',
        modelId: MODEL_ID,
        clientConfig: { baseURL: config.LOCAL_BASE_URL },
      })
    }

    case 'fake': {
      const { ScriptedModel } = await import('./scripted-model')
      return new ScriptedModel([])
    }
  }
}
