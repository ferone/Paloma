import express from 'express'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { authorized, basicAuth, checkRequest, FailureThrottle, parseCredentials, remoteForbidden } from './basic-auth.js'

const b64 = (s: string) => 'Basic ' + Buffer.from(s).toString('base64')

describe('parseCredentials', () => {
  it('splits on the first colon, so a password may contain colons', () => {
    expect(parseCredentials('monica:a:b')).toEqual({ user: 'monica', pass: 'a:b' })
  })
  it('rejects unset, empty-user and empty-password values', () => {
    expect(parseCredentials(undefined)).toBeNull()
    expect(parseCredentials(':pass')).toBeNull()
    expect(parseCredentials('user:')).toBeNull()
    expect(parseCredentials('nocolon')).toBeNull()
  })
})

describe('authorized', () => {
  const creds = { user: 'monica', pass: 'acinom' }
  it('accepts the exact pair only', () => {
    expect(authorized(b64('monica:acinom'), creds)).toBe(true)
    expect(authorized(b64('monica:wrong'), creds)).toBe(false)
    expect(authorized(b64('other:acinom'), creds)).toBe(false)
    expect(authorized(b64('monica:acinomX'), creds)).toBe(false)
    expect(authorized('Bearer x', creds)).toBe(false)
    expect(authorized(undefined, creds)).toBe(false)
  })
})

describe('FailureThrottle / checkRequest', () => {
  const creds = { user: 'monica', pass: 'acinom' }
  const opts = { windowMs: 1000, maxPerIp: 3, maxGlobal: 5 }

  it('locks an IP after repeated wrong passwords, then lets it retry after the window', () => {
    let t = 0
    const th = new FailureThrottle(opts, () => t)
    for (let i = 0; i < 3; i++) expect(checkRequest(b64('monica:x'), 'a', creds, th)).toEqual({ ok: false, status: 401 })
    // Locked: even the right password is refused until the window passes.
    expect(checkRequest(b64('monica:acinom'), 'a', creds, th)).toMatchObject({ ok: false, status: 429 })
    expect(checkRequest(b64('monica:acinom'), 'b', creds, th)).toEqual({ ok: true })
    t = 1001
    expect(checkRequest(b64('monica:acinom'), 'a', creds, th)).toEqual({ ok: true })
  })

  it('does not count the browser\'s first request without credentials', () => {
    const th = new FailureThrottle(opts, () => 0)
    for (let i = 0; i < 10; i++) checkRequest(undefined, 'a', creds, th)
    expect(checkRequest(b64('monica:acinom'), 'a', creds, th)).toEqual({ ok: true })
  })

  it('caps guesses spread over many IPs', () => {
    const th = new FailureThrottle(opts, () => 0)
    for (let i = 0; i < 5; i++) checkRequest(b64('monica:x'), `ip${i}`, creds, th)
    expect(checkRequest(b64('monica:acinom'), 'fresh', creds, th)).toMatchObject({ ok: false, status: 429 })
  })
})

describe('remoteForbidden', () => {
  it('refuses paid, long-running and configuration calls', () => {
    for (const url of [
      '/api/marketdata/databento/backfill',
      '/api/marketdata/databento/estimate',
      '/api/jobs/marketdata.yahoo/run',
      '/api/marketdata/schedule/run',
      '/api/ml/train',
      '/api/macro/refresh',
      '/api/quant/recompute',
      '/api/procurement/forecast/run',
      '/api/procurement/data/refresh/',
      '/api/settings/secrets/OPENROUTER_API_KEY',
      '/api/admin/pin',
    ]) expect(remoteForbidden('POST', url), url).toBe(true)
    expect(remoteForbidden('PUT', '/api/settings/general')).toBe(true)
  })
  it('cannot be dodged by case, encoding, dot segments or repeated slashes', () => {
    for (const url of [
      '/API/ML/TRAIN',
      '/api/Marketdata/Databento/backfill',
      '//api//ml//train',
      '/api/ml/tr%61in',
      '/api/x/../ml/train',
      '/api/ml/train?x=1',
      '/api%2Fml%2Ftrain',
      '/api/ml/train%',
    ]) expect(remoteForbidden('post', url), url).toBe(true)
  })
  it('allows reads, AI readings and ordinary page calls', () => {
    expect(remoteForbidden('GET', '/api/jobs/marketdata.yahoo/run')).toBe(false)
    expect(remoteForbidden('POST', '/api/ai/analyst/read')).toBe(false)
    expect(remoteForbidden('POST', '/api/ai/chat')).toBe(false)
    expect(remoteForbidden('POST', '/api/procurement/landed-cost/quote')).toBe(false)
    expect(remoteForbidden('POST', '/src/main.tsx')).toBe(false)
  })
})

describe('basicAuth middleware', () => {
  let close: (() => void) | undefined
  afterEach(() => close?.())

  async function serve(raw: string | undefined) {
    const app = express()
    const mw = basicAuth(raw)
    if (mw) app.use(mw)
    app.get('/api/health', (_req, res) => res.json({ ok: true }))
    app.get('/api/data', (_req, res) => res.json({ secret: 1 }))
    const server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    close = () => server.close()
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  it('is off when unset', async () => {
    expect(basicAuth(undefined)).toBeNull()
    const base = await serve(undefined)
    expect((await fetch(`${base}/api/data`)).status).toBe(200)
  })

  it('refuses to build from a malformed value instead of failing open', () => {
    expect(() => basicAuth('monica')).toThrow(/user:password/)
  })

  it('challenges without credentials, admits with them, leaves health open', async () => {
    const base = await serve('monica:acinom')
    const denied = await fetch(`${base}/api/data`)
    expect(denied.status).toBe(401)
    expect(denied.headers.get('www-authenticate')).toMatch(/^Basic realm=/)
    expect((await fetch(`${base}/api/data`, { headers: { authorization: b64('monica:nope') } })).status).toBe(401)
    expect((await fetch(`${base}/api/data`, { headers: { authorization: b64('monica:acinom') } })).status).toBe(200)
    expect((await fetch(`${base}/api/health`)).status).toBe(200)
  })
})
