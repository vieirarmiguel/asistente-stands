// El asistente: un Agent de Strands = modelo + system prompt + tools + guardrails.
// Una sola conversación persistente: chat y avisos comparten historial, y sobrevive a reinicios.
// Además, una memoria de hechos duraderos que el agente actualiza y que va en el system prompt.
import { Agent, Message, SlidingWindowConversationManager, StructuredOutputError, type McpClient, type Model, type Tool, type ToolList } from '@strands-agents/sdk'

import type { Notices } from '../ai'
import type { Config } from '../config'
import { log } from '../lib/log'
import { office, type Cerebro } from '../office/bus'
import { addDays, instantToLocal, localToInstant, todayLocal } from '../lib/time'
import { inMemory, inMemoryConversation, MemoryStore, type ConversationBackend, type Recuerdo } from '../memory/store'

import { Brief, briefJsonAsk, cleanSuggestions, extractJson, renderBrief } from './brief'
import { compactHistory, type StoredMessage } from './compact'
import { addGuardrails } from './guardrails'
import { briefAsk, briefWithDataAsk, eveningAsk, systemPrompt, weeklyAsk } from './prompts'
import { createCalendarTools, type CalendarToolsContext } from './tools/calendar'
import { createMemoryTools } from './tools/memory'
import { createTasksTool } from './tools/tasks'
import { createTimeTool, nowLabel, weekdayOf } from './tools/time'
import { formatAgenda, isLeisure } from './agenda'
import { claimsAction, HONESTY_WARNING } from './honesty'
import { routeRequest } from './router'

/** Cuánto esperar a Craft antes de seguir sin él. */
export const CRAFT_PROBE_MS = 8_000

