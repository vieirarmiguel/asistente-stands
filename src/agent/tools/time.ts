// Los modelos calculan mal las horas ("en 10 minutos", "el jueves"). Esta tool lo hace el código.
import { tool } from '@strands-agents/sdk'
import { z } from 'zod'

import { addDays, instantToLocal, LOCAL_DATETIME, localToInstant } from '../../lib/time'

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const
const ABREV = { do: 0, lu: 1, ma: 2, mi: 3, ju: 4, vi: 5, sa: 6 } as const

export const weekdayOf = (localDate: string) => DIAS[new Date(`${localDate}T12:00:00Z`).getUTCDay()]!

/** "martes 2026-12-15 10:11" en la zona del usuario. */
export function nowLabel(timeZone: string, now = new Date()) {
  const local = instantToLocal(now, timeZone)
  return `${weekdayOf(local.slice(0, 10))} ${local.replace('T', ' ')}`
}

export function createTimeTool(ctx: { timeZone: string; now?: () => Date }) {
  return tool({
    name: 'calcular_hora',
    description:
      'Calcula fechas y horas exactas. Úsala SIEMPRE que el usuario hable en relativo ("en 10 minutos", ' +
      '"en 2 horas", "mañana a las 9", "el jueves") en lugar de calcular tú. Devuelve hora local YYYY-MM-DDTHH:mm.',
    inputSchema: z.object({
      desde: z.string().regex(LOCAL_DATETIME).optional().describe('Punto de partida. Si falta: ahora'),
      sumarMinutos: z.number().int().min(-10_000).max(100_000).optional(),
      sumarHoras: z.number().int().min(-1_000).max(10_000).optional(),
      sumarDias: z.number().int().min(-365).max(365).optional(),
      proximoDia: z.enum(['lu', 'ma', 'mi', 'ju', 'vi', 'sa', 'do']).optional().describe('Próximo día de la semana (nunca hoy)'),
      aLas: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('Fija la hora HH:mm del resultado'),
    }),
    callback: ({ desde, sumarMinutos = 0, sumarHoras = 0, sumarDias = 0, proximoDia, aLas }) => {
      const ahora = ctx.now?.() ?? new Date()
      let local = desde ?? instantToLocal(ahora, ctx.timeZone)

      if (proximoDia) {
        const hoy = new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay()
        const delta = ((ABREV[proximoDia] - hoy + 7) % 7) || 7
        local = `${addDays(local.slice(0, 10), delta)}T${local.slice(11)}`
      }
      if (sumarDias) local = `${addDays(local.slice(0, 10), sumarDias)}T${local.slice(11)}`
      if (sumarMinutos || sumarHoras) {
        const t = localToInstant(local, ctx.timeZone).getTime() + (sumarHoras * 60 + sumarMinutos) * 60_000
        local = instantToLocal(new Date(t), ctx.timeZone)
      }
      if (aLas) local = `${local.slice(0, 10)}T${aLas}`

      return { resultado: local, diaSemana: weekdayOf(local.slice(0, 10)), ahora: instantToLocal(ahora, ctx.timeZone) }
    },
  })
}
