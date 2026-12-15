// Adaptador para servidores compatibles con OpenAI que no aceptan forzar UNA herramienta concreta
// (LM Studio solo admite tool_choice "none" | "auto" | "required").
// Strands fuerza una herramienta para la salida estructurada (el brief). Aquí lo traducimos a:
//   "required" + solo esa herramienta disponible  →  mismo efecto, sintaxis que LM Studio entiende.
import { Model, type BaseModelConfig, type Message, type ModelStreamEvent, type StreamOptions } from '@strands-agents/sdk'

export function adaptToolChoice(options?: StreamOptions): StreamOptions | undefined {
  const choice = options?.toolChoice
  if (!choice || !('tool' in choice)) return options
  const name = choice.tool.name
  return {
    ...options,
    toolChoice: { any: {} },
    toolSpecs: (options.toolSpecs ?? []).filter((spec) => spec.name === name),
  }
}

export class ToolChoiceCompatModel extends Model<BaseModelConfig> {
  constructor(readonly inner: Model) {
    super()
  }

  updateConfig(config: BaseModelConfig) {
    this.inner.updateConfig(config)
  }

  getConfig() {
    return this.inner.getConfig() as BaseModelConfig
  }

  stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    return this.inner.stream(messages, adaptToolChoice(options))
  }
}
