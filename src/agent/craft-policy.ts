// Qué puede hacer el agente con craft_write. La tool de Craft acepta comandos de texto
// ("tasks add ...; reminders ..."), así que revisamos cada comando ANTES de que llegue a Craft.
// Lista blanca: crear y completar tareas, añadir notas y recordatorios. Nada de borrar, mover ni sobrescribir.

const ALLOWED: Record<string, ReadonlySet<string> | 'any-but-delete'> = {
  // lecturas
  search: new Set(['']),
  connection: new Set(['info']),
  folders: new Set(['list']),
  documents: new Set(['list', 'resolve-link', 'create']),
  tasks: new Set(['list', 'add', 'update']),
  blocks: new Set(['get', 'add']),
  collections: new Set(['list', 'schema', 'views-list', 'items-get', 'items-add']),
  'internal-links': new Set(['get']),
  comments: new Set(['add']),
  // recordatorios: todo menos borrar
  reminders: 'any-but-delete',
}

/** Quita el texto entre comillas (contenido de notas/tareas) para analizar solo los comandos. */
function stripQuoted(command: string) {
  return command.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''")
}

export interface CraftCheck {
  ok: boolean
  motivo?: string
}

export function checkCraftCommand(command: string): CraftCheck {
  const comandos = stripQuoted(command)
    .split(/[;\n]/)
    .map((c) => c.trim())
    .filter(Boolean)

  if (!comandos.length) return { ok: false, motivo: 'Comando vacío' }

  for (const c of comandos) {
    const [entidad = '', accion = ''] = c.split(/\s+/)
    if (accion === '--help' || entidad === '--help') continue
    const regla = ALLOWED[entidad]
    if (!regla) return { ok: false, motivo: `"${entidad}" no está permitido en Craft` }
    if (regla === 'any-but-delete') {
      if (/delete|remove/.test(accion)) return { ok: false, motivo: `"${entidad} ${accion}" no está permitido` }
      continue
    }
    const accionReal = accion.startsWith('-') || accion.startsWith('"') || accion.startsWith("'") ? '' : accion
    if (!regla.has(accionReal)) return { ok: false, motivo: `"${entidad} ${accionReal}" no está permitido en Craft` }
  }
  return { ok: true }
}
