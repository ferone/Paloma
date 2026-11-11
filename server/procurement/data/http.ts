// Offline-aware HTTP for the procurement data adapters (Stage 7). Every network call of
// server/procurement/data/* goes through procFetch, which
//   • throws OfflineError when process.env.OFFLINE === '1' — checked at CALL time, never at
//     import time, so the e2e API (OFFLINE=1) can load every adapter and still never reach
//     the network (the Yahoo service precedent: 'disabled (OFFLINE=1)');
//   • sends the User-Agent each host accepts: a browser one by default (usda.gov answers 403 to
//     anything else) and the plain client name to the hosts whose bot filter refuses a claimed
//     browser that is not one (PLAIN_UA_HOSTS: FRED holds such a request until it times out,
//     BSP answers 403 — both observed live from Node on 2026-11-11);
//   • follows redirects by hand, so a 302 to USDA's please_wait/apology.htm page is
//     reported as NotReleasedError instead of being parsed as data;
//   • recognises the other "not released" shapes research 21 found: a 200 whose body is the
//     'This file is not yet available … please check back' placeholder, an HTML page where a
//     csv/xml/json/zip/pdf was expected, and a 404 for a release FILE (csv/xml/zip/pdf) —
//     a 404 from a JSON API (expect 'json' or no expect) stays an HttpError;
//   • spaces requests per host from timestamps (usda.gov 1 s, psa.gov.ph 1 s, bsp.gov.ph 2 s):
//     the slot is reserved synchronously so parallel pulls queue instead of bursting, and the
//     wait is an ordinary (ref'd) timer — the caller awaits it, so it must hold a CLI process
//     open until the next request starts.
// A fetchImpl can be injected (tests use a fake; nothing here touches the network in a test).

export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

/** The honest client name, for hosts that refuse a claimed browser (PLAIN_UA_HOSTS). No contact detail on purpose. */
export const PLAIN_UA = 'Paloma/1.0 (procurement data refresh)'

/**
 * Hosts (by domain suffix) that are sent PLAIN_UA instead of the browser User-Agent. Observed
 * live from Node on 2026-11-11: fred.stlouisfed.org answers a plain client in ~1 s and never
 * answers the Chrome string (every FRED series timed out); www.bsp.gov.ph (Akamai) answers the
 * plain client 200 and both the Chrome string and Node's default 'node' agent 403.
 */
export const PLAIN_UA_HOSTS: readonly string[] = ['stlouisfed.org', 'bsp.gov.ph']

/** The User-Agent procFetch sends to a host unless the caller passes its own. PURE. */
export function userAgentFor(host: string): string {
  const h = host.toLowerCase()
  return PLAIN_UA_HOSTS.some((suffix) => h === suffix || h.endsWith(`.${suffix}`)) ? PLAIN_UA : BROWSER_UA
}

export type ExpectKind = 'csv' | 'json' | 'xml' | 'pdf' | 'html' | 'zip' | 'text'

export type NotReleasedReason = 'apology_redirect' | 'placeholder_body' | 'html_body' | 'http_404'

/** Thrown before any request when OFFLINE=1: the job reports the source as 'skipped (offline)'. */
export class OfflineError extends Error {
  readonly url: string
  constructor(url: string) {
    super(`${hostOf(url) || 'network'} disabled (OFFLINE=1)`)
    this.name = 'OfflineError'
    this.url = url
  }
}

/** The file is not published yet (or no longer under this name): never data, never a crash. */
export class NotReleasedError extends Error {
  readonly url: string
  readonly reason: NotReleasedReason
  constructor(url: string, reason: NotReleasedReason, detail?: string) {
    super(`not released: ${NOT_RELEASED_TEXT[reason]}${detail ? ` (${detail})` : ''} @ ${redactUrl(url)}`)
    this.name = 'NotReleasedError'
    this.url = url
    this.reason = reason
  }
}

const NOT_RELEASED_TEXT: Record<NotReleasedReason, string> = {
  apology_redirect: 'redirected to the apology page',
  placeholder_body: 'placeholder body',
  html_body: 'HTML page instead of the file',
  http_404: 'HTTP 404',
}

/** A non-2xx answer that is not a "not released" shape (403 with the browser UA, 500, a JSON API's 404, …). */
export class HttpError extends Error {
  readonly url: string
  readonly status: number
  readonly contentType: string
  readonly body: Buffer
  constructor(url: string, status: number, contentType: string, body: Buffer) {
    super(`HTTP ${status} @ ${redactUrl(url)}`)
    this.name = 'HttpError'
    this.url = url
    this.status = status
    this.contentType = contentType
    this.body = body
  }
}

export const isOfflineError = (e: unknown): e is OfflineError => e instanceof OfflineError
export const isNotReleasedError = (e: unknown): e is NotReleasedError => e instanceof NotReleasedError
export const isHttpError = (e: unknown): e is HttpError => e instanceof HttpError

