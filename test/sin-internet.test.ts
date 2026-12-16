// Sin internet (o con Craft/Telegram caídos) el asistente no se queda mudo ni se cuelga.
import { McpClient, tool } from '@strands-agents/sdk'
import { z } from 'zod'
import { Bot } from 'grammy'
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { ScriptedModel } from '../src/agent/scripted-model'
import { connectTelegram } from '../src/channels/telegram'
import { loadConfig } from '../src/config'

process.env.LOG_SILENT = '1'
const config = loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv)

/** Imita el cliente MCP de Craft: caído hasta que `online` pasa a true. */
function craftFalso() {
  const estado = { online: false, reconexiones: 0 }
  // Objeto con el prototipo real de McpClient (el agente lo reconoce como servidor MCP), métodos falsos
  const client = Object.assign(Object.create(McpClient.prototype), {
    async listTools() {
      if (!estado.online) throw new Error('Version negotiation probe failed: fetch failed')
      return [tool({ name: 'craft_read', description: 'lee', inputSchema: z.object({}), callback: () => 'ok' })]
    },
    async connect() {
      estado.reconexiones++
      if (!estado.online) throw new Error('fetch failed')
    },
  })
  return { estado, client: client as never }
}

describe('Craft sin conexión', () => {
  it('responde igual, sin Craft, y avisa; cuando vuelve, avisa también', async () => {
    const { estado, client } = craftFalso()
    const model = new ScriptedModel([{ text: 'Hoy tienes 2 reuniones.' }, { text: 'Ok.' }])
    const a = new Assistant({ config, model, profile: '-', calendar: null, craft: client })

    const r1 = await a.chat('¿qué tengo hoy?')
    expect(r1).toContain('Hoy tienes 2 reuniones.')
    expect(r1).toContain('Craft no responde')
    expect(model.calls[0]!.toolNames).not.toContain('craft_read')

    estado.online = true
    const r2 = await a.chat('hola')
    expect(r2).toContain('Craft volvió a responder')
    expect(estado.reconexiones).toBeGreaterThan(0)
  })
})

describe('Telegram sin conexión', () => {
  it('reintenta con esperas cortas y avisa en cada intento', async () => {
    const bot = new Bot('123:abc')
    let intentos = 0
    bot.api.config.use(async () => {
      intentos++
      if (intentos < 3) throw new Error('fetch failed')
      return { ok: true, result: { id: 1, is_bot: true, first_name: 'A', username: 'AsistenteBot' } } as never
    })
    const avisos: number[] = []
    const esperas: number[] = []
    const me = await connectTelegram(bot, {
      onRetry: (s) => avisos.push(s),
      sleep: async (ms) => void esperas.push(ms),
    })
    expect(me.username).toBe('AsistenteBot')
    expect(bot.isInited()).toBe(true)
    expect(avisos).toEqual([3, 6])
    expect(Math.max(...esperas)).toBeLessThanOrEqual(30_000)
  })
})
