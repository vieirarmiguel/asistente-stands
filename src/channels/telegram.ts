// Canal Telegram con long polling: el servidor no expone ningún puerto ni URL pública.
// Solo responde al chat autorizado; cualquier otro mensaje se ignora en silencio.
import { Bot, type Context } from 'grammy'

import type { Assistant } from '../agent/assistant'
import { log } from '../lib/log'
import { toPlainText } from '../lib/plain-text'
import { office } from '../office/bus'

import { handleVoice, type Transcriber } from './voice'

export const TELEGRAM_LIMIT = 4000
/** Si una respuesta tarda más que esto, se avisa al usuario de que sigue trabajando. */
export const SLOW_NOTICE_MS = 25_000

export const isAllowedChat = (chatId: number | undefined, allowed: number | undefined) =>
  allowed !== undefined && chatId === allowed

export function splitMessage(text: string, limit = TELEGRAM_LIMIT): string[] {
  if (text.length <= limit) return [text]
  const parts: string[] = []
  let rest = text
  while (rest.length > limit) {
    const cut = rest.lastIndexOf('\n', limit) > limit / 2 ? rest.lastIndexOf('\n', limit) : limit
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n/, '')
  }
  if (rest) parts.push(rest)
  return parts
}

/** Una petición al agente a la vez: evita invocaciones concurrentes sobre el mismo historial. */
export type Serial = <T>(job: () => Promise<T>) => Promise<T>
export function serial(): Serial {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => {})
    return run
  }
}

