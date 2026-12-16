import { beforeEach, describe, expect, it } from 'vitest'

import { buildRRule, createCalendarTools, ocurrencias } from '../src/agent/tools/calendar'
import { InMemoryCalendarApi } from '../src/integrations/calendar'
import { instantToLocal, localToInstant, offsetMinutes } from '../src/lib/time'

const TZ = 'America/Caracas'
const at = (local: string) => localToInstant(local, TZ)

describe('zona horaria', () => {
  it('Caracas va 4 horas por detrás de UTC', () => {
    expect(offsetMinutes(new Date('2026-12-15T12:00:00Z'), TZ)).toBe(-240)
    expect(at('2026-12-15T07:00').toISOString()).toBe('2026-12-15T11:00:00.000Z')
    expect(instantToLocal(new Date('2026-12-15T11:00:00Z'), TZ)).toBe('2026-12-15T07:00')
  })
})

describe('repeticiones', () => {
  it('construye RRULE en código, no desde texto del modelo', () => {
    expect(buildRRule({ frecuencia: 'diaria' })).toBe('RRULE:FREQ=DAILY')
    expect(buildRRule({ frecuencia: 'laborables', hasta: '2027-03-31' })).toBe(
      'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20270331T235959Z',
    )
    expect(buildRRule({ frecuencia: 'semanal', dias: ['ju', 'ju', 'sa'] })).toBe('RRULE:FREQ=WEEKLY;BYDAY=TH,SA')
    expect(() => buildRRule({ frecuencia: 'semanal' })).toThrow()
  })

  it('calcula las fechas de los próximos 14 días para revisar choques', () => {
    // 2026-12-14 es lunes
    expect(ocurrencias('2026-12-14', { frecuencia: 'laborables' })).toHaveLength(10)
    expect(ocurrencias('2026-12-14', { frecuencia: 'semanal', dias: ['ju'] })).toEqual(['2026-12-17', '2026-12-24'])
  })
})

