// Proceso principal: bot de Telegram (long polling) + avisos programados.
import { bootstrap } from './bootstrap'
import { createTelegramBot } from './channels/telegram'
import { config, requireVars } from './config'
import { log } from './lib/log'
import { startScheduler } from './scheduler'

const { TELEGRAM_BOT_TOKEN } = requireVars(config, ['TELEGRAM_BOT_TOKEN'], 'el bot de Telegram')
const { assistant, craft } = await bootstrap(config)

const { bot, send } = createTelegramBot({
  token: TELEGRAM_BOT_TOKEN,
  allowedChatId: config.TELEGRAM_ALLOWED_CHAT_ID,
  assistant,
})

const jobs = config.TELEGRAM_ALLOWED_CHAT_ID !== undefined ? startScheduler(config, assistant, send) : []

async function shutdown(signal: string) {
  log.info('main', `apagando (${signal})`)
  for (const j of jobs) await j.stop()
  await bot.stop()
  await craft?.disconnect().catch(() => {})
  process.exit(0)
}
process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

await bot.start({ onStart: (me) => log.info('telegram', `bot @${me.username} escuchando`) })
