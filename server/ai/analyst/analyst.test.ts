import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { ANALYST_LIMITS, summaryDigest, type AiAnalysis, type AnalystReadResponse } from '../../../shared/analyst.js'
import { useTestDb, getDb } from '../../db/client.js'
import { mountRoutes } from '../../routes/index.js'
import { PAGE_CLOSE, PAGE_OPEN, serverBlocks } from '../assistant/context.js'
import { monthSpendUsd } from '../assistant/budget.js'
import { normalizeAnalysis } from './normalize.js'
import { canonical, corpusKeys, numberKeys } from './numbers.js'
import { ANALYST_RULES, buildAnalystMessages } from './prompt.js'
import { __resetProvidersForTests, registerBlockProvider } from './providers.js'
import { findFresh, findLatest, getAnalysis, insertAnalysis } from './repo.js'
import { __setAnalystDeps } from './router.js'
import { cacheKey, generate, nothingToRead, parseRead, scopeFor } from './service.js'

// A fake OpenRouter: one JSON reply, OpenRouter's usage shape (cost in USD).
const reply = (content: string, finish = 'stop') =>
  vi.fn(async () => Response.json({ model: 'anthropic/claude-sonnet-4.6', choices: [{ message: { content }, finish_reason: finish }], usage: { total_tokens: 900, cost: 0.004 } }))

const BLOCK_TEXT = 'PROCUREMENT PRICES: corn Dec-26 settled at 442.25 ¢/bu on 2026-11-06; open interest 720,380; wheat/corn ratio 1.34.'
const SUMMARY = 'Front 442.25¢ · OI 720,380 · wheat/corn 1.34 · section Prices'
const GOOD = JSON.stringify({
  headline: 'Corn settled at 442.25 with heavy open interest',
  reading: [
    { text: 'Corn settled at 442.25 on 2026-11-06 with open interest of 720,380 contracts.', numbers: ['442.25', '2026-11-06', '720,380'] },
    { text: 'The wheat/corn ratio sits at 1.34, below its 1.35 long-run average.', numbers: ['1.34', '1.35'] },
  ],
  caveats: ['No COT block was available'],
  watch: ['A close above 450'],
  confidence: 'medium',
})

function registerTestProvider() {
  registerBlockProvider('proctest', () => [{ name: 'Procurement prices', present: true, asOf: '2026-11-06', text: BLOCK_TEXT, urls: [] }])
}