export function createTelegramBot(opts: {
  token: string
  allowedChatId: number | undefined
  assistant: Assistant | null
  transcribe?: Transcriber | null
  /** Texto de /modo: qué IA se está usando y si lo local responde. */
  status?: () => Promise<string>
  /** Cola compartida con la oficina: un solo mensaje a la vez sobre la misma conversación. */
  queue?: Serial
}) {
  const bot = new Bot(opts.token)
  const queue = opts.queue ?? serial()

  // Modo configuración: sin chat autorizado, el bot solo dice tu chat id y no toca el agente.
  if (opts.allowedChatId === undefined || !opts.assistant) {
    bot.command('start', (ctx) =>
      ctx.reply(`Tu chat id es ${ctx.chat.id}. Ponlo en TELEGRAM_ALLOWED_CHAT_ID y reinicia el asistente.`),
    )
    log.warn('telegram', 'modo configuración: TELEGRAM_ALLOWED_CHAT_ID vacío')
    return { bot, send: async () => {}, mirror: async () => {} }
  }
  const assistant = opts.assistant

  // Allowlist antes de cualquier otro handler.
  bot.use(async (ctx, next) => {
    if (!isAllowedChat(ctx.chat?.id, opts.allowedChatId)) {
      log.warn('telegram', 'mensaje ignorado de chat no autorizado')
      return
    }
    await next()
  })

  const reply = async (ctx: Context, job: () => Promise<string>) => {
    // Telegram muestra "escribiendo…" solo 5 s: lo renovamos mientras trabaja, y si tarda avisamos.
    const typing = () => ctx.replyWithChatAction('typing').catch(() => {})
    void typing()
    const keepTyping = setInterval(typing, 4_000)
    const slowNotice = setTimeout(() => void ctx.reply('⏳ Sigo en ello, el modelo local está pensando…').catch(() => {}), SLOW_NOTICE_MS)
    try {
      const text = toPlainText(await queue(job)) || '(sin respuesta)'
      office.publish({ t: 'out', texto: text })
      for (const part of splitMessage(text)) await ctx.reply(part)
    } catch (err) {
      log.error('telegram', 'fallo del asistente', { error: (err as Error).message })
      await ctx.reply(`No pude completar eso: ${(err as Error).message}`)
    } finally {
      clearInterval(keepTyping)
      clearTimeout(slowNotice)
    }
  }

  bot.command('start', (ctx) =>
    ctx.reply('Listo. Comandos: /hoy, /cierre, /semana, /memoria, /olvidar <id>, /modo, /reset. Escribe /nube o /local delante de un pedido para elegir dónde lo hago. O escríbeme o mándame una nota de voz.'),
  )
  bot.command('modo', async (ctx) => ctx.reply(opts.status ? await opts.status() : 'Sin información de modo.'))
  bot.command('memoria', async (ctx) => {
    const recuerdos = assistant.listMemory()
    const text = recuerdos.length
      ? recuerdos.map((r) => `[${r.id}] (${r.tema}) ${r.texto}`).join('\n') + '\n\nPara borrar uno: /olvidar <id>'
      : 'Aún no he guardado nada. Cuéntame algo y lo recordaré.'
    for (const part of splitMessage(text)) await ctx.reply(part)
  })
  bot.command('olvidar', async (ctx) => {
    const id = ctx.match.trim()
    await ctx.reply(id && assistant.forget(id) ? `Olvidado (${id}).` : 'Uso: /olvidar <id> (los ids salen en /memoria)')
  })
  const entra = (texto: string) => office.publish({ t: 'in', canal: 'telegram', texto })
  bot.command('hoy', (ctx) => (entra('/hoy'), reply(ctx, async () => (await assistant.brief()).text)))
  bot.command('cierre', (ctx) => (entra('/cierre'), reply(ctx, () => assistant.evening())))
  bot.command('semana', (ctx) => (entra('/semana'), reply(ctx, () => assistant.weekly())))
  bot.command('reset', async (ctx) => {
    assistant.resetChat()
    await ctx.reply('Conversación reiniciada. La memoria se mantiene (/memoria).')
  })
  bot.on('message:text', (ctx) => (entra(ctx.message.text), reply(ctx, () => assistant.chat(ctx.message.text))))

  bot.on('message:voice', (ctx) => {
    const transcribe = opts.transcribe
    if (!transcribe) return ctx.reply('La voz no está disponible en este modo. Revisa /modo.')
    const voice = ctx.message.voice
    office.publish({ t: 'in', canal: 'voz', texto: `Nota de voz (${voice.duration} s)` })
    return reply(ctx, () =>
      handleVoice({
        duration: voice.duration,
        onTranscribed: (texto) => office.publish({ t: 'transcrito', texto }),
        download: async () => {
          const file = await ctx.getFile()
          // La URL lleva el token del bot: nunca se registra.
          const res = await fetch(`https://api.telegram.org/file/bot${opts.token}/${file.file_path}`)
          if (!res.ok) throw new Error('No pude descargar la nota de voz')
          return Buffer.from(await res.arrayBuffer())
        },
        transcribe,
        chat: (text) => assistant.chat(text),
      }),
    )
  })

  bot.catch((err) => log.error('telegram', 'error del bot', { error: err.message }))

  /** Envío proactivo (avisos programados): siempre al chat autorizado y a ningún otro. */
  const send = async (text: string) => {
    const plano = toPlainText(text)
    office.publish({ t: 'out', texto: plano })
    for (const part of splitMessage(plano)) await bot.api.sendMessage(opts.allowedChatId!, part)
  }

  /** Copia en Telegram de lo que pasa en la oficina (sin volver a publicarlo en la oficina). */
  const mirror = async (text: string) => {
    for (const part of splitMessage(toPlainText(text))) await bot.api.sendMessage(opts.allowedChatId!, part)
  }

  return { bot, send, mirror }
}

/**
 * Conecta con Telegram reintentando de forma visible. grammY reintenta solo, pero en silencio y con esperas
 * que crecen hasta 20 min: sin internet al arrancar, la recepción se quedaba "Conectando…" para siempre.
 */
export async function connectTelegram(
  bot: Bot,
  opts: { onRetry?: (enSegundos: number, error: string) => void; timeoutMs?: number; maxDelayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
) {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let delay = 3_000
  for (;;) {
    try {
      bot.botInfo = await bot.api.getMe(AbortSignal.timeout(opts.timeoutMs ?? 15_000) as Parameters<typeof bot.api.getMe>[0])
      return bot.botInfo
    } catch (err) {
      const msg = (err as Error).message
      log.warn('telegram', 'sin conexión con Telegram: reintento', { error: msg, segundos: delay / 1000 })
      opts.onRetry?.(Math.round(delay / 1000), msg)
      await sleep(delay)
      delay = Math.min(opts.maxDelayMs ?? 30_000, delay * 2)
    }
  }
}
