// Demo gate (docs/DEMO.md): a password in front of the RUNNING dev app, for a Cloudflare Tunnel.
//
//   internet → https://<host> → cloudflared → THIS (127.0.0.1:3200, Basic auth) → Vite dev (127.0.0.1:5173) → API (:3001)
//
// The dev app itself is untouched: localhost:5173 keeps working without a password, and every
// feature you build shows up for the visitor on their next page load.
//
//   DEMO_BASIC_AUTH=user:pass  npx tsx scripts/demo/proxy.ts
//   env: DEMO_PROXY_PORT (3200), DEMO_TARGET_PORT (5173)
//
// From the internet the gate also refuses actions that spend money or start long jobs (Databento
// pulls, job/ML/refresh runs) and any change to settings or the admin PIN: those stay local-only.
import http from 'node:http'
import net from 'node:net'
import { readFileSync } from 'node:fs'
import { CHALLENGE, checkRequest, demoCredentials, FailureThrottle, remoteForbidden } from '../../server/lib/basic-auth.js'

const PORT = Number(process.env.DEMO_PROXY_PORT || 3200)
const TARGET_PORT = Number(process.env.DEMO_TARGET_PORT || 5173)
// 127.0.0.1, never localhost: on this machine ::1:5173 belongs to ANOTHER project's Vite.
const TARGET_HOST = '127.0.0.1'

// DEMO_AUTH_FILE (one line, user:password) keeps the password out of every process environment —
// the API must NOT see DEMO_BASIC_AUTH, or it turns on its own check and rejects what this gate forwards.
const authFile = process.env.DEMO_AUTH_FILE
const creds = demoCredentials(authFile ? readFileSync(authFile, 'utf8') : process.env.DEMO_BASIC_AUTH)
if (!creds) {
  console.error('No credentials: set DEMO_AUTH_FILE (or DEMO_BASIC_AUTH) to "user:password"; refusing to publish the app without a password.')
  process.exit(1)
}
const throttle = new FailureThrottle()

/** The visitor's address as Cloudflare saw it (only cloudflared can reach this loopback port). */
function clientIp(req: http.IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip']
  return (Array.isArray(cf) ? cf[0] : cf) || req.socket.remoteAddress || 'unknown'
}

/** Headers for the dev server: no password downstream, and the Host Vite expects. */
function forwardHeaders(req: http.IncomingMessage): http.OutgoingHttpHeaders {
  const headers = { ...req.headers }
  delete headers.authorization
  headers.host = `${TARGET_HOST}:${TARGET_PORT}`
  return headers
}

function gate(req: http.IncomingMessage): { ok: true } | { ok: false; status: number; headers: Record<string, string>; body: string } {
  const d = checkRequest(req.headers.authorization, clientIp(req), creds!, throttle)
  if (!d.ok && d.status === 429) {
    return { ok: false, status: 429, headers: { 'Retry-After': String(d.retryAfterSec) }, body: 'Too many failed sign-ins; try again later' }
  }
  if (!d.ok) return { ok: false, status: 401, headers: { 'WWW-Authenticate': CHALLENGE }, body: 'Authentication required' }
  if (remoteForbidden(req.method ?? 'GET', req.url ?? '/')) {
    return {
      ok: false,
      status: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'demo_read_only', message: 'Not available in the online demo' }),
    }
  }
  return { ok: true }
}

const server = http.createServer((req, res) => {
  const g = gate(req)
  if (!g.ok) {
    res.writeHead(g.status, { 'Content-Type': 'text/plain; charset=utf-8', ...g.headers })
    res.end(g.body)
    return
  }
  const upstream = http.request(
    { host: TARGET_HOST, port: TARGET_PORT, method: req.method, path: req.url, headers: forwardHeaders(req) },
    (up) => {
      // Keep everything private: a CDN must never hand a cached page to someone without the password.
      const headers = { ...up.headers, 'cache-control': 'private, no-store' }
      res.writeHead(up.statusCode ?? 502, headers)
      up.pipe(res) // streams, so the assistant's server-sent events arrive as they are written
    },
  )
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('The dashboard is restarting or offline — try again in a minute.')
  })
  req.pipe(upstream)
})

// Vite's hot-reload websocket: same gate, then a raw byte pipe.
server.on('upgrade', (req, socket, head) => {
  const g = gate(req)
  if (!g.ok) {
    socket.end(`HTTP/1.1 ${g.status} Denied\r\nConnection: close\r\n\r\n`)
    return
  }
  const up = net.connect(TARGET_PORT, TARGET_HOST, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (const [k, v] of Object.entries(forwardHeaders(req))) {
      for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined) lines.push(`${k}: ${one}`)
    }
    up.write(lines.join('\r\n') + '\r\n\r\n')
    if (head.length) up.write(head)
    up.pipe(socket)
    socket.pipe(up)
  })
  up.on('error', () => socket.destroy())
  socket.on('error', () => up.destroy())
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Demo gate on http://127.0.0.1:${PORT} → http://${TARGET_HOST}:${TARGET_PORT} (user "${creds.user}")`)
})
