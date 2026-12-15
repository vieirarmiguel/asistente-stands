// Genera TOKEN_ENCRYPTION_KEY. Cópiala a .env y guárdala en tu gestor de contraseñas.
import { randomBytes } from 'node:crypto'

console.log(`TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
