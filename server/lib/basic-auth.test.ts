import express from 'express'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { authorized, basicAuth, parseCredentials } from './basic-auth.js'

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
