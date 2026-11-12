// HTTP tests of /api/procurement/forecast through mountRoutes (the real mounting order: module gate,
// the procurement router's middleware and wrapper): runs and vintages stored through the forecast
// repository (storeResult with RESULTs built by hand), POST /run with a stand-in for run.py set
// through the service's test seam. No Python, one fresh in-memory DB per test.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import { jobStatus } from '../../jobs/registry.js'
import { setEnabledModules } from '../../lib/modules.js'
import { mountRoutes } from '../../routes/index.js'
import { FORECAST_METHODS, addMonths, monthEnd, type ForecastMethodId, type ProcCommodityId } from '../../../shared/procurement.js'
import { horizonBucketOf, type HorizonBucket } from '../../../shared/procurement/forecast.js'
import { FORECAST_FOLDER_JOBS } from '../jobs.js'
import { contractSymbol } from '../prices.js'
import { upsertBudgets } from '../repo.js'
import { completeRun, createRun, insertLiveScore, readLive, storeResult, upsertActual } from './repo.js'
import { familyOf, type FanResponse, type HedgehogResponse, type LiveResponse, type RunsResponse, type ScorecardResponse } from './router.js'
import { __setForecastDepsForTests, type ForecastDeps } from './service.js'
import { priceTargetSeries } from './targets.js'

const P = '/api/procurement/forecast'
const H = Array.from({ length: 12 }, (_, i) => i + 1)
const BUCKETS: HorizonBucket[] = ['h1', 'h1-3', 'h4-6', 'h7-12', 'all']
const ENV = { interpreter: 'C:/Python313/python.exe', mode: 'lite' as const, versions: { python: '3.13.2', statsmodels: '0.14.6', xgboost: '3.1.3' } }
const PARAMS = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures', 'ets', 'ensemble'] as ForecastMethodId[], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const MANIFEST = { targetSource: 'contract_settles' as const, firstOrigin: '2021-01-31', originCount: { 1: 30 }, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
const METHODS: ForecastMethodId[] = ['naive', 'futures', 'ets', 'ensemble']
/** 30 backtest origins, 2021-01-31 … 2023-06-30. */
const ORIGINS = Array.from({ length: 30 }, (_, i) => monthEnd(addMonths('2021-01', i)))

const q = (p: number) => ({ '0.05': p - 30, '0.1': p - 20, '0.25': p - 10, '0.5': p, '0.75': p + 10, '0.9': p + 20, '0.95': p + 30 })
const targetOf = (origin: string, h: number) => `${addMonths(origin.slice(0, 7), h)}-01`

type Evidence = (m: ForecastMethodId, h: number) => { rrmse: number; dmP: number }
/** ets passes at h1–3 (0.9, p 0.05) and fails beyond (1.2, 0.6); the ensemble fails everywhere (1.05, 0.4); naive 1.2. */
const ETS_WINS_SHORT: Evidence = (m, h) => (m === 'ets' && h <= 3 ? { rrmse: 0.9, dmP: 0.05 } : m === 'ensemble' ? { rrmse: 1.05, dmP: 0.4 } : { rrmse: 1.2, dmP: 0.6 })

const scoreRow = (method: ForecastMethodId, horizon: number | null, bucket: HorizonBucket, metric: string, value: number, n: number, extra: Record<string, unknown> = {}) => ({
  method,
  window: 'expanding',
  horizon,
  bucket,
  metric,
  value,
  ciLo: null,
  ciHi: null,
  n,
  benchmark: null,
  regime: null,
  ...extra,
})

