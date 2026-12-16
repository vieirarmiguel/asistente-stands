// Modo demo (DEMO=1): el asistente real con datos FICTICIOS. Para grabar el video de LinkedIn
// sin mostrar tu agenda, tus tareas ni tu perfil. Funciona con cualquier modelo (incluido el local).
import { tool, type Tool } from '@strands-agents/sdk'
import { z } from 'zod'

import { InMemoryCalendarApi } from './integrations/calendar'
import { addDays, localToInstant, todayLocal } from './lib/time'

export const DEMO_PROFILE = `# Quién soy
- Alex, Product Manager en una empresa de telecomunicaciones. Lidero una plataforma de streaming y alianzas de contenido.
- Quiero crecer como AI Product Manager y mejorar en presentaciones y liderazgo.

# Horario laboral
- Lunes a viernes de 8:00 a 17:00 (calendario del trabajo no conectado: trátalo como ocupado).

# Rutinas y restricciones
- Gimnasio de 19:00 a 20:00. Lectura de 20:30 a 21:00. Me acuesto a las 22:00.
- No planificar encima de los partidos de fútbol ni de la Fórmula 1 (están en mi calendario).

# Personas clave
- Laura: mi jefa, aprueba el roadmap.
- Carlos: proveedor de la plataforma de streaming.
- Ana: equipo de marketing, campañas de lanzamiento.`

const DEMO_TASKS = `# Tareas (Craft)
- [ ] Preparar presentación de resultados Q4 para el comité — vence el viernes — la revisa Laura
- [ ] Seguimiento a Carlos por el incumplimiento de SLA de la plataforma — sin respuesta desde el lunes
- [ ] Escribir el caso de estudio del lanzamiento para el portafolio
- [ ] Curso de Growth: terminar módulo 3
- [ ] Responder a Ana con el brief de la campaña de verano

# Proyecto: Asistente personal
- [ ] Grabar demo para LinkedIn`

export function createDemo(timeZone: string, now = new Date()) {
  const api = new InMemoryCalendarApi()
  api.calendars = [
    { id: 'personal', nombre: 'Personal' },
    { id: 'futbol', nombre: 'Fútbol' },
    { id: 'f1', nombre: 'Fórmula 1' },
  ]
  const hoy = todayLocal(timeZone, now)
  const ev = (calendarId: string, titulo: string, dia: string, de: string, a: string) =>
    api.seed({ calendarId, titulo, inicio: localToInstant(`${dia}T${de}`, timeZone), fin: localToInstant(`${dia}T${a}`, timeZone) })

  ev('futbol', 'Partido: Madrid vs Valencia', hoy, '15:00', '17:00')
  ev('personal', 'Cena de cumpleaños', addDays(hoy, 1), '19:30', '22:00')
  ev('personal', 'Fútbol con amigos', addDays(hoy, 2), '18:00', '19:30')
  ev('f1', 'GP de Abu Dabi', addDays(hoy, 4), '09:00', '11:00')

  let calendarioAsistente: Promise<string> | undefined
  const assistantCalendarId = () => (calendarioAsistente ??= api.createCalendar('Asistente'))

  // Misma interfaz que la tool real de Craft (mismo nombre), con tareas inventadas.
  const craftRead: Tool = tool({
    name: 'craft_read',
    description: 'Lee las tareas y notas del usuario en Craft.',
    inputSchema: z.object({}).passthrough(),
    callback: () => DEMO_TASKS,
  })

  return { api, assistantCalendarId, craftRead, readTasks: async () => DEMO_TASKS, profile: DEMO_PROFILE }
}
