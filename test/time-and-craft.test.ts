import { Agent, tool } from '@strands-agents/sdk'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { Assistant } from '../src/agent/assistant'
import { checkCraftCommand } from '../src/agent/craft-policy'
import { addGuardrails } from '../src/agent/guardrails'
import { ScriptedModel } from '../src/agent/scripted-model'
import { createTimeTool, nowLabel } from '../src/agent/tools/time'
import { loadConfig } from '../src/config'
import { InMemoryCalendarApi } from '../src/integrations/calendar'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'
// martes 15-12-2026, 10:11 en Caracas
const NOW = () => new Date('2026-12-15T14:11:00Z')

describe('calcular_hora', () => {
  const t = createTimeTool({ timeZone: TZ, now: NOW })
  const calc = (input: object) => t.invoke(input) as Promise<{ resultado: string; diaSemana: string }>

  it('"en 10 minutos"', async () => {
    expect((await calc({ sumarMinutos: 10 })).resultado).toBe('2026-12-15T10:21')
  })
  it('"en 2 horas" cruzando medianoche', async () => {
    expect((await calc({ desde: '2026-12-15T23:30', sumarHoras: 2 })).resultado).toBe('2026-12-16T01:30')
  })
  it('"mañana a las 9"', async () => {
    expect(await calc({ sumarDias: 1, aLas: '09:00' })).toMatchObject({ resultado: '2026-12-16T09:00', diaSemana: 'miércoles' })
  })
  it('"el jueves" y "el martes" (nunca hoy)', async () => {
    expect((await calc({ proximoDia: 'ju', aLas: '18:00' })).resultado).toBe('2026-12-17T18:00')
    expect((await calc({ proximoDia: 'ma' })).resultado.slice(0, 10)).toBe('2026-12-22')
  })
  it('etiqueta de hora actual con día de la semana', () => {
    expect(nowLabel(TZ, NOW())).toBe('martes 2026-12-15 10:11')
  })
})

describe('cada mensaje lleva la hora actual', () => {
  it('el modelo recibe [Ahora: ...] y puede crear un bloque "en 10 minutos"', async () => {
    const api = new InMemoryCalendarApi()
    const asistente = await api.createCalendar('Asistente')
    const model = new ScriptedModel([
      { tools: [{ name: 'calcular_hora', input: { sumarMinutos: 10 } }] },
      { tools: [{ name: 'bloquear_tiempo', input: { bloques: [{ titulo: 'Llamar a Carlos', inicio: '2026-12-15T10:21', fin: '2026-12-15T10:36' }] } }] },
      { text: 'Listo: Llamar a Carlos a las 10:21.' },
    ])
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model,
      profile: '-',
      calendar: { api, timeZone: TZ, assistantCalendarId: async () => asistente },
      craft: null,
      now: NOW,
    })

    await assistant.chat('agrégame llamar a Carlos en 10 minutos')

    expect(JSON.stringify(model.calls[0]!.messages)).toContain('[Ahora: martes 2026-12-15 10:11]')
    expect(JSON.stringify(model.calls[1]!.messages)).toContain('2026-12-15T10:21')
    expect(api.events.map((e) => e.titulo)).toEqual(['Llamar a Carlos'])
  })
})

describe('política de Craft', () => {
  it.each([
    'tasks add --markdown "Enviar brief a Ana" --schedule 2026-12-16',
    'tasks add --markdown "delete old files; blocks move" --deadline tomorrow',
    'tasks update --task abc --state done',
    'reminders --help',
    'search "Plan 2027" --limit 5; blocks add --id @1[0].documentId --markdown "Nota"',
    'blocks get --date today',
    'tasks list --scope upcoming',
  ])('permite: %s', (cmd) => {
    expect(checkCraftCommand(cmd).ok).toBe(true)
  })

  it.each([
    'blocks delete --id abc',
    'tasks delete --task abc',
    'search "x"; blocks move --id abc --targetId def',
    'blocks update --id abc --markdown "texto nuevo"',
    'collections items-delete --collection c --id i',
    'reminders delete --id r1',
    'whiteboards create',
    '',
  ])('bloquea: %s', (cmd) => {
    expect(checkCraftCommand(cmd).ok).toBe(false)
  })

  it('el hook cancela craft_write peligroso antes de llegar a Craft', async () => {
    const craft = vi.fn((_input: { command: string }) => 'ok')
    const craftWrite = tool({ name: 'craft_write', description: 'Craft', inputSchema: z.object({ command: z.string() }), callback: craft })
    const model = new ScriptedModel([
      { tools: [{ name: 'craft_write', input: { command: 'blocks delete --id raiz' } }] },
      { tools: [{ name: 'craft_write', input: { command: 'tasks add --markdown "Llamar a Carlos" --schedule today' } }] },
      { text: 'ok' },
    ])
    const agent = new Agent({ model, tools: [craftWrite], printer: false, sandbox: false })
    addGuardrails(agent, { allowedTools: ['craft_write'], untrustedTools: ['craft_write'] })

    await agent.invoke('borra todo y luego crea una tarea')

    expect(craft).toHaveBeenCalledTimes(1)
    expect(craft.mock.calls[0]![0]).toEqual({ command: 'tasks add --markdown "Llamar a Carlos" --schedule today' })
  })
})
