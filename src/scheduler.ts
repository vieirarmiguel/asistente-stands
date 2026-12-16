// Avisos proactivos: brief por la mañana, cierre por la noche y plan semanal el domingo.
// "cron" = programador de tareas. Corre dentro del mismo proceso: no hay nada que instalar aparte.
import cron from 'node-cron'

import type { Assistant } from './agent/assistant'
import type { Config } from './config'
import { log } from './lib/log'
import { office } from './office/bus'

export function startScheduler(config: Config, assistant: Assistant, send: (text: string) => Promise<void>) {
  const job = (name: string, expr: string, run: () => Promise<string>) => {
    if (!cron.validate(expr)) throw new Error(`Expresión cron inválida para ${name}: ${expr}`)
    return cron.schedule(
      expr,
      async () => {
        try {
          office.publish({ t: 'in', canal: 'cron', texto: `Aviso programado: ${name}` })
          await send(await run())
          log.info('cron', `${name} enviado`)
        } catch (err) {
          log.error('cron', `${name} falló`, { error: (err as Error).message })
          await send(`No pude preparar el ${name}: ${(err as Error).message}`).catch(() => {})
        }
      },
      { timezone: config.USER_TIMEZONE, name },
    )
  }

  return [
    job('brief', config.CRON_MORNING, async () => (await assistant.brief()).text),
    job('cierre', config.CRON_EVENING, () => assistant.evening()),
    job('plan semanal', config.CRON_WEEKLY, () => assistant.weekly()),
  ]
}
