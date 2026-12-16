// Modelo híbrido: intenta con el local y, si falla o no empieza a responder a tiempo, usa la nube.
// Tras un fallo, va directo a la nube durante un rato (cooldown) para no esperar el timeout en cada mensaje.
import { Model, type BaseModelConfig, type Message, type ModelStreamEvent, type StreamOptions } from '@strands-agents/sdk'

export interface FallbackOptions {
  timeoutMs: number
  cooldownMs: number
  onFallback: (reason: string) => void
  /** Aviso cuando se usa la nube a propósito (p. ej. el brief en híbrido). */
  onForced?: () => void
  now?: () => number
}

class Timeout extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Timeout(`sin respuesta en ${Math.round(ms / 1000)} s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

export class FallbackModel extends Model<BaseModelConfig> {
  private failedAt = -Infinity
  private forced = false

  /** Ejecuta un trabajo usando directamente el modelo de respaldo (la nube). */
  async usingFallback<T>(job: () => Promise<T>): Promise<T> {
    this.forced = true
    try {
      return await job()
    } finally {
      this.forced = false
    }
  }

  constructor(
    readonly primary: Model,
    readonly fallback: Model,
    private readonly opts: FallbackOptions,
  ) {
    super()
  }

  updateConfig(config: BaseModelConfig) {
    this.primary.updateConfig(config)
    this.fallback.updateConfig(config)
  }

  getConfig() {
    return this.primary.getConfig() as BaseModelConfig
  }

  private now() {
    return this.opts.now?.() ?? Date.now()
  }

  async *stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    if (this.forced) {
      this.opts.onForced?.()
      yield* this.fallback.stream(messages, options)
      return
    }
    if (this.now() - this.failedAt < this.opts.cooldownMs) {
      this.opts.onFallback('el modelo local falló hace poco')
      yield* this.fallback.stream(messages, options)
      return
    }

    const it = this.primary.stream(messages, options)[Symbol.asyncIterator]()
    let first: IteratorResult<ModelStreamEvent>
    try {
      first = await withTimeout(it.next(), this.opts.timeoutMs)
    } catch (err) {
      // El local no arrancó (apagado, Mac dormida, modelo sin cargar, timeout): responde la nube.
      void it.return?.().catch(() => {})
      this.failedAt = this.now()
      this.opts.onFallback(err instanceof Timeout ? err.message : 'no está disponible')
      yield* this.fallback.stream(messages, options)
      return
    }

    this.failedAt = -Infinity
    if (first.done) return
    yield first.value
    // Ya empezó a responder: un fallo a mitad se propaga (no mezclamos dos modelos en una respuesta).
    for (;;) {
      const next = await it.next()
      if (next.done) return
      yield next.value
    }
  }
}
