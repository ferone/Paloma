import { describe, expect, it } from 'vitest'
import { PROC_ASSETS, PROC_COMMODITIES, PROC_COMMODITY_IDS } from '../procurement'
import {
  FORECAST_LINE_BY_ASSET,
  HORIZONS,
  HORIZON_BUCKET_IDS,
  MIN_TARGET_BARS,
  OUTLOOK_HEADLINE_BUCKET,
  QUANTILES,
  RELIABILITY_HORIZON,
  forecastResultFileSchema,
  horizonBucketOf,
  priceRunLine,
  type ForecastResultFile,
} from './forecast'

describe('Stage 8 forecast conventions', () => {
  it('maps each procurement asset to the line whose price run serves it, and every line to the run it reads', () => {
    expect(Object.keys(FORECAST_LINE_BY_ASSET).sort()).toEqual([...PROC_ASSETS].sort())
    expect(FORECAST_LINE_BY_ASSET).toEqual({ corn: 'corn', wheat: 'milling_wheat', soymeal: 'soymeal', sugar: 'sugar', barley: 'malt' })
    for (const [asset, line] of Object.entries(FORECAST_LINE_BY_ASSET)) {
      expect(PROC_COMMODITIES[line!].asset, asset).toBe(asset)
      expect(priceRunLine(line!), asset).toBe(line)
    }
    expect(FORECAST_LINE_BY_ASSET.gold).toBeUndefined()
    const runs = Object.fromEntries(PROC_COMMODITY_IDS.map((l) => [l, priceRunLine(l)]))
    expect(runs).toEqual({ corn: 'corn', feed_wheat: 'milling_wheat', milling_wheat: 'milling_wheat', soymeal: 'soymeal', malt: 'malt', sugar: 'sugar', molasses: 'sugar', ethanol: 'sugar' })
    // A line always reads a run on its own asset.
    for (const l of PROC_COMMODITY_IDS) expect(PROC_COMMODITIES[priceRunLine(l)].asset, l).toBe(PROC_COMMODITIES[l].asset)
  })

  it('pins the Outlook headline bucket, the reliability horizon and the target-month bar floor', () => {
    expect(OUTLOOK_HEADLINE_BUCKET).toBe('h1-3')
    expect(HORIZON_BUCKET_IDS).toContain(OUTLOOK_HEADLINE_BUCKET)
    expect(RELIABILITY_HORIZON).toBe(6)
    expect(RELIABILITY_HORIZON).toBeLessThanOrEqual(HORIZONS)
    expect(horizonBucketOf(RELIABILITY_HORIZON)).toBe('h4-6')
    expect(MIN_TARGET_BARS).toBe(5)
  })
})

// ---------------------------------------------------------------------------
// forecastResultFileSchema
// ---------------------------------------------------------------------------

const quantiles = (p: number): Record<string, number> => Object.fromEntries(QUANTILES.map((q, i) => [String(q), p - 30 + i * 10]))

