// Brief diario con salida estructurada: el modelo devuelve un objeto validado por Zod
// y el formato del mensaje lo decide el código (siempre igual, fácil de leer en el móvil).
import { z } from 'zod'

import { LOCAL_DATETIME } from '../lib/time'

export const COMO = [
  'hacer',
  'dar_seguimiento',
  'preparar_presentacion',
  'escribir_correo',
  'investigar',
  'delegar',
  'agendar',
] as const

export const Brief = z.object({
  titular: z.string().max(140).describe('Una línea que resuma el día'),
  agenda: z
    .array(z.object({ hora: z.string().describe('HH:mm o "todo el día"'), titulo: z.string() }))
    .max(10)
    .describe('Compromisos clave de hoy, en orden'),
  prioridades: z
    .array(
      z.object({
        tarea: z.string(),
        porQue: z.string().describe('Por qué hoy'),
        como: z.enum(COMO),
        primerPaso: z.string().describe('Acción concreta de menos de 15 minutos'),
        conQuien: z.string().optional().describe('Persona con quien hablar, solo si el usuario la mencionó'),
      }),
    )
    .max(3),
  bloquesSugeridos: z
    .array(z.object({ titulo: z.string(), inicio: z.string().regex(LOCAL_DATETIME), fin: z.string().regex(LOCAL_DATETIME) }))
    .max(3)
    .describe('Bloques que propones crear hoy en huecos libres'),
  alertas: z.array(z.string()).max(3).describe('Choques, vencimientos o riesgos'),
})

export type Brief = z.infer<typeof Brief>

const COMO_LABEL: Record<(typeof COMO)[number], string> = {
  hacer: 'Hacer',
  dar_seguimiento: 'Dar seguimiento',
  preparar_presentacion: 'Preparar presentación',
  escribir_correo: 'Escribir correo',
  investigar: 'Investigar',
  delegar: 'Delegar',
  agendar: 'Agendar',
}

/** Texto plano para Telegram (sin Markdown: así ningún contenido externo puede romper el formato). */
export function renderBrief(b: Brief): string {
  const out: string[] = [b.titular, '']

  if (b.agenda.length) {
    out.push('AGENDA')
    for (const a of b.agenda) out.push(`• ${a.hora}  ${a.titulo}`)
    out.push('')
  }

  if (b.prioridades.length) {
    out.push('PRIORIDADES')
    b.prioridades.forEach((p, i) => {
      out.push(`${i + 1}. ${p.tarea}  [${COMO_LABEL[p.como]}]`)
      out.push(`   Por qué: ${p.porQue}`)
      out.push(`   Primer paso: ${p.primerPaso}`)
      if (p.conQuien) out.push(`   Con quién: ${p.conQuien}`)
    })
    out.push('')
  }

  if (b.bloquesSugeridos.length) {
    out.push('BLOQUES QUE PROPONGO')
    for (const s of b.bloquesSugeridos) out.push(`• ${s.inicio.slice(11)}–${s.fin.slice(11)}  ${s.titulo}`)
    out.push('Responde "crea los bloques" para agendarlos.')
    out.push('')
  }

  if (b.alertas.length) {
    out.push('OJO')
    for (const a of b.alertas) out.push(`• ${a}`)
  }

  return out.join('\n').trim()
}

// --- Robustez: modelos pequeños --------------------------------------------------------------

/**
 * Saca un objeto JSON de una respuesta de texto: quita el razonamiento (<think>), los bloques ```json
 * y lo que haya alrededor. Devuelve null si no hay un objeto válido.
 */
export function extractJson(text: string): unknown {
  const sinThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '')
  const fenced = sinThink.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]
  const candidato = fenced ?? sinThink
  const inicio = candidato.indexOf('{')
  const fin = candidato.lastIndexOf('}')
  if (inicio < 0 || fin <= inicio) return null
  try {
    return JSON.parse(candidato.slice(inicio, fin + 1))
  } catch {
    return null
  }
}

export const briefJsonAsk = `Devuelve el brief SOLO como un objeto JSON, sin texto antes ni después, con esta forma:
{"titular": "...", "agenda": [{"hora": "HH:mm", "titulo": "..."}],
 "prioridades": [{"tarea": "...", "porQue": "...", "como": "hacer|dar_seguimiento|preparar_presentacion|escribir_correo|investigar|delegar|agendar", "primerPaso": "...", "conQuien": "opcional"}],
 "bloquesSugeridos": [{"titulo": "...", "inicio": "YYYY-MM-DDTHH:mm", "fin": "YYYY-MM-DDTHH:mm"}],
 "alertas": ["..."]}
Máximo 3 prioridades, 3 bloques y 3 alertas.`

interface Franja {
  inicio: string
  fin: string
}

/**
 * Filtra en código los bloques que el modelo propone: fuera los que ya pasaron, los incoherentes,
 * los que chocan con la agenda y los que se solapan entre sí. Así el brief nunca muestra propuestas imposibles.
 */
export function cleanSuggestions(brief: Brief, opts: { ahora: string; ocupado: Franja[] }): { brief: Brief; descartados: number } {
  const choca = (a: Franja, b: Franja) => a.inicio < b.fin && b.inicio < a.fin
  const aceptados: Franja[] = []
  for (const s of brief.bloquesSugeridos) {
    const valido =
      s.fin > s.inicio &&
      s.inicio >= opts.ahora &&
      !opts.ocupado.some((o) => choca(s, o)) &&
      !aceptados.some((o) => choca(s, o))
    if (valido) aceptados.push(s)
  }
  const bloquesSugeridos = brief.bloquesSugeridos.filter((s) => aceptados.includes(s))
  return { brief: { ...brief, bloquesSugeridos }, descartados: brief.bloquesSugeridos.length - bloquesSugeridos.length }
}
