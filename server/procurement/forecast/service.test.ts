import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { getSetting, readArtifact, setSetting } from '../../db/repo.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import { JobBusyError, type JobContext } from '../../jobs/registry.js'
import { ARTIFACTS, type ProcurementForecastsLite } from '../../../shared/artifacts.js'
import { addMonths, type ForecastMethodId } from '../../../shared/procurement.js'
import { horizonBucketOf, type HorizonBucket } from '../../../shared/procurement/forecast.js'
import { contractSymbol } from '../prices.js'
import { __resetProcPythonForTests, resolveProcPython } from '../python.js'
import { FORECAST_FILES, type ForecastExport, type ForecastInputManifest } from './export.js'
import { createRun, gateByHorizon, getRun, listRuns, readActuals, readFva, readLive, readLiveScores, readPoints, readScores, readTests, storeResult, validationByHorizon } from './repo.js'
import {
  CALIBRATION_FILE,
  FOLDER_LOCK_FILE,
  ForecastFolderBusyError,
  ForecastLineError,
  calibrationFor,
  dueOrigin,
  forecastSkillSummary,
  lastOriginKey,
  lineForecastState,
  noOriginReason,
  requireRunLine,
  runBacktest,
  runLiveForecast,
  scoreLive,
  type ForecastDeps,
} from './service.js'

// ---------------------------------------------------------------------------
// Fixtures: a ZC history, a fake run.py that writes RESULT files built by hand
// ---------------------------------------------------------------------------

function weekdays(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

const ord = (contractMonth: string) => (Number(contractMonth.slice(0, 4)) - 2015) * 12 + Number(contractMonth.slice(5, 7))
const idx = (date: string) => (Number(date.slice(0, 4)) - 2013) * 12 + Number(date.slice(5, 7))

/** ZC contracts of 2015–2024, each trading from 14 months before its contract month through the 12th of it (dated on or before `through`): 108 target months 2015-01 … 2023-12 as of 2024-01-15, origins 2022-12-31 … 2023-12-31. */
function seedZc(through: string, skip: (symbol: string, date: string) => boolean = () => false): void {
  const rows = []
  for (let y = 2015; y <= 2024; y++) {
    for (const m of [3, 5, 7, 9, 12]) {
      const c = `${y}-${String(m).padStart(2, '0')}`
      const symbol = contractSymbol('ZC', c)
      for (const date of weekdays(`${addMonths(c, -14)}-01`, `${c}-12`)) {
        if (date > through || skip(symbol, date)) continue
        rows.push({ symbol, date, open: null, high: null, low: null, close: 400 + 2 * ord(c) + idx(date), volume: null, openInterest: null, source: 'databento' })
      }
    }
  }
  upsertContractBars(rows)
}

const AS_OF = '2024-01-15'
const LIVE_ORIGIN = '2023-12-31'
const H = Array.from({ length: 12 }, (_, i) => i + 1)
const BUCKETS: HorizonBucket[] = ['h1', 'h1-3', 'h4-6', 'h7-12', 'all']
const ENV = { interpreter: 'C:/Python313/python.exe', mode: 'lite', versions: { python: '3.13.2', numpy: '2.4.4', pandas: '2.2.3', scipy: '1.15.0', statsmodels: '0.14.6', xgboost: '3.1.3' } }
const PARAMS = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'ensemble'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const METHODS: ForecastMethodId[] = ['naive', 'futures', 'ets', 'ensemble']

const q = (p: number) => ({ '0.05': p - 30, '0.1': p - 20, '0.25': p - 10, '0.5': p, '0.75': p + 10, '0.9': p + 20, '0.95': p + 30 })
const targetOf = (origin: string, h: number) => `${addMonths(origin.slice(0, 7), h)}-01`
const manifestOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ForecastInputManifest & Record<string, unknown>
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

type Evidence = Partial<Record<ForecastMethodId, (h: number) => { rrmse: number; dmP: number }>>
/** ets passes the gate at h1–3 (rRMSE 0.9, DM p 0.05) and fails beyond; the ensemble fails everywhere (1.05, 0.4). */
const ETS_WINS_SHORT: Evidence = { ets: (h) => (h <= 3 ? { rrmse: 0.9, dmP: 0.05 } : { rrmse: 1.2, dmP: 0.6 }), ensemble: () => ({ rrmse: 1.05, dmP: 0.4 }) }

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

/** A backtest RESULT over the folder's backtest origins (every candidate but the live one) as run.py writes it, with its conformal sidecar tied by sha256. */
function backtestDoc(dir: string, o: { methods?: ForecastMethodId[]; n?: number; evidence?: Evidence; commodity?: string } = {}): Record<string, unknown> {
  const manifest = manifestOf(dir)
  const methods = o.methods ?? METHODS
  const n = o.n ?? 30
  const origins = manifest.origins.slice(0, -1)
  const ev = (m: ForecastMethodId, h: number) => o.evidence?.[m]?.(h) ?? { rrmse: 1.2, dmP: 0.6 }
  const points = methods.flatMap((method) => origins.flatMap((origin) => H.map((h) => ({ method, origin, horizon: h, targetMonth: targetOf(origin, h), point: 200 + h, quantiles: q(200 + h), window: 'expanding', clean: true }))))
  const scores: Record<string, unknown>[] = []
  for (const m of methods) {
    for (const h of H) {
      const bucket = horizonBucketOf(h) as HorizonBucket
      scores.push(scoreRow(m, h, bucket, 'rmse', 10 + h, n), scoreRow(m, h, bucket, 'cov90', 0.88, n))
      if (m !== 'futures') {
        const e = ev(m, h)
        scores.push(scoreRow(m, h, bucket, 'rrmse_futures', e.rrmse, n, { ciLo: e.rrmse - 0.1, ciHi: e.rrmse + 0.1, benchmark: 'futures' }), scoreRow(m, h, bucket, 'dm_p_futures', e.dmP, n, { benchmark: 'futures' }))
      }
    }
    for (const b of BUCKETS) {
      scores.push(scoreRow(m, null, b, 'crps', m === 'futures' ? 8 : 9, 3 * n), scoreRow(m, null, b, 'cov80', 0.8, 3 * n), scoreRow(m, null, b, 'rmse', 12, 3 * n))
      if (m !== 'futures') {
        const e = ev(m, b === 'h1' || b === 'h1-3' ? 1 : 6)
        scores.push(scoreRow(m, null, b, 'rrmse_futures', e.rrmse, 3 * n, { ciLo: e.rrmse - 0.1, ciHi: e.rrmse + 0.1, benchmark: 'futures' }), scoreRow(m, null, b, 'dm_p_futures', e.dmP, n, { benchmark: 'futures' }))
      }
    }
  }
  const tests = methods.includes('ets') ? [{ methodA: 'ets', methodB: 'futures', horizon: 1, test: 'dm_hln', statistic: -2.1, pValue: 0.05, n, loss: 'se' }] : []
  const fva = [
    { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 12, deltaVsPrev: null, n: 3 * n },
    { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 10, deltaVsPrev: -2, n: 3 * n },
  ]
  const sidecar = Buffer.from(`${JSON.stringify({ kind: 'aci-state', version: 2, commodity: manifest.commodity, resultFile: 'backtest_price_usd.json' })}\n`)
  writeFileSync(join(dir, CALIBRATION_FILE), sidecar)
  const commodity = o.commodity ?? manifest.commodity
  return {
    kind: 'backtest',
    commodity,
    target: 'price_usd',
    params: { ...PARAMS, maxOrigins: null, calibrationSha256: sha256(sidecar) },
    env: ENV,
    dataThrough: manifest.dataThrough,
    manifest: { ...manifest, commodity },
    points,
    scores,
    tests,
    fva,
    runtimeSec: 1.5,
    warnings: ['expanding window: futures: 0 of 144 points filled with the no-change forecast'],
  }
}

/** A forecast RESULT: each method at h 1..12 from --origin, window live. */
function forecastDoc(dir: string, args: string[], o: { methods?: ForecastMethodId[]; base?: number; commodity?: string } = {}): Record<string, unknown> {
  const manifest = manifestOf(dir)
  const origin = args[args.indexOf('--origin') + 1]
  const base = o.base ?? 300
  const points = (o.methods ?? METHODS).flatMap((method, k) => H.map((h) => ({ method, origin, horizon: h, targetMonth: targetOf(origin, h), point: base + 10 * k + h, quantiles: q(base + 10 * k + h), window: 'live', clean: true })))
  const cal = args.indexOf('--calibration')
  const commodity = o.commodity ?? manifest.commodity
  return {
    kind: 'forecast',
    commodity,
    target: 'price_usd',
    params: { ...PARAMS, origin, calibration: cal >= 0 ? args[cal + 1] : null, calibrationSha256: null },
    env: ENV,
    dataThrough: manifest.dataThrough,
    manifest: { ...manifest, commodity },
    points,
    scores: [],
    tests: [],
    fva: [],
    runtimeSec: 0.8,
    warnings: [],
  }
}

const csv = (path: string): Record<string, string>[] => {
  const [head, ...rows] = readFileSync(path, 'utf8').trim().split('\n')
  const keys = head.split(',')
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])))
}