/** A RESULT as ml/procurement/run.py writes it (facts §4), with the hand-off extras in the manifest. */
function backtest(): Record<string, unknown> & { points: Record<string, unknown>[]; scores: Record<string, unknown>[]; tests: Record<string, unknown>[]; fva: Record<string, unknown>[]; manifest: Record<string, unknown>; params: Record<string, unknown> } {
  return {
    kind: 'backtest',
    commodity: 'corn',
    target: 'price_usd',
    params: { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'ensemble'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true, maxOrigins: 3 },
    env: { interpreter: 'C:\\Python313\\python.exe', mode: 'lite', versions: { python: '3.13.2', numpy: '2.4.4', statsmodels: '0.14.6', xgboost: '3.1.3', statsforecast: null } },
    dataThrough: '2026-10-31',
    manifest: {
      targetSource: 'contract_settles',
      firstOrigin: '2018-05-31',
      originCount: { '1': 100, '12': 89 },
      series: [{ id: 'ENSO_ONI', dataThrough: '2026-09-01', publicationLagDays: 10 }],
      releases: [{ report: 'WASDE', latestVintage: '677' }],
      modeled: [],
      cleanWindowFrom: {},
      commodity: 'corn',
      target: 'price_usd',
      unit: 'USD/t',
      root: 'ZC',
      origins: ['2018-05-31', '2018-06-30'],
      gaps: [],
      notes: ['contract months below 5 bars: none'],
    },
    points: [
      { method: 'ets', origin: '2026-01-31', horizon: 1, targetMonth: '2026-02-01', point: 200, quantiles: quantiles(200), window: 'expanding', clean: true },
      { method: 'futures', origin: '2026-01-31', horizon: 12, targetMonth: '2027-01-01', point: 210.5, quantiles: quantiles(210.5), window: 'fixed', clean: true },
      { method: 'naive', origin: '2018-05-31', horizon: 1, targetMonth: '2018-06-01', point: 150, quantiles: {}, window: 'expanding', clean: true },
    ],
    scores: [
      { method: 'ets', window: 'expanding', horizon: 1, bucket: 'h1-3', metric: 'rrmse_futures', value: 0.97, ciLo: 0.9, ciHi: 1.04, n: 100, benchmark: 'futures', regime: null },
      { method: 'ets', window: 'expanding', horizon: null, bucket: 'h1', metric: 'mase', value: null, ciLo: null, ciHi: null, n: 2, benchmark: null, regime: null },
      { method: 'ets', window: 'expanding', horizon: null, bucket: 'all', metric: 'mae', value: 12.5, ciLo: null, ciHi: null, n: 40, benchmark: null, regime: 'el_nino' },
    ],
    tests: [
      { methodA: 'ets', methodB: 'futures', horizon: 1, test: 'dm_hln', statistic: -1.2, pValue: 0.23, n: 100, loss: 'se' },
      { methodA: 'ets', methodB: 'naive', horizon: 1, test: 'pt', statistic: 2.1, pValue: 0.04, n: 100, loss: 'se' },
      { methodA: 'ets', methodB: 'futures', horizon: 12, test: 'gw', statistic: null, pValue: null, n: 2, loss: 'se' },
    ],
    fva: [
      { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 14, deltaVsPrev: null, n: 100 },
      { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 12, deltaVsPrev: -2, n: 100 },
    ],
    runtimeSec: 412.7,
    warnings: ['lgbm: 3 origins filled with the no-change forecast'],
  }
}

const liveScore = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ liveId: 7, actual: 181, error: 6, absErr: 6, pctErr: 6 / 181, pinball: { '0.05': 1.2, '0.5': 3, '0.95': 0.3 }, crps: 1.9, in80: true, in90: true, pit: 0.62, ...over })

function issues(value: unknown): string[] {
  const r = forecastResultFileSchema.safeParse(value)
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
}

const withPoint = (over: Record<string, unknown>, base = backtest()) => ({ ...base, points: [{ ...base.points[0], ...over }] })
const withScore = (over: Record<string, unknown>, base = backtest()) => ({ ...base, scores: [{ ...base.scores[0], ...over }] })

