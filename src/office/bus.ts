// Bus de eventos de la "oficina": cada cosa real que hace el asistente (mensaje, ruta, herramienta, cambio)
// se publica aquí y la página de la oficina la anima. Sin oyentes, emitir no cuesta nada (tests, CLI).
import { EventEmitter } from 'node:events'

export type Cerebro = 'local' | 'nube'

/** Piezas de la oficina que se encienden al arrancar. 'na' = no se usa con esta configuración. */
export type Pieza = 'local' | 'nube' | 'voz' | 'telegram' | 'agenda' | 'craft' | 'memoria'
export type EstadoPieza = { estado: 'on' | 'off' | 'na'; detalle?: string }

export type OfficeEvent =
  | { t: 'in'; canal: 'telegram' | 'voz' | 'cron' | 'oficina'; texto: string }
  | { t: 'transcrito'; texto: string }
  | { t: 'ruta'; ruta: Cerebro; motivo: string }
  | { t: 'piensa'; cerebro: Cerebro }
  | { t: 'cerebro'; cerebro: Cerebro; motivo: string }
  | { t: 'tool'; nombre: string; fase: 'inicio' | 'fin'; ok?: boolean }
  | { t: 'cambio'; texto: string }
  | { t: 'guardia'; texto: string }
  | { t: 'listo'; segundos: number }
  | { t: 'out'; texto: string }
  | { t: 'error'; texto: string }
  | ({ t: 'sistema'; pieza: Pieza } & EstadoPieza)

export type StampedEvent = OfficeEvent & { ts: number }

const HISTORY = 60

class OfficeBus extends EventEmitter {
  private history: StampedEvent[] = []
  private piezas: Partial<Record<Pieza, EstadoPieza>> = {}

  /** Cambia el estado de una pieza; solo publica si cambió (el vigía pregunta cada pocos segundos). */
  setSystem(pieza: Pieza, estado: EstadoPieza['estado'], detalle?: string) {
    const prev = this.piezas[pieza]
    if (prev?.estado === estado && prev?.detalle === detalle) return
    this.piezas[pieza] = { estado, detalle }
    this.emit('event', { t: 'sistema', pieza, estado, detalle, ts: Date.now() } as StampedEvent)
  }

  system(): Partial<Record<Pieza, EstadoPieza>> {
    return { ...this.piezas }
  }

  publish(event: OfficeEvent) {
    const stamped = { ...event, ts: Date.now() } as StampedEvent
    this.history.push(stamped)
    if (this.history.length > HISTORY) this.history.shift()
    this.emit('event', stamped)
  }

  /** Últimos eventos, para que la página recupere el chat si se recarga. */
  recent(): StampedEvent[] {
    return [...this.history]
  }
}

export const office = new OfficeBus()
office.setMaxListeners(20)
