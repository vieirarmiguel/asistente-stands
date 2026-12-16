// Historial ligero: entre mensajes solo se guarda lo que se dijo (texto), no los resultados de herramientas.
// Un JSON de Craft o del calendario puede ocupar miles de tokens y el modelo local tendría que releerlos
// en CADA mensaje: eso lo vuelve lentísimo. Si hace falta el dato otra vez, el agente vuelve a consultarlo.

import { STRUCTURED_OUTPUT_TOOL } from './scripted-model'

type Block = Record<string, unknown>
export interface StoredMessage {
  role: 'user' | 'assistant'
  content: Block[]
  [k: string]: unknown
}

/** Mensajes que se recuerdan entre invocaciones (pares tú/asistente). */
export const HISTORY_MESSAGES = 16

export function compactHistory(messages: StoredMessage[], keep = HISTORY_MESSAGES): StoredMessage[] {
  const out: StoredMessage[] = []
  for (const m of messages) {
    const textos = m.content.flatMap((b) => {
      if (typeof b.text === 'string' && b.text.trim()) return [{ text: b.text }]
      // La salida estructurada (el brief) ES la respuesta: se guarda como texto para poder decir "crea los bloques"
      const uso = b.toolUse as { name?: string; input?: unknown } | undefined
      if (uso?.name === STRUCTURED_OUTPUT_TOOL) return [{ text: JSON.stringify(uso.input) }]
      return []
    })
    if (!textos.length) continue // solo llamadas o resultados de herramientas
    const prev = out.at(-1)
    if (prev?.role === m.role) prev.content.push(...textos)
    else out.push({ role: m.role, content: textos })
  }
  let recent = out.slice(-keep)
  while (recent.length && recent[0]!.role !== 'user') recent = recent.slice(1)
  return recent
}
