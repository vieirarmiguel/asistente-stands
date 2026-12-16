// Ruteo por tarea en híbrido: lo pesado a la nube, lo ligero gratis en local, y el usuario manda.
import { describe, expect, it } from 'vitest'

import { Assistant } from '../src/agent/assistant'
import { FallbackModel } from '../src/agent/fallback-model'
import { routeRequest } from '../src/agent/router'
import { ScriptedModel } from '../src/agent/scripted-model'
import { loadConfig } from '../src/config'

process.env.LOG_SILENT = '1'

describe('routeRequest', () => {
  it.each([
    ['Ayúdame a armar la presentación de resultados Q4 para el comité', 'nube'],
    ['Investiga cómo otras telcos lanzan planes familiares', 'nube'],
    ['Analiza este caso: el proveedor incumple el SLA otra vez', 'nube'],
    ['Escríbeme un post de LinkedIn sobre mi asistente', 'nube'],
    ['Bloquéame de 9 a 10 para la presentación', 'local'], // agenda, aunque diga "presentación"
    ['Recuérdame llamar a Michael en 10 minutos', 'local'],
    ['¿Qué tengo mañana?', 'local'],
    ['/nube ¿qué tengo mañana?', 'nube'],
    ['/local hazme la presentación', 'local'],
  ])('%s → %s', (texto, ruta) => {
    expect(routeRequest(texto).ruta).toBe(ruta)
  })

  it('quita el prefijo /nube o /local', () => {
    expect(routeRequest('/nube resume esto').texto).toBe('resume esto')
  })

  it('un mensaje muy largo va a la nube', () => {
    expect(routeRequest('x '.repeat(300)).ruta).toBe('nube')
  })
})

describe('chat con ruteo', () => {
  function setup() {
    const local = new ScriptedModel([{ text: 'Desde tu Mac.' }])
    const nube = new ScriptedModel([{ text: 'Esquema de la presentación: 1) contexto…' }])
    const model = new FallbackModel(local, nube, { timeoutMs: 1000, cooldownMs: 0, onFallback: () => {} })
    const assistant = new Assistant({
      config: loadConfig({ MODEL_PROVIDER: 'fake' } as NodeJS.ProcessEnv),
      model,
      profile: '-',
      calendar: null,
      craft: null,
      useCloud: (job) => model.usingFallback(job),
    })
    return { local, nube, assistant }
  }

  it('lo pesado va a la nube y lo avisa; lo ligero sigue en local', async () => {
    const { local, nube, assistant } = setup()
    const pesada = await assistant.chat('Armame la presentación de casos de uso de la sesión diferenciada')
    const ligera = await assistant.chat('¿Qué tengo hoy?')

    expect(pesada).toContain('Esquema de la presentación')
    expect(pesada).toContain('☁️ Usé la nube: tarea pesada ("presentación")')
    expect(ligera).toBe('Desde tu Mac.')
    expect(nube.calls).toHaveLength(1)
    expect(local.calls).toHaveLength(1)
  })

  it('/local fuerza tu Mac aunque sea pesada', async () => {
    const { nube, assistant } = setup()
    const r = await assistant.chat('/local hazme la presentación')
    expect(r).toBe('Desde tu Mac.')
    expect(nube.calls).toHaveLength(0)
  })
})
