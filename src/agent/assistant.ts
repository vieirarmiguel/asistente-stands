// El asistente: un Agent de Strands = modelo + system prompt + tools + guardrails.
// Un agente de chat con memoria de conversación y agentes sueltos (sin historial) para los avisos programados.
import { Agent, SlidingWindowConversationManager, type McpClient, type Model, type ToolList } from '@strands-agents/sdk'

import type { Config } from '../config'
import { addDays, todayLocal } from '../lib/time'

import { Brief, renderBrief } from './brief'
import { addGuardrails } from './guardrails'
import { briefAsk, eveningAsk, systemPrompt, weeklyAsk } from './prompts'
import { createCalendarTools, type CalendarToolsContext } from './tools/calendar'

export interface AssistantDeps {
  config: Config
  model: Model
  profile: string
  calendar: CalendarToolsContext | null
  craft: McpClient | null
  /** Para tests: fija "hoy". */
  now?: () => Date
}

export class Assistant {
  private chatAgent: Agent | undefined
  private readonly tools: ToolList
  private readonly allowedTools: string[]
  private readonly untrustedTools: string[]

  constructor(private readonly deps: AssistantDeps) {
    const calendarTools = deps.calendar ? createCalendarTools(deps.calendar).all : []
    this.tools = [...calendarTools, ...(deps.craft ? [deps.craft] : [])]

    const craftNames = deps.craft ? deps.config.CRAFT_TOOLS_ALLOWED.split(',').map((t) => t.trim()).filter(Boolean) : []
    this.allowedTools = [...calendarTools.map((t) => t.name), ...craftNames]
    this.untrustedTools = craftNames
  }

  private today() {
    return todayLocal(this.deps.config.USER_TIMEZONE, this.deps.now?.() ?? new Date())
  }

  private build(withHistory: boolean): Agent {
    const agent = new Agent({
      model: this.deps.model,
      systemPrompt: systemPrompt({
        profile: this.deps.profile,
        today: this.today(),
        timeZone: this.deps.config.USER_TIMEZONE,
        craft: Boolean(this.deps.craft),
      }),
      tools: this.tools,
      printer: false,
      sandbox: false, // sin shell ni ficheros: el agente solo tiene las tools que le damos
      ...(withHistory && { conversationManager: new SlidingWindowConversationManager({ windowSize: 20 }) }),
    })
    addGuardrails(agent, { allowedTools: this.allowedTools, untrustedTools: this.untrustedTools })
    return agent
  }

  /** Chat con historial. Se recrea cada día para que la fecha del system prompt no quede vieja. */
  private chatDay: string | undefined
  async chat(text: string): Promise<string> {
    if (!this.chatAgent || this.chatDay !== this.today()) {
      this.chatAgent = this.build(true)
      this.chatDay = this.today()
    }
    const result = await this.chatAgent.invoke(text)
    return result.toString().trim()
  }

  async brief(): Promise<{ brief: Brief; text: string; toolsUsadas: string[] }> {
    const today = this.today()
    const result = await this.build(false).invoke(briefAsk(today, addDays(today, 1)), { structuredOutputSchema: Brief })
    const brief = Brief.parse(result.structuredOutput)
    const toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
    return { brief, text: renderBrief(brief), toolsUsadas }
  }

  async evening(): Promise<string> {
    const today = this.today()
    return (await this.build(false).invoke(eveningAsk(today, addDays(today, 1)))).toString().trim()
  }

  async weekly(): Promise<string> {
    const from = addDays(this.today(), 1)
    return (await this.build(false).invoke(weeklyAsk(from, addDays(from, 6)))).toString().trim()
  }

  resetChat() {
    this.chatAgent = undefined
  }
}
