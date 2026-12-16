// Proceso principal: bot de Telegram (long polling) + avisos programados.
import { aiStatus, describeAi, resolveAi } from './ai'
import { bootstrap } from './bootstrap'
import { connectTelegram, createTelegramBot, serial } from './channels/telegram'
import { config, requireVars } from './config'
import { log } from './lib/log'
import { startScheduler } from './scheduler'
import { createTranscriber } from './channels/voice'
import { office } from './office/bus'
import { createOfficeChat } from './office/chat'
import { startOfficeServer } from './office/server'
import { watchSystem } from './office/sistema'

const { TELEGRAM_BOT_TOKEN } = requireVars(config, ['TELEGRAM_BOT_TOKEN'], 'el bot de Telegram')
const setupMode = config.TELEGRAM_ALLOWED_CHAT_ID === undefined

// Un solo mensaje a la vez sobre la conversación, venga de Telegram o de la oficina.
const queue = serial()
let atenderOficina: ((texto: string) => Promise<void>) | null = null

// Oficina en vivo, solo en tu Mac (127.0.0.1). Arranca la PRIMERA para ver cómo se enciende todo.
const plan = setupMode ? null : resolveAi(config)
const oficina =
  plan && config.OFFICE_PORT
    ? startOfficeServer({
        port: config.OFFICE_PORT,
        info: { modo: describeAi(plan), local: plan.local?.modelId, nube: plan.cloud?.modelId, demo: config.DEMO, espejo: config.OFFICE_CHAT && config.OFFICE_MIRROR },
        onMessage: config.OFFICE_CHAT
          ? async (texto) => {
              if (!atenderOficina) throw new Error('El asistente aún está arrancando: espera a que la oficina esté lista')
              await atenderOficina(texto)
            }
          : undefined,
      })
    : null
const vigia = oficina && plan ? watchSystem(config, plan) : null
if (oficina) for (const p of ['telegram', 'agenda', 'craft', 'memoria'] as const) office.setSystem(p, 'off', 'Conectando…')

// En modo configuración el bot solo dice tu chat id: no hace falta modelo, Google ni Craft.
const runtime = setupMode ? null : await bootstrap(config)
if (runtime) {
  const { agenda, craft, demo } = runtime.piezas
  office.setSystem('agenda', agenda ? 'on' : 'off', demo ? 'Datos de demo' : agenda ? 'Google Calendar' : 'Falta pnpm auth:google')
  office.setSystem('craft', craft ? 'on' : 'off', demo ? 'Datos de demo' : craft ? 'Tareas y notas' : 'Falta pnpm auth:craft')
  office.setSystem('memoria', 'on', demo ? 'Memoria de demo, se borra al salir' : 'Cifrada en tu Mac')
}

const { bot, send, mirror } = createTelegramBot({
  token: TELEGRAM_BOT_TOKEN,
  allowedChatId: config.TELEGRAM_ALLOWED_CHAT_ID,
  assistant: runtime?.assistant ?? null,
  transcribe: runtime ? createTranscriber(config, runtime.notices) : null,
  status: () => aiStatus(config),
  queue,
})

if (runtime && oficina && config.OFFICE_CHAT) {
  atenderOficina = createOfficeChat({
    assistant: runtime.assistant,
    queue,
    mirror: config.OFFICE_MIRROR ? mirror : undefined,
  })
}

const jobs = runtime ? startScheduler(config, runtime.assistant, send) : []

async function shutdown(signal: string) {
  log.info('main', `apagando (${signal})`)
  for (const j of jobs) await j.stop()
  await bot.stop()
  vigia?.stop()
  oficina?.close()
  await runtime?.craft?.disconnect().catch(() => {})
  process.exit(0)
}
process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

await connectTelegram(bot, {
  onRetry: (s) => office.setSystem('telegram', 'off', `Sin conexión con Telegram. Reintento en ${s} s`),
})
await bot.start({
  onStart: (me) => {
    log.info('telegram', setupMode ? `@${me.username} en modo configuración: envíale /start` : `bot @${me.username} escuchando`)
    office.setSystem('telegram', 'on', `@${me.username}`)
  },
})