/** A stored, succeeded backtest of `line` over ORIGINS with `n` scored origins per horizon (`edit` may change the score rows first). */
function storeBacktest(line: ProcCommodityId, n = 30, ev: Evidence = ETS_WINS_SHORT, edit?: (scores: Record<string, unknown>[]) => void): number {
  const id = createRun({ kind: 'backtest', commodity: line, target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV })
  const points = METHODS.flatMap((method) => ORIGINS.flatMap((origin) => H.map((h) => ({ method, origin, horizon: h, targetMonth: targetOf(origin, h), point: 200 + h, quantiles: q(200 + h), window: 'expanding', clean: true }))))
  const scores: Record<string, unknown>[] = []
  for (const m of METHODS) {
    for (const h of H) {
      const bucket = horizonBucketOf(h) as HorizonBucket
      scores.push(scoreRow(m, h, bucket, 'rmse', 10 + h, n), scoreRow(m, h, bucket, 'cov90', 0.88, n))
      if (m !== 'futures') {
        const e = ev(m, h)
        scores.push(scoreRow(m, h, bucket, 'rrmse_futures', e.rrmse, n, { ciLo: e.rrmse - 0.1, ciHi: e.rrmse + 0.1, benchmark: 'futures' }), scoreRow(m, h, bucket, 'dm_p_futures', e.dmP, n, { benchmark: 'futures' }))
      }
    }
    for (const b of BUCKETS) {
      scores.push(scoreRow(m, null, b, 'crps', m === 'futures' ? 8 : 9, 3 * n), scoreRow(m, null, b, 'cov80', 0.8, 3 * n), scoreRow(m, null, b, 'dir_acc', 0.55, 3 * n))
      if (m !== 'futures') {
        const e = ev(m, b === 'h1' || b === 'h1-3' ? 1 : 6)
        scores.push(scoreRow(m, null, b, 'rrmse_futures', e.rrmse, 3 * n, { ciLo: e.rrmse - 0.1, ciHi: e.rrmse + 0.1, benchmark: 'futures' }), scoreRow(m, null, b, 'dm_p_futures', e.dmP, n, { benchmark: 'futures' }))
      }
    }
  }
  edit?.(scores)
  const fva = [
    { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 12, deltaVsPrev: null, n: 3 * n },
    { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 10, deltaVsPrev: -2, n: 3 * n },
    { bucket: 'h4-6', step: 'naive', metric: 'mae', value: 15, deltaVsPrev: null, n: 3 * n },
  ]
  const json = { kind: 'backtest', commodity: line, target: 'price_usd', params: PARAMS, env: ENV, dataThrough: '2024-06-28', manifest: MANIFEST, points, scores, tests: [], fva, runtimeSec: 2, warnings: ['a warning'] }
  storeResult(id, json, { resultPath: `data/procurement/test/${line}/backtest_price_usd.json`, summary: { methods: PARAMS.methods, origins: ORIGINS.length, warnings: ['a warning'], bestByBucket: {} } })
  return id
}

/** Live vintages of `line` at `origin`: each method at h 1..12 (point 300 + 10·k + h). */
function storeLive(line: ProcCommodityId, origin: string, methods: ForecastMethodId[]): number {
  const id = createRun({ kind: 'live', commodity: line, target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV })
  const points = methods.flatMap((method, k) => H.map((h) => ({ method, origin, horizon: h, targetMonth: targetOf(origin, h), point: 300 + 10 * k + h, quantiles: q(300 + 10 * k + h), window: 'live', clean: true })))
  const json = { kind: 'forecast', commodity: line, target: 'price_usd', params: PARAMS, env: ENV, dataThrough: origin, manifest: MANIFEST, points, scores: [], tests: [], fva: [], runtimeSec: 1, warnings: [] }
  storeResult(id, json, { resultPath: `data/procurement/test/${line}/forecast_price_usd.json`, summary: null, live: { modelVersion: (m) => `${m}@test`, inputHash: 'sha256:test' } })
  return id
}

function weekdays(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** ZC contracts of `from`–2024 trading from 14 months before their month through its 12th, dated on or before `through`. */
function seedZc(through: string, from = 2015): void {
  const rows = []
  for (let y = from; y <= 2024; y++) {
    for (const m of [3, 5, 7, 9, 12]) {
      const c = `${y}-${String(m).padStart(2, '0')}`
      for (const date of weekdays(`${addMonths(c, -14)}-01`, `${c}-12`)) if (date <= through) rows.push({ symbol: contractSymbol('ZC', c), date, open: null, high: null, low: null, close: 400 + (y - 2015) * 5 + m, volume: null, openInterest: null, source: 'databento' })
    }
  }
  upsertContractBars(rows)
}

let server: Server
let base = ''
let tmp: string
let calls: string[][]
let hold: Promise<void> | null

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : null) as T }
}

