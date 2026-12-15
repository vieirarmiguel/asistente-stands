// Craft vía su MCP oficial, con OAuth (authorization code + PKCE). El SDK de MCP hace el flujo;
// aquí solo guardamos su estado cifrado en disco. El login se hace una vez con `pnpm auth:craft`.
import { randomBytes } from 'node:crypto'

import { McpClient } from '@strands-agents/sdk'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'

import type { Config } from '../config'
import { SecureJsonFile } from '../lib/secure-store'

export const CRAFT_REDIRECT_URL = 'http://127.0.0.1:8765/callback'

interface CraftAuth {
  clientInformation: OAuthClientInformationMixed
  tokens: OAuthTokens
  codeVerifier: string
  state: string
}

export const craftStore = (config: Config) => new SecureJsonFile<CraftAuth>(config.DATA_DIR, 'craft-auth', config.TOKEN_ENCRYPTION_KEY)

export class CraftOAuthProvider implements OAuthClientProvider {
  /** Solo lo define el script de login. En el servidor no hay navegador: si hace falta login, falla claro. */
  onRedirect?: (url: URL) => void

  constructor(private readonly store: SecureJsonFile<CraftAuth>) {}

  get redirectUrl() {
    return CRAFT_REDIRECT_URL
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Asistente personal (Strands)',
      redirect_uris: [CRAFT_REDIRECT_URL],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }
  }

  state() {
    const state = randomBytes(16).toString('hex')
    this.store.update({ state })
    return state
  }

  expectedState() {
    return this.store.read().state
  }

  clientInformation() {
    return this.store.read().clientInformation
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed) {
    this.store.update({ clientInformation })
  }

  tokens() {
    return this.store.read().tokens
  }

  saveTokens(tokens: OAuthTokens) {
    this.store.update({ tokens })
  }

  redirectToAuthorization(url: URL) {
    if (!this.onRedirect) throw new Error('Sesión de Craft caducada. Ejecuta `pnpm auth:craft` en tu Mac.')
    this.onRedirect(url)
  }

  saveCodeVerifier(codeVerifier: string) {
    this.store.update({ codeVerifier })
  }

  codeVerifier() {
    const v = this.store.read().codeVerifier
    if (!v) throw new Error('No hay code_verifier guardado')
    return v
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    const data = this.store.read()
    if (scope === 'all' || scope === 'tokens') delete data.tokens
    if (scope === 'all' || scope === 'client') delete data.clientInformation
    if (scope === 'all' || scope === 'verifier') delete data.codeVerifier
    this.store.write(data)
  }
}

export const craftAllowedTools = (config: Config) =>
  config.CRAFT_TOOLS_ALLOWED.split(',')
    .map((t) => t.trim())
    .filter(Boolean)

/**
 * McpClient de Craft para pasar directo en `tools` del agente.
 * `toolFilters` es la primera barrera: el agente ni siquiera ve las tools de escritura/borrado.
 */
export function createCraftClient(config: Config): McpClient | null {
  const store = craftStore(config)
  if (!store.exists() || !store.read().tokens) return null

  return new McpClient({
    url: config.CRAFT_MCP_URL,
    authProvider: new CraftOAuthProvider(store),
    toolFilters: { allowed: craftAllowedTools(config) },
  })
}
