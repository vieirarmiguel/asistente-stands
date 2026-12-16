// Vigía: cada pocos segundos mira qué está encendido en tu Mac (LM Studio con el modelo, whisper)
// y se lo cuenta a la oficina. Solo lee: nunca enciende ni apaga nada.
import type { AiPlan } from '../ai'
import type { Config } from '../config'

import { office } from './bus'

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(2_500) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

/** ¿LM Studio tiene ESTE modelo cargado en memoria (no solo descargado)? */
export async function modelLoaded(baseUrl: string, modelId: string): Promise<boolean> {
  try {
    // API propia de LM Studio: dice el estado real (loaded / not-loaded)
    const data = (await getJson(`${new URL(baseUrl).origin}/api/v0/models`)) as { data?: Array<{ id: string; state?: string }> }
    const m = data.data?.find((x) => x.id === modelId)
    if (m?.state) return m.state === 'loaded'
  } catch {
    // versión sin /api/v0: probamos la estándar
  }
  try {
    const data = (await getJson(`${baseUrl}/models`)) as { data?: Array<{ id: string }> }
    return Boolean(data.data?.some((x) => x.id === modelId))
  } catch {
    return false
  }
}

async function responds(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2_500) })
    return res.status < 500
  } catch {
    return false
  }
}

export async function checkSystem(config: Config, plan: AiPlan) {
  if (plan.local) {
    const ok = await modelLoaded(plan.local.baseUrl, plan.local.modelId)
    office.setSystem('local', ok ? 'on' : 'off', ok ? plan.local.modelId : 'LM Studio apagado o sin el modelo cargado')
  } else {
    office.setSystem('local', 'na', 'No se usa en modo nube')
  }

  if (plan.cloud) office.setSystem('nube', 'on', plan.cloud.modelId)
  else office.setSystem('nube', 'na', 'No se usa en modo local')

  if (plan.mode === 'nube') {
    office.setSystem('voz', config.OPENAI_API_KEY ? 'on' : 'na', config.OPENAI_API_KEY ? 'Transcribe en la nube' : 'Sin voz')
  } else {
    const ok = await responds(config.VOICE_LOCAL_URL)
    office.setSystem('voz', ok ? 'on' : 'off', ok ? 'whisper en tu Mac' : 'whisper apagado')
  }
}

export function watchSystem(config: Config, plan: AiPlan, everyMs = 3_000) {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      await checkSystem(config, plan)
    } finally {
      running = false
    }
  }
  void tick()
  const timer = setInterval(() => void tick(), everyMs)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