describe('tools de calendario', () => {
  let api: InMemoryCalendarApi
  let tools: ReturnType<typeof createCalendarTools>
  let asistenteId: string
  /** Crea un bloque con la herramienta (lote de 1) y devuelve su resultado. */
  const uno = async (input: { titulo: string; inicio: string; fin: string; repetir?: object; aceptarConflicto?: boolean }) => {
    const { aceptarConflicto = false, ...bloque } = input
    const r = (await tools.bloquearTiempo.invoke({ bloques: [bloque as never], aceptarConflicto })) as {
      resultados: Array<{ creado: boolean; error?: string; conflictos?: Array<{ titulo: string; inicio: string }> }>
    }
    return r.resultados[0]!
  }

  beforeEach(async () => {
    api = new InMemoryCalendarApi()
    api.calendars.push({ id: 'madrid', nombre: 'Real Madrid' })
    asistenteId = await api.createCalendar('Asistente')
    tools = createCalendarTools({ api, timeZone: TZ, assistantCalendarId: async () => asistenteId, now: () => new Date('2026-12-14T12:00:00Z') })
  })

  it('ver_agenda junta todos los calendarios en hora local', async () => {
    api.seed({ calendarId: 'madrid', titulo: 'Real Madrid vs Sevilla', inicio: at('2026-12-15T15:00'), fin: at('2026-12-15T17:00') })
    api.seed({ calendarId: 'primary', titulo: 'Fútbol con amigos', inicio: at('2026-12-15T19:00'), fin: at('2026-12-15T20:30') })

    const res = (await tools.verAgenda.invoke({ desde: '2026-12-15', hasta: '2026-12-15' })) as {
      eventos: Array<{ titulo: string; inicio: string; calendario: string }>
    }
    expect(res.eventos.map((e) => [e.inicio, e.titulo, e.calendario])).toEqual([
      ['2026-12-15T15:00', 'Real Madrid vs Sevilla', 'Real Madrid'],
      ['2026-12-15T19:00', 'Fútbol con amigos', 'Personal'],
    ])
  })

  it('ver_agenda limita el rango consultado', async () => {
    await expect(tools.verAgenda.invoke({ desde: '2026-12-01', hasta: '2027-02-01' })).rejects.toThrow(/Máximo/)
  })

  it('bloquear_tiempo NO crea nada si choca, y devuelve el conflicto', async () => {
    api.seed({ calendarId: 'madrid', titulo: 'Real Madrid vs Sevilla', inicio: at('2026-12-15T15:00'), fin: at('2026-12-15T17:00') })

    const res = (await uno({
      titulo: 'Trabajo profundo',
      inicio: '2026-12-15T16:00',
      fin: '2026-12-15T18:00',
      aceptarConflicto: false,
    }))

    expect(res.creado).toBe(false)
    expect(res.conflictos?.[0]?.titulo).toBe('Real Madrid vs Sevilla')
    expect(api.events.filter((e) => e.calendarId === asistenteId)).toHaveLength(0)
  })

  it('con confirmación crea el bloque, y siempre en el calendario Asistente', async () => {
    api.seed({ calendarId: 'madrid', titulo: 'Partido', inicio: at('2026-12-15T15:00'), fin: at('2026-12-15T17:00') })

    const res = (await uno({
      titulo: 'Trabajo profundo',
      inicio: '2026-12-15T16:00',
      fin: '2026-12-15T18:00',
      aceptarConflicto: true,
    }))

    expect(res.creado).toBe(true)
    const creados = api.events.filter((e) => e.titulo === 'Trabajo profundo')
    expect(creados).toHaveLength(1)
    expect(creados[0]?.calendarId).toBe(asistenteId)
  })

  it('una rutina diaria detecta choques en los próximos días', async () => {
    api.seed({ calendarId: 'primary', titulo: 'Dentista', inicio: at('2026-12-17T07:30'), fin: at('2026-12-17T08:30') })

    const res = (await uno({
      titulo: 'Gimnasio',
      inicio: '2026-12-15T07:00',
      fin: '2026-12-15T08:00',
      repetir: { frecuencia: 'diaria' },
      aceptarConflicto: false,
    }))

    expect(res.creado).toBe(false)
    expect(res.conflictos).toEqual([expect.objectContaining({ titulo: 'Dentista', inicio: '2026-12-17T07:30' })])
  })

  it('rechaza bloques que ya pasaron', async () => {
    expect((await uno({ titulo: 'x', inicio: '2026-12-13T10:00', fin: '2026-12-13T11:00' })).error).toMatch(/ya pasó/)
  })

  it('rechaza bloques con horas incoherentes', async () => {
    expect((await uno({ titulo: 'x', inicio: '2026-12-15T10:00', fin: '2026-12-15T09:00' })).error).toBeTruthy()
  })

  it('un lote crea todos los bloques en una llamada y cada uno ve a los anteriores', async () => {
    const r = (await tools.bloquearTiempo.invoke({
      bloques: [
        { titulo: 'Presentación', inicio: '2026-12-15T09:00', fin: '2026-12-15T10:00' },
        { titulo: 'Post LinkedIn', inicio: '2026-12-15T10:00', fin: '2026-12-15T11:00' },
        { titulo: 'Almuerzo con Lilian', inicio: '2026-12-15T12:00', fin: '2026-12-15T14:00' },
        { titulo: 'Choca con el almuerzo', inicio: '2026-12-15T13:00', fin: '2026-12-15T13:30' },
      ],
      aceptarConflicto: false,
    })) as { resumen: string; resultados: Array<{ titulo: string; creado: boolean }> }
    expect(r.resumen).toBe('Creados 3 de 4')
    expect(r.resultados.map((x) => x.creado)).toEqual([true, true, true, false])
  })

  it('el calendario solo deja escribir donde la app creó el calendario (como el scope real)', async () => {
    await expect(
      api.insertEvent('madrid', { titulo: 'x', inicio: new Date(), fin: new Date(), timeZone: TZ }),
    ).rejects.toThrow(/403/)
  })
})