export interface FetchOpts {
  method?: 'GET' | 'POST'
  /** Request body (POST). A string body defaults to Content-Type application/json. */
  body?: string | Uint8Array
  /** Extra headers; they win over the defaults (User-Agent, Accept), matched case-insensitively. */
  headers?: Record<string, string>
  /** Accept header; defaults from `expect`. */
  accept?: string
  /** Per hop. Default 30 s. */
  timeoutMs?: number
  /** 'manual' returns a 3xx as the response instead of following it (the apology check still applies). Default 'follow'. */
  redirect?: 'follow' | 'manual'
  /** Default 5. */
  maxRedirects?: number
  fetchImpl?: typeof fetch
  /** What the caller will parse: drives the Accept header and the "not released" checks. */
  expect?: ExpectKind
}

export interface ProcResponse {
  status: number
  /** Lower-cased Content-Type header ('' when absent). */
  contentType: string
  body: Buffer
  /** The URL that answered (after redirects). */
  finalUrl: string
}

const ACCEPT: Record<ExpectKind, string> = {
  csv: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
  json: 'application/json,text/plain;q=0.9,*/*;q=0.8',
  xml: 'application/xml,text/xml;q=0.9,*/*;q=0.8',
  pdf: 'application/pdf,*/*;q=0.8',
  zip: 'application/zip,application/octet-stream;q=0.9,*/*;q=0.8',
  html: 'text/html,application/xhtml+xml,*/*;q=0.8',
  text: '*/*',
}

/** Kinds that name a published FILE: a 404 means "not released under this name". */
const FILE_KINDS: ReadonlySet<ExpectKind> = new Set<ExpectKind>(['csv', 'xml', 'zip', 'pdf'])
/** Kinds for which an HTML page can never be the data. */
const NOT_HTML_KINDS: ReadonlySet<ExpectKind> = new Set<ExpectKind>(['csv', 'xml', 'json', 'zip', 'pdf'])

const PLACEHOLDER_RE = /this file is not yet available|please check back/i
const PLACEHOLDER_SCAN_BYTES = 8192

// --- Per-host spacing --------------------------------------------------------------

/** Minimum spacing between requests, by host suffix. Hosts not listed are not throttled. */
export const HOST_MIN_INTERVAL_MS: readonly (readonly [suffix: string, ms: number])[] = [
  ['usda.gov', 1_000],
  ['psa.gov.ph', 1_000],
  ['bsp.gov.ph', 2_000],
]

/** Lower-cased hostname of a URL ('' when it does not parse). PURE. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Minimum interval (ms) for a host: the suffix table, matched on the host or any sub-domain of it. PURE. */
export function minIntervalFor(host: string): number {
  const h = host.toLowerCase()
  for (const [suffix, ms] of HOST_MIN_INTERVAL_MS) if (h === suffix || h.endsWith(`.${suffix}`)) return ms
  return 0
}

interface Clock {
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const realClock: Clock = {
  now: () => Date.now(),
  // A ref'd timer on purpose: the caller AWAITS this wait, and in a CLI nothing else holds the
  // event loop open between two requests — an unref'd timer let `proc:data` exit with code 0 in
  // the middle of a pull (the live WASDE backfill stopped silently after three monthly files).
  // The wait is at most one host interval (≤ 2 s), so it never delays a shutdown noticeably.
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}
let clock: Clock = realClock

/** host → the earliest instant (ms) the next request to it may start. */
const nextSlot = new Map<string, number>()

/** Reserve the next slot for a host synchronously; returns how long to wait before sending. */
function reserveSlot(host: string): number {
  const interval = minIntervalFor(host)
  if (interval <= 0) return 0
  const now = clock.now()
  const start = Math.max(now, nextSlot.get(host) ?? 0)
  nextSlot.set(host, start + interval)
  return start - now
}

/** Test hook: a fake clock (null restores the real one) — tests assert the computed waits without sleeping. */
export function __setClockForTests(c: Partial<Clock> | null): void {
  clock = c ? { ...realClock, ...c } : realClock
}

/** Test hook: forget every host's reservation. */
export function __resetRateLimitForTests(): void {
  nextSlot.clear()
}

// --- The fetch ---------------------------------------------------------------------

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** Query parameters that carry credentials (NASS `key`, Socrata `$$app_token`, generic api_key/token). */
const SENSITIVE_PARAM = /^\$*(key|api[_-]?key|apikey|token|app[_-]?token|access[_-]?token|secret|password)$/i

/** A URL safe for logs and error messages: query values that look like credentials are masked. PURE. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url)
    let changed = false
    for (const k of [...u.searchParams.keys()]) {
      if (SENSITIVE_PARAM.test(k)) {
        u.searchParams.set(k, '••••')
        changed = true
      }
    }
    return changed ? u.toString() : url
  } catch {
    return url
  }
}

const contentTypeOf = (res: Response): string => (res.headers.get('content-type') ?? '').toLowerCase()

/** text/html by header, or an HTML document sniffed behind a missing / text/plain content type. */
function looksHtml(contentType: string, body: Buffer): boolean {
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) return true
  if (contentType && !contentType.startsWith('text/plain')) return false
  const head = body.subarray(0, 512).toString('utf8').trimStart().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html')
}

