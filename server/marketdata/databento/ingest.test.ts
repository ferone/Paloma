import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { readDailyBars } from '../../db/repo.js'
import { listContracts, readContractBars } from '../../db/shared-repo.js'
import { DatabentoClient } from './client.js'
import { OverBudgetError, OverCeilingError, assertUnderCeiling, assertWithinBudget, clampRange, costLimit, estimate } from './cost.js'
import { ifusCandidates, incrementalRequests, ingestDatabento, monthlyWindows, resumeStart, saturdayOnOrBefore } from './ingest.js'
import { decodeOhlcv, foldWeekendBars, parseJsonLines, pickDailyBar, type DbnOhlcvRecord } from './parse.js'
import { databentoSpend } from '../repo.js'
import type { CostEstimate } from '../../../shared/marketdata.js'

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8')

interface Call {
  path: string
  params: URLSearchParams
}

/** Fake Databento: fixed cost per get_cost call, fixture bodies for get_range. */
function fakeClient(opts: { costPerCall: number; status?: number[] }) {
  const calls: Call[] = []
  const statuses = [...(opts.status ?? [])]
  const fetchImpl = (async (input: string | URL) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/v0/', '')
    calls.push({ path, params: url.searchParams })
    const status = statuses.shift() ?? 200
    if (status !== 200) return new Response('throttled', { status })
    if (path === 'metadata.get_dataset_range') return new Response(JSON.stringify({ start: '2010-06-06T00:00:00Z', end: '2026-09-30T08:07:05Z' }))
    if (path === 'metadata.get_cost') return new Response(String(opts.costPerCall))
    if (path === 'timeseries.get_range') {
      const schema = url.searchParams.get('schema')
      return new Response(fixture(schema === 'statistics' ? 'sil-statistics.jsonl' : 'sil-ohlcv-1d.jsonl'))
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  return { client: new DatabentoClient({ apiKey: 'test', fetchImpl, backoffMs: 1 }), calls }
}

const est = (total: number, budget: number): CostEstimate => ({ dataset: 'GLBX.MDP3', start: '2026-09-01', end: '2026-09-10', lines: [], total, budget, withinBudget: total <= budget })

describe('cost guard', () => {
  it('allows within budget and refuses above it without an override', () => {
    expect(() => assertWithinBudget(est(4.99, 5))).not.toThrow()
    expect(() => assertWithinBudget(est(5.01, 5))).toThrow(OverBudgetError)
  })
  it('an explicit maxCost can raise the cap, but never below the cost', () => {
    expect(() => assertWithinBudget(est(7, 5), 8)).not.toThrow()
    expect(() => assertWithinBudget(est(7, 5), 6.99)).toThrow(OverBudgetError)
    // maxCost also tightens: a request under budget but over its own cap is refused.
    expect(() => assertWithinBudget(est(1, 5), 0.5)).toThrow(/maxCost/)
    expect(costLimit(5, undefined)).toBe(5)
    expect(costLimit(5, null)).toBe(5)
  })
  it('NaN or negative costs never pass', () => {
    expect(() => assertWithinBudget(est(Number.NaN, 5))).toThrow(OverBudgetError)
  })
  it('clamps ranges to the licensed window', () => {
    expect(clampRange('2005-01-01', undefined, '2026-09-30T08:00:00Z')).toEqual({ start: '2010-06-06', end: '2026-09-30' })
    expect(clampRange('2026-09-01', '2030-01-01', '2026-09-30T08:00:00Z').end).toBe('2026-09-30')
    expect(() => clampRange('2026-10-05', undefined, '2026-09-30')).toThrow(/Empty range/)
    expect(() => clampRange('2026/01/01', undefined, '2026-09-30')).toThrow(/Invalid/)
  })
  it('estimates per root and schema via the free endpoint only', async () => {
    const { client, calls } = fakeClient({ costPerCall: 0.25 })
    const e = await estimate(client, { roots: ['GC', 'SI'], start: '2026-01-01', schemas: ['ohlcv-1d', 'statistics'] }, 10)
    expect(e.lines).toHaveLength(4)
    expect(e.total).toBe(1)
    expect(e.withinBudget).toBe(true)
    expect(calls.every((c) => c.path.startsWith('metadata.'))).toBe(true)
    const gc = calls.find((c) => c.path === 'metadata.get_cost')!
    expect(gc.params.get('symbols')).toBe('GC.FUT')
    expect(gc.params.get('stype_in')).toBe('parent')
    expect(gc.params.get('dataset')).toBe('GLBX.MDP3')
  })

  it('groups roots by dataset: one range call per dataset, ICE sugar clamped to its own licence start', async () => {
    const { client, calls } = fakeClient({ costPerCall: 0.5 })
    const e = await estimate(client, { roots: ['GC', 'SB'], start: '2010-06-06', schemas: ['ohlcv-1d'] }, 10)
    const ranges = calls.filter((c) => c.path === 'metadata.get_dataset_range').map((c) => c.params.get('dataset'))
    expect(ranges.sort()).toEqual(['GLBX.MDP3', 'IFUS.IMPACT'])
    const sb = calls.find((c) => c.path === 'metadata.get_cost' && c.params.get('symbols') === 'SB.FUT')!
    expect(sb.params.get('dataset')).toBe('IFUS.IMPACT')
    expect(sb.params.get('start')).toBe('2018-12-23')
    const gc = calls.find((c) => c.path === 'metadata.get_cost' && c.params.get('symbols') === 'GC.FUT')!
    expect(gc.params.get('start')).toBe('2010-06-06')
    expect(e.dataset).toBe('GLBX.MDP3 · IFUS.IMPACT')
    expect(e.start).toBe('2010-06-06')
    expect(e.lines.map((l) => l.dataset)).toEqual(['GLBX.MDP3', 'IFUS.IMPACT'])
  })

  it('the cumulative ceiling is never passed; it is checked against the ledger', () => {
    expect(() => assertUnderCeiling(14.59, 3.2, 100)).not.toThrow()
    expect(() => assertUnderCeiling(99, 1.5, 100)).toThrow(OverCeilingError)
    expect(() => assertUnderCeiling(100, 0.0001, 100)).toThrow(/ceiling/)
  })
})

describe('ICE raw symbols and duplicate daily records', () => {
  it('lists the sugar contracts plausibly listed in a window as ICE raw symbols', () => {
    const syms = ifusCandidates('SB', { start: '2026-07-01', end: '2026-08-01' })
    expect(syms).toContain('SB  FMV0026!')
    expect(syms).toContain('SB  FMH0027!')
    expect(syms.every((s) => /^SB {2}FM[HKNV]00\d\d!$/.test(s))).toBe(true)
    // Nothing that expired before the window.
    expect(syms).not.toContain('SB  FMK0026!')
  })

  it('keeps one bar per contract and date from the ICE double records (positive low wins, then volume)', () => {
    const records = parseJsonLines<DbnOhlcvRecord>(fixture('sb-ohlcv-1d.jsonl'))
    const dec = decodeOhlcv(records, 'SB', {}, 'IFUS.IMPACT')
    expect(dec.rows).toHaveLength(4)
    expect(dec.rows[0].contract.symbol).toBe('SBH27')
    const bars = foldWeekendBars(dec.rows)
    expect(bars.map((b) => [b.date, b.low, b.volume])).toEqual([
      ['2026-09-04', 17.99, 41230],
      ['2026-09-07', 18.1, 39870],
    ])
    expect(pickDailyBar([{ close: 0, low: 1, volume: 5 }])).toBeNull()
    expect(pickDailyBar([{ close: 18, low: 0, volume: 9 }, { close: 18, low: 17.5, volume: 2 }])?.low).toBe(17.5)
  })
})

describe('windows', () => {
  it('splits into ~monthly windows ending on Saturdays', () => {
    const w = monthlyWindows('2026-01-01', '2026-04-15')
    expect(w[0]).toEqual({ start: '2026-01-01', end: '2026-02-07' })
    for (const x of w.slice(0, -1)) expect(new Date(`${x.end}T00:00:00Z`).getUTCDay()).toBe(6)
    expect(w.at(-1)!.end).toBe('2026-04-15')
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBe(w[i - 1].end)
  })
  it('supports multi-month windows with the same Saturday boundaries and full coverage', () => {
    const w = monthlyWindows('2010-06-06', '2013-01-01', 12)
    expect(w).toHaveLength(3)
    expect(w[0].start).toBe('2010-06-06')
    expect(w.at(-1)!.end).toBe('2013-01-01')
    for (const x of w.slice(0, -1)) expect(new Date(`${x.end}T00:00:00Z`).getUTCDay()).toBe(6)
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBe(w[i - 1].end)
  })
  it('resumes from the Saturday on/before the latest stored date', () => {
    expect(saturdayOnOrBefore('2026-09-08')).toBe('2026-09-05')
    expect(saturdayOnOrBefore('2026-09-05')).toBe('2026-09-05')
    expect(resumeStart('2026-09-11', '2026-09-30')).toBe('2026-09-05')
    expect(resumeStart(null, '2026-09-30')).toBe('2026-08-31')
  })
})

describe('ingestDatabento (fixture payloads, in-memory DB)', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('a resumed backfill skips windows already pulled and pays nothing twice', async () => {
    const req = { roots: ['SIL'] as const, start: '2026-09-04', end: '2026-09-09', schemas: ['ohlcv-1d', 'statistics'] as const }
    const first = fakeClient({ costPerCall: 0.0004 })
    await ingestDatabento({ ...req, roots: [...req.roots], schemas: [...req.schemas] }, { client: first.client, budget: 5 })
    const again = fakeClient({ costPerCall: 0.0004 })
    const r = await ingestDatabento({ ...req, roots: [...req.roots], schemas: [...req.schemas] }, { client: again.client, budget: 5 })
    expect(again.calls.filter((c) => c.path === 'timeseries.get_range')).toHaveLength(0)
    expect(r.skippedWindows).toBe(2)
    expect(r.spent).toBe(0)
    expect(databentoSpend()).toMatchObject({ pulls: 2, totalUsd: 0.0008 })
  })

  it('splits a window whose download keeps dropping, until the pieces succeed', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: string | URL) => {
      const url = new URL(String(input))
      const path = url.pathname.replace('/v0/', '')
      if (path === 'metadata.get_dataset_range') return new Response(JSON.stringify({ start: '2010-06-06T00:00:00Z', end: '2026-09-30T08:07:05Z' }))
      if (path === 'metadata.get_cost') return new Response('0.001')
      const days = (Date.parse(url.searchParams.get('end')!) - Date.parse(url.searchParams.get('start')!)) / 86_400_000
      calls.push(`${url.searchParams.get('start')}→${url.searchParams.get('end')}`)
      // Large responses drop mid-body, like the server did on a 6-month statistics window.
      if (days > 35) throw new TypeError('terminated')
      return new Response(fixture('sil-statistics.jsonl'))
    }) as typeof fetch
    const client = new DatabentoClient({ apiKey: 'test', fetchImpl, backoffMs: 1, tries: 2 })
    const r = await ingestDatabento({ roots: ['SIL'], start: '2026-05-01', end: '2026-09-09', schemas: ['statistics'], windowMonths: 6 }, { client, budget: 5 })
    const pulled = databentoSpend().pulls
    expect(pulled).toBeGreaterThanOrEqual(4) // ~131 days → split until each piece ≤ 35 days
    expect(r.spent).toBeCloseTo(pulled * 0.001, 6)
    expect(calls.some((c) => c.startsWith('2026-05-01'))).toBe(true)
  })

  it('skips windows before the product was listed (symbology cannot resolve)', async () => {
    const fetchImpl = (async (input: string | URL) => {
      const url = new URL(String(input))
      const path = url.pathname.replace('/v0/', '')
      if (path === 'metadata.get_dataset_range') return new Response(JSON.stringify({ start: '2010-06-06T00:00:00Z', end: '2026-09-30T08:07:05Z' }))
      const start = url.searchParams.get('start')!
      const listed = start >= '2026-08-01'
      if (path === 'metadata.get_cost') {
        // The whole-range estimate resolves (part of it is listed); early windows do not.
        if (!listed && url.searchParams.get('end')! < '2026-08-01')
          return new Response('{"detail":{"case":"symbology_invalid_request","message":"None of the symbols could be resolved"}}', { status: 422 })
        return new Response('0.001')
      }
      return new Response(fixture('sil-statistics.jsonl'))
    }) as typeof fetch
    const client = new DatabentoClient({ apiKey: 'test', fetchImpl, backoffMs: 1 })
    const r = await ingestDatabento({ roots: ['SIL'], start: '2026-05-01', end: '2026-09-09', schemas: ['statistics'], windowMonths: 1 }, { client, budget: 5 })
    expect(r.skippedWindows).toBeGreaterThanOrEqual(2)
    expect(databentoSpend().pulls).toBeGreaterThanOrEqual(1)
  })

  it('refuses before downloading anything when the estimate is over budget', async () => {
    const { client, calls } = fakeClient({ costPerCall: 3 })
    await expect(
      ingestDatabento({ roots: ['SIL'], start: '2026-09-04', end: '2026-09-09', schemas: ['ohlcv-1d', 'statistics'] }, { client, budget: 5 }),
    ).rejects.toThrow(OverBudgetError)
    expect(calls.some((c) => c.path === 'timeseries.get_range')).toBe(false)
  })

  it('refuses before downloading anything when the cumulative ceiling would be passed', async () => {
    const { client, calls } = fakeClient({ costPerCall: 0.4 })
    await expect(
      ingestDatabento({ roots: ['SIL'], start: '2026-09-04', end: '2026-09-09', schemas: ['ohlcv-1d', 'statistics'], maxCost: 5 }, { client, budget: 5, ceilingUsd: 0.5 }),
    ).rejects.toThrow(OverCeilingError)
    expect(calls.some((c) => c.path === 'timeseries.get_range')).toBe(false)
    expect(databentoSpend().pulls).toBe(0)
  })

  it('plans the nightly pull only for roots with stored history or on the allow-list', () => {
    const today = '2026-09-30'
    const all = incrementalRequests(['GC', 'ZM'], today)
    expect(all.map((r) => r.root)).toEqual(['GC', 'ZM'])
    const gated = incrementalRequests(['GC', 'ZM', 'SB'], today, { history: new Set(['GC']), autoRoots: ['SB'] })
    expect(gated.map((r) => r.root)).toEqual(['GC', 'SB'])
    expect(gated[1].start).toBe('2026-08-31') // nothing stored: today − 30 d, allowed only because SB is on the list
  })

  it('writes contracts, outright bars with OI and the front-month series; records spend', async () => {
    const { client, calls } = fakeClient({ costPerCall: 0.0004 })
    const r = await ingestDatabento({ roots: ['SIL'], start: '2026-09-04', end: '2026-09-09', schemas: ['statistics', 'ohlcv-1d'] }, { client, budget: 5 })
    // ohlcv is pulled before statistics regardless of request order
    const ranges = calls.filter((c) => c.path === 'timeseries.get_range').map((c) => c.params.get('schema'))
    expect(ranges).toEqual(['ohlcv-1d', 'statistics'])
    expect(calls.find((c) => c.path === 'timeseries.get_range')!.params.get('map_symbols')).toBe('true')

    expect(listContracts('SIL').map((c) => c.symbol)).toEqual(['SILU26', 'SILZ26'])
    expect(listContracts('SIL')[1]).toMatchObject({ lastTrade: '2026-12-29', firstNotice: '2026-11-30' })
    const z = readContractBars('SILZ26')
    expect(z.map((b) => b.date)).toEqual(['2026-09-04', '2026-09-07', '2026-09-08'])
    expect(z[0]).toMatchObject({ close: 66.81, volume: 48147, openInterest: 11670, source: 'databento' })
    expect(z[1]).toMatchObject({ open: 66.8, volume: 32199, openInterest: 11670 })
    expect(r.skippedSpreads).toBeGreaterThan(0)

    // Front month: SILU26's first notice (2026-08-31) has passed → SILZ26 is front.
    const front = readDailyBars('SIL.c.0', { source: 'databento' })
    expect(front.map((b) => [b.date, b.close])).toEqual([
      ['2026-09-04', 66.81],
      ['2026-09-07', 67.195],
      ['2026-09-08', 66.2],
    ])
    expect(r.spent).toBeCloseTo(0.0008, 6)
    expect(databentoSpend()).toMatchObject({ pulls: 2, totalUsd: 0.0008 })
  })

  it('retries throttled requests with backoff', async () => {
    const { client, calls } = fakeClient({ costPerCall: 0.1, status: [429, 503] })
    const e = await estimate(client, { roots: ['GC'], start: '2026-09-01', schemas: ['ohlcv-1d'] }, 5)
    expect(e.total).toBe(0.1)
    expect(calls.length).toBe(4) // 2 failures + dataset range + cost
  })

  it('fails fast on client errors', async () => {
    const { client } = fakeClient({ costPerCall: 0.1, status: [401] })
    await expect(client.getCost({ symbols: ['GC.FUT'], stypeIn: 'parent', schema: 'ohlcv-1d', start: '2026-09-01', end: '2026-09-02' })).rejects.toThrow(/401/)
  })
})
