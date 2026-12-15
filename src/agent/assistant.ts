// El asistente: un Agent de Strands = modelo + system prompt + tools + guardrails.
// Una sola conversación persistente: chat y avisos comparten historial, y sobrevive a reinicios.
// Además, una memoria de hechos duraderos que el agente actualiza y que va en el system prompt.
import { Agent, Message, SlidingWindowConversationManager, StructuredOutputError, type McpClient, type Model, type Tool, type ToolList } from '@strands-agents/sdk'

import type { Notices } from '../ai'
import type { Config } from '../config'
import { addDays, instantToLocal, localToInstant, todayLocal } from '../lib/time'
import { inMemory, inMemoryConversation, MemoryStore, type ConversationBackend, type Recuerdo } from '../memory/store'

import { Brief, briefJsonAsk, cleanSuggestions, extractJson, renderBrief } from './brief'
import { addGuardrails } from './guardrails'
import { briefAsk, eveningAsk, systemPrompt, weeklyAsk } from './prompts'
import { createCalendarTools, type CalendarToolsContext } from './tools/calendar'
import { createMemoryTools } from './tools/memory'
import { createTimeTool, nowLabel, weekdayOf } from './tools/time'

export interface AssistantDeps {
  config: Config
  model: Model
  profile: string
  calendar: CalendarToolsContext | null
  craft: McpClient | null
  /** Tools que sustituyen a Craft en modo demo. Se tratan igual: permitidas y no confiables. */
  extraTools?: Tool[]
  /** Memoria de hechos duraderos. Por defecto, en memoria (tests y demo). */
  memory?: MemoryStore
  /** Dónde se guarda la conversación. Por defecto, en memoria. */
  conversation?: ConversationBackend
  /** Avisos del sistema (p. ej. "respondió la nube") que se añaden a la respuesta. */
  notices?: Notices
  /** Para tests: fija "hoy". */
  now?: () => Date
}

export class Assistant {
  private chatAgent: Agent | undefined
  private readonly tools: ToolList
  private readonly allowedTools: string[]
  private readonly untrustedTools: string[]
  readonly memory: MemoryStore
  private readonly history: ConversationBackend

  constructor(private readonly deps: AssistantDeps) {
    this.memory = deps.memory ?? new MemoryStore(inMemory(), deps.now)
    this.history = deps.conversation ?? inMemoryConversation()

    const calendarTools = [
      createTimeTool({ timeZone: deps.config.USER_TIMEZONE, now: deps.now }),
      ...createMemoryTools(this.memory),
      ...(deps.calendar ? createCalendarTools({ now: deps.now, ...deps.calendar }).all : []),
    ]
    const extra = deps.extraTools ?? []
    this.tools = [...calendarTools, ...extra, ...(deps.craft ? [deps.craft] : [])]

    const craftNames = deps.craft ? deps.config.CRAFT_TOOLS_ALLOWED.split(',').map((t) => t.trim()).filter(Boolean) : []
    const extraNames = extra.map((t) => t.name)
    this.allowedTools = [...calendarTools.map((t) => t.name), ...extraNames, ...craftNames]
    this.untrustedTools = [...extraNames, ...craftNames]
  }

  private today() {
    return todayLocal(this.deps.config.USER_TIMEZONE, this.deps.now?.() ?? new Date())
  }

  private prompt() {
    return systemPrompt({
      profile: this.deps.profile,
      memory: this.memory.render(),
      today: `${weekdayOf(this.today())} ${this.today()}`,
      timeZone: this.deps.config.USER_TIMEZONE,
      craft: Boolean(this.deps.craft) || Boolean(this.deps.extraTools?.length),
    })
  }

  private build(): Agent {
    const agent = new Agent({
      model: this.deps.model,
      systemPrompt: this.prompt(),
      messages: this.history.load().map((m) => Message.fromJSON(m)),
      tools: this.tools,
      printer: false,
      sandbox: false, // sin shell ni ficheros: el agente solo tiene las tools que le damos
      conversationManager: new SlidingWindowConversationManager({ windowSize: 40 }),
    })
    addGuardrails(agent, { allowedTools: this.allowedTools, untrustedTools: this.untrustedTools })
    return agent
  }

  /**
   * Una sola conversación para todo (chat, brief, cierre, plan semanal), así puedes responder al brief
   * ("crea los bloques") y el agente sabe de qué hablas. Se guarda tras cada mensaje y se recarga al reiniciar.
   */
  private queue: Promise<unknown> = Promise.resolve()

  private conversation(): Agent {
    this.chatAgent ??= this.build()
    // El prompt se refresca en cada mensaje: fecha de hoy y memoria al día.
    this.chatAgent.systemPrompt = this.prompt()
    return this.chatAgent
  }