/** A score RESULT: every live.csv row whose month has an actual in actuals.csv, scored on it (flags as 0 / 1, as Python may write them). */
function scoreDoc(dir: string): Record<string, unknown> {
  const manifest = manifestOf(dir)
  const live = csv(join(dir, 'live.csv'))
  const actuals = new Map(csv(join(dir, 'actuals.csv')).map((r) => [r.target_month, Number(r.actual)]))
  const liveScores = live
    .filter((r) => actuals.has(r.target_month))
    .map((r) => {
      const actual = actuals.get(r.target_month) as number
      const error = actual - Number(r.point)
      return { liveId: Number(r.live_id), actual, error, absErr: Math.abs(error), pctErr: error / actual, pinball: { '0.5': Math.abs(error) / 2 }, crps: Math.abs(error) / 3, in80: 0, in90: 1, pit: 0.97 }
    })
  return {
    kind: 'score',
    commodity: manifest.commodity,
    target: 'price_usd',
    params: { ...PARAMS, methods: [...new Set(live.map((r) => r.method))] },
    env: ENV,
    dataThrough: manifest.dataThrough,
    manifest,
    points: [],
    scores: [],
    tests: [],
    fva: [],
    runtimeSec: 0.2,
    warnings: [],
    liveScores,
  }
}

interface Call {
  args: string[]
  dir: string
  timeoutMs?: number
}

/** A stand-in for runProcPipeline: records the call, reports progress, writes the RESULT `write` builds beside the inputs (run.py's file names) and resolves with its path. */
function fake(write: (cmd: string, dir: string, args: string[]) => Record<string, unknown>, calls: Call[]): ForecastDeps['pipeline'] {
  return async (args, onProgress, opts) => {
    const dir = args[args.indexOf('--data-dir') + 1]
    calls.push({ args, dir, timeoutMs: opts?.timeoutMs })
    onProgress(0.5, `${args[0]}: half way`)
    const path = join(dir, `${args[0]}_price_usd.json`)
    writeFileSync(path, JSON.stringify(write(args[0], dir, args)))
    return path
  }
}

let tmp: string
let calls: Call[]
let deps: Partial<ForecastDeps>
const progress: [number, string | undefined][] = []
const ctx: JobContext = { progress: (f, m) => void progress.push([f, m]), log() {}, runId: null }

/** The default fake: backtest → backtestDoc (ets wins h1–3, 30 scored origins), forecast → forecastDoc, score → scoreDoc. */
function useFake(o: { backtest?: Parameters<typeof backtestDoc>[1]; forecast?: Parameters<typeof forecastDoc>[2] } = {}): void {
  deps = {
    pipeline: fake((cmd, dir, args) => (cmd === 'backtest' ? backtestDoc(dir, { evidence: ETS_WINS_SHORT, ...o.backtest }) : cmd === 'forecast' ? forecastDoc(dir, args, o.forecast) : scoreDoc(dir)), calls),
    interpreter: async () => 'fake-python',
    dataDir: (line) => join(tmp, line),
  }
}

const artifact = () => readArtifact<ProcurementForecastsLite>(ARTIFACTS.procurementForecasts)?.data

