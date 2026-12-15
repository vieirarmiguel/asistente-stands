// Fase 0 · Prueba de concepto del OAuth de Craft desde TU código (no desde Claude/ChatGPT).
// Si esto lista las tools de Craft, la integración es viable. Guarda los tokens cifrados.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { config } from '../src/config'
import { craftAllowedTools, CraftOAuthProvider, craftStore } from '../src/integrations/craft'

import { openInBrowser, waitForOAuthCode } from './oauth-callback'

const provider = new CraftOAuthProvider(craftStore(config))
provider.onRedirect = (url) => openInBrowser(url.toString())

const url = new URL(config.CRAFT_MCP_URL)
const newTransport = () => new StreamableHTTPClientTransport(url, { authProvider: provider })
let client = new Client({ name: 'asistente-auth', version: '0.1.0' })

try {
  await client.connect(newTransport())
} catch (err) {
  if (!(err instanceof UnauthorizedError)) throw err
  // El SDK ya registró el cliente (registro dinámico) y abrió el login de Craft. Esperamos el `code`.
  const code = await waitForOAuthCode(8765, () => provider.expectedState())
  await newTransport().finishAuth(code)
  client = new Client({ name: 'asistente-auth', version: '0.1.0' })
  await client.connect(newTransport())
}

const { tools } = await client.listTools()
const allowed = new Set(craftAllowedTools(config))

console.log(`\n✔ Craft conectado. El servidor expone ${tools.length} tools:`)
for (const t of tools) {
  const tag = allowed.has(t.name) ? 'PERMITIDA' : 'oculta  '
  console.log(`  [${tag}] ${t.name} — ${(t.description ?? '').split('\n')[0]?.slice(0, 90)}`)
}
if (![...allowed].every((name) => tools.some((t) => t.name === name))) {
  console.log('\n⚠ Alguna tool de CRAFT_TOOLS_ALLOWED no existe en el servidor. Ajusta la variable con los nombres de arriba.')
}

await client.close()
