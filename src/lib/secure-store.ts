// Tokens OAuth cifrados en disco (AES-256-GCM). Si alguien copia la carpeta data/,
// sin TOKEN_ENCRYPTION_KEY no tiene nada útil.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ALG = 'aes-256-gcm'

function keyFrom(base64: string | undefined): Buffer {
  if (!base64) throw new Error('Falta TOKEN_ENCRYPTION_KEY. Genérala con: pnpm gen:key')
  const key = Buffer.from(base64, 'base64')
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY debe ser de 32 bytes en base64')
  return key
}

export function encrypt(plain: string, keyB64: string | undefined): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALG, keyFrom(keyB64), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.')
}

export function decrypt(payload: string, keyB64: string | undefined): string {
  const [iv, tag, data] = payload.split('.').map((p) => Buffer.from(p, 'base64'))
  if (!iv || !tag || !data) throw new Error('Fichero cifrado corrupto')
  const decipher = createDecipheriv(ALG, keyFrom(keyB64), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

/** Un JSON cifrado en DATA_DIR/<name>.enc */
export class SecureJsonFile<T extends object> {
  readonly path: string

  constructor(
    dataDir: string,
    name: string,
    private readonly keyB64: string | undefined,
  ) {
    this.path = join(dataDir, `${name}.enc`)
  }

  exists() {
    return existsSync(this.path)
  }

  read(): Partial<T> {
    if (!this.exists()) return {}
    return JSON.parse(decrypt(readFileSync(this.path, 'utf8'), this.keyB64)) as Partial<T>
  }

  write(value: Partial<T>) {
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, encrypt(JSON.stringify(value), this.keyB64), { mode: 0o600 })
  }

  update(patch: Partial<T>) {
    this.write({ ...this.read(), ...patch })
  }

  clear() {
    rmSync(this.path, { force: true })
  }
}