/** A stand-in for run.py: waits while `hold` is set, then writes the smallest backtest or forecast RESULT. */
const pipeline: ForecastDeps['pipeline'] = async (args) => {
  calls.push(args)
  if (hold) await hold
  const dir = args[args.indexOf('--data-dir') + 1]
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { commodity: string; dataThrough: string | null }
  const origin = args[args.indexOf('--origin') + 1]
  const points = args[0] === 'forecast' ? H.map((h) => ({ method: 'futures', origin, horizon: h, targetMonth: targetOf(origin, h), point: 180 + h, quantiles: q(180 + h), window: 'live', clean: true })) : []
  const path = join(dir, `${args[0]}_price_usd.json`)
  writeFileSync(path, JSON.stringify({ kind: args[0], commodity: manifest.commodity, target: 'price_usd', params: PARAMS, env: ENV, dataThrough: manifest.dataThrough, manifest, points, scores: [], tests: [], fva: [], runtimeSec: 0.1, warnings: [] }))
  return path
}

const WAIT = { timeout: 30_000, interval: 20 }

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  mountRoutes(app)
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

beforeEach(() => {
  useTestDb()
  delete process.env.MODULES
  tmp = mkdtempSync(join(tmpdir(), 'paloma-forecast-router-'))
  calls = []
  hold = null
  __setForecastDepsForTests({ pipeline, interpreter: async () => 'fake-python', dataDir: (line) => join(tmp, line) })
})

afterEach(async () => {
  hold = null
  await vi.waitFor(() => expect(FORECAST_FOLDER_JOBS.filter((j) => jobStatus(j)?.state === 'running')).toEqual([]), WAIT)
  __setForecastDepsForTests(null)
  rmSync(tmp, { recursive: true, force: true })
})