/** La invocación pasó su tiempo máximo y se canceló. */
export class Colgado extends Error {
  constructor(readonly limiteMs: number) {
    super(`no terminé en ${Math.max(1, Math.round(limiteMs / 60_000))} min y cancelé el pedido. Inténtalo de nuevo (o revisa /modo)`)
  }
}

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
  /** Lee las tareas pendientes (Craft o demo) para precargarlas en el brief. */
  readTasks?: () => Promise<string>
  /**
   * 'json': el modelo devuelve el brief como JSON en texto (modelos locales, sin forzar herramientas).
   * 'structured': salida estructurada de Strands (modelos en la nube). Por defecto 'structured'.
   */
  briefFormat?: 'structured' | 'json'
  /** Envuelve la ejecución del brief (p. ej. híbrido: forzar la nube solo para el brief). */
  routeBrief?: <T>(job: () => Promise<T>) => Promise<T>
  /** Ejecuta un trabajo en la nube (solo en híbrido). Sin esto, el ruteo por tarea está apagado. */
  useCloud?: <T>(job: () => Promise<T>) => Promise<T>
  /** Cerebro por defecto (para la oficina): 'local' en local/híbrido, 'nube' en nube. */
  brain?: Cerebro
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
  /** Cambios reales en la agenda durante el mensaje en curso: el código los muestra (📅), no el modelo. */
  private cambiosAgenda: string[] = []
  /** Craft no respondió en el último intento: el agente trabaja sin él hasta que vuelva. */
  private craftCaido = false
  /** Avisos de conexión (Craft caído / vuelto) del mensaje en curso. */
  private avisosConexion: string[] = []
  /** Escrituras (agenda, Craft, memoria) del mensaje en curso: si hubo, no es seguro reintentar en la nube. */
  private escrituras = 0

  constructor(private readonly deps: AssistantDeps) {
    this.memory = deps.memory ?? new MemoryStore(inMemory(), deps.now)
    this.history = deps.conversation ?? inMemoryConversation()

    const calendarTools = [
      createTimeTool({ timeZone: deps.config.USER_TIMEZONE, now: deps.now }),
      ...createMemoryTools(this.memory),
      ...(deps.calendar
        ? createCalendarTools({
            now: deps.now,
            leisure: deps.config.LEISURE_CALENDARS,
            onChange: (c) => {
              this.cambiosAgenda.push(c)
              office.publish({ t: 'cambio', texto: c })
            },
            ...deps.calendar,
          }).all
        : []),
    ]
    // Tareas en una llamada (texto compacto): mucho más rápido que explorar Craft a mano
    const extra = [...(deps.readTasks ? [createTasksTool(deps.readTasks)] : []), ...(deps.extraTools ?? [])]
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
      messages: compactHistory(this.history.load() as unknown as StoredMessage[]).map((m) => Message.fromJSON(m as never)),
      // Sin internet o con Craft caído, el agente sigue funcionando con agenda, memoria y hora
      tools: this.craftCaido ? this.tools.filter((t) => t !== this.deps.craft) : this.tools,
      printer: false,
      sandbox: false, // sin shell ni ficheros: el agente solo tiene las tools que le damos
      conversationManager: new SlidingWindowConversationManager({ windowSize: 40 }),
    })
    addGuardrails(agent, {
      allowedTools: this.allowedTools,
      untrustedTools: this.untrustedTools,
      onWrite: () => void this.escrituras++,
    })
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
  private async run<T>(
    job: (agent: Agent) => Promise<T>,
    cerebro: Cerebro = this.deps.brain ?? 'local',
    limiteMs?: number,
  ): Promise<{ value: T; memoria: string }> {
    this.memory.cambios = []
    this.cambiosAgenda = []
    this.escrituras = 0
    this.avisosConexion = []
    await this.comprobarCraft()
    const agent = this.conversation()
    const limite = limiteMs ?? this.deps.config.INVOCATION_TIMEOUT_MS
    const inicio = Date.now()
    let colgado = false
    let timer: NodeJS.Timeout | undefined
    log.info('agente', 'pensando…')
    office.publish({ t: 'piensa', cerebro })
    try {
      // Vigilante: si el modelo o una herramienta se cuelga, se cancela y el bot no se queda mudo.
      const value = await Promise.race([
        job(agent),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            colgado = true
            agent.cancel()
            reject(new Colgado(limite))
          }, limite)
        }),
      ])
      const avisos = [...this.avisosConexion, ...this.cambiosAgenda, ...(this.deps.notices?.drain() ?? []), ...this.memory.cambios.map((c) => `🧠 ${c}`)]
      log.info('agente', `listo en ${Math.round((Date.now() - inicio) / 1000)} s`)
      office.publish({ t: 'listo', segundos: Math.round((Date.now() - inicio) / 1000) })
      return { value, memoria: avisos.join('\n') }
    } catch (err) {
      log.error('agente', 'falló', { error: (err as Error).message, segundos: Math.round((Date.now() - inicio) / 1000) })
      office.publish({ t: 'error', texto: (err as Error).message })
      throw err
    } finally {
      clearTimeout(timer)
      if (colgado) {
        // La invocación colgada puede seguir viva: se descarta este agente y el próximo mensaje usa uno nuevo
        // (con la conversación guardada hasta el último mensaje bueno).
        this.chatAgent = undefined
      } else {
        // Se guarda solo lo conversado (sin resultados de herramientas) y el próximo mensaje parte de ahí:
        // así el modelo local no relee kilos de JSON en cada mensaje.
        this.history.save(compactHistory(agent.messages.map((m) => m.toJSON()) as unknown as StoredMessage[]) as never)
        this.chatAgent = undefined
      }
    }
  }

  /**
   * Craft es un servicio en internet: si no responde (sin conexión, caído), antes el mensaje entero fallaba
   * ("Version negotiation probe failed"). Ahora se prueba rápido y, si no está, se responde sin él y se avisa.
   */
  private async comprobarCraft() {
    const craft = this.deps.craft
    if (!craft) return
    let ok = true
    let timer: NodeJS.Timeout | undefined
    try {
      const probar = async () => {
        // Tras un fallo de conexión el cliente queda "fallido" y devuelve 0 tools: hay que reconectar
        let tools = this.craftCaido ? [] : await craft.listTools()
        if (!tools.length) {
          await craft.connect(true)
          tools = await craft.listTools()
        }
        if (!tools.length) throw new Error('Craft no expone herramientas')
      }
      await Promise.race([
        probar(),
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('sin respuesta')), CRAFT_PROBE_MS))),
      ])
    } catch (err) {
      ok = false
      log.warn('craft', 'no responde: sigo sin Craft', { error: (err as Error).message })
    } finally {
      clearTimeout(timer)
    }
    if (ok === !this.craftCaido) return // sin cambios
    this.craftCaido = !ok
    this.chatAgent = undefined // reconstruir con o sin Craft
    office.setSystem('craft', ok ? 'on' : 'off', ok ? 'Tareas y notas' : 'Sin conexión con Craft')
    this.avisosConexion.push(
      ok ? '✅ Craft volvió a responder.' : '⚠️ Craft no responde (¿sin internet?): te respondo sin tus tareas ni notas de Craft.',
    )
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
      // Ruteo por tarea (híbrido): lo pesado a la nube, lo ligero en local. /nube y /local lo fuerzan.
      const decision = routeRequest(text)
      const enNube = Boolean(this.deps.useCloud) && decision.ruta === 'nube'
      if (this.deps.useCloud) office.publish({ t: 'ruta', ruta: enNube ? 'nube' : 'local', motivo: decision.motivo })
      const ejecutar = () =>
        this.run(
          async (a) => {
            const r = await a.invoke(this.stamp(decision.texto))
            return { text: r.toString().trim(), tools: (r.invocationState.toolsUsadas as string[] | undefined) ?? [] }
          },
          enNube ? 'nube' : undefined,
        )
      let rescate = ''
      let resultado: Awaited<ReturnType<typeof ejecutar>>
      const presupuesto = this.deps.config.LOCAL_BUDGET_MS
      if (enNube) {
        resultado = await this.deps.useCloud!(ejecutar)
      } else if (this.deps.useCloud && presupuesto > 0) {
        // Híbrido: tu Mac tiene un tiempo máximo. Si se pasa y no cambió nada, se termina en la nube.
        try {
          resultado = await this.run(
            async (a) => {
              const r = await a.invoke(this.stamp(decision.texto))
              return { text: r.toString().trim(), tools: (r.invocationState.toolsUsadas as string[] | undefined) ?? [] }
            },
            undefined,
            presupuesto,
          )
        } catch (err) {
          const sinCambios = this.escrituras === 0 && this.cambiosAgenda.length === 0 && this.memory.cambios.length === 0
          if (!(err instanceof Colgado) || !sinCambios) throw err
          const minutos = Math.round(presupuesto / 60_000)
          office.publish({ t: 'cerebro', cerebro: 'nube', motivo: `tu Mac tardaba más de ${minutos} min` })
          log.warn('agente', 'local demasiado lento: reintento en la nube')
          rescate = `☁️ Tu Mac tardaba más de ${minutos} min, así que lo terminé en la nube.`
          resultado = await this.deps.useCloud(() => this.run(
            async (a) => {
              const r = await a.invoke(this.stamp(decision.texto))
              return { text: r.toString().trim(), tools: (r.invocationState.toolsUsadas as string[] | undefined) ?? [] }
            },
            'nube',
          ))
        }
      } else {
        resultado = await ejecutar()
      }
      const { value, memoria } = resultado

      // ¿Afirma un cambio que no ocurrió? Cambios reales = agenda (📅/🗑️), memoria (🧠) o escritura en Craft.
      const huboCambios = this.cambiosAgenda.length > 0 || this.memory.cambios.length > 0 || value.tools.includes('craft_write')
      const mintio = !huboCambios && claimsAction(value.text)
      if (mintio) office.publish({ t: 'guardia', texto: 'Dijo que hizo un cambio que no ocurrió: te aviso' })
      const avisos = [
        enNube ? `☁️ Usé la nube: ${decision.motivo}. (Escribe /local delante para hacerlo en tu Mac.)` : '',
        rescate,
        mintio ? HONESTY_WARNING : '',
      ].filter(Boolean)
      return Assistant.withMemory([value.text, ...avisos].join('\n\n'), memoria)
    })
  }

  /** Eventos de hoy y mañana (todos los calendarios), leídos por el código. */
  private async agendaDatos() {
    const cal = this.deps.calendar
    if (!cal) return []
    const tz = this.deps.config.USER_TIMEZONE
    const hoy = this.today()
    const desde = localToInstant(hoy, tz)
    const hasta = localToInstant(addDays(hoy, 2), tz)
    const calendarios = await cal.api.listCalendars()
    const porCal = await Promise.all(
      calendarios.map(async (c) => (await cal.api.listEvents(c.id, desde, hasta)).map((e) => ({ ...e, calendario: c.nombre }))),
    )
    return porCal
      .flat()
      .sort((a, b) => a.inicio.getTime() - b.inicio.getTime())
      .map((e) => ({
        titulo: e.titulo,
        calendario: e.calendario,
        ocio: isLeisure(e.calendario, this.deps.config.LEISURE_CALENDARS),
        todoElDia: e.todoElDia,
        dia: e.todoElDia ? e.inicio.toISOString().slice(0, 10) : instantToLocal(e.inicio, tz).slice(0, 10),
        inicio: instantToLocal(e.inicio, tz),
        fin: instantToLocal(e.fin, tz),
      }))
  }

  /**
   * Brief del día, rápido y fiable:
   * - El CÓDIGO lee agenda y tareas y se las da al modelo: 1 llamada en vez de 4-6.
   * - La agenda que ves la arma el código con los eventos reales (el modelo no puede inventarla).
   * - Formato: estructurado (nube) o JSON en texto (local); si falla, se rescata o se muestra tal cual.
   * - Los bloques sugeridos se filtran en código (pasados, solapados, en choque con la agenda).
   */
  brief(): Promise<{ brief: Brief | null; text: string; toolsUsadas: string[] }> {
    return this.serial(async () => {
      const today = this.today()
      const ahora = instantToLocal(this.deps.now?.() ?? new Date(), this.deps.config.USER_TIMEZONE)
      const eventos = await this.agendaDatos().catch(() => [])
      const tareas = this.deps.readTasks ? await this.deps.readTasks().catch(() => '(no pude leer las tareas)') : null
      const precargado = Boolean(this.deps.calendar) && tareas !== null
      const json = this.deps.briefFormat === 'json'

      const pedido = precargado
        ? briefWithDataAsk({ today, agenda: formatAgenda(eventos), tareas: tareas!.slice(0, 12_000), json })
        : json
          ? `${briefAsk(today, addDays(today, 1))}\n\n${briefJsonAsk}`
          : briefAsk(today, addDays(today, 1))

      const ejecutar = () =>
        this.run(async (a) => {
          let brief: Brief | null = null
          let texto = ''
          let toolsUsadas: string[] = []
          const leerJson = async (prompt: string) => {
            const result = await a.invoke(this.stamp(prompt))
            texto = result.toString().trim()
            const parsed = Brief.safeParse(extractJson(texto))
            if (parsed.success) brief = parsed.data
            toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
          }
          if (json) {
            await leerJson(precargado ? `${pedido}\n\n${briefJsonAsk}` : pedido)
          } else {
            try {
              const result = await a.invoke(this.stamp(pedido), { structuredOutputSchema: Brief })
              brief = Brief.parse(result.structuredOutput)
              toolsUsadas = (result.invocationState.toolsUsadas as string[] | undefined) ?? []
            } catch (err) {
              if (!(err instanceof StructuredOutputError)) throw err
              await leerJson(briefJsonAsk)
            }
          }
          return { brief: brief as Brief | null, texto, toolsUsadas }
        }, this.deps.routeBrief ? 'nube' : undefined)

      const { value, memoria } = await (this.deps.routeBrief ? this.deps.routeBrief(ejecutar) : ejecutar())

      if (!value.brief) {
        const aviso = '📝 El modelo no entregó el formato del brief; te muestro su resumen tal cual.'
        return { brief: null, text: Assistant.withMemory(`${value.texto}\n\n${aviso}`, memoria), toolsUsadas: value.toolsUsadas }
      }

      // La agenda la pone el código, con los eventos reales de hoy.
      const deHoy = eventos.filter((e) => e.dia === today)
      const conAgenda: Brief = this.deps.calendar
        ? { ...value.brief, agenda: deHoy.slice(0, 10).map((e) => ({ hora: e.todoElDia ? 'todo el día' : `${e.inicio.slice(11)}–${e.fin.slice(11)}`, titulo: e.ocio ? `${e.titulo} (ocio)` : e.titulo })) }
        : value.brief

      const ocupado = deHoy.filter((e) => !e.todoElDia).map((e) => ({ inicio: e.inicio, fin: e.fin }))
      const { brief, descartados } = cleanSuggestions(conAgenda, { ahora, ocupado })
      if (descartados) office.publish({ t: 'guardia', texto: `Descarté ${descartados} bloque(s) imposibles del brief` })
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