/**
 * Fetch a URL for an adapter. Throws OfflineError (OFFLINE=1), NotReleasedError (apology
 * redirect, placeholder body, HTML where a file was expected, 404 for a file kind), HttpError
 * (any other non-2xx), or the underlying network/timeout error. Redirects are followed for GET
 * (and a 303 after a POST, as a GET); any other redirect of a POST is an HttpError.
 */
export async function procFetch(url: string, opts: FetchOpts = {}): Promise<ProcResponse> {
  if (process.env.OFFLINE === '1') throw new OfflineError(url)
  const f = opts.fetchImpl ?? globalThis.fetch
  const expect = opts.expect
  const maxRedirects = opts.maxRedirects ?? 5
  const timeoutMs = opts.timeoutMs ?? 30_000
  let current = url
  let method: 'GET' | 'POST' = opts.method ?? 'GET'
  let body = opts.body

  for (let hop = 0; ; hop++) {
    const wait = reserveSlot(hostOf(current))
    if (wait > 0) await clock.sleep(wait)

    // A caller's header replaces the default of the same name whatever its casing ('accept'
    // next to 'Accept' would otherwise be sent as one comma-joined header).
    const extra = opts.headers ?? {}
    const overridden = new Set(Object.keys(extra).map((k) => k.toLowerCase()))
    const defaults: [string, string][] = [
      ['User-Agent', userAgentFor(hostOf(current))],
      ['Accept', opts.accept ?? ACCEPT[expect ?? 'text']],
    ]
    const headers: Record<string, string> = {
      ...Object.fromEntries(defaults.filter(([k]) => !overridden.has(k.toLowerCase()))),
      ...extra,
    }
    if (method === 'POST' && body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = typeof body === 'string' ? 'application/json' : 'application/octet-stream'
    }

    const res = await f(current, {
      method,
      headers,
      body: method === 'POST' ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location')
      let target: string | null = null
      if (location) {
        try {
          target = new URL(location, current).toString()
        } catch {
          target = null
        }
      }
      if (target && /apology\.htm/i.test(target)) throw new NotReleasedError(url, 'apology_redirect', `${res.status} → ${redactUrl(target)}`)
      const contentType = contentTypeOf(res)
      const buf = Buffer.from(await res.arrayBuffer())
      if (opts.redirect === 'manual') return { status: res.status, contentType, body: buf, finalUrl: current }
      if (!target) throw new HttpError(current, res.status, contentType, buf)
      if (hop >= maxRedirects) throw new Error(`too many redirects (${maxRedirects}) @ ${redactUrl(url)}`)
      if (method === 'POST') {
        if (res.status !== 303) throw new HttpError(current, res.status, contentType, buf)
        method = 'GET'
        body = undefined
      }
      current = target
      continue
    }

    const contentType = contentTypeOf(res)
    const buf = Buffer.from(await res.arrayBuffer())
    if (res.status === 404 && expect !== undefined && FILE_KINDS.has(expect)) throw new NotReleasedError(url, 'http_404')
    if (res.status >= 400) throw new HttpError(current, res.status, contentType, buf)

    const textish = contentType.startsWith('text/') || contentType.includes('html') || contentType.includes('json') || contentType.includes('xml') || expect === 'text' || expect === 'html'
    if (textish && PLACEHOLDER_RE.test(buf.subarray(0, PLACEHOLDER_SCAN_BYTES).toString('utf8'))) throw new NotReleasedError(url, 'placeholder_body')
    if (expect !== undefined && NOT_HTML_KINDS.has(expect) && looksHtml(contentType, buf)) throw new NotReleasedError(url, 'html_body', `content-type ${contentType || 'missing'}`)

    return { status: res.status, contentType, body: buf, finalUrl: current }
  }
}

/** The body as UTF-8 text with a leading BOM stripped. PURE. */
export function textOf(res: Pick<ProcResponse, 'body'>): string {
  const s = res.body.toString('utf8')
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

/** The body parsed as JSON; the error names the URL (credentials masked). PURE. */
export function jsonOf<T = unknown>(res: Pick<ProcResponse, 'body' | 'finalUrl'>): T {
  try {
    return JSON.parse(textOf(res)) as T
  } catch (e) {
    throw new Error(`invalid JSON from ${redactUrl(res.finalUrl)}: ${e instanceof Error ? e.message : String(e)}`)
  }
}