describe('empty states', () => {
  it('no backtest is not_computed with the command that fills it, malt answers its cost build-up, a line that is not one is a 400; every read is a 200', async () => {
    const card = await call<ScorecardResponse>('GET', `${P}/corn/scorecard`)
    expect(card.status).toBe(200)
    expect(card.body).toMatchObject({
      line: 'corn',
      runLine: 'corn',
      target: 'price_usd',
      status: 'not_computed',
      message: 'No forecast backtest of corn yet',
      action: 'Run the backtest from Data Center → Jobs (procurement.backtest) or npm run proc:backtest -- line=corn',
      backtestRunId: null,
      scoredOrigins: 0,
      requiredOrigins: 24,
      runId: null,
      leaderboard: [],
      validation: {},
      trackRecordBuilding: true,
      bucket: 'h1-3',
      window: 'expanding',
    })
    expect(card.body.provenance.note).toMatch(/^Lite mode: statsmodels ETS \/ Theta \/ SARIMAX and xgboost quantile regression; Chronos-2 and LightGBM are not run$/)
    const malt = await call<ScorecardResponse>('GET', `${P}/malt/scorecard`)
    expect(malt.body).toMatchObject({ line: 'malt', runLine: 'malt', status: 'not_computed', message: 'malt has no listed future: no price forecast (a cost build-up applies)', action: 'No command computes it: the line is priced by a cost build-up' })
    expect((await call('GET', `${P}/barley/scorecard`)).status).toBe(400)

    const fan = await call<FanResponse>('GET', `${P}/corn/fan`)
    expect(fan.body).toMatchObject({ status: 'not_computed', origin: null, rows: [], message: 'No live forecast of corn yet', action: 'Run the live forecast from Data Center → Jobs (procurement.forecast) or npm run proc:forecast -- line=corn, after a calibrated backtest (npm run proc:backtest -- line=corn)' })
    for (const path of ['hedgehog', 'fva', 'live']) {
      const r = await call<{ status: string; message: string }>('GET', `${P}/corn/${path}`)
      expect(r.status, path).toBe(200)
      expect(r.body.status, path).toBe('not_computed')
    }
    const runs = await call<RunsResponse>('GET', `${P}/runs`)
    expect(runs.body).toMatchObject({ rows: [], provenance: { note: expect.stringMatching(/^No forecast run yet/) } })

    setEnabledModules(['fund'])
    expect((await call('GET', `${P}/corn/scorecard`)).status).toBe(403)
  })

  it('a backtest with no origin is not_computed with its sentence, and nothing to run', async () => {
    const id = createRun({ kind: 'backtest', commodity: 'sugar', target: 'price_usd', params: { ...PARAMS, methods: [] }, manifest: MANIFEST, env: { interpreter: 'not started: the hand-off has no origin', mode: 'lite', versions: {} } })
    storeResult(id, { kind: 'backtest', commodity: 'sugar', target: 'price_usd', params: { ...PARAMS, methods: [] }, env: ENV, dataThrough: null, manifest: MANIFEST, points: [], scores: [], tests: [], fva: [], runtimeSec: 0, warnings: [] }, { resultPath: 'x', summary: { methods: [], origins: 0, warnings: ['needs 96 months of contract history; 95 available'], bestByBucket: {} } })
    const card = await call<ScorecardResponse>('GET', `${P}/molasses/scorecard`)
    expect(card.body).toMatchObject({ line: 'molasses', runLine: 'sugar', status: 'not_computed', backtestRunId: id, runId: id, message: 'needs 96 months of contract history; 95 available', leaderboard: [] })
    expect(card.body.action).toBe('Nothing to run until the contract history allows an origin: procurement.backtest picks the line up then')
  })

  it('a backtest stopped by gap months names them and the commands that fill their contract bars, then the backtest', async () => {
    // As service.ts runBacktest records it: the export's manifest (with its gaps) and the manifest's sentence.
    const gapped = (line: ProcCommodityId, gaps: string[] | undefined, note: string): number => {
      const id = createRun({ kind: 'backtest', commodity: line, target: 'price_usd', params: { ...PARAMS, methods: [] }, manifest: { ...MANIFEST, ...(gaps ? { gaps } : {}) } as typeof MANIFEST, env: { interpreter: 'not started: the hand-off has no origin', mode: 'lite', versions: {} } })
      completeRun(id, { dataThrough: '2024-01-12', summary: { methods: [], origins: 0, warnings: [note], bestByBucket: {} }, resultPath: null })
      return id
    }
    const note = '2 gap months inside the series below 5 closes of the covering contract: 2016-02, 2016-07 — no origin is exported until they are filled (the Python loader refuses a gapped series; it never interpolates)'
    const id = gapped('corn', ['2016-02-01', '2016-07-01'], note)
    const card = await call<ScorecardResponse>('GET', `${P}/corn/scorecard`)
    expect(card.body).toMatchObject({ status: 'not_computed', backtestRunId: id, message: note })
    expect(card.body.action).toBe(
      'Fill the gap months 2016-02, 2016-07 with ZC contract bars, then run the backtest again (Data Center → Jobs, procurement.backtest, or npm run proc:backtest -- line=corn): ' +
        "npm run data:import-cf -- cf=<its data dir> roots=ZC imports the sibling repo's Databento bars (free; a dry run until confirm=yes), " +
        'npm run data:backfill -- roots=ZC schemas=ohlcv-1d start=2016-02-01 end=2016-08-01 prices a Databento pull (a dry run; confirm=yes downloads it, paid)',
    )
    // The short-history and gap sentences together (noOriginReason joins them), no gap list stored: the gap still decides the action.
    gapped('milling_wheat', undefined, 'needs 96 months of contract history; 90 available (91 months in the series, 1 of them gaps); 1 gap month inside the series below 5 closes of the covering contract: 2019-03 — no origin is exported until they are filled')
    expect((await call<ScorecardResponse>('GET', `${P}/feed_wheat/scorecard`)).body.action).toMatch(/^Fill the gap months with ZW contract bars, then run the backtest again \(.*line=milling_wheat\): .* roots=ZW schemas=ohlcv-1d prices a Databento pull/)
  })
})

