// Qué IA se usa. Tres modos, una variable (AI_MODE):
//   nube    → modelo por API (OpenAI o Anthropic) y voz de OpenAI.
//   local   → LM Studio y whisper.cpp en tu Mac: la IA no sale de tu equipo.
//   hibrido → local primero; si no responde (Mac dormida, servidor apagado, timeout), responde la nube
//             y te lo dice. Igual con la voz.
// El formato anterior (MODEL_PROVIDER + MODEL_ID) se traduce a uno de estos modos.
import type { Config } from './config'

export type AiMode = 'nube' | 'local' | 'hibrido' | 'fake'

export interface AiPlan {
  mode: AiMode
  cloud?: { provider: 'openai' | 'anthropic'; modelId: string; apiKey: string }
  local?: { modelId: string; baseUrl: string }
}

const DEFAULT_CLOUD_MODEL = { openai: 'gpt-6-luna', anthropic: 'claude-sonnet-5-5' } as const

export function resolveAi(config: Config): AiPlan {
  let mode: AiMode
  let cloudProvider = config.CLOUD_PROVIDER
  let cloudModel = config.CLOUD_MODEL_ID
  let localModel = config.LOCAL_MODEL_ID

  if (config.AI_MODE) {
    mode = config.AI_MODE
  } else {
    // Compatibilidad con MODEL_PROVIDER / MODEL_ID
    const legacy = config.MODEL_PROVIDER ?? 'anthropic'
    if (legacy === 'fake') return { mode: 'fake' }
    if (legacy === 'local') {
      mode = 'local'
      localModel ??= config.MODEL_ID
    } else {
      mode = 'nube'
      cloudProvider ??= legacy
      cloudModel ??= config.MODEL_ID
    }
  }

  const plan: AiPlan = { mode }

  if (mode === 'nube' || mode === 'hibrido') {
    cloudProvider ??= config.OPENAI_API_KEY ? 'openai' : 'anthropic'
    const apiKey = cloudProvider === 'openai' ? config.OPENAI_API_KEY : config.ANTHROPIC_API_KEY
    if (!apiKey) {
      const v = cloudProvider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'
      throw new Error(`El modo "${mode}" necesita ${v} en el .env`)
    }
    plan.cloud = { provider: cloudProvider, modelId: cloudModel ?? DEFAULT_CLOUD_MODEL[cloudProvider], apiKey }
  }

  if (mode === 'local' || mode === 'hibrido') {
    if (!localModel) throw new Error(`El modo "${mode}" necesita LOCAL_MODEL_ID (el identificador del modelo en LM Studio)`)
    plan.local = { modelId: localModel, baseUrl: config.LOCAL_BASE_URL }
  }

  return plan
}

export function describeAi(plan: AiPlan): string {
  const nube = plan.cloud && `${plan.cloud.provider}/${plan.cloud.modelId}`
  const local = plan.local && `LM Studio/${plan.local.modelId}`
  switch (plan.mode) {
    case 'fake':
      return 'demo sin modelo (respuestas con guion)'
    case 'nube':
      return `nube: ${nube} · voz: OpenAI`
    case 'local':
      return `100% local: ${local} · voz: whisper.cpp`
    case 'hibrido':
      return `híbrido: ${local} → respaldo ${nube} · voz: whisper.cpp → respaldo OpenAI`
  }
}

/** Avisos que el sistema añade a la respuesta (p. ej. "respondió la nube"). Se vacían en cada mensaje. */
export class Notices {
  private items = new Set<string>()
  push(text: string) {
    this.items.add(text)
  }
  drain(): string[] {
    const out = [...this.items]
    this.items.clear()
    return out
  }
}

async function ping(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3_000) })
    return res.status < 500
  } catch {
    return false
  }
}

/** Estado legible para /modo: qué modo hay y si las piezas locales responden. */
export async function aiStatus(config: Config): Promise<string> {
  let plan: AiPlan
  try {
    plan = resolveAi(config)
  } catch (err) {
    return `⚠️ Configuración incompleta: ${(err as Error).message}`
  }
  const lines = [`Modo: ${describeAi(plan)}`]
  if (plan.local) {
    lines.push(`LM Studio: ${(await ping(`${plan.local.baseUrl}/models`)) ? '✅ responde' : '❌ no responde'}`)
    lines.push(`whisper.cpp: ${(await ping(config.VOICE_LOCAL_URL)) ? '✅ responde' : '❌ no responde'}`)
  }
  if (plan.mode === 'hibrido') lines.push('Si algo local no responde, uso la nube y te lo digo (☁️).')
  if (plan.mode === 'local') lines.push('La IA corre en tu Mac: si está apagada o dormida, no puedo responder.')
  return lines.join('\n')
}
