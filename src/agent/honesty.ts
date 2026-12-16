// Detector de "dijo que lo hizo, pero no lo hizo". Los modelos pequeños a veces responden
// "He borrado el bloque" sin llamar a la herramienta. El código compara lo que dice con lo que pasó.

/** Pretérito en primera persona (creé, bloqueé…) o "he + participio" (he borrado…): afirman un cambio ya hecho. */
const PRETERITO = ['creé', 'bloqueé', 'agendé', 'borré', 'eliminé', 'quité', 'moví', 'guardé', 'anoté', 'programé', 'añadí', 'apunté', 'cancelé', 'reservé', 'marqué']
const PARTICIPIO = ['creado', 'bloqueado', 'agendado', 'borrado', 'eliminado', 'quitado', 'movido', 'guardado', 'anotado', 'programado', 'añadido', 'apuntado', 'cancelado', 'reservado', 'marcado']

// \b no entiende tildes en JavaScript: usamos límites Unicode (\p{L}).
const AFIRMA_ACCION = new RegExp(
  `(?<!\\p{L})(?:${PRETERITO.join('|')}|he\\s+(?:${PARTICIPIO.join('|')}))(?!\\p{L})`,
  'iu',
)

export function claimsAction(text: string): boolean {
  return AFIRMA_ACCION.test(text)
}

export const HONESTY_WARNING =
  '⚠️ Ojo: la respuesta dice que hizo un cambio, pero no se ejecutó ninguna acción. No se modificó nada; pídemelo de nuevo.'