  /** Ejecuta una invocación, guarda la conversación y añade (por código) los cambios de memoria. */
  private async run<T>(job: (agent: Agent) => Promise<T>): Promise<{ value: T; memoria: string }> {
    this.memory.cambios = []
    const agent = this.conversation()
    try {
      const value = await job(agent)
      const avisos = [...(this.deps.notices?.drain() ?? []), ...this.memory.cambios.map((c) => `🧠 ${c}`)]
      return { value, memoria: avisos.join('\n') }
    } finally {
      this.history.save(agent.messages.map((m) => m.toJSON()))
    }
  }

  private static withMemory(text: string, memoria: string) {
    return memoria ? `${text}\n\n${memoria}` : text
  }

  /** Una invocación a la vez (Telegram y los avisos programados comparten la conversación). */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job)
    this.queue = run.catch(() => {})
    return run
  }

  /** Cada mensaje lleva la hora actual: el modelo no tiene reloj. */
  private stamp(text: string) {
    return `[Ahora: ${nowLabel(this.deps.config.USER_TIMEZONE, this.deps.now?.() ?? new Date())}]\n${text}`
  }

  chat(text: string): Promise<string> {
    return this.serial(async () => {
      const { value, memoria } = await this.run(async (a) => (await a.invoke(this.stamp(text))).toString().trim())
      return Assistant.withMemory(value, memoria)
    })
  }

  /** Eventos con hora de hoy (todos los calendarios), en hora local: para filtrar bloques imposibles. */
  private async ocupadoHoy() {
    const cal = this.deps.calendar
    if (!cal) return []
    const tz = this.deps.config.USER_TIMEZONE
    const hoy = this.today()
    const desde = localToInstant(hoy, tz)
    const hasta = localToInstant(addDays(hoy, 1), tz)
    const calendarios = await cal.api.listCalendars()
    const eventos = (await Promise.all(calendarios.map((c) => cal.api.listEvents(c.id, desde, hasta)))).flat()
    return eventos.filter((e) => !e.todoElDia).map((e) => ({ inicio: instantToLocal(e.inicio, tz), fin: instantToLocal(e.fin, tz) }))
  }

  /**
   * Brief del día. Con modelos grandes usa salida estructurada. Si el modelo no la entrega (pasa con modelos
   * locales pequeños), pide el JSON en texto y lo lee con tolerancia; si tampoco, muestra su resumen tal cual.
   * Nunca falla por formato.
   */
  brief(): Promise<{ brief: Brief | null; text: string; toolsUsadas: string[] }> {
    return this.serial(async () => {
      const today = this.today()
      const ahora = instantToLocal(this.deps.now?.() ?? new Date(), this.deps.config.USER_TIMEZONE)

      const { value, memoria } = await this.run(async (a) => {
        let brief: Brief | null = null
        let texto = ''
        let toolsUsadas: string[] = []
        try {
          const result = await a.invoke(this.stamp(briefAsk(today, addDays(today, 1))), { structuredOutputSchema: Brief })
          brief = Brief.parse(result.structuredOutput)
          toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
        } catch (err) {
          if (!(err instanceof StructuredOutputError)) throw err
          const result = await a.invoke(this.stamp(briefJsonAsk))
          texto = result.toString().trim()
          const parsed = Brief.safeParse(extractJson(texto))
          if (parsed.success) brief = parsed.data
          toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
        }
        return { brief, texto, toolsUsadas }
      })

      if (!value.brief) {
        const aviso = '📝 El modelo no entregó el formato del brief; te muestro su resumen tal cual.'
        return { brief: null, text: Assistant.withMemory(`${value.texto}\n\n${aviso}`, memoria), toolsUsadas: value.toolsUsadas }
      }

      const { brief, descartados } = cleanSuggestions(value.brief, { ahora, ocupado: await this.ocupadoHoy().catch(() => []) })
      const nota = descartados ? `\n\n🛡️ Descarté ${descartados} bloque(s) propuesto(s): ya pasaron o chocaban con tu agenda.` : ''
      return { brief, text: Assistant.withMemory(renderBrief(brief) + nota, memoria), toolsUsadas: value.toolsUsadas }
    })
  }

  evening(): Promise<string> {
    return this.serial(async () => {
      const today = this.today()
      const { value, memoria } = await this.run(async (a) =>
        (await a.invoke(this.stamp(eveningAsk(today, addDays(today, 1))))).toString().trim(),
      )
      return Assistant.withMemory(value, memoria)
    })
  }

  weekly(): Promise<string> {
    return this.serial(async () => {
      const from = addDays(this.today(), 1)
      const { value, memoria } = await this.run(async (a) =>
        (await a.invoke(this.stamp(weeklyAsk(from, addDays(from, 6))))).toString().trim(),
      )
      return Assistant.withMemory(value, memoria)
    })
  }

  /** Borra la conversación (no la memoria). */
  resetChat() {
    this.chatAgent = undefined
    this.history.clear()
  }

  listMemory(): readonly Recuerdo[] {
    return this.memory.list()
  }

  forget(id: string): boolean {
    return this.memory.remove(id)
  }
}
