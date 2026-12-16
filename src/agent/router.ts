// ¿Este pedido va al modelo local (gratis) o a la nube (mejor razonamiento)?
// Regla simple y predecible, en código: el usuario siempre puede forzarlo con /nube o /local.

export type Ruta = 'local' | 'nube'

export interface Decision {
  ruta: Ruta
  motivo: string
  /** Texto sin el prefijo /nube o /local. */
  texto: string
}

/** Palabras que indican trabajo pesado: redactar, analizar, investigar, estructurar. */
const PESADO = [
  'presentación', 'presentacion', 'diapositiva', 'slides', 'deck',
  'investiga', 'investigación', 'investigacion',
  'analiza', 'análisis', 'analisis',
  'estrategia', 'propuesta', 'documento', 'informe', 'reporte',
  'plan de', 'roadmap', 'brainstorm', 'lluvia de ideas',
  'compara', 'pros y contras', 'caso de negocio', 'business case',
  'redacta', 'escríbeme un', 'escribeme un', 'post de linkedin', 'artículo', 'articulo',
]

/** Verbos de agenda o recordatorio: aunque mencionen "presentación", son tareas ligeras. */
const LIGERO = /\b(bloqu|agend|recu[eé]rd|quita|borra|mueve|apunta|anota|marca)\w*/i

/** Mensajes muy largos suelen ser encargos complejos. */
export const LARGO = 500

export function routeRequest(text: string): Decision {
  const t = text.trim()
  if (/^\/nube\b/i.test(t)) return { ruta: 'nube', motivo: 'lo pediste con /nube', texto: t.replace(/^\/nube\s*/i, '') }
  if (/^\/local\b/i.test(t)) return { ruta: 'local', motivo: 'lo pediste con /local', texto: t.replace(/^\/local\s*/i, '') }

  const lower = t.toLowerCase()
  if (LIGERO.test(lower) && t.length < LARGO) return { ruta: 'local', motivo: 'tarea de agenda', texto: t }
  const palabra = PESADO.find((p) => lower.includes(p))
  if (palabra) return { ruta: 'nube', motivo: `tarea pesada ("${palabra}")`, texto: t }
  if (t.length >= LARGO) return { ruta: 'nube', motivo: 'pedido largo', texto: t }
  return { ruta: 'local', motivo: 'tarea ligera', texto: t }
}
