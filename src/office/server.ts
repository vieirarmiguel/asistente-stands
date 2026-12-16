// Servidor de la oficina: SOLO en 127.0.0.1 (tu Mac). No se expone a la red ni a internet.
//   GET /        → la página de la oficina
//   GET /events  → eventos en vivo (Server-Sent Events)
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

import { log } from '../lib/log'

import { office, type StampedEvent } from './bus'

const PAGE = fileURLToPath(new URL('./office.html', import.meta.url))

export function startOfficeServer(opts: { port: number; info: { modo: string; local?: string; nube?: string; demo?: boolean } }) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(readFileSync(PAGE, 'utf8')) // se relee: puedes editar el HTML sin reiniciar el bot
      return
    }

    if (url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      const send = (name: string, data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
      send('hola', { ...opts.info, historial: office.recent(), sistema: office.system() })
      const onEvent = (e: StampedEvent) => send('evento', e)
      office.on('event', onEvent)
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
      req.on('close', () => {
        clearInterval(ping)
        office.off('event', onEvent)
      })
      return
    }

    res.writeHead(404).end()
  })

  server.listen(opts.port, '127.0.0.1', () => log.info('oficina', `abre http://127.0.0.1:${opts.port}`))
  server.on('error', (err) => log.error('oficina', 'no pude abrir la oficina', { error: err.message }))
  return server
}
