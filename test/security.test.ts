import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { isAllowedChat, splitMessage } from '../src/channels/telegram'
import { loadConfig, requireVars } from '../src/config'
import { decrypt, encrypt, SecureJsonFile } from '../src/lib/secure-store'

const key = Buffer.alloc(32, 7).toString('base64')
const otherKey = Buffer.alloc(32, 9).toString('base64')

describe('Telegram', () => {
  it('solo acepta el chat autorizado; sin configurar, nadie', () => {
    expect(isAllowedChat(123, 123)).toBe(true)
    expect(isAllowedChat(999, 123)).toBe(false)
    expect(isAllowedChat(undefined, 123)).toBe(false)
    expect(isAllowedChat(123, undefined)).toBe(false)
  })

  it('parte mensajes largos sin perder texto', () => {
    const text = Array.from({ length: 500 }, (_, i) => `línea ${i}`).join('\n')
    const parts = splitMessage(text, 1000)
    expect(parts.every((p) => p.length <= 1000)).toBe(true)
    expect(parts.join('\n')).toBe(text)
  })
})

describe('tokens cifrados', () => {
  it('cifra y descifra; con otra clave falla', () => {
    const c = encrypt('refresh-token-secreto', key)
    expect(c).not.toContain('secreto')
    expect(decrypt(c, key)).toBe('refresh-token-secreto')
    expect(() => decrypt(c, otherKey)).toThrow()
  })

  it('el fichero en disco no contiene el token en claro', () => {
    const dir = mkdtempSync(join(tmpdir(), 'asistente-'))
    const store = new SecureJsonFile<{ refreshToken: string }>(dir, 'google-auth', key)
    store.write({ refreshToken: '1//token-muy-secreto' })
    expect(readFileSync(store.path, 'utf8')).not.toContain('token-muy-secreto')
    expect(store.read().refreshToken).toBe('1//token-muy-secreto')
  })

  it('exige una clave de 32 bytes', () => {
    expect(() => encrypt('x', undefined)).toThrow(/TOKEN_ENCRYPTION_KEY/)
    expect(() => encrypt('x', Buffer.alloc(8).toString('base64'))).toThrow(/32 bytes/)
  })
})

describe('configuración', () => {
  it('falla claro si faltan variables', () => {
    const config = loadConfig({} as NodeJS.ProcessEnv)
    expect(() => requireVars(config, ['TELEGRAM_BOT_TOKEN'], 'el bot')).toThrow(/TELEGRAM_BOT_TOKEN/)
  })
})

describe('variables vacías en .env', () => {
  it('TELEGRAM_ALLOWED_CHAT_ID= vacío no se convierte en 0 (el bot entra en modo configuración)', () => {
    const config = loadConfig({ TELEGRAM_ALLOWED_CHAT_ID: '', LOCAL_BASE_URL: ' ', MODEL_PROVIDER: '' } as NodeJS.ProcessEnv)
    expect(config.TELEGRAM_ALLOWED_CHAT_ID).toBeUndefined()
    expect(config.LOCAL_BASE_URL).toBe('http://localhost:1234/v1')
    expect(config.MODEL_PROVIDER).toBe('anthropic')
  })

  it('un chat id real se respeta', () => {
    expect(loadConfig({ TELEGRAM_ALLOWED_CHAT_ID: '123456789' } as NodeJS.ProcessEnv).TELEGRAM_ALLOWED_CHAT_ID).toBe(123456789)
  })
})