beforeEach(() => {
  useTestDb()
  tmp = mkdtempSync(join(tmpdir(), 'paloma-forecast-service-'))
  calls = []
  progress.length = 0
  useFake()
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

// ---------------------------------------------------------------------------

describe('helpers', () => {
  it('the due origin closes the month before the as-of; the gate key; the run line of a line; the no-origin sentence', () => {
    expect(dueOrigin('2026-11-11')).toBe('2026-10-31')
    expect(dueOrigin('2024-03-01')).toBe('2024-02-29')
    expect(dueOrigin('2026-01-31')).toBe('2025-12-31')
    expect(lastOriginKey('corn')).toBe('procurement.forecast.lastOrigin.corn.price_usd')
    expect(requireRunLine('feed_wheat')).toBe('milling_wheat')
    expect(requireRunLine('ethanol')).toBe('sugar')
    expect(() => requireRunLine('malt')).toThrow(ForecastLineError)
    expect(() => requireRunLine('malt')).toThrow('malt has no listed future: no price forecast (a cost build-up applies)')
    expect(() => requireRunLine('barley')).toThrow(/not a procurement line/)
    expect(noOriginReason({ months: 95, notes: ['target: …', 'needs 96 months of contract history; 95 available', 'strip: …'] })).toBe('needs 96 months of contract history; 95 available')
    expect(noOriginReason({ months: 0, notes: [] })).toMatch(/no target series/)
  })
})

describe('runBacktest', () => {
  it('exports the hand-off, runs run.py backtest on it and stores the RESULT under a succeeded run; the artifact names the promoted methods', async () => {
    seedZc(AS_OF)
    const out = await runBacktest({ ...ctx, runId: 77 }, 'corn', { asOf: AS_OF, deps })
    const dir = join(tmp, 'corn')
    expect(calls).toEqual([{ args: ['backtest', '--data-dir', resolve(dir), '--budget-sec', '1800'], dir: resolve(dir), timeoutMs: (2 * 1800 + 600) * 1000 }])
    expect(Object.values(FORECAST_FILES).every((f) => readFileSync(join(dir, f)).length > 0)).toBe(true)
    expect(out).toMatchObject({ line: 'corn', state: 'stored', origin: null, stored: { points: 4 * 12 * 12, tests: 1, fva: 2 } })
    expect(out.message).toMatch(/^corn: backtest run \d+ — 12 origins, 30 scored at h6; passed the gate: h1 ets, h2 ets, h3 ets; 1 warning\(s\)$/)

    const run = getRun(out.runId!)!
    expect(run).toMatchObject({ kind: 'backtest', commodity: 'corn', target: 'price_usd', status: 'succeeded', jobRunId: 77, dataThrough: '2023-12-29', resultPath: resolve(dir, 'backtest_price_usd.json') })
    expect(run.env).toEqual(ENV) // the RESULT's env replaced the interpreter recorded before Python started
    expect(run.params).toMatchObject({ budgetSec: 1800, maxOrigins: null })
    expect(run.manifest).toMatchObject({ commodity: 'corn', origins: expect.arrayContaining([LIVE_ORIGIN]), firstOrigin: '2022-12-31' })
    expect(run.summary).toEqual({
      methods: PARAMS.methods,
      origins: 12,
      warnings: ['expanding window: futures: 0 of 144 points filled with the no-change forecast'],
      bestByBucket: { h1: 'ets', 'h1-3': 'ets', 'h4-6': 'futures', 'h7-12': 'futures', all: 'futures' },
    })
    expect(readPoints(run.id)).toHaveLength(576)
    expect(readTests(run.id)).toHaveLength(1)
    expect(readFva(run.id)).toHaveLength(2)
    expect(validationByHorizon(run.id)).toMatchObject({ 1: 'passed', 3: 'passed', 4: 'failed', 12: 'failed' })
    // Progress: the export, then the pipeline's half way mapped onto 0.1–0.9, then the store.
    expect(progress.map(([f]) => f)).toEqual([0.02, 0.1, 0.5, 0.92, 1])

    const lite = artifact()!
    expect(lite.asOf).toBe(AS_OF)
    expect(Object.keys(lite.byAsset).sort()).toEqual(['barley', 'corn', 'soymeal', 'sugar', 'wheat'])
    expect(lite.byAsset.corn).toEqual({
      line: 'corn',
      target: 'price_usd',
      backtestRunId: run.id,
      dataThrough: '2023-12-29',
      scoredOrigins: 30,
      trackRecordBuilding: false,
      promoted: Object.fromEntries(H.map((h) => [h, h <= 3 ? 'ets' : 'futures'])),
      validation: Object.fromEntries(H.map((h) => [h, h <= 3 ? 'passed' : 'failed'])),
      liveOrigin: null,
      liveScored: 0,
      note: null,
    })
    expect(lite.byAsset.wheat).toMatchObject({ line: 'milling_wheat', backtestRunId: null, trackRecordBuilding: true, note: 'no forecast backtest of milling_wheat yet' })
    expect(lite.byAsset.barley).toEqual({
      line: 'malt',
      target: 'price_usd',
      backtestRunId: null,
      dataThrough: null,
      scoredOrigins: 0,
      trackRecordBuilding: false,
      promoted: {},
      validation: {},
      liveOrigin: null,
      liveScored: 0,
      note: 'malt has no listed future: no price forecast (a cost build-up applies)',
    })
  })

  it('a hand-off without an origin records a succeeded run with the manifest’s sentence and never starts Python: fewer than 96 months, or a gap', async () => {
    const interpreter = vi.fn(async () => 'fake-python')
    const out = await runBacktest(ctx, 'feed_wheat', { asOf: AS_OF, deps: { ...deps, interpreter } })
    expect(out).toMatchObject({ line: 'milling_wheat', state: 'no_origin', message: 'milling_wheat: needs 96 months of contract history; 0 available — no backtest origin (Python not started)' })
    const run = getRun(out.runId!)!
    expect(run).toMatchObject({ kind: 'backtest', commodity: 'milling_wheat', status: 'succeeded', resultPath: null, dataThrough: null, env: { interpreter: 'not started: the hand-off has no origin', mode: 'lite', versions: {} } })
    expect(run.summary).toEqual({ methods: [], origins: 0, warnings: ['needs 96 months of contract history; 0 available'], bestByBucket: {} })
    expect(readScores(run.id)).toEqual([])
    expect(artifact()!.byAsset.wheat).toMatchObject({ line: 'milling_wheat', backtestRunId: run.id, scoredOrigins: 0, trackRecordBuilding: true, promoted: {}, note: 'needs 96 months of contract history; 0 available' })

    // 108 months with one month of ZCH16 below the floor: a gapped series exports no origin either.
    let kept = 0
    seedZc(AS_OF, (symbol, date) => symbol === 'ZCH16' && date.startsWith('2016-02') && ++kept > 3)
    const gapped = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps: { ...deps, interpreter } })
    expect(gapped.state).toBe('no_origin')
    expect(gapped.message).toMatch(/^corn: 1 gap month inside the series below 5 closes of the covering contract: 2016-02 — no origin is exported until they are filled/)
    expect(calls).toEqual([])
    expect(interpreter).not.toHaveBeenCalled()
  })

  it('a pipeline that fails or a RESULT that cannot be read fails the run with the reason, stores nothing and publishes nothing', async () => {
    seedZc(AS_OF)
    const crash: ForecastDeps['pipeline'] = async () => {
      throw new Error('run.py backtest exited with 1: ValueError: boom')
    }
    await expect(runBacktest(ctx, 'corn', { asOf: AS_OF, deps: { ...deps, pipeline: crash } })).rejects.toThrow('run.py backtest exited with 1: ValueError: boom')
    const [failed] = listRuns({ kind: 'backtest' })
    expect(failed).toMatchObject({ status: 'failed', error: 'run.py backtest exited with 1: ValueError: boom', env: { interpreter: 'fake-python' } })

    const garbage: ForecastDeps['pipeline'] = async (args) => {
      const path = join(args[args.indexOf('--data-dir') + 1], 'backtest_price_usd.json')
      writeFileSync(path, 'PROGRESS 0.5 not json')
      return path
    }
    await expect(runBacktest(ctx, 'corn', { asOf: AS_OF, deps: { ...deps, pipeline: garbage } })).rejects.toThrow(/could not be read/)
    expect(listRuns({ kind: 'backtest' })[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/backtest_price_usd\.json could not be read: /) })
    expect(listRuns({ kind: 'backtest', status: 'succeeded' })).toEqual([])
    expect(artifact()).toBeUndefined()
    expect(existsSync(join(tmp, 'corn', FOLDER_LOCK_FILE))).toBe(false) // the folder's lock is released however the command ends
  })

  it('a RESULT storeResult refuses late (another line’s) stores no row and fails the run', async () => {
    seedZc(AS_OF)
    useFake({ backtest: { commodity: 'soymeal' } })
    await expect(runBacktest(ctx, 'corn', { asOf: AS_OF, deps })).rejects.toThrow(/the RESULT is for soymeal price_usd; run \d+ is for corn price_usd/)
    const [run] = listRuns({ kind: 'backtest' })
    expect(run).toMatchObject({ commodity: 'corn', status: 'failed', error: expect.stringMatching(/the RESULT is for soymeal/) })
    expect(readPoints(run.id)).toEqual([])
    expect(readScores(run.id)).toEqual([])
    expect(artifact()).toBeUndefined()
  })
})

