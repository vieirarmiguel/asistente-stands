// Modelo falso con guion: cada llamada al modelo consume la siguiente respuesta de la cola.
// Sirve para tests deterministas sin red ni tokens. Si la cola se acaba, responde un texto fijo.
import {
  Model,
  ModelContentBlockDeltaEvent,
  ModelContentBlockStartEvent,
  ModelContentBlockStopEvent,
  ModelMessageStartEvent,
  ModelMessageStopEvent,
  ModelMetadataEvent,
  type BaseModelConfig,
  type Message,
  type ModelStreamEvent,
  type StreamOptions,
} from '@strands-agents/sdk'

export type ScriptedReply = { text: string } | { tools: Array<{ name: string; input: unknown }> }

/** Nombre de la tool interna que Strands usa para la salida estructurada. */
export const STRUCTURED_OUTPUT_TOOL = 'strands_structured_output'

export class ScriptedModel extends Model<BaseModelConfig> {
  private config: BaseModelConfig = { modelId: 'scripted', contextWindowLimit: 100_000 }
  private nextId = 1
  /** Lo que el agente le pasó al modelo en cada llamada: útil para aserciones. */
  readonly calls: Array<{ messages: Message[]; toolNames: string[]; systemPrompt: string; toolChoice?: StreamOptions['toolChoice'] }> = []

  constructor(private readonly script: ScriptedReply[]) {
    super()
  }

  updateConfig(config: BaseModelConfig) {
    this.config = { ...this.config, ...config }
  }

  getConfig() {
    return this.config
  }

  async *stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    const prompt = options?.systemPrompt
    this.calls.push({
      messages: [...messages],
      toolNames: (options?.toolSpecs ?? []).map((spec) => spec.name),
      systemPrompt: typeof prompt === 'string' ? prompt : JSON.stringify(prompt ?? ''),
      toolChoice: options?.toolChoice,
    })

    const reply = this.script.shift() ?? { text: 'Modo demo: no hay más respuestas en el guion.' }

    yield new ModelMessageStartEvent({ type: 'modelMessageStartEvent', role: 'assistant' })

    if ('text' in reply) {
      yield new ModelContentBlockStartEvent({ type: 'modelContentBlockStartEvent' })
      yield new ModelContentBlockDeltaEvent({ type: 'modelContentBlockDeltaEvent', delta: { type: 'textDelta', text: reply.text } })
      yield new ModelContentBlockStopEvent({ type: 'modelContentBlockStopEvent' })
      yield new ModelMessageStopEvent({ type: 'modelMessageStopEvent', stopReason: 'endTurn' })
    } else {
      for (const call of reply.tools) {
        const toolUseId = `t${this.nextId++}`
        yield new ModelContentBlockStartEvent({
          type: 'modelContentBlockStartEvent',
          start: { type: 'toolUseStart', name: call.name, toolUseId },
        })
        yield new ModelContentBlockDeltaEvent({
          type: 'modelContentBlockDeltaEvent',
          delta: { type: 'toolUseInputDelta', input: JSON.stringify(call.input) },
        })
        yield new ModelContentBlockStopEvent({ type: 'modelContentBlockStopEvent' })
      }
      yield new ModelMessageStopEvent({ type: 'modelMessageStopEvent', stopReason: 'toolUse' })
    }

    yield new ModelMetadataEvent({
      type: 'modelMetadataEvent',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      metrics: { latencyMs: 0 },
    })
  }
}
