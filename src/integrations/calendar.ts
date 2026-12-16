// Acceso a Google Calendar detrás de una interfaz pequeña.
// GoogleCalendarApi habla con la API real; InMemoryCalendarApi se usa en tests y en modo demo.
//
// Mínimo privilegio (scopes):
//   calendar.calendarlist.readonly  → ver qué calendarios tienes
//   calendar.events.readonly        → leer eventos (incluidos Madrid y F1)
//   calendar.app.created            → crear SU calendario "Asistente" y escribir SOLO en él
// Aunque el modelo se equivoque o lo manipulen, Google no le deja tocar ningún otro calendario.
import type { OAuth2Client } from 'google-auth-library'

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.app.created',
]

export interface Calendario {
  id: string
  nombre: string
}

export interface Evento {
  id: string
  calendarId: string
  titulo: string
  /** Instante de inicio y fin. En eventos de todo el día: medianoche UTC de esas fechas. */
  inicio: Date
  fin: Date
  todoElDia: boolean
}

export interface NuevoEvento {
  titulo: string
  inicio: Date
  fin: Date
  timeZone: string
  /** Reglas RFC 5545 ya construidas por código, nunca texto libre del modelo. */
  recurrencia?: string[]
  descripcion?: string
}

export interface CalendarApi {
  listCalendars(): Promise<Calendario[]>
  listEvents(calendarId: string, desde: Date, hasta: Date): Promise<Evento[]>
  createCalendar(nombre: string, timeZone: string): Promise<string>
  insertEvent(calendarId: string, evento: NuevoEvento): Promise<{ id: string }>
  deleteEvent(calendarId: string, eventId: string): Promise<void>
}

// --- Implementación real ------------------------------------------------------------------

const BASE = 'https://www.googleapis.com/calendar/v3'

interface GoogleDate {
  date?: string
  dateTime?: string
}

const toDate = (d: GoogleDate) => new Date(d.dateTime ?? `${d.date}T00:00:00Z`)

export class GoogleCalendarApi implements CalendarApi {
  constructor(private readonly client: OAuth2Client) {}

  private async call<T>(method: string, path: string, opts: { params?: Record<string, string>; data?: unknown } = {}) {
    const res = await this.client.request<T>({ method: method as 'GET', url: `${BASE}${path}`, timeout: 30_000, ...opts })
    return res.data
  }

  async listCalendars() {
    const data = await this.call<{ items?: Array<{ id: string; summary?: string; summaryOverride?: string }> }>(
      'GET',
      '/users/me/calendarList',
    )
    return (data.items ?? []).map((c) => ({ id: c.id, nombre: c.summaryOverride ?? c.summary ?? c.id }))
  }

  async listEvents(calendarId: string, desde: Date, hasta: Date) {
    const data = await this.call<{
      items?: Array<{ id: string; summary?: string; status?: string; start: GoogleDate; end: GoogleDate }>
    }>('GET', `/calendars/${encodeURIComponent(calendarId)}/events`, {
      params: {
        timeMin: desde.toISOString(),
        timeMax: hasta.toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
      },
    })
    return (data.items ?? [])
      .filter((e) => e.status !== 'cancelled')
      .map((e) => ({
        id: e.id,
        calendarId,
        titulo: e.summary ?? '(sin título)',
        inicio: toDate(e.start),
        fin: toDate(e.end),
        todoElDia: Boolean(e.start.date),
      }))
  }

  async createCalendar(nombre: string, timeZone: string) {
    const data = await this.call<{ id: string }>('POST', '/calendars', { data: { summary: nombre, timeZone } })
    return data.id
  }

  async insertEvent(calendarId: string, e: NuevoEvento) {
    // Google acepta dateTime con offset; la timeZone fija cómo se repiten los eventos recurrentes.
    const data = await this.call<{ id: string }>('POST', `/calendars/${encodeURIComponent(calendarId)}/events`, {
      data: {
        summary: e.titulo,
        description: e.descripcion,
        start: { dateTime: e.inicio.toISOString(), timeZone: e.timeZone },
        end: { dateTime: e.fin.toISOString(), timeZone: e.timeZone },
        recurrence: e.recurrencia,
      },
    })
    return { id: data.id }
  }

  async deleteEvent(calendarId: string, eventId: string) {
    await this.call('DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`)
  }
}

// --- Implementación en memoria (tests y demo) ---------------------------------------------

export class InMemoryCalendarApi implements CalendarApi {
  calendars: Calendario[] = [{ id: 'primary', nombre: 'Personal' }]
  events: Evento[] = []
  /** Calendarios creados por la app: los únicos donde se permite escribir, como con el scope real. */
  private appCreated = new Set<string>()
  private seq = 1

  async listCalendars() {
    return [...this.calendars]
  }

  async listEvents(calendarId: string, desde: Date, hasta: Date) {
    return this.events
      .filter((e) => e.calendarId === calendarId && e.inicio < hasta && e.fin > desde)
      .sort((a, b) => a.inicio.getTime() - b.inicio.getTime())
  }

  async createCalendar(nombre: string) {
    const id = `cal-${this.seq++}`
    this.calendars.push({ id, nombre })
    this.appCreated.add(id)
    return id
  }

  private assertWritable(calendarId: string) {
    if (!this.appCreated.has(calendarId)) throw new Error('403: la app solo puede escribir en calendarios que creó')
  }

  async insertEvent(calendarId: string, e: NuevoEvento) {
    this.assertWritable(calendarId)
    const id = `ev-${this.seq++}`
    this.events.push({ id, calendarId, titulo: e.titulo, inicio: e.inicio, fin: e.fin, todoElDia: false })
    return { id }
  }

  async deleteEvent(calendarId: string, eventId: string) {
    this.assertWritable(calendarId)
    this.events = this.events.filter((e) => !(e.calendarId === calendarId && e.id === eventId))
  }

  /** Helper de tests: añade un evento a cualquier calendario (como si viniera de Google). */
  seed(e: Omit<Evento, 'id' | 'todoElDia'> & { todoElDia?: boolean }) {
    const ev = { id: `ev-${this.seq++}`, todoElDia: false, ...e }
    this.events.push(ev)
    return ev
  }
}