describe('the scorecard', () => {
  it('leaderboard sorted by rRMSE (futures at 1 by definition), the gate per horizon, reliability of the method shown, the origins scored', async () => {
    const id = storeBacktest('corn')
    const r = await call<ScorecardResponse>('GET', `${P}/corn/scorecard`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ status: 'ok', message: null, action: null, commodity: 'corn', runId: id, backtestRunId: id, scoredOrigins: 30, trackRecordBuilding: false, dataThrough: '2024-06-28', warnings: ['a warning'] })
    expect(r.body.originsScored).toEqual(Object.fromEntries(H.map((h) => [h, 30])))
    expect(r.body.leaderboard.map((l) => [l.method, l.rrmseVsFutures])).toEqual([
      ['ets', 0.9],
      ['futures', 1],
      ['ensemble', 1.05],
      ['naive', 1.2],
    ])
    const [ets, futures, , naive] = r.body.leaderboard
    expect(ets).toEqual({ method: 'ets', family: 'stat', rrmseVsFutures: 0.9, ci: [0.8, 1], crpsSkill: 1 - 9 / 8, coverage80: 0.8, coverage90: null, winkler90: null, hitRate: 0.55, ptP: null, dmP: 0.05, n: 30, cleanWindow: true, licence: FORECAST_METHODS.ets.licence })
    expect(ets.ci![0]).toBeCloseTo(0.8, 12)
    expect(futures).toMatchObject({ family: 'futures', rrmseVsFutures: 1, ci: null, dmP: null, crpsSkill: 0, n: 30 })
    expect(naive.family).toBe('naive')
    // Every family as views.ts labels the Outlook's leaderboard (the WASDE price is a USDA committee projection).
    expect(Object.fromEntries((['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble'] as ForecastMethodId[]).map((m) => [m, familyOf(m)]))).toEqual({
      naive: 'naive',
      snaive: 'naive',
      futures: 'futures',
      wasde: 'judgment',
      ets: 'stat',
      theta: 'stat',
      arimax: 'stat',
      lgbm: 'ml',
      chronos: 'tsfm',
      ensemble: 'ensemble',
    })
    expect(r.body.validation).toEqual(Object.fromEntries(H.map((h) => [h, h <= 3 ? 'passed' : 'failed'])))
    expect(r.body.gate.map((g) => g.promoted)).toEqual(H.map((h) => (h <= 3 ? 'ets' : 'futures')))
    expect(r.body.fva.map((f) => [f.bucket, f.step])).toEqual([
      ['h1-3', 'naive'],
      ['h1-3', 'futures'],
      ['h4-6', 'naive'],
    ])
    expect(r.body.reliability[0]).toEqual({ horizon: 1, rmse: 11, band90: 30, sentence: '1 month ahead, the ets forecast missed by USD 11.0/t (RMSE over 30 origins); its 5–95 % band averaged ±USD 30.0/t and held 88 % of the outcomes' })
    expect(r.body.reliability[5].sentence).toBe('6 months ahead, the futures forecast missed by USD 16.0/t (RMSE over 30 origins); its 5–95 % band averaged ±USD 30.0/t and held 88 % of the outcomes')
    // 24 or more origins scored but no RMSE stored at a horizon (a metric that could not be computed): said, never a number.
    storeBacktest('soymeal', 30, ETS_WINS_SHORT, (scores) => {
      const row = scores.find((s) => s.method === 'ets' && s.horizon === 2 && s.metric === 'rmse') as Record<string, unknown>
      row.value = null
    })
    expect((await call<ScorecardResponse>('GET', `${P}/soymeal/scorecard`)).body.reliability[1]).toEqual({
      horizon: 2,
      rmse: null,
      band90: 30,
      sentence: '2 months ahead, the ets forecast has no RMSE stored (30 origins scored); its 5–95 % band averaged ±USD 30.0/t and held 88 % of the outcomes',
    })

    const all = await call<ScorecardResponse>('GET', `${P}/corn/scorecard?bucket=all`)
    expect(all.body.leaderboard.map((l) => l.method)).toEqual(['futures', 'ensemble', 'naive', 'ets']) // a tie at 1.2 goes to the method order
    expect(all.body.bucket).toBe('all')
    expect((await call('GET', `${P}/corn/scorecard?bucket=h2`)).status).toBe(400)
    expect((await call<ScorecardResponse>('GET', `${P}/corn/scorecard?window=fixed`)).body.leaderboard).toEqual([]) // no fixed-window row stored
  })

  it('below 24 scored origins the figures are flagged as a track record building; feed_wheat reads milling_wheat’s run', async () => {
    storeBacktest('soymeal', 10)
    const r = await call<ScorecardResponse>('GET', `${P}/soymeal/scorecard`)
    expect(r.body).toMatchObject({ status: 'track_record_building', message: 'Track record building: 10 of 24 origins scored 6 months ahead', scoredOrigins: 10, trackRecordBuilding: true })
    expect(r.body.validation[1]).toBe('untested')
    // Below 24 scored origins the reliability figures are withheld; the sentence says why.
    expect(r.body.reliability[0]).toEqual({ horizon: 1, rmse: null, band90: null, sentence: 'Track record building: 10 of 24 origins scored 1 month ahead' })
    expect(r.body.reliability.map((x) => [x.horizon, x.rmse, x.band90])).toEqual(H.map((h) => [h, null, null]))
    const wheat = storeBacktest('milling_wheat')
    expect((await call<ScorecardResponse>('GET', `${P}/feed_wheat/scorecard`)).body).toMatchObject({ line: 'feed_wheat', runLine: 'milling_wheat', commodity: 'milling_wheat', runId: wheat, status: 'ok' })
  })
})