describe('runLiveForecast', () => {
  it('forecasts the due origin calibrated by the latest backtest, stores immutable vintages with their provenance and closes the month; the next call is gated; force keeps the first vintage', async () => {
    seedZc(AS_OF)
    const backtest = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    const dir = resolve(tmp, 'corn')
    const out = await runLiveForecast({ ...ctx, runId: 5 }, 'corn', { asOf: AS_OF, deps })
    expect(calls[1]).toEqual({ args: ['forecast', '--data-dir', dir, '--origin', LIVE_ORIGIN, '--calibration', join(dir, 'backtest_price_usd.json')], dir, timeoutMs: 15 * 60_000 })
    expect(out).toMatchObject({ line: 'corn', state: 'stored', origin: LIVE_ORIGIN, stored: { live: { inserted: 48, ignored: 0 }, points: 0 } })
    expect(out.message).toBe(`corn: live forecast for ${LIVE_ORIGIN} (run ${out.runId}) — 48 vintage(s) stored`)

    const vintages = readLive({ commodity: 'corn', target: 'price_usd', origin: LIVE_ORIGIN })
    expect(vintages).toHaveLength(48)
    const files = Object.values(FORECAST_FILES)
      .map((name) => [name, readFileSync(join(dir, name))] as const)
      .reduce((h, [name, bytes]) => h.update(`${name}\u0000`).update(bytes).update('\u0000'), createHash('sha256'))
      .digest('hex')
    expect(new Set(vintages.map((v) => v.inputHash))).toEqual(new Set([`sha256:${files}`]))
    expect(vintages.find((v) => v.method === 'ets')!.modelVersion).toMatch(/^ets@lite\(python=3\.13\.2,numpy=2\.4\.4,pandas=2\.2\.3,scipy=1\.15\.0,statsmodels=0\.14\.6,xgboost=3\.1\.3\)#[0-9a-f]{12}$/)
    expect(vintages.find((v) => v.method === 'ets' && v.horizon === 1)).toMatchObject({ point: 321, targetMonth: '2024-01-01', quantiles: q(321), runId: out.runId })
    expect(getSetting(lastOriginKey('corn'), null)).toBe(LIVE_ORIGIN)
    const run = getRun(out.runId!)!
    expect(run).toMatchObject({ kind: 'live', status: 'succeeded', jobRunId: 5, params: { origin: LIVE_ORIGIN, calibration: join(dir, 'backtest_price_usd.json') }, summary: { origins: 1, warnings: [] } })
    expect(artifact()!.byAsset.corn).toMatchObject({ backtestRunId: backtest.runId, liveOrigin: LIVE_ORIGIN })

    const again = await runLiveForecast(ctx, 'corn', { asOf: '2024-01-31', deps })
    expect(again).toEqual({ line: 'corn', state: 'already_forecast', runId: null, origin: LIVE_ORIGIN, message: `corn: already forecast for ${LIVE_ORIGIN}` })
    expect(calls).toHaveLength(2)

    useFake({ forecast: { base: 900 } })
    const forced = await runLiveForecast(ctx, 'corn', { asOf: AS_OF, force: true, deps })
    expect(forced).toMatchObject({ state: 'stored', stored: { live: { inserted: 0, ignored: 48 } } })
    expect(forced.message).toMatch(/0 vintage\(s\) stored, 48 already stored for that origin \(the first vintage stays\)$/)
    expect(readLive({ commodity: 'corn', origin: LIVE_ORIGIN }).every((v) => v.point! < 900 && v.runId === out.runId)).toBe(true)
    expect(listRuns({ kind: 'live' }).map((r) => r.status)).toEqual(['succeeded', 'succeeded'])
  })

  it('waits while the due month’s last sessions are not stored, and answers the no-origin sentence and a line without a run without running anything', async () => {
    seedZc('2023-12-29')
    const out = await runLiveForecast(ctx, 'corn', { asOf: '2024-01-02', deps })
    expect(out).toEqual({
      line: 'corn',
      state: 'waiting',
      runId: null,
      origin: LIVE_ORIGIN,
      message: 'corn: waiting for settles through 2023-12-31 (the newest complete target month is 2023-11; a month counts once a ZC bar dated after its last day is stored)',
    })
    expect(await runLiveForecast(ctx, 'molasses', { asOf: '2024-01-02', deps })).toMatchObject({ line: 'sugar', state: 'no_origin', message: 'sugar: needs 96 months of contract history; 0 available — no live forecast' })
    await expect(runLiveForecast(ctx, 'malt', { asOf: '2024-01-02', deps })).rejects.toThrow(ForecastLineError)
    expect(calls).toEqual([])
    expect(listRuns()).toEqual([])
    expect(getSetting(lastOriginKey('corn'), null)).toBeNull()
  })

  it('hands the calibration over only when the sidecar on disk is the one the latest backtest stored', async () => {
    seedZc(AS_OF)
    expect(calibrationFor('corn')).toEqual({ path: null, backtestRunId: null, note: "calibration: no stored backtest — the live bands are the models' own" })
    const first = await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps }) // the Stage 8 behaviour, asked for (the guard refuses it otherwise)
    expect(calls[0].args).not.toContain('--calibration')
    expect(getRun(first.runId!)!.summary!.warnings).toEqual(["calibration: no stored backtest — the live bands are the models' own"])
    expect(first.message).toMatch(/; calibration: no stored backtest/)

    const bt = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    const side = join(tmp, 'corn', CALIBRATION_FILE)
    expect(calibrationFor('corn')).toEqual({ path: resolve(tmp, 'corn', 'backtest_price_usd.json'), backtestRunId: bt.runId, note: null })
    writeFileSync(side, '{"kind":"aci-state","version":2,"tampered":true}\n')
    expect(calibrationFor('corn')).toMatchObject({ path: null, note: `calibration: the conformal state beside backtest run ${bt.runId}'s RESULT is not the one that run stored — the live bands are the models' own` })
    rmSync(side)
    expect(calibrationFor('corn').note).toMatch(/is missing/)
    const sugar = await runBacktest(ctx, 'sugar', { asOf: AS_OF, deps })
    expect(calibrationFor('sugar')).toEqual({ path: null, backtestRunId: sugar.runId, note: `calibration: backtest run ${sugar.runId} holds no conformal state (no backtest origin) — the live bands are the models' own` })
  })

  it('the uncalibrated guard: no backtest, a backtest without conformal state, a sidecar that is not its run’s — the forecast is refused, nothing stored, the month open; a calibrated backtest then stores the same origin', async () => {
    seedZc(AS_OF)
    const dir = resolve(tmp, 'corn')
    const own = "the live bands are the models' own"
    const refused = (note: string) => ({
      line: 'corn',
      state: 'uncalibrated',
      runId: null,
      origin: LIVE_ORIGIN,
      message:
        `corn: not forecast — ${note}; a live vintage is never backdated, so store a calibrated backtest (npm run proc:backtest -- line=corn) and forecast by 2024-01-31, ` +
        `or the ${LIVE_ORIGIN} origin is lost for good (npm run proc:forecast -- line=corn uncalibrated=yes stores the models' own bands for good instead)`,
    })
    const nothingStored = (): void => {
      expect(listRuns({ kind: 'live' })).toEqual([]) // no run row
      expect(readLive()).toEqual([])
      expect(getSetting(lastOriginKey('corn'), null)).toBeNull() // the gate is not set: the month stays open
      expect(calls.filter((c) => c.args[0] === 'forecast')).toEqual([]) // run.py forecast never started
      expect(existsSync(join(dir, FOLDER_LOCK_FILE))).toBe(false)
    }

    // 1. No stored backtest. The guard sits after the export (and the waiting state): the hand-off is written, nothing else.
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).toEqual(refused(`calibration: no stored backtest — ${own}`))
    nothingStored()
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true)
    expect(artifact()).toBeUndefined() // nothing published

    // 2. A succeeded backtest whose RESULT holds no conformal state (it names no sidecar).
    const stateless: ForecastDeps['pipeline'] = fake((cmd, d, args) => (cmd === 'backtest' ? { ...backtestDoc(d, { evidence: ETS_WINS_SHORT }), params: { ...PARAMS, maxOrigins: null, calibrationSha256: null } } : forecastDoc(d, args)), calls)
    const noState = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps: { ...deps, pipeline: stateless } })
    expect(getRun(noState.runId!)).toMatchObject({ status: 'succeeded' })
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).toEqual(refused(`calibration: backtest run ${noState.runId} holds no conformal state (no backtest origin) — ${own}`))
    nothingStored()

    // 3. A calibrated backtest whose sidecar was replaced since.
    const bt = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    writeFileSync(join(dir, CALIBRATION_FILE), '{"kind":"aci-state","version":2,"tampered":true}\n')
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).toEqual(refused(`calibration: the conformal state beside backtest run ${bt.runId}'s RESULT is not the one that run stored — ${own}`))
    nothingStored()

    // The month was left open: a calibrated backtest later in the month stores the refused origin, calibrated.
    const good = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    const out = await runLiveForecast(ctx, 'corn', { asOf: '2024-01-31', deps })
    expect(out).toMatchObject({ state: 'stored', origin: LIVE_ORIGIN, stored: { live: { inserted: 48, ignored: 0 } } })
    expect(out.message).toBe(`corn: live forecast for ${LIVE_ORIGIN} (run ${out.runId}) — 48 vintage(s) stored`)
    expect(calls.at(-1)!.args).toEqual(['forecast', '--data-dir', dir, '--origin', LIVE_ORIGIN, '--calibration', join(dir, 'backtest_price_usd.json')])
    expect(getRun(out.runId!)).toMatchObject({ kind: 'live', status: 'succeeded', params: { calibration: join(dir, 'backtest_price_usd.json') }, summary: { warnings: [] } })
    expect(calibrationFor('corn')).toMatchObject({ backtestRunId: good.runId, note: null })
    expect(getSetting(lastOriginKey('corn'), null)).toBe(LIVE_ORIGIN)
  })

  it('uncalibrated: true stores the models’ own bands with the calibration note, as Stage 8 did; the guard never touches a calibrated, a waiting or a gated line', async () => {
    seedZc(AS_OF)
    const dir = resolve(tmp, 'corn')
    const note = "calibration: no stored backtest — the live bands are the models' own"
    const out = await runLiveForecast({ ...ctx, runId: 9 }, 'corn', { asOf: AS_OF, uncalibrated: true, deps })
    expect(out).toMatchObject({ line: 'corn', state: 'stored', origin: LIVE_ORIGIN, stored: { live: { inserted: 48, ignored: 0 } } })
    expect(out.message).toBe(`corn: live forecast for ${LIVE_ORIGIN} (run ${out.runId}) — 48 vintage(s) stored; ${note}`)
    expect(calls).toEqual([{ args: ['forecast', '--data-dir', dir, '--origin', LIVE_ORIGIN], dir, timeoutMs: 15 * 60_000 }])
    expect(getRun(out.runId!)).toMatchObject({ kind: 'live', status: 'succeeded', jobRunId: 9, params: { origin: LIVE_ORIGIN, calibration: null }, summary: { warnings: [note] } })
    expect(readLive({ commodity: 'corn', origin: LIVE_ORIGIN })).toHaveLength(48)
    expect(getSetting(lastOriginKey('corn'), null)).toBe(LIVE_ORIGIN)
    expect(artifact()!.byAsset.corn).toMatchObject({ liveOrigin: LIVE_ORIGIN })
    // The gate answers before the guard: an origin already forecast is 'already forecast', whatever the calibration.
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).toEqual({ line: 'corn', state: 'already_forecast', runId: null, origin: LIVE_ORIGIN, message: `corn: already forecast for ${LIVE_ORIGIN}` })
    // A line still waiting for its month's last settles waits, uncalibrated or not.
    useTestDb()
    seedZc('2023-12-29')
    expect((await runLiveForecast(ctx, 'corn', { asOf: '2024-01-02', deps })).state).toBe('waiting')
    expect(calls).toHaveLength(1)
  })

  it('a forecast RESULT storeResult refuses (another line’s) leaves no vintage, fails the run and keeps the month open', async () => {
    seedZc(AS_OF)
    useFake({ forecast: { commodity: 'soymeal' } })
    // No backtest is stored here: uncalibrated asks for the models' own bands (the guard refuses them otherwise).
    await expect(runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps })).rejects.toThrow(/the RESULT is for soymeal price_usd/)
    expect(listRuns({ kind: 'live' })).toEqual([expect.objectContaining({ commodity: 'corn', status: 'failed' })])
    expect(readLive()).toEqual([])
    expect(getSetting(lastOriginKey('corn'), null)).toBeNull()
    useFake()
    expect((await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps })).state).toBe('stored') // the month is still open
  })

  it('a forecast RESULT holding a point at another origin than the one asked is refused whole: no vintage, the run failed, the month open', async () => {
    seedZc(AS_OF)
    // Every point at the month before the origin asked, each target month aligned to its own origin (the store would take them).
    deps.pipeline = fake((_cmd, dir, args) => forecastDoc(dir, args.map((a) => (a === LIVE_ORIGIN ? '2023-11-30' : a))), calls)
    // No backtest is stored here: uncalibrated asks for the models' own bands (the guard refuses them otherwise).
    await expect(runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps })).rejects.toThrow(
      `the forecast RESULT holds 48 point(s) at another origin than the one asked, ${LIVE_ORIGIN}: 2023-11-30 — nothing stored, the month stays open`,
    )
    expect(calls[0].args.slice(3, 5)).toEqual(['--origin', LIVE_ORIGIN])
    expect(listRuns({ kind: 'live' })).toEqual([expect.objectContaining({ status: 'failed', error: expect.stringContaining('48 point(s) at another origin than the one asked, 2023-12-31: 2023-11-30') })])
    expect(readLive()).toEqual([])
    expect(getSetting(lastOriginKey('corn'), null)).toBeNull()

    // One point at a later origin among the 48 at the one asked: refused whole, none of the others stored.
    deps.pipeline = fake((_cmd, dir, args) => {
      const doc = forecastDoc(dir, args)
      Object.assign((doc.points as Record<string, unknown>[])[0], { origin: '2024-01-31', targetMonth: targetOf('2024-01-31', 1) })
      return doc
    }, calls)
    await expect(runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps })).rejects.toThrow(`holds 1 point(s) at another origin than the one asked, ${LIVE_ORIGIN}: 2024-01-31`)
    expect(readLive()).toEqual([])
    expect(getSetting(lastOriginKey('corn'), null)).toBeNull()
    useFake()
    expect((await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps })).state).toBe('stored')
    expect(getSetting(lastOriginKey('corn'), null)).toBe(LIVE_ORIGIN)
  })

  it('an earlier as-of never forecasts a past origin, forced or not; the newest origin forecast gates even without its setting', async () => {
    seedZc(AS_OF)
    await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps }) // no backtest stored: the models' own bands, asked for
    const older = ' — the due origin 2023-06-30 is older and is never forecast late (a vintage is never backdated'
    expect(await runLiveForecast(ctx, 'corn', { asOf: '2023-07-15', deps })).toEqual({ line: 'corn', state: 'already_forecast', runId: null, origin: LIVE_ORIGIN, message: `corn: already forecast for ${LIVE_ORIGIN}${older})` })
    expect(await runLiveForecast(ctx, 'corn', { asOf: '2023-07-15', force: true, deps })).toEqual({
      line: 'corn',
      state: 'already_forecast',
      runId: null,
      origin: LIVE_ORIGIN,
      message: `corn: already forecast for ${LIVE_ORIGIN}${older}, force included)`,
    })
    expect(calls).toHaveLength(1)
    expect(getSetting(lastOriginKey('corn'), null)).toBe(LIVE_ORIGIN)
    expect([...new Set(readLive({ commodity: 'corn' }).map((v) => v.origin))]).toEqual([LIVE_ORIGIN])
    expect(listRuns({ kind: 'live' })).toHaveLength(1)

    // The setting lost: the newest live vintage still closes the month.
    setSetting(lastOriginKey('corn'), null)
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).toMatchObject({ state: 'already_forecast', origin: LIVE_ORIGIN, message: `corn: already forecast for ${LIVE_ORIGIN}` })
    // A gate ahead of the stored vintages: the due origin is older, forced or not.
    setSetting(lastOriginKey('corn'), '2024-03-31')
    expect(await runLiveForecast(ctx, 'corn', { asOf: AS_OF, force: true, deps })).toMatchObject({ state: 'already_forecast', origin: '2024-03-31' })
    expect(calls).toHaveLength(1)
  })
})

