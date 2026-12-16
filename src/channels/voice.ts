// Notas de voz: Telegram graba, OpenAI transcribe y el texto entra al asistente como si lo hubieras escrito.
// Así hereda todo: herramientas, memoria, guardrails y horas relativas.
import OpenAI, { toFile } from 'openai'

import { resolveAi, type Notices } from '../ai'
import type { Config } from '../config'

export const MAX_VOICE_SECONDS = 180 // notas largas = más coste y más errores; mejor partirlas

export type Transcriber = (audio: Buffer, filename: string) => Promise<string>

/** Vocabulario que ayuda al modelo de voz con nombres propios (no es una instrucción). */
const HINTS = 'Craft, Telegram, Google Calendar, Movistar GO, Real Madrid, Fórmula 1, gimnasio, bloque, recordatorio'

function openAITranscriber(config: Config): Transcriber | null {
  if (!config.OPENAI_API_KEY) return null
  const client = new OpenAI({ apiKey: config.OPENAI_API_KEY })
  return async (audio, filename) => {
    const res = await client.audio.transcriptions.create({
      file: await toFile(audio, filename),
      model: config.VOICE_MODEL,
      language: 'es',
      prompt: HINTS,
    })
    return res.text.trim()
  }
}

/** whisper.cpp en tu Mac: `whisper-server --convert` (ver README). El audio no sale de tu equipo. */
export function localTranscriber(baseUrl: string, timeoutMs = 60_000): Transcriber {
  return async (audio, filename) => {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(audio)]), filename)
    form.append('response_format', 'json')
    form.append('language', 'es')
    form.append('temperature', '0')
    form.append('prompt', HINTS)
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`whisper local respondió ${res.status}`)
    const data = (await res.json()) as { text?: string }
    return (data.text ?? '').trim()
  }
}

/** Primero uno; si falla, el otro, avisando. */
export function withFallback(primary: Transcriber, fallback: Transcriber, onFallback: () => void): Transcriber {
  return async (audio, filename) => {
    try {
      return await primary(audio, filename)
    } catch {
      onFallback()
      return fallback(audio, filename)
    }
  }
}

/** Transcriptor según el modo de IA. null = la voz no está disponible en esta configuración. */
export function createTranscriber(config: Config, notices?: Notices): Transcriber | null {
  const { mode } = resolveAi(config)
  const cloud = openAITranscriber(config)
  const local = localTranscriber(config.VOICE_LOCAL_URL)
  if (mode === 'nube') return cloud
  if (mode === 'local') return local
  if (mode === 'hibrido') {
    return cloud ? withFallback(local, cloud, () => notices?.push('☁️ Transcribí el audio en la nube: whisper local no respondió.')) : local
  }
  return null
}

export interface VoiceDeps {
  duration: number
  download: () => Promise<Buffer>
  transcribe: Transcriber
  chat: (text: string) => Promise<string>
  /** Para la oficina: qué se entendió. */
  onTranscribed?: (texto: string) => void
}

/** Devuelve lo que se le responde al usuario: lo que se entendió + la respuesta del asistente. */
export async function handleVoice({ duration, download, transcribe, chat, onTranscribed }: VoiceDeps): Promise<string> {
  if (duration > MAX_VOICE_SECONDS) {
    return `La nota dura ${duration} s; el máximo es ${MAX_VOICE_SECONDS} s. Pártela en dos, por favor.`
  }
  const texto = (await transcribe(await download(), 'nota.ogg')).trim()
  if (!texto) return 'No entendí el audio. ¿Me lo repites o me lo escribes?'
  onTranscribed?.(texto)
  // Se muestra lo que entendió: si la transcripción falla, lo ves antes de que actúe sobre algo raro.
  return `🎙️ "${texto}"\n\n${await chat(texto)}`
}
