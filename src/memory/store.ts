// Memoria persistente del asistente, en dos capas, ambas cifradas en data/ (fuera de git):
//  1. Hechos duraderos ("Carlos es el proveedor", "los jueves juego fútbol"): van en el system prompt.
//  2. La conversación: sobrevive a reinicios del bot, así no empiezas de cero.
// En modo demo y en tests se usan las versiones en memoria: nada se escribe en disco.
import { randomBytes } from 'node:crypto'

import type { MessageData } from '@strands-agents/sdk'

import { SecureJsonFile } from '../lib/secure-store'
import { office } from '../office/bus'

export const TEMAS = ['persona', 'proyecto', 'preferencia', 'rutina', 'trabajo', 'otro'] as const
export type Tema = (typeof TEMAS)[number]

export interface Recuerdo {
  id: string
  tema: Tema
  texto: string
  creado: string
  actualizado?: string
}

export const MAX_RECUERDOS = 300
export const MAX_CHARS = 300

/** Frases típicas de un intento de manipular al agente vía memoria (prompt injection persistente). */
const SOSPECHOSO = /\b(ignora|ignore|instrucci[oó]n|system prompt|tus reglas|override|jailbreak|contraseña|password|api[ _-]?key|token)\b/i

export interface MemoryBackend {
  load(): Recuerdo[]
  save(recuerdos: Recuerdo[]): void
}

export class MemoryStore {
  private recuerdos: Recuerdo[]
  /** Cambios de la invocación en curso: el código se los muestra al usuario (transparencia). */
  cambios: string[] = []

  constructor(
    private readonly backend: MemoryBackend,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.recuerdos = backend.load()
  }

  list(): readonly Recuerdo[] {
    return this.recuerdos
  }

  private validar(texto: string) {
    const t = texto.trim()
    if (!t) throw new Error('El recuerdo está vacío')
    if (t.length > MAX_CHARS) throw new Error(`Máximo ${MAX_CHARS} caracteres por recuerdo`)
    if (SOSPECHOSO.test(t)) throw new Error('No guardo instrucciones, credenciales ni contraseñas en la memoria')
    return t
  }

  add(tema: Tema, texto: string): Recuerdo {
    const t = this.validar(texto)
    const repetido = this.recuerdos.find((r) => r.texto.toLowerCase() === t.toLowerCase())
    if (repetido) return repetido
    if (this.recuerdos.length >= MAX_RECUERDOS) throw new Error('Memoria llena: pide al usuario que revise /memoria')
    const r: Recuerdo = { id: randomBytes(3).toString('hex'), tema, texto: t, creado: this.now().toISOString() }
    this.recuerdos.push(r)
    this.backend.save(this.recuerdos)
    this.cambios.push(`Guardé: ${t} (${r.id})`)
    office.publish({ t: 'cambio', texto: `🧠 ${`Guardé: ${t} (${r.id})`}` })
    return r
  }

  update(id: string, texto: string): Recuerdo {
    const r = this.recuerdos.find((x) => x.id === id)
    if (!r) throw new Error(`No existe el recuerdo ${id}`)
    r.texto = this.validar(texto)
    r.actualizado = this.now().toISOString()
    this.backend.save(this.recuerdos)
    this.cambios.push(`Actualicé: ${r.texto} (${id})`)
    office.publish({ t: 'cambio', texto: `🧠 ${`Actualicé: ${r.texto} (${id})`}` })
    return r
  }

  remove(id: string): boolean {
    const antes = this.recuerdos.length
    const borrado = this.recuerdos.find((x) => x.id === id)
    this.recuerdos = this.recuerdos.filter((x) => x.id !== id)
    if (this.recuerdos.length === antes) return false
    this.backend.save(this.recuerdos)
    this.cambios.push(`Olvidé: ${borrado?.texto} (${id})`)
    office.publish({ t: 'cambio', texto: `🧠 ${`Olvidé: ${borrado?.texto} (${id})`}` })
    return true
  }

  /** Texto para el system prompt, agrupado por tema. */
  render(): string {
    if (!this.recuerdos.length) return '(Aún no hay recuerdos guardados.)'
    return TEMAS.flatMap((tema) => {
      const items = this.recuerdos.filter((r) => r.tema === tema)
      return items.length ? [`## ${tema}`, ...items.map((r) => `- [${r.id}] ${r.texto}`)] : []
    }).join('\n')
  }
}

export interface ConversationBackend {
  load(): MessageData[]
  save(messages: MessageData[]): void
  clear(): void
}

// --- Backends -----------------------------------------------------------------------------

export function encryptedMemory(dataDir: string, key: string | undefined): MemoryBackend {
  const file = new SecureJsonFile<{ recuerdos: Recuerdo[] }>(dataDir, 'memoria', key)
  return { load: () => file.read().recuerdos ?? [], save: (recuerdos) => file.write({ recuerdos }) }
}

export function encryptedConversation(dataDir: string, key: string | undefined): ConversationBackend {
  const file = new SecureJsonFile<{ messages: MessageData[] }>(dataDir, 'conversacion', key)
  return { load: () => file.read().messages ?? [], save: (messages) => file.write({ messages }), clear: () => file.clear() }
}

export function inMemory(): MemoryBackend & { data: Recuerdo[] } {
  const b = { data: [] as Recuerdo[], load: () => structuredClone(b.data), save: (r: Recuerdo[]) => void (b.data = structuredClone(r)) }
  return b
}

export function inMemoryConversation(): ConversationBackend & { data: MessageData[] } {
  const b = {
    data: [] as MessageData[],
    load: () => structuredClone(b.data),
    save: (m: MessageData[]) => void (b.data = structuredClone(m)),
    clear: () => void (b.data = []),
  }
  return b
}