describe('the fan', () => {
  it('per horizon the promoted method’s live vintage, the futures one where it has none (counted), the asked line’s budget; the latest origin unless asked', async () => {
    storeBacktest('corn')
    const june = storeLive('corn', '2023-06-30', ['futures', 'ets', 'ensemble'])
    const july = storeLive('corn', '2023-07-31', ['futures'])
    upsertBudgets([{ id: 'B-2023-v1-corn-2023-08', fiscalYear: 2023, version: 1, commodity: 'corn', month: '2023-08', budgetUsdT: 250, budgetPhpT: 250 * 56, fxAssumption: 56, components: null, setAt: '2023-01-01T00:00:00Z', setBy: 'cfo', tag: 'live' }])

    const latest = await call<FanResponse>('GET', `${P}/corn/fan`)
    expect(latest.body).toMatchObject({ status: 'ok', origin: '2023-07-31', liveRunIds: [july], fallbacks: 3 })
    // ets passed at h1 but has no vintage at this origin: the futures vintage is shown, untested (the benchmark is never gated).
    expect(latest.body.rows[0]).toEqual({ h: 1, targetMonth: '2023-08', method: 'futures', fallback: true, validation: 'untested', point: 301, p05: 271, p10: 281, p25: 291, p50: 301, p75: 311, p90: 321, p95: 331, futures: 301, budgetUsdT: 250 })
    expect(latest.body.rows.slice(0, 3).map((r) => [r.fallback, r.validation])).toEqual(Array(3).fill([true, 'untested']))
    expect(latest.body.rows[3]).toMatchObject({ h: 4, method: 'futures', fallback: false, validation: 'failed', budgetUsdT: null })

    const asked = await call<FanResponse>('GET', `${P}/corn/fan?origin=2023-06-30`)
    expect(asked.body).toMatchObject({ origin: '2023-06-30', liveRunIds: [june], fallbacks: 0 })
    expect(asked.body.rows[0]).toMatchObject({ h: 1, targetMonth: '2023-07', method: 'ets', fallback: false, validation: 'passed', p50: 311, futures: 301 })
    expect(asked.body.rows[11]).toMatchObject({ h: 12, targetMonth: '2024-06', method: 'futures', p50: 312 })
    expect((await call('GET', `${P}/corn/fan?origin=2023-06-15`)).status).toBe(400)
    expect((await call<FanResponse>('GET', `${P}/corn/fan?origin=2022-06-30`)).body).toMatchObject({ status: 'not_computed', rows: [], message: 'No live vintage of corn for the origin 2022-06-30' })

    storeLive('soymeal', '2023-07-31', ['futures'])
    const noBacktest = await call<FanResponse>('GET', `${P}/soymeal/fan`)
    expect(noBacktest.body).toMatchObject({ status: 'track_record_building', message: 'No forecast backtest of soymeal yet: the futures-implied vintages are shown, every horizon untested', fallbacks: 0 })
    expect(noBacktest.body.rows.every((r) => r.method === 'futures' && r.validation === 'untested')).toBe(true)
  })
})

