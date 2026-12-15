// Notas de voz: Telegram graba, OpenAI transcribe y el texto entra al asistente como si lo hubieras escrito.
// Así hereda todo: herramientas, memoria, guardrails y horas relativas.
import OpenAI, { toFile } from 'openai'

import type { Config } from '../config'

export const MAX_VOICE_SECONDS = 180 // notas largas = más coste y más errores; mejor partirlas

export type Transcriber = (audio: Buffer, filename: string) => Promise<string>

/** Vocabulario que ayuda al modelo de voz con nombres propios (no es una instrucción). */
const HINTS = 'Craft, Telegram, Google Calendar, Movistar GO, Real Madrid, Fórmula 1, gimnasio, bloque, recordatorio'

export function createOpenAITranscriber(config: Config): Transcriber | null {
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

export interface VoiceDeps {
  duration: number
  download: () => Promise<Buffer>
  transcribe: Transcriber
  chat: (text: string) => Promise<string>
}

/** Devuelve lo que se le responde al usuario: lo que se entendió + la respuesta del asistente. */
export async function handleVoice({ duration, download, transcribe, chat }: VoiceDeps): Promise<string> {
  if (duration > MAX_VOICE_SECONDS) {
    return `La nota dura ${duration} s; el máximo es ${MAX_VOICE_SECONDS} s. Pártela en dos, por favor.`
  }
  const texto = (await transcribe(await download(), 'nota.ogg')).trim()
  if (!texto) return 'No entendí el audio. ¿Me lo repites o me lo escribes?'
  // Se muestra lo que entendió: si la transcripción falla, lo ves antes de que actúe sobre algo raro.
  return `🎙️ "${texto}"\n\n${await chat(texto)}`
}
