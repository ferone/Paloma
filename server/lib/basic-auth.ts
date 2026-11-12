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

/**
 * Throttle for WRONG credentials (a request with no Authorization header is just the browser's
 * first try, before it shows the login box, and is not counted). A demo password can be short,
 * so guessing is capped per client IP and, against guesses spread over many IPs, globally.
 */
export class FailureThrottle {
  private perIp = new Map<string, number[]>()
  private global: number[] = []

  constructor(
    private readonly opts = { windowMs: 15 * 60_000, maxPerIp: 10, maxGlobal: 100 },
    private readonly now = () => Date.now(),
  ) {}

  private recent(list: number[]): number[] {
    const since = this.now() - this.opts.windowMs
    return list.filter((t) => t > since)
  }

  /** Milliseconds this client must wait, 0 when it may try. */
  blockedForMs(ip: string): number {
    this.global = this.recent(this.global)
    const mine = this.recent(this.perIp.get(ip) ?? [])
    if (mine.length) this.perIp.set(ip, mine)
    else this.perIp.delete(ip)
    const wait = (list: number[]) => list[0] + this.opts.windowMs - this.now()
    if (mine.length >= this.opts.maxPerIp) return wait(mine)
    if (this.global.length >= this.opts.maxGlobal) return wait(this.global)
    return 0
  }

  fail(ip: string): void {
    const t = this.now()
    this.global.push(t)
    this.perIp.set(ip, [...(this.perIp.get(ip) ?? []), t])
  }
}

export type AuthDecision = { ok: true } | { ok: false; status: 401 | 429; retryAfterSec?: number }

/** The whole gate in one place, shared by the Express middleware and the demo proxy (scripts/demo). */
export function checkRequest(
  header: string | undefined,
  ip: string,
  creds: { user: string; pass: string },
  throttle: FailureThrottle,
): AuthDecision {
  const blocked = throttle.blockedForMs(ip)
  if (blocked > 0) return { ok: false, status: 429, retryAfterSec: Math.ceil(blocked / 1000) }
  if (authorized(header, creds)) return { ok: true }
  if (header) throttle.fail(ip)
  return { ok: false, status: 401 }
}

/**
 * API calls a REMOTE demo visitor may not make (scripts/demo/proxy.ts): anything that spends money
 * or starts a long job (Databento pulls; job, ML, refresh and recompute runs) and any change to
 * settings or the admin PIN. Reads, the AI analyst and the assistant stay available.
 */
export function remoteForbidden(method: string, url: string): boolean {
  const m = method.toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false
  // Match the path the way the router will see it: Express routes are case-insensitive and
  // tolerate encoded characters, dot segments and repeated slashes, so normalize all of those.
  let path: string
  try {
    // Concatenate, not new URL(url, base): a leading '//' would otherwise parse as a host name.
    path = decodeURIComponent(new URL('http://gate.local' + (url.startsWith('/') ? url : `/${url}`)).pathname)
  } catch {
    return true // undecodable: refuse rather than guess
  }
  path = path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '').toLowerCase()
  if (!path.startsWith('/api/')) return false
  return (
    /^\/api\/(settings|admin)(\/|$)/.test(path) ||
    /^\/api\/marketdata\/databento(\/|$)/.test(path) ||
    /\/(run|refresh|train|infer|recompute|backfill)$/.test(path)
  )
}

export const CHALLENGE ='Basic realm="Real Assets Dashboard", charset="UTF-8"'

/** Parse DEMO_BASIC_AUTH; undefined when unset, throws when set but unusable (never fail open). */
export function demoCredentials(raw = process.env.DEMO_BASIC_AUTH): { user: string; pass: string } | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const creds = parseCredentials(raw.trim())
  if (!creds) throw new Error('DEMO_BASIC_AUTH must be "user:password"')
  return creds
}

/** Express middleware, or null when DEMO_BASIC_AUTH is not configured. */
export function basicAuth(raw = process.env.DEMO_BASIC_AUTH): ((req: Request, res: Response, next: NextFunction) => void) | null {
  const creds = demoCredentials(raw)
  if (!creds) return null
  const throttle = new FailureThrottle()
  return (req, res, next) => {
    if (req.path === '/api/health') return next()
    const d = checkRequest(req.get('authorization'), req.ip ?? 'unknown', creds, throttle)
    if (d.ok) return next()
    if (d.status === 429) {
      res.set('Retry-After', String(d.retryAfterSec))
      res.status(429).send('Too many failed sign-ins; try again later')
      return
    }
    res.set('WWW-Authenticate', CHALLENGE)
    res.status(401).send('Authentication required')
  }
}
