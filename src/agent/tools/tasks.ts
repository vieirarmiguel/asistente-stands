// ver_tareas: tus tareas de Craft (activas y próximas) en UNA llamada y en texto compacto.
// Sin esto, el modelo local exploraba Craft con 5+ consultas y se ahogaba con los resultados.
import { tool } from '@strands-agents/sdk'
import { z } from 'zod'

export const MAX_TASKS_CHARS = 6_000

export function createTasksTool(readTasks: () => Promise<string>) {
  return tool({
    name: 'ver_tareas',
    description:
      'Lista las tareas del usuario en Craft (activas y próximas) en una sola llamada. Úsala SIEMPRE que necesites ' +
      'ver, revisar o priorizar tareas. No hace falta llamarla más de una vez por mensaje.',
    inputSchema: z.object({}),
    callback: async () => {
      const texto = (await readTasks()).trim()
      if (!texto) return 'No hay tareas activas ni próximas.'
      return texto.length > MAX_TASKS_CHARS
        ? `${texto.slice(0, MAX_TASKS_CHARS)}\n[… hay más tareas; estas son las primeras]`
        : texto
    },
  })
}
