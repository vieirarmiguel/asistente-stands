import { afterEach, describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel } from '../src/agent/scripted-model'
import { office, type StampedEvent } from '../src/office/bus'
import { startOfficeServer } from '../src/office/server'
import { loadConfig } from '../src/config'

process.env.LOG_SILENT = '1'
const testConfig = () => loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv)

function capturar() {
  const eventos: StampedEvent[] = []
  const fn = (e: StampedEvent) => eventos.push(e)
  office.on('event', fn)
  return { eventos, parar: () => office.off('event', fn) }
}

describe('oficina', () => {
  let parar = () => {}
  afterEach(() => parar())

  it('el bus guarda historial acotado para recargar la página', () => {
    for (let i = 0; i < 80; i++) office.publish({ t: 'out', texto: `m${i}` })
    const h = office.recent()
    expect(h.length).toBe(60)
    expect(h.at(-1)).toMatchObject({ t: 'out', texto: 'm79' })
  })

  it('el asistente narra: piensa, usa herramientas y termina', async () => {
    const cap = capturar()
    parar = cap.parar
    const model = new ScriptedModel([
      { tools: [{ name: 'recordar', input: { tema: 'rutina', texto: 'Los viernes no tengo reuniones' } }] },
      { text: 'Anotado.' },
    ])
    const a = new Assistant({ config: testConfig(), model, profile: 'Perfil', calendar: null, craft: null })
    await a.chat('recuerda que los viernes no tengo reuniones')
    const tipos = cap.eventos.map((e) => e.t)
    expect(tipos).toContain('piensa')
    expect(tipos).toContain('listo')
    expect(cap.eventos).toContainEqual(expect.objectContaining({ t: 'tool', nombre: 'recordar', fase: 'inicio' }))
    expect(cap.eventos).toContainEqual(expect.objectContaining({ t: 'cambio' }))
  })

  it('en híbrido anuncia la ruta y el escritorio de la nube para lo pesado', async () => {
    const cap = capturar()
    parar = cap.parar
    const model = new ScriptedModel([{ text: 'Estructura propuesta.' }])
    const a = new Assistant({
      config: testConfig(),
      model,
      profile: 'Perfil',
      calendar: null,
      craft: null,
      useCloud: (job) => job(),
    })
    await a.chat('Ayúdame a estructurar la presentación del trimestre')
    expect(cap.eventos).toContainEqual(expect.objectContaining({ t: 'ruta', ruta: 'nube' }))
    expect(cap.eventos).toContainEqual(expect.objectContaining({ t: 'piensa', cerebro: 'nube' }))
  })

  it('el servidor solo escucha en 127.0.0.1 y sirve la página y los eventos', async () => {
    const server = startOfficeServer({ port: 0, info: { modo: 'demo' } })
    await new Promise((r) => server.once('listening', r))
    const addr = server.address() as { address: string; port: number }
    expect(addr.address).toBe('127.0.0.1')
    const html = await (await fetch(`http://127.0.0.1:${addr.port}/`)).text()
    expect(html).toContain('La oficina de mi asistente')
    expect(html).not.toMatch(/innerHTML/)
    const res = await fetch(`http://127.0.0.1:${addr.port}/events`)
    const reader = res.body!.getReader()
    const { value } = await reader.read()
    expect(new TextDecoder().decode(value)).toContain('event: hola')
    await reader.cancel()
    server.close()
  })
})

describe('encendido de la oficina', () => {
  it('setSystem solo publica cambios y la página recibe el estado al conectar', async () => {
    const eventos: StampedEvent[] = []
    const fn = (e: StampedEvent) => eventos.push(e)
    office.on('event', fn)
    office.setSystem('voz', 'off', 'whisper apagado')
    office.setSystem('voz', 'off', 'whisper apagado')
    office.setSystem('voz', 'on', 'whisper en tu Mac')
    office.off('event', fn)
    expect(eventos.filter((e) => e.t === 'sistema')).toHaveLength(2)

    const server = startOfficeServer({ port: 0, info: { modo: 'demo' } })
    await new Promise((r) => server.once('listening', r))
    const { port } = server.address() as { port: number }
    const res = await fetch(`http://127.0.0.1:${port}/events`)
    const reader = res.body!.getReader()
    const { value } = await reader.read()
    const hola = JSON.parse(new TextDecoder().decode(value).split('data: ')[1]!)
    expect(hola.sistema.voz).toEqual({ estado: 'on', detalle: 'whisper en tu Mac' })
    await reader.cancel()
    server.close()
  })

  it('el vigía distingue modelo cargado de modelo solo descargado (LM Studio)', async () => {
    const { createServer } = await import('node:http')
    const { modelLoaded } = await import('../src/office/sistema')
    let cargado = false
    const lm = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/api/v0/models') {
        res.end(JSON.stringify({ data: [{ id: 'qwen3.5-9b', state: cargado ? 'loaded' : 'not-loaded' }] }))
      } else res.end(JSON.stringify({ data: [{ id: 'qwen3.5-9b' }] }))
    })
    await new Promise<void>((r) => lm.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${(lm.address() as { port: number }).port}/v1`
    expect(await modelLoaded(base, 'qwen3.5-9b')).toBe(false)
    cargado = true
    expect(await modelLoaded(base, 'qwen3.5-9b')).toBe(true)
    expect(await modelLoaded('http://127.0.0.1:1/v1', 'qwen3.5-9b')).toBe(false)
    lm.close()
  })
})