describe('the hedgehog', () => {
  it('the last N backtest vintages of the methods shown plus the live ones, aligned on the months, with the realised target', async () => {
    seedZc('2024-12-12', 2019)
    storeBacktest('corn')
    storeLive('corn', '2023-07-31', ['futures', 'ets'])
    const r = await call<HedgehogResponse>('GET', `${P}/corn/hedgehog?vintages=5`)
    expect(r.status).toBe(200)
    expect(r.body.status).toBe('ok')
    expect(r.body.vintages.map((v) => [v.origin, v.kind])).toEqual([
      ['2023-02', 'backtest'],
      ['2023-03', 'backtest'],
      ['2023-04', 'backtest'],
      ['2023-05', 'backtest'],
      ['2023-06', 'backtest'],
      ['2023-07', 'live'],
    ])
    expect(r.body.dates[0]).toBe('2023-03')
    expect(r.body.dates.at(-1)).toBe('2024-07')
    expect(r.body.methods).toEqual(Object.fromEntries(H.map((h) => [h, h <= 3 ? 'ets' : 'futures'])))
    const june = r.body.vintages[4]
    expect(june.values.slice(0, 4)).toEqual([null, null, null, null]) // 2023-03 … 2023-06: before its first target month
    expect(june.values.slice(4, 16)).toEqual(H.map((h) => 200 + h)) // the P50 of ets at h1–3 and futures beyond (both 200 + h)
    expect(r.body.vintages[5].values.slice(5, 8)).toEqual([311, 312, 313]) // live: ets (k = 1) at h1–3
    expect(r.body.vintages[5].values[8]).toBe(304) // futures at h4
    const series = new Map(priceTargetSeries('corn').months.map((t) => [t.month, t.y]))
    expect(r.body.realised).toEqual(r.body.dates.map((d) => series.get(d) ?? null))
    expect(r.body.realised.every((v) => v != null)).toBe(true)
    expect((await call('GET', `${P}/corn/hedgehog?vintages=121`)).status).toBe(400)
    expect((await call<HedgehogResponse>('GET', `${P}/corn/hedgehog`)).body.vintages).toHaveLength(31) // 30 backtest origins (fewer than 60) + 1 live
  })
})

describe('fva, live vintages and runs', () => {
  it('read the stored rows; a live vintage carries its score; molasses reads sugar’s runs', async () => {
    const bt = storeBacktest('corn')
    const live = storeLive('corn', '2023-06-30', ['futures', 'ets'])
    expect((await call<{ rows: unknown[]; runId: number }>('GET', `${P}/corn/fva?bucket=h1-3`)).body).toMatchObject({ runId: bt, rows: [{ step: 'naive' }, { step: 'futures' }] })

    upsertActual({ commodity: 'corn', target: 'price_usd', month: '2023-07-01', value: 305, source: 'contract_bars:ZCU23' })
    const vintage = readLive({ commodity: 'corn', method: 'futures', horizon: 1 })[0]
    insertLiveScore({ liveId: vintage.id, actual: 305, error: 4, absErr: 4, pctErr: 4 / 305, pinball: { '0.5': 2 }, crps: 1.5, in80: true, in90: true, pit: 0.6 })
    const r = await call<LiveResponse>('GET', `${P}/corn/live`)
    expect(r.body).toMatchObject({ status: 'ok', origins: ['2023-06-30'], scored: 1 })
    expect(r.body.rows).toHaveLength(24)
    expect(r.body.rows.find((v) => v.id === vintage.id)).toMatchObject({ runId: live, method: 'futures', horizon: 1, actual: 305, score: { liveId: vintage.id, actual: 305, crps: 1.5, in80: true } })
    expect(r.body.rows.filter((v) => v.score == null)).toHaveLength(23)
    expect((await call<LiveResponse>('GET', `${P}/corn/live?method=ets&origin=2023-06-30`)).body.rows.map((v) => v.method)).toEqual(Array(12).fill('ets'))
    expect((await call('GET', `${P}/corn/live?method=lightgbm`)).status).toBe(400)

    storeBacktest('sugar', 30)
    const runs = await call<RunsResponse>('GET', `${P}/runs?kind=backtest`)
    expect(runs.body.rows.map((x) => x.commodity)).toEqual(['sugar', 'corn'])
    expect((await call<RunsResponse>('GET', `${P}/molasses/runs`)).body.rows.map((x) => [x.commodity, x.kind])).toEqual([['sugar', 'backtest']])
    expect((await call<RunsResponse>('GET', `${P}/runs?line=corn&kind=live`)).body.rows.map((x) => x.id)).toEqual([live])
    expect((await call('GET', `${P}/runs?limit=0`)).status).toBe(400)
  })
})

