// Agenda en texto para el modelo, y qué calendarios son de ocio (partidos, F1...).
// Marcar el ocio en los DATOS funciona mejor con modelos pequeños que una regla en el prompt.

/** ¿Es un calendario de ocio? Por nombre (LEISURE_CALENDARS, separado por comas, sin distinguir mayúsculas). */
export function isLeisure(calendario: string, lista: string): boolean {
  const nombre = calendario.toLowerCase()
  return lista
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((k) => nombre.includes(k))
}

export interface EventoAgenda {
  titulo: string
  calendario: string
  ocio: boolean
  todoElDia: boolean
  dia: string
  inicio: string
  fin: string
}

export function formatAgenda(eventos: EventoAgenda[]): string {
  if (!eventos.length) return '(sin eventos)'
  return eventos
    .map((e) => {
      const cuando = e.todoElDia ? `${e.dia} todo el día` : `${e.inicio.replace('T', ' ')}–${e.fin.slice(11)}`
      return `- ${cuando} · ${e.titulo} · ${e.calendario}${e.ocio ? ' [ocio]' : ''}`
    })
    .join('\n')
}