describe('the hand-off folder lock', () => {
  const lockOf = (line: string) => join(tmp, line, FOLDER_LOCK_FILE)
  const writeLock = (line: string, body: string): void => {
    mkdirSync(join(tmp, line), { recursive: true })
    writeFileSync(lockOf(line), body)
  }
  /** The pid of a process that has exited. */
  const deadPid = (): Promise<number> =>
    new Promise((done, fail) => {
      const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore', windowsHide: true })
      child.on('error', fail)
      child.on('exit', () => done(child.pid as number))
    })
  const busyText = (line: string, who: string, command: string) =>
    `the hand-off folder ${resolve(tmp, line)} is in use by ${who}; run the ${command} again once it has finished (if no forecast command or job is running, delete ${resolve(tmp, line, FOLDER_LOCK_FILE)})`

  it('a folder another live process works in refuses the backtest, the live forecast and the scoring before anything is exported or opened; the holder’s lock stays', async () => {
    seedZc(AS_OF)
    await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps }) // vintages to score later (no backtest stored: the models' own bands, asked for)
    seedZc('2024-02-20')
    rmSync(join(tmp, 'corn', 'manifest.json'))
    const holder = JSON.stringify({ pid: process.ppid, token: 'feedfacecafebeef', command: 'backtest of corn', startedAt: '2024-02-20T10:00:00.000Z' })
    writeLock('corn', holder)
    const who = `process ${process.ppid} (backtest of corn, since 2024-02-20T10:00:00.000Z)`
    const n = calls.length

    const err = await runBacktest(ctx, 'corn', { asOf: '2024-02-20', deps }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ForecastFolderBusyError)
    expect(err).toBeInstanceOf(JobBusyError)
    expect((err as Error).message).toBe(busyText('corn', who, 'backtest of corn'))
    await expect(runLiveForecast(ctx, 'corn', { asOf: '2024-02-20', deps })).rejects.toThrow(busyText('corn', who, 'live forecast of corn'))
    const scored = await scoreLive(ctx, { asOf: '2024-02-20', lines: ['corn'], deps })
    expect(scored.lines).toEqual([{ line: 'corn', state: 'failed', runId: null, origin: null, message: `corn: scoring failed — ${busyText('corn', who, 'live scoring of corn')}` }])

    expect(calls).toHaveLength(n)
    expect(listRuns().map((r) => [r.kind, r.status])).toEqual([['live', 'succeeded']]) // the first forecast's run only
    expect(existsSync(join(tmp, 'corn', 'manifest.json'))).toBe(false) // never exported
    expect(readFileSync(lockOf('corn'), 'utf8')).toBe(holder)
    expect(readLiveScores()).toEqual([])
  })

  it('a lock its process left when it died is cleared; an unreadable one refuses; the lock is removed when the command ends', async () => {
    seedZc(AS_OF)
    const dead = await deadPid()
    writeLock('corn', JSON.stringify({ pid: dead, token: 'deadbeefdeadbeef', command: 'live forecast of corn', startedAt: '2024-01-15T09:00:00.000Z' }))
    expect((await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })).state).toBe('stored')
    expect(readdirSync(join(tmp, 'corn')).filter((f) => f.startsWith(FOLDER_LOCK_FILE))).toEqual([]) // the dead lock and nothing set aside is left

    writeLock('corn', '{"pid":')
    await expect(runBacktest(ctx, 'corn', { asOf: AS_OF, deps })).rejects.toThrow(busyText('corn', `another command (its lock file ${FOLDER_LOCK_FILE} cannot be read)`, 'backtest of corn'))
    expect(listRuns({ kind: 'backtest' })).toHaveLength(1)
  })

  it('two commands of one process on the same folder: the second is refused while the first runs, then runs once it has finished', async () => {
    seedZc(AS_OF)
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const base = deps.pipeline as ForecastDeps['pipeline']
    const slow: ForecastDeps['pipeline'] = async (args, onProgress, opts) => {
      await held
      return base(args, onProgress, opts)
    }
    const backtest = runBacktest(ctx, 'corn', { asOf: AS_OF, deps: { ...deps, pipeline: slow } })
    expect(existsSync(lockOf('corn'))).toBe(true) // taken before the first await
    const second = await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps }).catch((e: unknown) => e)
    expect(second).toBeInstanceOf(ForecastFolderBusyError)
    expect((second as Error).message).toMatch(new RegExp(`is in use by process ${process.pid} \\(backtest of corn, since \\d{4}-\\d{2}-\\d{2}T`))
    release()
    expect((await backtest).state).toBe('stored')
    expect(existsSync(lockOf('corn'))).toBe(false)
    expect((await runLiveForecast(ctx, 'corn', { asOf: AS_OF, deps })).state).toBe('stored')
    expect(listRuns().map((r) => [r.kind, r.status])).toEqual([
      ['live', 'succeeded'],
      ['backtest', 'succeeded'],
    ])
  })
})