describe('POST /run', () => {
  it('starts the job of the line’s price run (202); 409 while a forecast-folder job runs; 400 for a line without a listed future, force on a backtest, an unknown kind', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // the registry logs a failed run
    try {
      seedZc('2024-01-15')
      let release!: () => void
      hold = new Promise<void>((r) => (release = r))
      const started = await call<Record<string, unknown>>('POST', `${P}/run`, { line: 'corn', kind: 'backtest' })
      expect(started.status).toBe(202)
      expect(started.body).toMatchObject({ job: 'procurement.backtest', state: 'running', line: 'corn', runLine: 'corn', kind: 'backtest' })
      await vi.waitFor(() => expect(calls).toHaveLength(1), WAIT) // inside run.py
      expect(calls[0].slice(0, 3)).toEqual(['backtest', '--data-dir', join(tmp, 'corn')])
      const busy = await call<{ error: string; message: string }>('POST', `${P}/run`, { line: 'corn', kind: 'live' })
      expect(busy.status).toBe(409)
      expect(busy.body).toEqual({ error: 'busy', message: 'procurement.backtest is running; procurement.forecast starts once it finishes (both write the forecast hand-off folders)' })
      expect((await call<{ error: string; message: string }>('POST', `${P}/run`, { line: 'soymeal', kind: 'backtest' })).body).toEqual({ error: 'busy', message: 'procurement.backtest is already running' })
      release()
      await vi.waitFor(() => expect(jobStatus('procurement.backtest')?.state).toBe('succeeded'), WAIT)

      const live = await call<Record<string, unknown>>('POST', `${P}/run`, { line: 'feed_wheat', kind: 'live', force: true })
      expect(live.status).toBe(202)
      expect(live.body).toMatchObject({ job: 'procurement.forecast', line: 'feed_wheat', runLine: 'milling_wheat', kind: 'live' })
      await vi.waitFor(() => expect(jobStatus('procurement.forecast')?.state).not.toBe('running'), WAIT)
      expect(jobStatus('procurement.forecast')?.message).toMatch(/^procurement\.forecast: milling_wheat: needs 96 months of contract history; 0 available — no live forecast$/)

      const malt = await call<{ error: string; message: string }>('POST', `${P}/run`, { line: 'malt', kind: 'live' })
      expect(malt).toEqual({ status: 400, body: { error: 'invalid', message: 'malt has no listed future: no price forecast to run (a cost build-up applies)' } })
      const force = await call<{ error: string; issues: { path: string }[] }>('POST', `${P}/run`, { line: 'corn', kind: 'backtest', force: true })
      expect(force.status).toBe(400)
      expect(force.body.issues.map((i) => i.path)).toEqual(['force'])
      expect((await call('POST', `${P}/run`, { line: 'corn', kind: 'score' })).status).toBe(400)
      expect((await call('POST', `${P}/run`, { line: 'corn', kind: 'live', asOf: '2024-01-15' })).status).toBe(400)
      expect((await call('POST', `${P}/run`, {})).status).toBe(400)
      expect(calls).toHaveLength(1)
    } finally {
      quiet.mockRestore()
    }
  })
})
