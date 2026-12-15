// Servidor local de un solo uso para recibir el `code` de OAuth. Escucha solo en 127.0.0.1 y se cierra al terminar.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'

export function waitForOAuthCode(port: number, expectedState: () => string | undefined, timeoutMs = 5 * 60_000) {
  return new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
      if (url.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const code = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      const error = url.searchParams.get('error')
      const finish = (status: number, msg: string) => {
        res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(msg)
        clearTimeout(timer)
        server.close()
      }
      if (error) return finish(400, `Error: ${error}`), reject(new Error(`OAuth: ${error}`))
      const expected = expectedState()
      if (expected && state !== expected) return finish(400, 'State inválido'), reject(new Error('State OAuth inválido (posible CSRF)'))
      if (!code) return finish(400, 'Falta code'), reject(new Error('Callback sin code'))
      finish(200, 'Listo. Ya puedes cerrar esta pestaña y volver a la terminal.')
      resolve(code)
    })
    const timer = setTimeout(() => {
      server.close()
      reject(new Error('Tiempo de espera agotado'))
    }, timeoutMs)
    server.listen(port, '127.0.0.1')
  })
}

export function openInBrowser(url: string) {
  console.log(`\nAbre esta URL para autorizar:\n${url}\n`)
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  spawn(cmd, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}
