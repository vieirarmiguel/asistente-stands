// Chat por terminal, sin Telegram. Ideal para probar con LM Studio (MODEL_PROVIDER=local) o grabar la demo.
//   pnpm cli            → chat
//   pnpm cli hoy        → brief del día
//   pnpm cli memoria    → lo que el asistente recuerda de ti
//   pnpm cli modo       → qué IA se usa (local / nube / híbrido) y si lo local responde
import { createInterface } from 'node:readline'

import { aiStatus } from './ai'
import { bootstrap } from './bootstrap'
import { config } from './config'
import { toPlainText } from './lib/plain-text'

process.env.LOG_SILENT ??= '1'
process.on('uncaughtException', (err) => {
  console.error(`\n✖ ${err.message}\n  (pnpm cli modo para revisar la configuración de IA)`)
  process.exit(1)
})
const { assistant, craft } = await bootstrap(config)
const cmd = process.argv[2]

if (cmd === 'hoy') {
  console.log((await assistant.brief()).text)
} else if (cmd === 'cierre') {
  console.log(await assistant.evening())
} else if (cmd === 'modo') {
  console.log(await aiStatus(config))
} else if (cmd === 'memoria') {
  const recuerdos = assistant.listMemory()
  console.log(recuerdos.length ? recuerdos.map((r) => `[${r.id}] (${r.tema}) ${r.texto}`).join('\n') : '(memoria vacía)')
} else if (cmd === 'semana') {
  console.log(await assistant.weekly())
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: 'tú › ' })
  console.log(`Asistente. ${await aiStatus(config)}\nEscribe "salir" para terminar.\n`)
  rl.prompt()
  for await (const line of rl) {
    const text = line.trim()
    if (text === 'salir') break
    if (text) console.log(`\nasistente › ${toPlainText(await assistant.chat(text))}\n`)
    rl.prompt()
  }
  rl.close()
}

await craft?.disconnect().catch(() => {})
