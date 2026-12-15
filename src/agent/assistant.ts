// El asistente: un Agent de Strands = modelo + system prompt + tools + guardrails.
// Una sola conversación con memoria: chat y avisos programados comparten historial.
import { Agent, SlidingWindowConversationManager, type McpClient, type Model, type Tool, type ToolList } from '@strands-agents/sdk'

import type { Config } from '../config'
import { addDays, todayLocal } from '../lib/time'

import { Brief, renderBrief } from './brief'
import { addGuardrails } from './guardrails'
import { briefAsk, eveningAsk, systemPrompt, weeklyAsk } from './prompts'
import { createCalendarTools, type CalendarToolsContext } from './tools/calendar'
import { createTimeTool, nowLabel, weekdayOf } from './tools/time'

export interface AssistantDeps {
  config: Config
  model: Model
  profile: string
  calendar: CalendarToolsContext | null
  craft: McpClient | null
  /** Tools que sustituyen a Craft en modo demo. Se tratan igual: permitidas y no confiables. */
  extraTools?: Tool[]
  /** Para tests: fija "hoy". */
  now?: () => Date
}

export class Assistant {
  private chatAgent: Agent | undefined
  private readonly tools: ToolList
  private readonly allowedTools: string[]
  private readonly untrustedTools: string[]

  constructor(private readonly deps: AssistantDeps) {
    const calendarTools = [
      createTimeTool({ timeZone: deps.config.USER_TIMEZONE, now: deps.now }),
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

  private build(): Agent {
    const agent = new Agent({
      model: this.deps.model,
      systemPrompt: systemPrompt({
        profile: this.deps.profile,
        today: `${weekdayOf(this.today())} ${this.today()}`,
        timeZone: this.deps.config.USER_TIMEZONE,
        craft: Boolean(this.deps.craft) || Boolean(this.deps.extraTools?.length),
      }),
      tools: this.tools,
      printer: false,
      sandbox: false, // sin shell ni ficheros: el agente solo tiene las tools que le damos
      conversationManager: new SlidingWindowConversationManager({ windowSize: 30 }),
    })
    addGuardrails(agent, { allowedTools: this.allowedTools, untrustedTools: this.untrustedTools })
    return agent
  }

  /**
   * Una sola conversación con historial para todo: chat, brief, cierre y plan semanal.
   * Así puedes responder al brief ("crea los bloques", "muévelo a las 6") y el agente sabe de qué hablas.
   * Se recrea cada día para que la fecha del system prompt no quede vieja.
   */
  private chatDay: string | undefined
  private queue: Promise<unknown> = Promise.resolve()

  private conversation(): Agent {
    if (!this.chatAgent || this.chatDay !== this.today()) {
      this.chatAgent = this.build()
      this.chatDay = this.today()
    }
    return this.chatAgent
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
    return this.serial(async () => (await this.conversation().invoke(this.stamp(text))).toString().trim())
  }

  brief(): Promise<{ brief: Brief; text: string; toolsUsadas: string[] }> {
    return this.serial(async () => {
      const today = this.today()
      const result = await this.conversation().invoke(this.stamp(briefAsk(today, addDays(today, 1))), { structuredOutputSchema: Brief })
      const brief = Brief.parse(result.structuredOutput)
      const toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
      return { brief, text: renderBrief(brief), toolsUsadas }
    })
  }

  evening(): Promise<string> {
    return this.serial(async () => {
      const today = this.today()
      return (await this.conversation().invoke(this.stamp(eveningAsk(today, addDays(today, 1))))).toString().trim()
    })
  }

  weekly(): Promise<string> {
    return this.serial(async () => {
      const from = addDays(this.today(), 1)
      return (await this.conversation().invoke(this.stamp(weeklyAsk(from, addDays(from, 6))))).toString().trim()
    })
  }

  resetChat() {
    this.chatAgent = undefined
  }
}