describe('scoreLive', () => {
  it('writes the actuals, scores the vintages whose month ended against the stored actuals, and has nothing to score the second time', async () => {
    seedZc(AS_OF)
    await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps }) // no backtest stored: the models' own bands, asked for
    seedZc('2024-02-20') // January 2024 is complete: its h = 1 vintages are due
    const out = await scoreLive(ctx, { asOf: '2024-02-20', deps })
    const dir = resolve(tmp, 'corn')
    expect(calls.at(-1)).toEqual({ args: ['score', '--data-dir', dir], dir, timeoutMs: 10 * 60_000 })
    expect(out.actuals.lines[0]).toMatchObject({ line: 'corn', inserted: 109, through: '2024-01-01' })
    const jan = readActuals('corn', 'price_usd', { from: '2024-01-01' })
    expect(jan).toHaveLength(1)
    expect(csv(join(dir, 'actuals.csv'))).toEqual([{ target_month: '2024-01-01', actual: String(jan[0].value) }])
    expect(csv(join(dir, 'live.csv')).map((r) => [r.method, r.horizon, r.target_month])).toEqual(METHODS.map((m) => [m, '1', '2024-01-01']))
    expect(out.lines.map((l) => [l.line, l.state])).toEqual([
      ['corn', 'stored'],
      ['milling_wheat', 'nothing_to_score'],
      ['soymeal', 'nothing_to_score'],
      ['sugar', 'nothing_to_score'],
    ])
    expect(out.lines[0].message).toMatch(/^corn: 4 live vintage\(s\) scored \(run \d+\)$/)
    expect(out.message).toMatch(/^actuals 109 written \(109 new, 0 revised\) · corn: 4 live vintage\(s\) scored/)
    const scores = readLiveScores({ commodity: 'corn' })
    expect(scores).toHaveLength(4)
    expect(scores.every((s) => s.actual === jan[0].value && s.in80 === false && s.in90 === true)).toBe(true)
    expect(getRun(out.lines[0].runId!)).toMatchObject({ kind: 'score', status: 'succeeded', summary: { origins: 1 } })
    expect(artifact()!.byAsset.corn).toMatchObject({ liveOrigin: LIVE_ORIGIN, liveScored: 4 })

    const n = calls.length
    const again = await scoreLive(ctx, { asOf: '2024-02-20', deps })
    expect(again.lines[0]).toMatchObject({ state: 'nothing_to_score', message: 'corn: no live vintage due for scoring' })
    expect(again.actuals).toMatchObject({ inserted: 0, updated: 0, unchanged: 109 })
    expect(calls).toHaveLength(n)
  })

  it('a line whose scoring fails is reported, its run failed, and nothing is stored for it', async () => {
    seedZc(AS_OF)
    await runLiveForecast(ctx, 'corn', { asOf: AS_OF, uncalibrated: true, deps }) // no backtest stored: the models' own bands, asked for
    seedZc('2024-02-20')
    const crash: ForecastDeps['pipeline'] = async () => {
      throw new Error('run.py score exited with 2: run.py score: live.csv: bad row')
    }
    const out = await scoreLive(ctx, { asOf: '2024-02-20', lines: ['corn'], deps: { ...deps, pipeline: crash } })
    expect(out.lines).toEqual([{ line: 'corn', state: 'failed', runId: null, origin: null, message: 'corn: scoring failed — run.py score exited with 2: run.py score: live.csv: bad row' }])
    expect(listRuns({ kind: 'score' })).toEqual([expect.objectContaining({ status: 'failed' })])
    expect(readLiveScores()).toEqual([])
  })
})

