import { timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

// HTTP Basic auth for a demo instance published through a tunnel (docs/DEMO.md).
// Off unless DEMO_BASIC_AUTH="user:pass" is set; when set, EVERY request needs it.
// It never looks at Host or CF-* headers: a tunnel connector reaches the server
// from 127.0.0.1, so "skip auth for local requests" would let the internet in.
// /api/health stays open so a launcher can see the server is up (it returns no data).

/** Parse "user:pass" (the password may contain ':'); null when unset or malformed. */
export function parseCredentials(raw: string | undefined): { user: string; pass: string } | null {
  if (!raw) return null
  const i = raw.indexOf(':')
  if (i <= 0 || i === raw.length - 1) return null
  return { user: raw.slice(0, i), pass: raw.slice(i + 1) }
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  // Compare equal-length buffers only; the length check leaks nothing useful here.
  return x.length === y.length && timingSafeEqual(x, y)
}

/** True when the Authorization header carries exactly these credentials. */
export function authorized(header: string | undefined, creds: { user: string; pass: string }): boolean {
  if (!header?.startsWith('Basic ')) return false
  const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
  const got = parseCredentials(decoded)
  if (!got) return false
  // Evaluate both so a wrong user and a wrong password take the same time.
  const userOk = sameText(got.user, creds.user)
  const passOk = sameText(got.pass, creds.pass)
  return userOk && passOk
}

/** Express middleware, or null when DEMO_BASIC_AUTH is not configured. */
export function basicAuth(raw = process.env.DEMO_BASIC_AUTH): ((req: Request, res: Response, next: NextFunction) => void) | null {
  if (raw === undefined || raw === '') return null
  const creds = parseCredentials(raw)
  // Set but unusable: refuse to start rather than serve the app unprotected.
  if (!creds) throw new Error('DEMO_BASIC_AUTH must be "user:password"')
  return (req, res, next) => {
    if (req.path === '/api/health' || authorized(req.get('authorization'), creds)) return next()
    res.set('WWW-Authenticate', 'Basic realm="Real Assets Dashboard", charset="UTF-8"')
    res.status(401).send('Authentication required')
  }
}
