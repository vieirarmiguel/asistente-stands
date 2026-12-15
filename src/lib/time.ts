// Fechas en la zona horaria del usuario sin dependencias externas.
// El modelo trabaja con hora local "YYYY-MM-DDTHH:mm"; Google devuelve instantes con offset.

export const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
export const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/

function partsIn(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const get = (type: string) => Number(fmt.formatToParts(date).find((p) => p.type === type)?.value)
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') }
}

/** Minutos que la zona va por delante de UTC en ese instante (Caracas: -240). */
export function offsetMinutes(date: Date, timeZone: string): number {
  const p = partsIn(date, timeZone)
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - date.getTime()) / 60_000
}

/** "2026-12-15T07:00" en la zona del usuario → instante real. */
export function localToInstant(local: string, timeZone: string): Date {
  const [date, time = '00:00'] = local.split('T')
  const [y, m, d] = date!.split('-').map(Number)
  const [h, min] = time.split(':').map(Number)
  const guess = Date.UTC(y!, m! - 1, d!, h!, min!)
  return new Date(guess - offsetMinutes(new Date(guess), timeZone) * 60_000)
}

/** Instante → "2026-12-15T07:00" en la zona del usuario. */
export function instantToLocal(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`
}

export const todayLocal = (timeZone: string, now = new Date()) => instantToLocal(now, timeZone).slice(0, 10)

export function addDays(localDate: string, days: number): string {
  const d = new Date(`${localDate}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) => aStart < bEnd && bStart < aEnd