describe('forecastSkillSummary', () => {
  it('reads the latest backtest of every price-run line: none, a no-origin run, a track record building, then ready', async () => {
    expect(forecastSkillSummary()).toEqual({
      scoredOrigins: 0,
      ready: false,
      note: 'No forecast backtest yet: run procurement.backtest (Data Center → Jobs) or npm run proc:backtest',
      byLine: ['corn', 'milling_wheat', 'soymeal', 'sugar'].map((line) => ({ line, runId: null, scoredOrigins: 0, ready: false, note: `no forecast backtest of ${line} yet` })),
    })
    seedZc(AS_OF)
    useFake({ backtest: { n: 10 } })
    const corn = await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    const sugar = await runBacktest(ctx, 'sugar', { asOf: AS_OF, deps })
    const building = forecastSkillSummary()
    expect(building).toMatchObject({ scoredOrigins: 10, ready: false })
    expect(building.byLine[0]).toEqual({ line: 'corn', runId: corn.runId, scoredOrigins: 10, ready: false, note: null })
    expect(building.byLine[3]).toEqual({ line: 'sugar', runId: sugar.runId, scoredOrigins: 0, ready: false, note: 'needs 96 months of contract history; 0 available' })
    expect(building.note).toBe(
      'Origins scored 6 months ahead in the latest backtest of each line: corn 10 · milling_wheat — no forecast backtest of milling_wheat yet · soymeal — no forecast backtest of soymeal yet · sugar — needs 96 months of contract history; 0 available (track record building: a scorecard needs 24)',
    )
    expect(building.note).not.toMatch(/Stage/)
    useFake({ backtest: { n: 40 } })
    await runBacktest(ctx, 'corn', { asOf: AS_OF, deps })
    expect(forecastSkillSummary()).toMatchObject({ scoredOrigins: 40, ready: true, note: expect.stringMatching(/^Origins scored 6 months ahead in the latest backtest of each line: corn 40 · /) })
    expect(gateByHorizon(listRuns({ kind: 'backtest', commodity: 'corn' })[0].id)[0].promoted).toBe('ets')
  })

  it('a no-origin run is explained by its "no backtest origin yet" warning even when backtest.py lists another warning first', () => {
    const NO_ORIGIN = 'no backtest origin yet: the series has 96 months, and the first candidate origin is scored at h = 1 once the month after it is observed'
    const env = { interpreter: 'C:/Python313/python.exe', mode: 'lite' as const, versions: {} }
    const params = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['futures' as const], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
    const manifest = { targetSource: 'contract_settles' as const, firstOrigin: null, originCount: {}, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
    const id = createRun({ kind: 'backtest', commodity: 'corn', target: 'price_usd', params, manifest, env })
    const warnings = ['methods: theta added to the configured set', NO_ORIGIN]
    storeResult(id, { kind: 'backtest', commodity: 'corn', target: 'price_usd', params, env, dataThrough: '2026-10-30', manifest, points: [], scores: [], tests: [], fva: [], runtimeSec: 1, warnings }, { resultPath: 'data/procurement/test/corn/backtest_price_usd.json', summary: { methods: ['futures'], origins: 0, warnings, bestByBucket: {} } })
    expect(lineForecastState('corn')).toMatchObject({ scored: false, scoredOrigins: 0, note: NO_ORIGIN })
    expect(forecastSkillSummary().byLine[0]).toMatchObject({ line: 'corn', runId: id, scoredOrigins: 0, note: NO_ORIGIN })
  })
})

// ---------------------------------------------------------------------------
// The real pipeline: synth.py writes a synthetic hand-off folder, run.py backtests it
// ---------------------------------------------------------------------------

function runToEnd(cmd: string, args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done) => {
    let stderr = ''
    const child = spawn(cmd, args, { env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (c: string) => (stderr += c))
    child.on('error', (err) => done({ code: null, stderr: err.message }))
    child.on('close', (code) => done({ code, stderr }))
  })
}