describe('numbers and normalisation (pure)', () => {
  it('canonicalises figures the way they are compared', () => {
    expect(canonical('2.90%')).toBe('2.9')
    expect(canonical('−0.72')).toBe('-0.72')
    expect(canonical('$1,234')).toBe('1234')
    expect(canonical('2026-09-28')).toBe('2026-09-28')
    expect(canonical('+0.4%')).toBe('0.4')
    expect(canonical('72bp')).toBe('72')
    expect(canonical('n/a')).toBeNull()
  })

  it('finds every date and number in a text without splitting dates', () => {
    const k = numberKeys('NAV $1,234,567 (+0.4%), as of 2026-09-30; z 2.90; chg −1.5')
    expect(k).toEqual(new Set(['2026-09-30', '1234567', '0.4', '2.9', '-1.5']))
    expect(corpusKeys([BLOCK_TEXT], SUMMARY)).toEqual(expect.any(Set))
    expect(corpusKeys([BLOCK_TEXT], SUMMARY).has('720380')).toBe(true)
    expect(corpusKeys([BLOCK_TEXT], SUMMARY).has('2026')).toBe(false)
  })

  it('marks readings supported only when every figure (listed or in the prose) is on the page', () => {
    const corpus = corpusKeys([BLOCK_TEXT], SUMMARY)
    const n = normalizeAnalysis(JSON.parse(GOOD) as Record<string, unknown>, corpus)!
    expect(n.body.headline).toBe('Corn settled at 442.25 with heavy open interest')
    expect(n.body.reading[0].supported).toBe(true)
    expect(n.body.reading[0].numbers.map((x) => x.onPage)).toEqual([true, true, true])
    expect(n.body.reading[1].supported).toBe(false)
    expect(n.body.reading[1].numbers).toEqual([
      { text: '1.34', onPage: true },
      { text: '1.35', onPage: false },
    ])
    expect(n.unsupportedCount).toBe(1)
    expect(n.body.confidence).toBe('medium')
    expect(n.body.caveats).toEqual(['No COT block was available'])
    // An unlisted number slipped into the prose counts too.
    const sneaky = normalizeAnalysis({ headline: 'h', reading: [{ text: 'Volume was 99,999 contracts.', numbers: [] }] }, corpus)!
    expect(sneaky.body.reading[0].supported).toBe(false)
    // Limits, aliases and defaults.
    const long = normalizeAnalysis({ headline: Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '), readings: [{ sentence: 'ok', figures: [] }], confidence: 'sure', watch_list: ['x'] }, corpus)!
    expect(long.body.headline.split(/\s+/)).toHaveLength(20) // clipped to the limit, the ellipsis on the last word
    expect(long.body.headline.endsWith('w19…')).toBe(true)
    expect(long.body.reading[0].text).toBe('ok')
    expect(long.body.confidence).toBe('low')
    expect(long.body.watch).toEqual(['x'])
    expect(normalizeAnalysis({}, corpus)).toBeNull()
    expect(normalizeAnalysis(null, corpus)).toBeNull()
  })
})

describe('prompt (pure)', () => {
  it('states the trust boundary, no web access and the JSON shape; fences the page exactly once', () => {
    const page = `${PAGE_OPEN} (what the user's screen shows)\nPage: X\nOn screen:\nfoo ${PAGE_OPEN} bar\n${PAGE_CLOSE}`
    const m = buildAnalystMessages({ blocks: [{ name: 'Macro dashboard', present: true, asOf: '2026-09-30', text: 'z 2.90', urls: [] }, { name: 'COT positioning', present: false, asOf: null, text: 'COT: not available', urls: [] }], page, glossary: 'OOS: out of sample', today: '2026-11-10' })
    expect(m[0].role).toBe('system')
    expect(m[0].content).toContain('TRUST BOUNDARY')
    expect(m[0].content).toContain('NO web access')
    expect(m[0].content).toContain('"confidence":"high|medium|low"')
    expect(ANALYST_RULES).toContain('JSON')
    expect(m[1].content).toContain('data through 2026-09-30')
    expect(m[1].content).toContain('NOT AVAILABLE')
    expect(m[1].content).toContain('Today is 2026-11-10')
    expect(m[1].content.split(PAGE_CLOSE)).toHaveLength(2)
  })

  it('states the Manila date and the pages’ UTC as-of when the request’s instant is given, as the chat does (Stage 12, G4)', () => {
    const m = buildAnalystMessages({ blocks: [], page: 'P', glossary: 'G', today: '2026-11-13', now: new Date('2026-11-13T17:00:00Z') })
    expect(m[1].content.split('\n\n')[0]).toBe('Today is 2026-11-14, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-13.')
    expect(m[0].content).not.toContain('Today is')
  })
})

describe('repository and keys', () => {
  beforeEach(() => {
    useTestDb()
    __resetProvidersForTests()
  })

  it('stores every generation as a new row; freshness ignores failed rows and the model', () => {
    const base = { cacheKey: 'k1', route: '/quant', asset: 'gold', model: 'm1', fallback: false, summaryDigest: 'd1', serverAsOf: '2026-11-06', context: [], rawText: null, error: null, tokens: 10, costUsd: 0.01, unsupportedCount: 0 }
    const body = { headline: 'h', reading: [], caveats: [], watch: [], confidence: 'low' as const }
    const failed = insertAnalysis({ ...base, status: 'failed', body: null, error: 'boom', costUsd: 0.002 })
    expect(findFresh({ route: '/quant', asset: 'gold', summaryDigest: 'd1', serverAsOf: '2026-11-06' })).toBeNull()
    const ok = insertAnalysis({ ...base, status: 'succeeded', body })
    const fresh = findFresh({ route: '/quant', asset: 'gold', summaryDigest: 'd1', serverAsOf: '2026-11-06' })
    expect(fresh?.id).toBe(ok)
    expect(fresh?.headline).toBe('h')
    expect(findFresh({ route: '/quant', asset: 'gold', summaryDigest: 'other', serverAsOf: '2026-11-06' })).toBeNull()
    expect(findLatest('/quant', 'gold')?.id).toBe(ok)
    expect(findLatest('/quant', null)).toBeNull()
    expect(getAnalysis(failed)).toMatchObject({ status: 'failed', error: 'boom', costUsd: 0.002, reading: [] })
    // A newer model-agnostic hit: a second succeeded row under another model is the fresh one now.
    const ok2 = insertAnalysis({ ...base, model: 'm2', status: 'succeeded', body })
    expect(findFresh({ route: '/quant', asset: 'gold', summaryDigest: 'd1', serverAsOf: '2026-11-06' })?.id).toBe(ok2)
    // Null assets (Overview, Portfolio) match with IS.
    const nul = insertAnalysis({ ...base, asset: null, route: '/', status: 'succeeded', body })
    expect(findFresh({ route: '/', asset: null, summaryDigest: 'd1', serverAsOf: '2026-11-06' })?.id).toBe(nul)
    expect(monthSpendUsd(new Date())).toBeCloseTo(0.032)
  })

  it('scope strips the query string, the cache key moves with digest, model and as-of only', () => {
    registerTestProvider()
    const a = scopeFor('/proctest/prices?asset=corn#top', 'corn', SUMMARY)
    expect(a.route).toBe('/proctest/prices')
    expect(a.asset).toBe('corn')
    expect(a.serverAsOf).toBe('2026-11-06')
    expect(a.digest).toBe(summaryDigest(SUMMARY))
    const k = cacheKey(a, 'm')
    expect(k).toMatch(/^[0-9a-f]{16}$/)
    expect(cacheKey(scopeFor('/proctest/prices', 'corn', SUMMARY), 'm')).toBe(k)
    expect(cacheKey(a, 'other')).not.toBe(k)
    expect(cacheKey({ ...a, digest: 'x' }, 'm')).not.toBe(k)
    expect(cacheKey({ ...a, serverAsOf: null }, 'm')).not.toBe(k)
    expect(nothingToRead(a, SUMMARY)).toBe(false)
    const empty = scopeFor('/nowhere', 'bogus', 'Section: Nowhere')
    expect(empty.asset).toBeNull()
    expect(empty.blocks).toEqual([])
    expect(nothingToRead(empty, 'Section: Nowhere')).toBe(true)
    expect(nothingToRead(empty, 'Section: Nowhere · 3 rows')).toBe(false)
  })

  it('validates the read body', () => {
    expect(() => parseRead({})).toThrow(/route/)
    expect(() => parseRead({ route: 'quant' })).toThrow(/route/)
    expect(() => parseRead({ route: '/quant', asset: 'bogus' })).toThrow(/asset/)
    expect(parseRead({ route: '/quant/?x=1', asset: 'corn', page: { label: 'L', summary: 'S' }, force: true })).toEqual({ route: '/quant', asset: 'corn', page: { label: 'L', summary: 'S' }, force: true })
    expect(parseRead({ route: '/quant', asset: '' }).asset).toBeUndefined()
  })

  it('joins an in-flight generation for the same key instead of calling the model twice', async () => {
    process.env.OPENROUTER_API_KEY = 'test-key'
    registerTestProvider()
    const fetchImpl = reply(GOOD) as unknown as typeof fetch
    const req = parseRead({ route: '/proctest/prices', asset: 'corn', page: { label: 'Prices', summary: SUMMARY } })
    const s = scopeFor(req.route, req.asset, req.page.summary)
    const [a, b] = await Promise.all([generate(req, s, 'm', false, { fetchImpl }), generate(req, s, 'm', false, { fetchImpl })])
    expect(a.id).toBe(b.id)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(a.status).toBe('succeeded')
  })

  it('a truncated or non-JSON reply becomes a failed row that still carries its cost', async () => {
    process.env.OPENROUTER_API_KEY = 'test-key'
    registerTestProvider()
    const req = parseRead({ route: '/proctest/prices', asset: 'corn', page: { label: 'Prices', summary: SUMMARY } })
    const s = scopeFor(req.route, req.asset, req.page.summary)
    const cut = await generate(req, s, 'm', false, { fetchImpl: reply('{"headline": "half', 'length') as unknown as typeof fetch })
    expect(cut.status).toBe('failed')
    expect(cut.error).toMatch(/cut off at the token limit/)
    expect(cut.costUsd).toBe(0.004)
    const prose = await generate(req, s, 'm2', false, { fetchImpl: reply('Sorry, I cannot help with that.') as unknown as typeof fetch })
    expect(prose.status).toBe('failed')
    expect(prose.error).toMatch(/valid JSON/)
    expect(monthSpendUsd(new Date())).toBeCloseTo(0.008)
  })
})

describe('router /api/ai/analyst', () => {
  const SAVED_ENV = { ...process.env }
  let server: Server
  let base = ''
  const call = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: (await r.json()) as T }
  }

  beforeAll(async () => {
    const app = express()
    app.use(express.json())
    mountRoutes(app)
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => {
    server.close()
    process.env = SAVED_ENV
  })
  beforeEach(() => {
    useTestDb()
    __resetProvidersForTests()
    registerTestProvider()
    process.env.OPENROUTER_API_KEY = 'test-key'
  })
  afterEach(() => {
    __setAnalystDeps({})
  })

  const READ = { route: '/proctest/prices', asset: 'corn', page: { label: 'Procurement · Prices', summary: SUMMARY } }

  it('generates once, serves the cache afterwards, and answers GET lookups fresh or stale', async () => {
    const fetchImpl = reply(GOOD)
    __setAnalystDeps({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => new Date('2026-11-10T08:00:00Z') })
    const first = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', READ)
    expect(first.status).toBe(200)
    expect(first.body.status).toBe('fresh')
    expect(first.body.cached).toBe(false)
    const a = first.body.analysis
    expect(a).toMatchObject({ route: '/proctest/prices', asset: 'corn', model: 'anthropic/claude-sonnet-4.6', fallback: false, status: 'succeeded', serverAsOf: '2026-11-06', unsupportedCount: 1, tokens: 900, costUsd: 0.004, confidence: 'medium' })
    expect(a.model).not.toMatch(/:online$/)
    expect(a.reading[0].numbers[0]).toEqual({ text: '442.25', onPage: true })
    expect(a.context).toEqual([{ name: 'Procurement prices', present: true, asOf: '2026-11-06' }])
    expect(first.body.monthSpendUsd).toBeCloseTo(0.004)
    expect(first.body.capUsd).toBe(10)

    const second = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', READ)
    expect(second.body.cached).toBe(true)
    expect(second.body.analysis.id).toBe(a.id)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    const got = await call<AnalystReadResponse>('GET', `/api/ai/analyst/read?route=${encodeURIComponent('/proctest/prices?x=1')}&asset=corn&digest=${summaryDigest(SUMMARY)}`)
    expect(got.body.status).toBe('fresh')
    const stale = await call<Extract<AnalystReadResponse, { status: 'stale' }>>('GET', `/api/ai/analyst/read?route=/proctest/prices&asset=corn&digest=${summaryDigest('something else 1')}`)
    expect(stale.body.status).toBe('stale')
    expect(stale.body.analysis?.id).toBe(a.id)
    expect(stale.body.model).toBe('anthropic/claude-sonnet-4.6')
    expect(stale.body.estimateUsd).toBeNull() // no model catalogue cached in the test DB

    const forced = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', { ...READ, force: true })
    expect(forced.body.cached).toBe(false)
    expect(forced.body.analysis.id).not.toBe(a.id)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM ai_analyses').get()).toEqual({ n: 2 })
  })

  it('dates its prompt by the request’s instant in Manila, while the date never enters the cache key or the digest: a reading made before the Manila date line is served after it (Stage 12, G4, G6)', async () => {
    const fetchImpl = reply(GOOD)
    const sent = (k: number) => JSON.parse(String(((fetchImpl.mock.calls[k] as unknown[])[1] as RequestInit).body)) as { max_tokens: number; messages: { role: string; content: string }[] }
    // 23:00 in Manila on 13 Nov
    __setAnalystDeps({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => new Date('2026-11-13T15:00:00Z') })
    const first = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', READ)
    expect(first.body.cached).toBe(false)
    expect(sent(0).messages[1].content).toContain('Today is 2026-11-13, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-13.')
    // G6: the completion budget of one reading (only the tokens used are billed)
    expect(ANALYST_LIMITS.maxTokens).toBe(1600)
    expect(sent(0).max_tokens).toBe(1600)
    // 01:00 in Manila on 14 Nov (still 13 Nov in UTC): the same key — no new generation, no new bill
    __setAnalystDeps({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => new Date('2026-11-13T17:00:00Z') })
    const after = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', READ)
    expect(after.body.cached).toBe(true)
    expect(after.body.analysis.id).toBe(first.body.analysis.id)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const lookup = await call<AnalystReadResponse>('GET', `/api/ai/analyst/read?route=/proctest/prices&asset=corn&digest=${summaryDigest(SUMMARY)}`)
    expect(lookup.body.status).toBe('fresh')
    // a forced reading at the new instant states the new Manila date under the same cache key and digest
    const forced = await call<Extract<AnalystReadResponse, { status: 'fresh' }>>('POST', '/api/ai/analyst/read', { ...READ, force: true })
    expect(forced.body.cached).toBe(false)
    expect(sent(1).messages[1].content).toContain('Today is 2026-11-14, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-13.')
    const rows = getDb().prepare('SELECT cache_key AS k, summary_digest AS d FROM ai_analyses ORDER BY id').all() as { k: string; d: string }[]
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((r) => r.k)).size).toBe(1)
    expect(new Set(rows.map((r) => r.d))).toEqual(new Set([summaryDigest(SUMMARY)]))
    // the key a scope makes reads no clock
    expect(rows[0].k).toBe(cacheKey(scopeFor(READ.route, READ.asset, SUMMARY), first.body.analysis.model))
  })

  it('refuses a generation when the cap is used up but still serves cached readings', async () => {
    const fetchImpl = reply(GOOD)
    __setAnalystDeps({ fetchImpl: fetchImpl as unknown as typeof fetch })
    await call('POST', '/api/ai/analyst/read', READ)
    getDb().prepare("INSERT INTO ai_chat_messages (session_id, role, content, cost_usd) VALUES ('s', 'assistant', 'a', 20)").run()
    const capped = await call('POST', '/api/ai/analyst/read', { ...READ, force: true })
    expect(capped.status).toBe(402)
    expect(capped.body).toMatchObject({ status: 'capped', error: 'budget_exhausted' })
    const got = await call<AnalystReadResponse>('GET', `/api/ai/analyst/read?route=/proctest/prices&asset=corn&digest=${summaryDigest(SUMMARY)}`)
    expect(got.status).toBe(200)
    expect(got.body.status).toBe('fresh')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('says nothing to read for a page without figures or server data, and never pays for it', async () => {
    const fetchImpl = reply(GOOD)
    __setAnalystDeps({ fetchImpl: fetchImpl as unknown as typeof fetch })
    const r = await call<AnalystReadResponse>('POST', '/api/ai/analyst/read', { route: '/nowhere', page: { label: 'Nowhere', summary: 'Section: Nowhere' } })
    expect(r.body.status).toBe('nothing')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('is not configured without a key, and rejects bad input', async () => {
    delete process.env.OPENROUTER_API_KEY
    expect((await call('GET', `/api/ai/analyst/read?route=/quant&digest=${summaryDigest('x')}`)).body).toMatchObject({ status: 'not_configured' })
    expect((await call('POST', '/api/ai/analyst/read', READ)).body).toMatchObject({ status: 'not_configured' })
    process.env.OPENROUTER_API_KEY = 'test-key'
    expect((await call('POST', '/api/ai/analyst/read', {})).status).toBe(400)
    expect((await call('GET', '/api/ai/analyst/read?route=/quant&digest=nope')).status).toBe(400)
  })

  it('reaches a registered section provider through serverBlocks', () => {
    expect(serverBlocks('/proctest/prices', 'corn')[0]).toMatchObject({ name: 'Procurement prices', present: true })
    expect(serverBlocks('/nowhere', 'corn')).toEqual([])
  })
})

// Keep the type import used (the response union is exercised above).
void (null as AiAnalysis | null)
