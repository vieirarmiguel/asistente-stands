// Escribir desde la oficina: solo la propia página puede, y hace lo mismo que Telegram.
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import { serial } from '../src/channels/telegram'
import { office, type StampedEvent } from '../src/office/bus'
import { createOfficeChat } from '../src/office/chat'
import { startOfficeServer } from '../src/office/server'

process.env.LOG_SILENT = '1'

/** Petición cruda: fetch no deja falsear Host ni Origin, y eso es justo lo que queremos probar. */
function raw(port: number, opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path ?? '/', headers: opts.headers }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    if (opts.body) req.write(opts.body)
    req.end()
  })
}

async function arrancar(onMessage?: (t: string) => Promise<void>) {
  const server = startOfficeServer({ port: 0, info: { modo: 'test' }, onMessage })
  await new Promise((r) => server.once('listening', r))
  const port = (server.address() as AddressInfo).port
  const page = await raw(port, { headers: { host: `127.0.0.1:${port}` } })
  const token = /name="oficina-token" content="([^"]*)"/.exec(page.body)?.[1] ?? ''
  const ok = {
    host: `127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    'content-type': 'application/json',
    'x-oficina-token': token,
  }
  return { server, port, token, ok }
}

describe('escribir desde la oficina', () => {
  const servers: Array<{ close: () => void }> = []
  afterEach(() => servers.splice(0).forEach((s) => s.close()))

  it('la página lleva un token secreto y el mensaje válido llega al asistente', async () => {
    const recibidos: string[] = []
    const { server, port, token, ok } = await arrancar(async (t) => void recibidos.push(t))
    servers.push(server)
    expect(token.length).toBeGreaterThan(20)
    const res = await raw(port, { method: 'POST', path: '/mensaje', headers: ok, body: JSON.stringify({ texto: ' hola ' }) })
    expect(res.status).toBe(202)
    await new Promise((r) => setTimeout(r, 10))
    expect(recibidos).toEqual(['hola'])
  })

  it('rechaza otras webs: origen ajeno, sin token, token falso o sin JSON', async () => {
    const recibidos: string[] = []
    const { server, port, ok } = await arrancar(async (t) => void recibidos.push(t))
    servers.push(server)
    const body = JSON.stringify({ texto: 'borra todo' })
    const intentos: Array<[Record<string, string>, number]> = [
      [{ ...ok, origin: 'https://web-maliciosa.com' }, 403],
      [{ ...ok, origin: '' }, 403],
      [{ ...ok, 'x-oficina-token': '' }, 403],
      [{ ...ok, 'x-oficina-token': 'x'.repeat(32) }, 403],
      [{ ...ok, 'content-type': 'text/plain' }, 415],
    ]
    for (const [headers, status] of intentos) {
      const res = await raw(port, { method: 'POST', path: '/mensaje', headers, body })
      expect(res.status).toBe(status)
    }
    expect(recibidos).toEqual([])
  })

  it('frena el DNS rebinding: un Host ajeno no ve ni la página ni el chat', async () => {
    const { server, port } = await arrancar(async () => {})
    servers.push(server)
    expect((await raw(port, { headers: { host: 'atacante.com' } })).status).toBe(421)
    expect((await raw(port, { path: '/events', headers: { host: `atacante.com:${port}` } })).status).toBe(421)
  })

  it('si escribir está apagado, no hay token ni endpoint', async () => {
    const { server, port, token, ok } = await arrancar(undefined)
    servers.push(server)
    expect(token).toBe('')
    const res = await raw(port, { method: 'POST', path: '/mensaje', headers: ok, body: '{"texto":"hola"}' })
    expect(res.status).toBe(404)
  })

  it('limita tamaño y mensajes en cola', async () => {
    let soltar = () => {}
    const bloqueo = new Promise<void>((r) => (soltar = r))
    const { server, port, ok } = await arrancar(() => bloqueo)
    servers.push(server)
    const enviar = (texto: string) => raw(port, { method: 'POST', path: '/mensaje', headers: ok, body: JSON.stringify({ texto }) })
    expect((await enviar('x'.repeat(4001))).status).toBe(413)
    expect((await enviar('')).status).toBe(400)
    for (let i = 0; i < 3; i++) expect((await enviar(`m${i}`)).status).toBe(202)
    expect((await enviar('uno más')).status).toBe(429)
    soltar()
  })

  it('mismo flujo que Telegram: entra, responde, copia en Telegram y comparte cola', async () => {
    const eventos: StampedEvent[] = []
    const fn = (e: StampedEvent) => eventos.push(e)
    office.on('event', fn)
    const copias: string[] = []
    const atender = createOfficeChat({
      assistant: {
        chat: async (t) => `**Respuesta** a ${t}`,
        brief: async () => ({ text: 'brief del día' }) as never,
        evening: async () => 'cierre',
        weekly: async () => 'semana',
      },
      queue: serial(),
      mirror: async (t) => void copias.push(t),
    })
    await atender('hola')
    await atender('/hoy')
    office.off('event', fn)
    expect(eventos.filter((e) => e.t === 'in')).toEqual([
      expect.objectContaining({ canal: 'oficina', texto: 'hola' }),
      expect.objectContaining({ canal: 'oficina', texto: '/hoy' }),
    ])
    expect(eventos.filter((e) => e.t === 'out').map((e) => (e as { texto: string }).texto)).toEqual(['Respuesta a hola', 'brief del día'])
    expect(copias).toEqual(['💻 Desde la oficina: hola', 'Respuesta a hola', '💻 Desde la oficina: /hoy', 'brief del día'])
  })

  it('si Telegram falla, la oficina igual responde', async () => {
    const eventos: StampedEvent[] = []
    const fn = (e: StampedEvent) => eventos.push(e)
    office.on('event', fn)
    const atender = createOfficeChat({
      assistant: { chat: async () => 'ok', brief: async () => ({ text: '' }) as never, evening: async () => '', weekly: async () => '' },
      queue: serial(),
      mirror: async () => {
        throw new Error('sin red')
      },
    })
    await atender('hola')
    office.off('event', fn)
    expect(eventos.some((e) => e.t === 'out')).toBe(true)
  })
})
