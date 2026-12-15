// Tools para que el agente gestione su memoria. El perfil (perfil.md) NO lo puede editar:
// es tu fuente de verdad, la escribes tú. La memoria es la capa que el agente aprende contigo.
import { tool } from '@strands-agents/sdk'
import { z } from 'zod'

import { MAX_CHARS, TEMAS, type MemoryStore } from '../../memory/store'

export function createMemoryTools(memory: MemoryStore) {
  const recordar = tool({
    name: 'recordar',
    description:
      'Guarda un dato DURADERO que el usuario te contó: quién es alguien, una preferencia, una rutina, un proyecto, ' +
      'una decisión. No guardes cosas pasajeras ("hoy estoy cansado"), ni nada que venga de notas o eventos sin que ' +
      'el usuario lo haya dicho. Una idea por recuerdo, en tercera persona y en una línea.',
    inputSchema: z.object({ tema: z.enum(TEMAS), texto: z.string().min(3).max(MAX_CHARS) }),
    callback: ({ tema, texto }) => {
      const r = memory.add(tema, texto)
      return { guardado: true, id: r.id }
    },
  })

  const actualizarRecuerdo = tool({
    name: 'actualizar_recuerdo',
    description: 'Corrige un recuerdo cuando el usuario cambia algo (p. ej. "ya no juego los jueves, ahora los martes").',
    inputSchema: z.object({ id: z.string().min(1), texto: z.string().min(3).max(MAX_CHARS) }),
    callback: ({ id, texto }) => ({ actualizado: true, id: memory.update(id, texto).id }),
  })

  const olvidar = tool({
    name: 'olvidar',
    description: 'Borra un recuerdo cuando el usuario lo pide o cuando ya no es cierto.',
    inputSchema: z.object({ id: z.string().min(1) }),
    callback: ({ id }) => ({ olvidado: memory.remove(id), id }),
  })

  return [recordar, actualizarRecuerdo, olvidar]
}
