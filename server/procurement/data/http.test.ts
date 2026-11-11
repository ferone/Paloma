import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BROWSER_UA,
  HOST_MIN_INTERVAL_MS,
  HttpError,
  NotReleasedError,
  OfflineError,
  PLAIN_UA,
  __resetRateLimitForTests,
  __setClockForTests,
  hostOf,
  isHttpError,
  isNotReleasedError,
  isOfflineError,
  jsonOf,
  minIntervalFor,
  procFetch,
  redactUrl,
  textOf,
  userAgentFor,
} from './http.js'

interface Call {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}

/** A fake fetch: the handler answers per URL; every call is recorded. Nothing reaches the network. */
function fake(handler: (url: string, init: Call['init']) => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const call = { url, init: (init ?? {}) as Call['init'] }
    calls.push(call)
    return handler(url, call.init)
  }) as unknown as typeof fetch
  return { f, calls }
}

const html = (text: string, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const csv = (text: string) => new Response(text, { status: 200, headers: { 'content-type': 'text/csv' } })
const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } })

const PLACEHOLDER = '<html><body><p>This file is not yet available. Please check back after the scheduled release date/time.</p></body></html>'

// Hosts without a minimum interval keep the suite fast; the spacing test injects a clock.
const U = 'https://files.example.org/oce-wasde-report-data-2026-11.csv'

beforeEach(() => {
  __resetRateLimitForTests()
  __setClockForTests(null)
})