describe('forecastResultFileSchema', () => {
  it('accepts a backtest RESULT as the CLI contract describes it and returns a ForecastResultFile with the manifest extras kept', () => {
    expect(issues(backtest())).toEqual([])
    const parsed: ForecastResultFile = forecastResultFileSchema.parse(backtest())
    expect(parsed.points).toHaveLength(3)
    expect(parsed.manifest).toMatchObject({ origins: ['2018-05-31', '2018-06-30'], gaps: [], notes: ['contract months below 5 bars: none'], root: 'ZC' })
    expect(parsed.params).toMatchObject({ maxOrigins: 3 })
    expect(parsed.liveScores).toBeUndefined()
    // Every key of QUANTILES is a quantile key; a point may carry fewer (no past errors yet at the first origins).
    expect(Object.keys(parsed.points[0].quantiles)).toEqual(QUANTILES.map(String))
    expect(parsed.points[2].quantiles).toEqual({})
  })

  it('accepts a forecast RESULT of live points and a score RESULT, reading 0 / 1 flags as booleans', () => {
    const base = backtest()
    const forecast = { ...base, kind: 'forecast', points: base.points.map((p) => ({ ...p, window: 'live' })), scores: [], tests: [], fva: [] }
    expect(issues(forecast)).toEqual([])
    const score = { ...base, kind: 'score', points: [], scores: [{ ...base.scores[0], window: 'live' }], tests: [], fva: [], liveScores: [liveScore({ in80: 1, in90: 0 }), liveScore({ liveId: 8, pctErr: null, crps: null, in80: null, in90: null, pit: null, pinball: {} })] }
    expect(issues(score)).toEqual([])
    const parsed = forecastResultFileSchema.parse(score)
    expect(parsed.liveScores?.map((s) => [s.in80, s.in90])).toEqual([
      [true, false],
      [null, null],
    ])
  })

  it('refuses an unknown method wherever a method is named', () => {
    const base = backtest()
    expect(issues(withPoint({ method: 'prophet' })).join('\n')).toMatch(/^points\.0\.method/m)
    expect(issues(withScore({ benchmark: 'prophet' })).join('\n')).toMatch(/^scores\.0\.benchmark/m)
    expect(issues({ ...base, tests: [{ ...base.tests[0], methodB: 'timesfm-3' }] }).join('\n')).toMatch(/^tests\.0\.methodB/m)
    expect(issues({ ...base, params: { ...base.params, methods: ['ets', 'prophet'] } }).join('\n')).toMatch(/^params\.methods\.1/m)
    expect(issues({ ...base, manifest: { ...base.manifest, cleanWindowFrom: { prophet: '2025-10-20' } } }).join('\n')).toMatch(/^manifest\.cleanWindowFrom/m)
  })

  it('refuses a non-finite number where a number is required, and null where the contract has no gap', () => {
    const base = backtest()
    expect(issues(withPoint({ point: Number.NaN })).join('\n')).toMatch(/^points\.0\.point/m)
    expect(issues(withPoint({ point: null }))).toEqual([])
    expect(issues(withPoint({ quantiles: { ...quantiles(200), '0.9': Number.POSITIVE_INFINITY } })).join('\n')).toMatch(/^points\.0\.quantiles\.0\.9/m)
    // JSON.parse turns an overflowing literal into Infinity.
    const overflow = JSON.parse(JSON.stringify(base).replace('"value":0.97', '"value":1e999')) as unknown
    expect(issues(overflow).join('\n')).toMatch(/^scores\.0\.value/m)
    expect(issues({ ...base, runtimeSec: Number.NaN }).join('\n')).toMatch(/^runtimeSec/m)
    expect(issues({ ...base, manifest: { ...base.manifest, series: [{ id: 'ENSO_ONI', dataThrough: '2026-09-01', publicationLagDays: Number.POSITIVE_INFINITY }] } }).join('\n')).toMatch(/^manifest\.series\.0\.publicationLagDays/m)
    const score = { ...base, kind: 'score', points: [] }
    expect(issues({ ...score, liveScores: [liveScore({ actual: Number.NaN })] }).join('\n')).toMatch(/^liveScores\.0\.actual/m)
    expect(issues({ ...score, liveScores: [liveScore({ actual: null })] }).join('\n')).toMatch(/^liveScores\.0\.actual/m)
    expect(issues({ ...score, liveScores: [liveScore({ absErr: -0.5 })] }).join('\n')).toMatch(/^liveScores\.0\.absErr/m)
  })

  it('refuses a quantile key outside QUANTILES', () => {
    expect(issues(withPoint({ quantiles: { ...quantiles(200), '0.15': 185 } })).join('\n')).toMatch(/^points\.0\.quantiles: Unrecognized key: "0\.15"/m)
    expect(issues(withPoint({ quantiles: { 0.5: 200, '0.050': 170 } })).join('\n')).toMatch(/Unrecognized key: "0\.050"/)
    const score = { ...backtest(), kind: 'score', points: [], liveScores: [liveScore({ pinball: { '0.99': 0.1 } })] }
    expect(issues(score).join('\n')).toMatch(/^liveScores\.0\.pinball: Unrecognized key: "0\.99"/m)
  })

  it('mirrors the 086 CHECKs, so a RESULT that validates never fails half-way through storage', () => {
    const base = backtest()
    expect(issues(withPoint({ origin: '2026-01-30' })).join('\n')).toMatch(/^points\.0\.origin: an origin is the last calendar day/m)
    expect(issues(withPoint({ origin: '2026-02-29', targetMonth: '2026-03-01' })).join('\n')).toMatch(/^points\.0\.origin/m)
    expect(issues(withPoint({ origin: '2028-02-29', targetMonth: '2028-03-01' }))).toEqual([])
    expect(issues(withPoint({ targetMonth: '2026-03-01' })).join('\n')).toMatch(/^points\.0\.targetMonth: targetMonth is the origin's month \+ horizon \(2026-02-01\)/m)
    expect(issues(withPoint({ targetMonth: '2026-02-15' })).join('\n')).toMatch(/^points\.0\.targetMonth: a target month is YYYY-MM-01/m)
    expect(issues(withPoint({ horizon: 13, targetMonth: '2027-02-01' })).join('\n')).toMatch(/^points\.0\.horizon/m)
    expect(issues(withPoint({ horizon: 1.5 })).join('\n')).toMatch(/^points\.0\.horizon/m)
    expect(issues(withScore({ horizon: 4 })).join('\n')).toMatch(/^scores\.0\.bucket: a horizon-4 row sits in bucket 'h4-6'/m)
    expect(issues(withScore({ n: -1 })).join('\n')).toMatch(/^scores\.0\.n/m)
    expect(issues(withScore({ n: 2.5 })).join('\n')).toMatch(/^scores\.0\.n/m)
    expect(issues({ ...base, dataThrough: '2026-02-30' }).join('\n')).toMatch(/^dataThrough/m)
    expect(issues({ ...base, points: [...base.points, { ...base.points[0], point: 201 }] }).join('\n')).toMatch(/^points\.3: repeats the stored key of points\[0\]/m)
    expect(issues({ ...base, scores: [...base.scores, { ...base.scores[2], value: 9 }] }).join('\n')).toMatch(/^scores\.3: repeats the stored key of scores\[2\]/m)
    expect(issues({ ...base, scores: [...base.scores, { ...base.scores[2], regime: 'la_nina' }] })).toEqual([])
    expect(issues({ ...base, tests: [...base.tests, { ...base.tests[1], statistic: 0 }] }).join('\n')).toMatch(/^tests\.3: repeats/m)
    expect(issues({ ...base, fva: [...base.fva, { ...base.fva[0], value: 1 }] }).join('\n')).toMatch(/^fva\.2: repeats/m)
  })

  it('keeps live points to forecast RESULTs (vintages are immutable) and liveScores to score RESULTs', () => {
    const base = backtest()
    expect(issues(withPoint({ window: 'live' })).join('\n')).toMatch(/^points\.0\.window: a backtest RESULT carries no 'live' point/m)
    expect(issues({ ...base, kind: 'forecast' }).join('\n')).toMatch(/^points\.0\.window: a forecast RESULT carries 'live' points only, got 'expanding'/m)
    expect(issues({ ...base, kind: 'score', points: [] }).join('\n')).toMatch(/^liveScores: a score RESULT carries liveScores/m)
    expect(issues({ ...base, kind: 'score', points: [], liveScores: [liveScore(), liveScore({ actual: 182 })] }).join('\n')).toMatch(/^liveScores\.1: repeats the stored key of liveScores\[0\]/m)
  })

  it('refuses a manifest that names another line or target, unknown keys and missing fields', () => {
    const base = backtest()
    expect(issues({ ...base, manifest: { ...base.manifest, commodity: 'soymeal' } }).join('\n')).toMatch(/^manifest\.commodity: the manifest names commodity 'soymeal', the RESULT 'corn'/m)
    expect(issues({ ...base, manifest: { ...base.manifest, target: 'price_php' } }).join('\n')).toMatch(/^manifest\.target/m)
    const anonymous: Record<string, unknown> = { ...base.manifest }
    delete anonymous.commodity
    delete anonymous.target
    expect(issues({ ...base, manifest: anonymous })).toEqual([])
    expect(issues({ ...base, extra: true }).join('\n')).toMatch(/Unrecognized key: "extra"/)
    expect(issues(withScore({ note: 'x' })).join('\n')).toMatch(/^scores\.0: Unrecognized key: "note"/m)
    const noClean: Record<string, unknown> = { ...base.points[0] }
    delete noClean.clean
    expect(issues({ ...base, points: [noClean] }).join('\n')).toMatch(/^points\.0\.clean/m)
    expect(issues({ ...base, commodity: 'barley' }).join('\n')).toMatch(/^commodity/m)
    expect(issues({ ...base, kind: 'train' }).join('\n')).toMatch(/^kind/m)
    expect(issues({ ...base, env: { interpreter: 'python', mode: 'turbo', versions: {} } }).join('\n')).toMatch(/^env\.mode/m)
    expect(issues({ ...base, tests: [{ ...base.tests[1], loss: null }] }).join('\n')).toMatch(/^tests\.0\.loss/m)
  })
})
