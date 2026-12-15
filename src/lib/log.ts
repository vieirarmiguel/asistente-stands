// Logs mínimos. Nunca registra contenido de mensajes, notas ni tokens: solo metadatos.
type Level = 'info' | 'warn' | 'error'

function write(level: Level, area: string, msg: string, meta?: Record<string, unknown>) {
  if (process.env.LOG_SILENT === '1') return
  const line = { t: new Date().toISOString(), level, area, msg, ...(meta && { meta }) }
  ;(level === 'error' ? console.error : console.log)(JSON.stringify(line))
}

export const log = {
  info: (area: string, msg: string, meta?: Record<string, unknown>) => write('info', area, msg, meta),
  warn: (area: string, msg: string, meta?: Record<string, unknown>) => write('warn', area, msg, meta),
  error: (area: string, msg: string, meta?: Record<string, unknown>) => write('error', area, msg, meta),
}
