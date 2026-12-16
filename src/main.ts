// Proceso principal: bot de Telegram (long polling) + avisos programados.
import { aiStatus, describeAi } from './ai'
import { bootstrap } from './bootstrap'
import { createTelegramBot } from './channels/telegram'
import { config, requireVars } from './config'
import { log } from './lib/log'
import { startScheduler } from './scheduler'
import { createTranscriber } from './channels/voice'
import { startOfficeServer } from './office/server'

const { TELEGRAM_BOT_TOKEN } = requireVars(config, ['TELEGRAM_BOT_TOKEN'], 'el bot de Telegram')
const setupMode = config.TELEGRAM_ALLOWED_CHAT_ID === undefined

// En modo configuración el bot solo dice tu chat id: no hace falta modelo, Google ni Craft.
const runtime = setupMode ? null : await bootstrap(config)

const { bot, send } = createTelegramBot({
  token: TELEGRAM_BOT_TOKEN,
  allowedChatId: config.TELEGRAM_ALLOWED_CHAT_ID,
  assistant: runtime?.assistant ?? null,
  transcribe: runtime ? createTranscriber(config, runtime.notices) : null,
  status: () => aiStatus(config),
})

const jobs = runtime ? startScheduler(config, runtime.assistant, send) : []

// Oficina en vivo, solo en tu Mac (127.0.0.1)
const oficina =
  runtime && config.OFFICE_PORT
    ? startOfficeServer({
        port: config.OFFICE_PORT,
        info: {
          modo: describeAi(runtime.plan),
          local: runtime.plan.local?.modelId,
          nube: runtime.plan.cloud?.modelId,
        },
      })
    : null

async function shutdown(signal: string) {
  log.info('main', `apagando (${signal})`)
  for (const j of jobs) await j.stop()
  await bot.stop()
  oficina?.close()
  await runtime?.craft?.disconnect().catch(() => {})
  process.exit(0)
}
process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

await bot.start({
  onStart: (me) =>
    log.info('telegram', setupMode ? `@${me.username} en modo configuración: envíale /start` : `bot @${me.username} escuchando`),
})