afterEach(() => {
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

describe('procFetch offline', () => {
  it('throws OfflineError before any request when OFFLINE=1 (checked at call time)', async () => {
    const { f, calls } = fake(() => csv('a,b\n1,2\n'))
    await expect(procFetch(U, { fetchImpl: f })).resolves.toMatchObject({ status: 200 })
    vi.stubEnv('OFFLINE', '1')
    const err = await procFetch(U, { fetchImpl: f }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OfflineError)
    expect(isOfflineError(err)).toBe(true)
    expect((err as Error).message).toContain('disabled (OFFLINE=1)')
    expect(calls).toHaveLength(1)
  })
})

describe('procFetch not-released shapes', () => {
  it('a 302 to the apology page is NotReleasedError and the target is never fetched', async () => {
    const { f, calls } = fake(() => redirect('/please_wait/apology.htm'))
    const err = await procFetch('https://www.usda.gov/oce/commodity/wasde/wasde1126.xml', { fetchImpl: f, expect: 'xml' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotReleasedError)
    expect((err as NotReleasedError).reason).toBe('apology_redirect')
    expect(isNotReleasedError(err)).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it("a 200 whose body says 'not yet available' / 'please check back' is NotReleasedError", async () => {
    const { f } = fake(() => html(PLACEHOLDER))
    const e1 = await procFetch(U, { fetchImpl: f, expect: 'text' }).catch((e: unknown) => e)
    expect(e1).toBeInstanceOf(NotReleasedError)
    expect((e1 as NotReleasedError).reason).toBe('placeholder_body')

    const { f: f2 } = fake(() => new Response('Please check back later.', { status: 200, headers: { 'content-type': 'text/plain' } }))
    const e2 = await procFetch(U, { fetchImpl: f2 }).catch((e: unknown) => e)
    expect((e2 as NotReleasedError).reason).toBe('placeholder_body')
  })

  it('an HTML page where a csv / xml / json / zip / pdf was expected is NotReleasedError; html or text accept it', async () => {
    const page = '<!doctype html><html><body>Landing page</body></html>'
    for (const expect_ of ['csv', 'xml', 'json', 'zip', 'pdf'] as const) {
      const { f } = fake(() => html(page))
      const err = await procFetch(U, { fetchImpl: f, expect: expect_ }).catch((e: unknown) => e)
      expect(err, expect_).toBeInstanceOf(NotReleasedError)
      expect((err as NotReleasedError).reason).toBe('html_body')
    }
    const { f: fh } = fake(() => html(page))
    expect(textOf(await procFetch(U, { fetchImpl: fh, expect: 'html' }))).toBe(page)
    // No content-type (a byte body sets none) or text/plain: the body is sniffed.
    const { f: fs } = fake(() => new Response(Buffer.from(page), { status: 200 }))
    const sniffed = await procFetch(U, { fetchImpl: fs, expect: 'csv' }).catch((e: unknown) => e)
    expect((sniffed as NotReleasedError).reason).toBe('html_body')
    const { f: fp } = fake(() => new Response(page, { status: 200, headers: { 'content-type': 'text/plain' } }))
    const plain = await procFetch(U, { fetchImpl: fp, expect: 'xml' }).catch((e: unknown) => e)
    expect((plain as NotReleasedError).reason).toBe('html_body')
    // A real text/plain file is not HTML.
    const { f: ft } = fake(() => new Response('a,b\n1,2\n', { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(textOf(await procFetch(U, { fetchImpl: ft, expect: 'csv' }))).toBe('a,b\n1,2\n')
  })

  it('a 404 is NotReleasedError for a file kind and HttpError for a JSON API or no expectation', async () => {
    const { f } = fake(() => new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } }))
    const file = await procFetch(U, { fetchImpl: f, expect: 'csv' }).catch((e: unknown) => e)
    expect((file as NotReleasedError).reason).toBe('http_404')
    const pdf = await procFetch('https://files.example.org/report.pdf', { fetchImpl: f, expect: 'pdf' }).catch((e: unknown) => e)
    expect((pdf as NotReleasedError).reason).toBe('http_404')

    const api = await procFetch('https://api.example.org/resource.json', { fetchImpl: f, expect: 'json' }).catch((e: unknown) => e)
    expect(api).toBeInstanceOf(HttpError)
    expect((api as HttpError).status).toBe(404)
    const bare = await procFetch('https://api.example.org/resource', { fetchImpl: f }).catch((e: unknown) => e)
    expect(isHttpError(bare)).toBe(true)
  })

  it('a 403 with the browser UA stays an HttpError (the adapter degrades to cached vintages, not "not released")', async () => {
    const { f } = fake(() => html('<html>Access denied</html>', 403))
    const err = await procFetch(U, { fetchImpl: f, expect: 'csv' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(403)
    expect((err as HttpError).body.toString()).toContain('Access denied')
  })
})

describe('procFetch requests and redirects', () => {
  it('sends the browser UA, an Accept for the expected kind, a timeout signal and manual redirects', async () => {
    const { f, calls } = fake(() => csv('x\n'))
    await procFetch(U, { fetchImpl: f, expect: 'csv', headers: { 'X-Extra': '1' } })
    const init = calls[0].init
    expect(init.method).toBe('GET')
    expect(init.headers['User-Agent']).toBe(BROWSER_UA)
    expect(init.headers.Accept).toContain('text/csv')
    expect(init.headers['X-Extra']).toBe('1')
    expect(init.redirect).toBe('manual')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.body).toBeUndefined()
  })

  it('sends the plain client name to the hosts whose bot filter refuses a claimed browser (FRED, BSP), per hop, and a caller header still wins', async () => {
    for (const host of ['fred.stlouisfed.org', 'api.stlouisfed.org', 'stlouisfed.org', 'www.bsp.gov.ph', 'WWW.BSP.GOV.PH']) expect(userAgentFor(host), host).toBe(PLAIN_UA)
    for (const host of ['www.usda.gov', 'apps.fas.usda.gov', 'agtransport.usda.gov', 'openstat.psa.gov.ph', 'api.frankfurter.dev', 'notstlouisfed.org', 'bsp.gov.ph.example.org', '']) expect(userAgentFor(host), host).toBe(BROWSER_UA)
    expect(PLAIN_UA).not.toMatch(/mozilla|chrome|@/i) // never a claimed browser, never a contact address

    const { f, calls } = fake((url) => (url === U ? redirect('https://fred.stlouisfed.org/graph/fredgraph.csv?id=X') : csv('observation_date,X\n2026-01-01,1\n')))
    await procFetch(U, { fetchImpl: f, expect: 'csv' })
    await procFetch('https://www.bsp.gov.ph/statistics/external/day99_data.aspx', { fetchImpl: f, expect: 'html' })
    await procFetch('https://api.stlouisfed.org/fred/series/observations?series_id=X', { fetchImpl: f, headers: { 'user-agent': 'custom/1' } })
    expect(calls.map((c) => [hostOf(c.url), c.init.headers['User-Agent'] ?? c.init.headers['user-agent']])).toEqual([
      ['files.example.org', BROWSER_UA], // the first hop
      ['fred.stlouisfed.org', PLAIN_UA], // the redirect target is judged on its own host
      ['www.bsp.gov.ph', PLAIN_UA],
      ['api.stlouisfed.org', 'custom/1'],
    ])
  })

  it('follows a normal redirect (relative Location resolved) and reports the final URL and content type', async () => {
    const { f, calls } = fake((url) => (url === U ? redirect('/files/final-2026-11.csv', 301) : csv('﻿a,b\r\n1,2\r\n')))
    const res = await procFetch(U, { fetchImpl: f, expect: 'csv' })
    expect(calls.map((c) => c.url)).toEqual([U, 'https://files.example.org/files/final-2026-11.csv'])
    expect(res).toMatchObject({ status: 200, contentType: 'text/csv', finalUrl: 'https://files.example.org/files/final-2026-11.csv' })
    expect(textOf(res)).toBe('a,b\r\n1,2\r\n')
  })

  it("redirect: 'manual' hands the 3xx back (the apology check still applies)", async () => {
    const { f, calls } = fake(() => redirect('https://elsewhere.example.org/x'))
    const res = await procFetch(U, { fetchImpl: f, redirect: 'manual' })
    expect(res).toMatchObject({ status: 302, finalUrl: U })
    expect(calls).toHaveLength(1)
    const { f: fa } = fake(() => redirect('https://www.usda.gov/please_wait/apology.htm'))
    await expect(procFetch(U, { fetchImpl: fa, redirect: 'manual' })).rejects.toBeInstanceOf(NotReleasedError)
  })

  it('gives up after maxRedirects and on a redirect without a Location', async () => {
    const { f } = fake((url) => redirect(`${url}/next`))
    await expect(procFetch(U, { fetchImpl: f, maxRedirects: 3 })).rejects.toThrow(/too many redirects \(3\)/)
    const { f: f2 } = fake(() => new Response(null, { status: 302 }))
    await expect(procFetch(U, { fetchImpl: f2 })).rejects.toBeInstanceOf(HttpError)
  })

  it('POSTs a JSON body with its content type; a 303 continues as a GET, any other redirect of a POST fails', async () => {
    const body = JSON.stringify({ query: [] })
    const { f, calls } = fake((url) => (url.endsWith('/table.px') ? redirect('/result.json', 303) : new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })))
    const res = await procFetch('https://api.example.org/table.px', { fetchImpl: f, method: 'POST', body, expect: 'json' })
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.body).toBe(body)
    expect(calls[0].init.headers['Content-Type']).toBe('application/json')
    expect(calls[1].init.method).toBe('GET')
    expect(calls[1].init.body).toBeUndefined()
    expect(jsonOf<{ ok: boolean }>(res)).toEqual({ ok: true })

    const { f: f302 } = fake(() => redirect('/moved', 302))
    await expect(procFetch('https://api.example.org/table.px', { fetchImpl: f302, method: 'POST', body })).rejects.toBeInstanceOf(HttpError)
  })

  it('explicit headers replace the defaults case-insensitively: a Content-Type is kept on a POST, a lower-case accept replaces Accept', async () => {
    const { f, calls } = fake(() => new Response('ok'))
    await procFetch('https://api.example.org/x', { fetchImpl: f, method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(calls[0].init.headers['content-type']).toBe('application/x-www-form-urlencoded')
    expect(calls[0].init.headers['Content-Type']).toBeUndefined()

    const { f: fa, calls: ca } = fake(() => csv('x\n'))
    await procFetch(U, { fetchImpl: fa, expect: 'csv', headers: { accept: 'application/json', 'user-agent': 'paloma-test/1.0' } })
    const sent = ca[0].init.headers
    expect(Object.keys(sent).filter((k) => k.toLowerCase() === 'accept')).toEqual(['accept'])
    expect(sent.accept).toBe('application/json')
    expect(Object.keys(sent).filter((k) => k.toLowerCase() === 'user-agent')).toEqual(['user-agent'])
    expect(sent['user-agent']).toBe('paloma-test/1.0')
  })
})

describe('per-host spacing', () => {
  it('matches hosts by suffix: usda.gov and psa.gov.ph 1 s, bsp.gov.ph 2 s, everything else unthrottled', () => {
    expect(HOST_MIN_INTERVAL_MS.map(([h]) => h)).toEqual(['usda.gov', 'psa.gov.ph', 'bsp.gov.ph'])
    expect(minIntervalFor('www.usda.gov')).toBe(1_000)
    expect(minIntervalFor('apps.fas.usda.gov')).toBe(1_000)
    expect(minIntervalFor('quickstats.nass.usda.gov')).toBe(1_000)
    expect(minIntervalFor('agtransport.usda.gov')).toBe(1_000)
    expect(minIntervalFor('openstat.psa.gov.ph')).toBe(1_000)
    expect(minIntervalFor('www.bsp.gov.ph')).toBe(2_000)
    expect(minIntervalFor('BSP.GOV.PH')).toBe(2_000)
    expect(minIntervalFor('notusda.gov')).toBe(0)
    expect(minIntervalFor('api.frankfurter.dev')).toBe(0)
    expect(minIntervalFor('')).toBe(0)
    expect(hostOf('https://Apps.FAS.usda.gov/psdonline/x.zip')).toBe('apps.fas.usda.gov')
    expect(hostOf('not a url')).toBe('')
  })

  it('spaces consecutive requests to one host from timestamps, reserving the slot before the wait', async () => {
    let now = 1_000_000
    const slept: number[] = []
    // The fake clock advances when a sleep ENDS (after a microtask), as a real timer would.
    __setClockForTests({
      now: () => now,
      sleep: async (ms) => {
        slept.push(ms)
        await Promise.resolve()
        now += ms
      },
    })
    const { f, calls } = fake(() => csv('x\n'))
    const usda = 'https://apps.fas.usda.gov/psdonline/downloads/psd_grains_pulses_csv.zip'
    await procFetch(usda, { fetchImpl: f })
    await procFetch(usda, { fetchImpl: f })
    await procFetch('https://www.usda.gov/other.csv', { fetchImpl: f }) // another usda.gov host: its own slot
    await procFetch(usda, { fetchImpl: f })
    expect(slept).toEqual([1_000, 1_000])
    expect(calls).toHaveLength(4)

    slept.length = 0
    // Parallel pulls queue instead of bursting: the slot is reserved synchronously.
    const bsp = 'https://www.bsp.gov.ph/statistics/day99_data.aspx'
    await Promise.all([procFetch(bsp, { fetchImpl: f }), procFetch(bsp, { fetchImpl: f }), procFetch(bsp, { fetchImpl: f })])
    expect(slept).toEqual([2_000, 4_000])

    slept.length = 0
    await procFetch('https://api.frankfurter.dev/v1/2024-01-01..2024-12-31?from=USD&to=PHP', { fetchImpl: f })
    await procFetch('https://api.frankfurter.dev/v1/2025-01-01..2025-12-31?from=USD&to=PHP', { fetchImpl: f })
    expect(slept).toEqual([])
  })

  it('never waits when offline: the OFFLINE check comes first', async () => {
    const slept: number[] = []
    __setClockForTests({ now: () => 0, sleep: async (ms) => void slept.push(ms) })
    const { f } = fake(() => csv('x\n'))
    await procFetch('https://www.usda.gov/a.csv', { fetchImpl: f })
    vi.stubEnv('OFFLINE', '1')
    await expect(procFetch('https://www.usda.gov/b.csv', { fetchImpl: f })).rejects.toBeInstanceOf(OfflineError)
    expect(slept).toEqual([])
  })

  it("the real wait is a ref'd timer: an awaited wait must hold a CLI process open (an unref'd one let a live pull exit with code 0 after three files)", async () => {
    let now = 0
    __setClockForTests({ now: () => now }) // the REAL sleep on a controlled clock: the second request waits 20 ms
    const timers: NodeJS.Timeout[] = []
    const realSetTimeout = globalThis.setTimeout
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      const t = realSetTimeout(fn, ms)
      timers.push(t)
      return t
    }) as unknown as typeof setTimeout)
    try {
      const { f, calls } = fake(() => csv('x\n'))
      await procFetch('https://www.usda.gov/a.csv', { fetchImpl: f })
      expect(timers).toHaveLength(0) // the first request to a host never waits
      now = 980
      const pending = procFetch('https://www.usda.gov/b.csv', { fetchImpl: f })
      // The wait is created before procFetch first yields, so it is observable here, still pending.
      expect(timers).toHaveLength(1)
      expect(timers[0].hasRef()).toBe(true)
      expect(calls).toHaveLength(1) // the second request has not started yet
      await pending
      expect(calls).toHaveLength(2)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('body helpers', () => {
  it('textOf strips a BOM; jsonOf parses and names the URL on a bad body', () => {
    const res = { body: Buffer.from('﻿{"a":1}', 'utf8'), finalUrl: 'https://x.example.org/?key=SECRET123&param=p' }
    expect(textOf(res)).toBe('{"a":1}')
    expect(jsonOf(res)).toEqual({ a: 1 })
    const bad = { body: Buffer.from('<html>'), finalUrl: res.finalUrl }
    expect(() => jsonOf(bad)).toThrow(/invalid JSON from https:\/\/x\.example\.org\/\?key=%E2%80%A2%E2%80%A2%E2%80%A2%E2%80%A2&param=p/)
    expect(() => jsonOf(bad)).not.toThrow(/SECRET123/)
  })

  it('redactUrl masks credential-looking query values and leaves the rest alone', () => {
    expect(redactUrl('https://quickstats.nass.usda.gov/api/api_GET/?key=abc123&short_desc=CORN')).not.toContain('abc123')
    expect(redactUrl('https://quickstats.nass.usda.gov/api/api_GET/?key=abc123&short_desc=CORN')).toContain('short_desc=CORN')
    expect(redactUrl('https://api.example.org/x?api_key=1&$$app_token=2')).not.toMatch(/=1|=2/)
    expect(redactUrl('https://api.example.org/x?from=USD')).toBe('https://api.example.org/x?from=USD')
    expect(redactUrl('not a url')).toBe('not a url')
  })

  it('error messages mask credentials in URLs', async () => {
    const { f } = fake(() => new Response('nope', { status: 401 }))
    const err = (await procFetch('https://quickstats.nass.usda.gov/api/api_GET/?key=TOPSECRET&x=1', { fetchImpl: f, expect: 'json' }).catch((e: unknown) => e)) as Error
    expect(err.message).toContain('HTTP 401')
    expect(err.message).not.toContain('TOPSECRET')
  })
})
