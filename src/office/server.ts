// Servidor de la oficina: SOLO en 127.0.0.1 (tu Mac). No se expone a la red ni a internet.
//   GET  /         → la página de la oficina (lleva un token nuevo en cada arranque)
//   GET  /events   → eventos en vivo (Server-Sent Events)
//   POST /mensaje  → escribirle al asistente desde la oficina (si está activado)
//
// Defensas para que otra web abierta en tu navegador no pueda usar al asistente:
//   - Host exacto 127.0.0.1/localhost:puerto en TODO (frena el DNS rebinding, que podría leer tu chat).
//   - POST solo con Origin de la propia oficina, JSON y el token secreto (otras webs no pueden leerlo).
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'

import { log } from '../lib/log'

import { office, type StampedEvent } from './bus'

const PAGE = fileURLToPath(new URL('./office.html', import.meta.url))
export const MAX_MESSAGE = 4000
const MAX_BODY = 16 * 1024
const MAX_PENDING = 3

export interface OfficeServerOptions {
  port: number
  info: { modo: string; local?: string; nube?: string; demo?: boolean; espejo?: boolean }
  /** Si existe, la oficina muestra una caja para escribirle al asistente. */
  onMessage?: (texto: string) => Promise<void>
}

function sameToken(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('demasiado grande'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function startOfficeServer(opts: OfficeServerOptions) {
  const token = randomBytes(24).toString('base64url')
  let pending = 0

  const fail = (res: ServerResponse, status: number, error: string) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error }))
  }

  const server = createServer(async (req, res) => {
    const port = (server.address() as AddressInfo).port
    const hostsOk = [`127.0.0.1:${port}`, `localhost:${port}`]
    if (!hostsOk.includes(req.headers.host ?? '')) return fail(res, 421, 'host no permitido')

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)

    if (req.method === 'GET' && url.pathname === '/') {
      // Se relee en cada visita: puedes editar el HTML sin reiniciar el bot
      const html = readFileSync(PAGE, 'utf8').replace('__OFICINA_TOKEN__', opts.onMessage ? token : '')
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      })
      res.end(html)
      return
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      const send = (name: string, data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
      send('hola', { ...opts.info, historial: office.recent(), sistema: office.system(), escribir: Boolean(opts.onMessage) })
      const onEvent = (e: StampedEvent) => send('evento', e)
      office.on('event', onEvent)
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
      req.on('close', () => {
        clearInterval(ping)
        office.off('event', onEvent)
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/mensaje') {
      if (!opts.onMessage) return fail(res, 404, 'escribir desde la oficina está apagado')
      const originsOk = hostsOk.map((h) => `http://${h}`)
      if (!originsOk.includes(req.headers.origin ?? '')) return fail(res, 403, 'origen no permitido')
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return fail(res, 415, 'solo JSON')
      if (!sameToken(String(req.headers['x-oficina-token'] ?? ''), token)) return fail(res, 403, 'token no válido')

      let texto: string
      try {
        const body = JSON.parse(await readBody(req)) as { texto?: unknown }
        texto = typeof body.texto === 'string' ? body.texto.trim() : ''
      } catch {
        return fail(res, 400, 'mensaje no válido')
      }
      if (!texto) return fail(res, 400, 'mensaje vacío')
      if (texto.length > MAX_MESSAGE) return fail(res, 413, `máximo ${MAX_MESSAGE} caracteres`)
      if (pending >= MAX_PENDING) return fail(res, 429, 'espera a que termine con lo anterior')

      pending++
      res.writeHead(202, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      // La respuesta llega por /events, igual que la de Telegram
      opts
        .onMessage(texto)
        .catch((err) => office.publish({ t: 'error', texto: (err as Error).message }))
        .finally(() => pending--)
      return
    }

    fail(res, 404, 'no existe')
  })

  server.listen(opts.port, '127.0.0.1', () => {
    log.info('oficina', `abre http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  })
  server.on('error', (err) => log.error('oficina', 'no pude abrir la oficina', { error: err.message }))
  return server
}