/** The synthetic folder as an export (exportInputs seam): the files synth.py wrote, its manifest. */
function synthExport(dir: string): ForecastExport {
  const files = Object.fromEntries(Object.entries(FORECAST_FILES).map(([key, name]) => [key, join(dir, name)])) as ForecastExport['files']
  return { dir, files, manifest: JSON.parse(readFileSync(files.manifest, 'utf8')) as ForecastExport['manifest'], counts: { target: 0, strip: 0, wasdePrice: 0, covariates: 0, regimes: 0 } }
}

// The one test here that starts Python (synth.py, then run.py; resolveProcPython's import probe too). A plain
// npm test runs it; PROC_SKIP_REAL_PIPELINE=1 skips it before its body runs, so a gate that must not start
// Python (Stage 10's) keeps every other test of this file.
describe.skipIf(process.env.PROC_SKIP_REAL_PIPELINE === '1')('the real pipeline', () => {
  it('runs run.py backtest --max-origins on a synth.py folder and stores its RESULT through storeResult', { timeout: 300_000 }, async ({ skip }) => {
    vi.stubEnv('PROC_PYTHON', process.env.PROC_PYTHON?.trim() || 'python')
    __resetProcPythonForTests()
    try {
      const py = await resolveProcPython()
      if (!py) {
        const reason = 'skipped: no procurement interpreter resolves (PROC_PYTHON or python on PATH with statsmodels, xgboost, pandas, numpy, scipy)'
        console.warn(reason)
        skip(reason)
        return
      }
      const dir = join(tmp, 'synth-corn')
      const synth = await runToEnd(py.python, [resolve('ml', 'procurement', 'tests', 'synth.py'), dir])
      expect(synth.code, synth.stderr).toBe(0)
      const out = await runBacktest(ctx, 'corn', { dir, maxOrigins: 2, bootstrap: 20, budgetSec: 600, deps: { exportInputs: () => synthExport(dir) } })
      expect(out.state).toBe('stored')
      const run = getRun(out.runId!)!
      expect(run).toMatchObject({ kind: 'backtest', status: 'succeeded', commodity: 'corn', resultPath: resolve(dir, 'backtest_price_usd.json'), env: { mode: 'lite' }, params: { maxOrigins: 2, bootstrapDraws: 20, budgetSec: 600 } })
      expect(run.env.versions.statsmodels).toMatch(/^\d/)
      expect(run.env.versions.xgboost).toMatch(/^\d/)
      expect(run.summary!.origins).toBe(2)
      expect(readPoints(run.id, { window: 'expanding', method: 'futures' })).toHaveLength(2 * 12)
      expect(readScores(run.id, { metric: 'rrmse_futures', method: 'ets' }).length).toBeGreaterThan(0)
      expect(readTests(run.id).length).toBeGreaterThan(0)
      expect(readFva(run.id).length).toBeGreaterThan(0)
      // Two origins: fewer than 24 scored at every horizon, so every gate is untested and the fan shows futures.
      expect(gateByHorizon(run.id).map((g) => [g.horizon, g.status, g.promoted])).toEqual(H.map((h) => [h, 'untested', 'futures']))
      expect(calibrationFor('corn').path).toBe(resolve(dir, 'backtest_price_usd.json')) // run.py's sidecar is tied to the stored run
    } finally {
      vi.unstubAllEnvs()
      __resetProcPythonForTests()
    }
  })
})
