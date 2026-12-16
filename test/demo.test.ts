// El modo demo es lo que se graba para LinkedIn: no puede contener datos reales.
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { UNTRUSTED_NOTICE } from '../src/agent/guardrails'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'
import { createDemo } from '../src/demo'

process.env.LOG_SILENT = '1'
const TZ = 'America/Caracas'

describe('modo demo', () => {
  it('no contiene datos reales (perfil, empresa, productos)', () => {
    const fuente = readFileSync('src/demo.ts', 'utf8')
    // Palabras privadas extra (empresa, productos, personas) por variable de entorno, para no escribirlas en el repo:
    // DEMO_PALABRAS_PRIVADAS="Empresa,Producto,Persona" pnpm test
    const extra = (process.env.DEMO_PALABRAS_PRIVADAS ?? '').split(',').map((w) => w.trim()).filter(Boolean)
    for (const real of ['Miguel', 'vieirarmiguel', 'Caracas', ...extra]) {
      expect(fuente).not.toContain(real)
    }
  })

  it('el agente usa la agenda y las tareas ficticias, tratadas como contenido externo', async () => {
    const demo = createDemo(TZ, new Date('2026-12-15T12:00:00Z'))
    const model = new ScriptedModel([
      { tools: [{ name: 'craft_read', input: {} }, { name: 'ver_agenda', input: { desde: '2026-12-15', hasta: '2026-12-15' } }] },
      { text: 'Hoy: presentación Q4 y seguimiento a Carlos. Juega el Madrid a las 15:00.' },
    ])
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake', DEMO: '1' } as NodeJS.ProcessEnv),
      model,
      profile: demo.profile,
      calendar: { api: demo.api, timeZone: TZ, assistantCalendarId: demo.assistantCalendarId },
      craft: null,
      extraTools: [demo.craftRead],
    })

    await assistant.chat('¿qué tengo hoy?')

    const visto = JSON.stringify(model.calls[1]!.messages)
    expect(visto).toContain('Seguimiento a Carlos')
    expect(visto).toContain('Partido: Madrid vs Valencia')
    expect(visto).toContain(UNTRUSTED_NOTICE.slice(0, 30))
    expect(model.calls[0]!.systemPrompt).toContain('Alex')
  })

  it('DEMO solo se activa con "1"', () => {
    expect(loadConfig({ DEMO: '1' } as NodeJS.ProcessEnv).DEMO).toBe(true)
    expect(loadConfig({ DEMO: '0' } as NodeJS.ProcessEnv).DEMO).toBe(false)
    expect(loadConfig({} as NodeJS.ProcessEnv).DEMO).toBe(false)
  })
})
