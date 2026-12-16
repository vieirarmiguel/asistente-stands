// Escribirle al asistente desde la oficina: mismo agente, misma conversación y mismos guardrails que Telegram.
import type { Assistant } from '../agent/assistant'
import type { Serial } from '../channels/telegram'
import { toPlainText } from '../lib/plain-text'

import { office } from './bus'

type Atiende = Pick<Assistant, 'chat' | 'brief' | 'evening' | 'weekly'>

/** Los mismos atajos que en Telegram; lo demás es conversación. */
async function responder(assistant: Atiende, texto: string): Promise<string> {
  const comando = texto.toLowerCase().split(/\s+/)[0]
  if (comando === '/hoy') return (await assistant.brief()).text
  if (comando === '/cierre') return assistant.evening()
  if (comando === '/semana') return assistant.weekly()
  return assistant.chat(texto)
}

export function createOfficeChat(deps: {
  assistant: Atiende
  queue: Serial
  /** Copia en Telegram (💻). Si falla, la oficina sigue funcionando. */
  mirror?: (text: string) => Promise<void>
}) {
  const copia = async (text: string) => {
    await deps.mirror?.(text).catch(() => {})
  }
  return async (texto: string) => {
    office.publish({ t: 'in', canal: 'oficina', texto })
    await copia(`💻 Desde la oficina: ${texto}`)
    let respuesta: string
    try {
      respuesta = toPlainText(await deps.queue(() => responder(deps.assistant, texto))) || '(sin respuesta)'
    } catch (err) {
      respuesta = `No pude completar eso: ${(err as Error).message}`
    }
    office.publish({ t: 'out', texto: respuesta })
    await copia(respuesta)
  }
}
