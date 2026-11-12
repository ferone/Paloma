// The strategy signal cores (Stage 9, U2): every PURE core on hand-built rows — each sign, each threshold
// edge (value at exactly the buy and restrict thresholds, carry at exactly 10 %, COT at 0.2 and 0.8), the
// forecast horizon cell (gated, passed, promoted-while-failed, h outside 1..12) and the frozen wording —
// then every thin reader on an in-memory database with seeded rows.
import { beforeEach, describe, expect, it } from 'vitest'
import { getDb, useTestDb } from '../../db/client.js'
import { upsertContractBars, upsertMacro } from '../../db/shared-repo.js'
import { publishedAtFor, type CotReport } from '../../macro/cot.js'
import { upsertCotReports } from '../../macro/cot-repo.js'
import { DEFAULT_POLICY, PROC_COMMODITY_IDS, addMonths, monthEnd, monthRange, monthsAhead, type CoverageCell, type ForecastMethodId, type RequirementLine } from '../../../shared/procurement.js'
import { horizonBucketOf, validationStatus, type ForecastParams, type ForecastScore, type InputManifest, type LiveForecast, type QuantileKey } from '../../../shared/procurement/forecast.js'
import type { SeasonalityDetail, SeasonalWindowView } from '../../../shared/quant.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { coverageFor } from '../coverage.js'
import { completeRun, createRun, insertLive, insertScores, type HorizonGate } from '../forecast/repo.js'
import { tradingCoverMonth } from '../forecast/targets.js'
import { contractSymbol } from '../prices.js'
import { upsertRequirements } from '../repo.js'
import { CARRY_NEUTRAL_BAND, carryPair, carrySignal, carryVerdict, commonSession, physicalCarryPerMonth, readCarrySignal, type CarrySignalInput } from './carry.js'
import { COT_CROWDED_LONG, COT_CROWDED_SHORT, cotPoints, cotScore, cotSignal, readCotSignal } from './cot.js'
import { STRATEGY_MONTHS, coverageChip, coverageGap, coverageGapAt, coverageGapRow, readCoverageGaps } from './coverage.js'
import { CASH_SEASONAL_REASON, SEASONAL_FIX, SEASONAL_OOS_LABEL, dateOfDoy, readSeasonalSignal, seasonalInputsOf, seasonalSignal, windowMeanPct, windowOccurrence, type SeasonalOos, type SeasonalWindowInput } from './seasonal.js'
import {
  FORECAST_NO_TILT_VALUE,
  NO_FAN_REASON,
  Z90,
  fmtNum,
  forecastGateReason,
  forecastSignal,
  lineReference,
  monthLabel,
  ordinal,
  pValueText,
  readForecastContext,
  stanceFor,
  type ForecastContext,
} from './skillGate.js'
import { readSubstitution, substitutionChip, substitutionPoint, substitutionVerdict, substitutionViewOf } from './substitution.js'
import { CPI_SERIES, VALUE_STALE_DAYS, readValueSignal, valueScore, valueSignal, valueStaleReason, valueThresholds, type ValueSignalInput } from './value.js'

const AS_OF = '2026-11-12'
const ZC_TF = UNIVERSE.corn.tonneFactor!
const RULE = DEFAULT_POLICY.substitution
const MIX = { poultry: 0.6, swine: 0.4 }

// ---------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------

describe('shared vocabulary (skillGate.ts)', () => {
  it('lineReference reads the price basis before the root: own, proxy, cash, none', () => {
    expect(lineReference('corn')).toEqual({ kind: 'own', root: 'ZC', series: null, note: null })
    expect(lineReference('milling_wheat')).toMatchObject({ kind: 'own', root: 'ZW' })
    expect(lineReference('soymeal')).toMatchObject({ kind: 'own', root: 'ZM' })
    expect(lineReference('feed_wheat')).toMatchObject({ kind: 'proxy', root: 'ZW' })
    expect(lineReference('sugar')).toMatchObject({ kind: 'proxy', root: 'SB' })
    expect(lineReference('malt')).toMatchObject({ kind: 'cash', root: null, series: 'PBARLUSDM' })
    // rootOf would answer SB for both: no free price series is the state.
    expect(lineReference('molasses')).toEqual({ kind: 'none', root: null, series: null, note: 'Molasses has no free price series' })
    expect(lineReference('ethanol')).toEqual({ kind: 'none', root: null, series: null, note: 'Ethanol has no free price series' })
  })

  it('stanceFor is relative to a direction: absent, neutral, supports, contradicts', () => {
    expect(stanceFor(null)).toBe('absent')
    expect(stanceFor(0)).toBe('neutral')
    expect(stanceFor(1)).toBe('supports')
    expect(stanceFor(-0.4)).toBe('contradicts')
    expect(stanceFor(1, -1)).toBe('contradicts')
    expect(stanceFor(-1, -1)).toBe('supports')
  })

  it('number words: grouping and typographic minus, ordinals, p-values, month labels', () => {
    expect(fmtNum(-1234.5)).toBe('−1,234.50')
    expect(fmtNum(-0.001, 2)).toBe('0.00')
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 27, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '27th', '101st'])
    expect(pValueText(0.0157)).toBe('0.016')
    expect(pValueText(0.53)).toBe('0.53')
    expect(pValueText(0.0004)).toBe('< 0.001')
    expect(monthLabel('2027-03')).toBe('Mar-27')
  })
})

// ---------------------------------------------------------------------------
// The forecast skill gate (decisions 1 and 2)
// ---------------------------------------------------------------------------

type Cand = { method: ForecastMethodId; rrmse: number; dmP: number | null; n: number }
/** A horizon gate as gateByHorizon builds it: candidates by rRMSE, status of the best, promoted = the first passed else futures. */
function gate(h: number, cands: Cand[]): HorizonGate {
  const candidates = cands.map((c) => ({ ...c, status: validationStatus(c.rrmse, c.dmP, c.n) })).sort((a, b) => a.rrmse - b.rrmse)
  const best = candidates[0] ?? null
  return { horizon: h, status: best?.status ?? 'untested', best, promoted: candidates.find((c) => c.status === 'passed')?.method ?? 'futures', candidates }
}
const FAILED = (h: number): HorizonGate => gate(h, [{ method: 'theta', rrmse: 1.14, dmP: 0.016, n: 97 }, { method: 'ets', rrmse: 1.2, dmP: 0.3, n: 97 }])
const ORIGIN = '2026-10-31'
const qsOf = (p50: number, q10: number, q90: number): Partial<Record<QuantileKey, number>> => ({ '0.1': q10, '0.5': p50, '0.9': q90 })
const liveRow = (method: ForecastMethodId, h: number, point: number, quantiles: Partial<Record<QuantileKey, number>>): LiveForecast => ({
  id: 0,
  runId: 9,
  commodity: 'corn',
  target: 'price_usd',
  method,
  origin: ORIGIN,
  horizon: h,
  targetMonth: `${addMonths(ORIGIN, h)}-01`,
  point,
  quantiles,
  modelVersion: `${method}@test`,
  inputHash: 'sha256:x',
  createdAt: '2026-11-05T00:00:00Z',
  actual: null,
  scoredAt: null,
  error: null,
})
function ctxOf(gates: HorizonGate[], live: LiveForecast[] = [], over: Partial<ForecastContext> = {}): ForecastContext {
  return { line: 'corn', runLine: 'corn', asOf: AS_OF, reference: lineReference('corn'), unavailable: null, backtestRunId: 1, gates, buckets: [], liveOrigin: ORIGIN, liveRunIds: [9], live, ...over }
}
const H12 = Array.from({ length: 12 }, (_, i) => i + 1)

describe('forecast skill gate (PURE)', () => {
  it('reads the horizon cell at the ORIGIN-based h: Mar-2027 from the 2026-10-31 origin is h5; a failed cell is gated with the frozen wording', () => {
    const s = forecastSignal(ctxOf(H12.map(FAILED)), '2027-03')
    expect(s).toMatchObject({ key: 'forecast', h: 5, allowed: false, gateStatus: 'failed', score: null, tilt: null, gated: true })
    expect(s.gateReason).toBe('futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins')
    expect(s.chip).toEqual({ kind: 'forecast', label: 'No forecast tilt: futures wins at h5', value: FORECAST_NO_TILT_VALUE, asOf: ORIGIN, stance: 'absent', modeled: false, source: 'proc_forecast_scores backtest #1 (expanding) · proc_forecast_live origin 2026-10-31' })
    expect(FORECAST_NO_TILT_VALUE).toBe('Futures-implied (model not promoted)')
    expect(forecastGateReason(FAILED(5))).toBe('futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins')
  })

  it('a passed cell serves the tilt: (P50 − futures) / σ from the promoted method’s live vintage, clamped to [−1, 1]', () => {
    const g3 = gate(3, [{ method: 'ets', rrmse: 0.9, dmP: 0.05, n: 30 }])
    const sigma = (200 - 180) / (2 * Z90)
    const live = [liveRow('ets', 3, 190, qsOf(188, 180, 200)), liveRow('futures', 3, 185, qsOf(184, 170, 200))]
    const s = forecastSignal(ctxOf([g3], live), '2027-01')
    expect(s).toMatchObject({ h: 3, allowed: true, gateStatus: 'passed', gated: false, gateReason: null, method: 'ets', p50UsdT: 188, futuresUsdT: 185 })
    expect(s.sigmaUsdT).toBeCloseTo(sigma, 12)
    expect(s.tilt).toBeCloseTo(3 / sigma, 12)
    expect(s.score).toBe(s.tilt)
    expect(s.chip).toMatchObject({ kind: 'forecast', label: 'ets h3 vs futures', stance: 'supports', modeled: true, asOf: ORIGIN })
    // Far above the strip: clamped to +1; far below: −1 (contradicts buying now).
    expect(forecastSignal(ctxOf([g3], [liveRow('ets', 3, 400, qsOf(400, 180, 200)), liveRow('futures', 3, 185, {})]), '2027-01').tilt).toBe(1)
    const low = forecastSignal(ctxOf([g3], [liveRow('ets', 3, 100, qsOf(100, 180, 200)), liveRow('futures', 3, 185, {})]), '2027-01')
    expect(low.tilt).toBe(-1)
    expect(low.chip.stance).toBe('contradicts')
  })

  it('the tilt is allowed where the cell PROMOTES a model even when its status is failed (the lowest-rRMSE method fails DM, a runner-up passes)', () => {
    const g4 = gate(4, [{ method: 'ensemble', rrmse: 0.85, dmP: 0.3, n: 40 }, { method: 'ets', rrmse: 0.9, dmP: 0.05, n: 40 }])
    expect(g4).toMatchObject({ status: 'failed', promoted: 'ets' })
    const s = forecastSignal(ctxOf([g4], [liveRow('ets', 4, 190, qsOf(190, 180, 200)), liveRow('futures', 4, 190, {})]), '2027-02')
    expect(s).toMatchObject({ h: 4, allowed: true, gateStatus: 'passed', method: 'ets', tilt: 0, score: 0 })
    expect(s.chip.stance).toBe('neutral')
  })

  it('a promoted method whose live vintage lacks its band or the futures point gives no tilt: untested with the reason', () => {
    const g3 = gate(3, [{ method: 'ets', rrmse: 0.9, dmP: 0.05, n: 30 }])
    const s = forecastSignal(ctxOf([g3], [liveRow('ets', 3, 190, { '0.5': 190 })]), '2027-01')
    expect(s).toMatchObject({ allowed: false, gateStatus: 'untested', score: null, gated: true })
    expect(s.gateReason).toBe('ets is promoted at h3 but the live vintage of 2026-10-31 lacks a 10–90 % band, the futures point: no tilt')
  })

  it('h outside 1..12 is untested with the reason (a stale origin, or a month not after it)', () => {
    const ctx = ctxOf(H12.map(FAILED))
    const far = forecastSignal(ctx, '2027-11')
    expect(far).toMatchObject({ h: 13, gateStatus: 'untested', score: null, gated: true })
    expect(far.gateReason).toBe('2027-11 is h13 from the live origin 2026-10-31: beyond the 12 forecast horizons')
    expect(far.chip.label).toBe('No forecast tilt: 2027-11 is h13 from the live origin 2026-10-31: beyond the 12 forecast horizons')
    expect(forecastSignal(ctx, '2026-10')).toMatchObject({ h: 0, gateStatus: 'untested', gateReason: '2026-10 is not after the live origin month 2026-10' })
    expect(forecastSignal(ctx, '2027-10').h).toBe(12)
  })

  it('an untested cell (fewer than 24 scored origins) and the line-level reasons: sugar’s run warning, malt’s missing fan, no live origin', () => {
    const g = gate(5, [{ method: 'ets', rrmse: 0.95, dmP: 0.04, n: 20 }])
    const u = forecastSignal(ctxOf([g]), '2027-03')
    expect(u).toMatchObject({ gateStatus: 'untested', gated: true })
    expect(u.gateReason).toBe('untested at h5: ets rRMSE 0.95, DM p 0.04, 20 origins (the gate needs 24 scored origins and a DM/HLN p)')
    expect(u.chip.label).toBe('No forecast tilt: untested at h5')

    const sugar = forecastSignal(ctxOf([], [], { line: 'sugar', runLine: 'sugar', reference: lineReference('sugar'), unavailable: 'needs 96 months of contract history; 95 available', liveOrigin: null }), '2027-03')
    expect(sugar).toMatchObject({ h: null, gateStatus: 'untested', gateReason: 'needs 96 months of contract history; 95 available' })
    expect(sugar.chip).toMatchObject({ label: 'No forecast tilt: needs 96 months of contract history; 95 available', value: FORECAST_NO_TILT_VALUE, stance: 'absent' })

    const malt = forecastSignal(ctxOf([], [], { line: 'malt', runLine: 'malt', reference: lineReference('malt'), unavailable: NO_FAN_REASON, liveOrigin: null, backtestRunId: null }), '2027-03')
    expect(NO_FAN_REASON).toBe('no listed future — no fan')
    expect(malt.chip).toMatchObject({ label: 'No forecast tilt: no listed future — no fan', value: 'No fan (no listed future)', stance: 'absent' })

    const noLive = forecastSignal(ctxOf(H12.map(FAILED), [], { liveOrigin: null }), '2027-03')
    expect(noLive.gateReason).toBe('no live forecast of corn on or before 2026-11-12 — run npm run proc:forecast -- line=corn')
  })
})

// ---------------------------------------------------------------------------
// Value (decision 8)
// ---------------------------------------------------------------------------

/** 48 months 2022-11 → 2026-10 with values 100 … 147 and a flat CPI: the current price's rank is its offset. */
const WINDOW = monthRange('2022-11', 48)
const flatCpi = monthRange('2021-01', 70).map((m) => ({ date: `${m}-01`, value: 300 }))
function valueInput(over: Partial<ValueSignalInput> = {}): ValueSignalInput {
  return {
    asOf: AS_OF,
    months: WINDOW.map((month, i) => ({ month, value: 100 + i })),
    current: { price: 111.5, date: '2026-11-11', label: 'ZCZ26 settle' },
    cpi: flatCpi,
    cpiLagDays: 50,
    thresholds: { buyPct: 0.25, restrictPct: 0.75 },
    label: 'ZC 4-year inflation-adjusted percentile',
    source: 'test',
    modeled: false,
    ...over,
  }
}

describe('value (PURE)', () => {
  it('thresholds come from the versioned policy ÷ 100; the score is inclusive at exactly the buy and restrict thresholds', () => {
    const t = valueThresholds(DEFAULT_POLICY)
    expect(t).toEqual({ buyPct: 0.3, restrictPct: 0.8 })
    expect(valueScore(0.3, t)).toBe(1)
    expect(valueScore(3 / 10, t)).toBe(1)
    expect(valueScore(0.30001, t)).toBe(0)
    expect(valueScore(0.8, t)).toBe(-1)
    expect(valueScore(8 / 10, t)).toBe(-1)
    expect(valueScore(0.79999, t)).toBe(0)
    expect(valueScore(0.5, t)).toBe(0)
    expect(valueScore(null, t)).toBeNull()
    expect(valueScore(14 / 48, t)).toBe(1) // 0.2917 under the default 30th
    expect(valueScore(15 / 48, t)).toBe(0) // 0.3125
  })

  it('ranks the current price among the 48 complete months before its month: exactly at the buy threshold → +1, at the restrict threshold → −1', () => {
    const buy = valueSignal(valueInput())
    expect(buy).toMatchObject({ key: 'value', pct: 12 / 48, score: 1, stance: 'buy', gated: false, gateReason: null, window: { from: '2022-11', to: '2026-10', months: 48 }, cpiThrough: '2026-09-01', cpiCarried: ['2026-10'] })
    expect(buy.chip.source).toBe('test · CPIAUCSL of an earlier month for 2026-10 (not usable on 2026-11-12 or never stored)')
    expect(buy.chip.stance).toBe('supports')
    expect(buy.chip.value).toBe('25th percentile: 111.50 USD/t (ZCZ26 settle, 2026-11-11) vs the 48 months Nov-22 → Oct-26 in real terms (CPIAUCSL through Sep-26); buy at or below the 25th, hold the minimum at or above the 75th')
    const restrict = valueSignal(valueInput({ current: { price: 135.5, date: '2026-11-11', label: 'ZCZ26 settle' } }))
    expect(restrict).toMatchObject({ pct: 36 / 48, score: -1, stance: 'restrict' })
    expect(restrict.chip.stance).toBe('contradicts')
    expect(valueSignal(valueInput({ current: { price: 123.5, date: '2026-11-11', label: 'x' } }))).toMatchObject({ pct: 24 / 48, score: 0, stance: 'neutral' })
    // The default policy's 30 % at a 10-month lookback: 3/10 is exactly the threshold.
    const ten = valueSignal(valueInput({ lookbackMonths: 10, months: monthRange('2026-01', 10).map((month, i) => ({ month, value: 100 + i })), current: { price: 102.5, date: '2026-11-11', label: 'x' }, thresholds: valueThresholds(DEFAULT_POLICY) }))
    expect(ten).toMatchObject({ pct: 0.3, score: 1, window: { from: '2026-01', to: '2026-10' } })
  })

  it('deflates with CPIAUCSL usable 50 days after its stamp: the October CPI is not usable on 12 November, the months after September and the current price take September’s', () => {
    // Nominal prices track the CPI exactly, so every real price is equal; the current price is 2 % above the last nominal.
    const cpi = monthRange('2021-01', 70).map((m, i) => ({ date: `${m}-01`, value: 200 + i }))
    const cpiOf = (m: string): number => cpi.find((c) => c.date === `${m}-01`)!.value
    const months = WINDOW.map((month) => ({ month, value: cpiOf(month) }))
    // October 2026's nominal is its own CPI (269), deflated by September's (268, the latest usable): real 269/268 > 1.
    const s = valueSignal(valueInput({ months, cpi, current: { price: 268, date: '2026-11-11', label: 'x' } }))
    expect(s.cpiThrough).toBe('2026-09-01')
    expect(s.current).toMatchObject({ cpiStamp: '2026-09-01', real: 1 })
    // Real prices: 1 for 2022-11 … 2026-09 (47 months), 269/268 for 2026-10: the current real 1 ranks 47/48.
    expect(s.pct).toBe(47 / 48)
    // With the October CPI usable (as-of 2026-11-20) October deflates by its own value and every real price is 1.
    expect(valueSignal(valueInput({ asOf: '2026-11-20', months, cpi, current: { price: 269, date: '2026-11-19', label: 'x' } }))).toMatchObject({ cpiThrough: '2026-10-01', pct: 1, score: -1, cpiCarried: [] })
  })

  it('a month never published (the demo database: no October 2025 CPIAUCSL, the 2025 US shutdown) takes the latest earlier CPI and is named, never gated', () => {
    const cpi = monthRange('2021-01', 70).map((m, i) => ({ date: `${m}-01`, value: 200 + i })).filter((c) => c.date !== '2025-10-01')
    // Nominal = the CPI each month is deflated by (October 2025 and October 2026 carry September's: 256 and 268), so every real price is 1.
    const months = WINDOW.map((month) => ({ month, value: month === '2025-10' ? 256 : month === '2026-10' ? 268 : cpi.find((c) => c.date === `${month}-01`)!.value }))
    const s = valueSignal(valueInput({ months, cpi, current: { price: 268, date: '2026-11-11', label: 'x' } }))
    expect(s).toMatchObject({ gated: false, cpiCarried: ['2025-10', '2026-10'] })
    expect(s.pct).toBe(1)
    expect(s.chip.source).toMatch(/CPIAUCSL of an earlier month for 2025-10, 2026-10/)
    expect(valueSignal(valueInput({ cpi: flatCpi.filter((c) => c.date !== '2023-06-01') }))).toMatchObject({ gated: false, pct: 0.25, cpiCarried: ['2023-06', '2026-10'] })
  })

  it('missing inputs are gated with the reason: 47 months, a gap month, no CPI stamped by the window’s first month, no current price; a current price after the as-of throws', () => {
    expect(valueSignal(valueInput({ months: WINDOW.slice(1).map((month, i) => ({ month, value: 100 + i })) })).gateReason).toBe('needs 48 complete months before 2026-11 (2022-11 → 2026-10); 47 available, missing 2022-11')
    const gap = valueSignal(valueInput({ months: WINDOW.map((month, i) => ({ month, value: month === '2024-03' ? null : 100 + i })) }))
    expect(gap).toMatchObject({ gated: true, score: null, pct: null })
    expect(gap.gateReason).toBe("gap month inside the window (below the target's close floor): 2024-03 — never interpolated")
    expect(valueSignal(valueInput({ cpi: flatCpi.filter((c) => c.date >= '2023-01-01') })).gateReason).toBe('no CPIAUCSL value usable on 2026-11-12 stamped on or before 2022-11 (a value is usable 50 days after its stamp; the first usable is 2023-01-01)')
    expect(valueSignal(valueInput({ cpi: [] })).gateReason).toBe('no CPIAUCSL value usable on 2026-11-12 stamped on or before 2022-11 (a value is usable 50 days after its stamp)')
    const none = valueSignal(valueInput({ current: null, currentMissing: 'no ZCZ26 settle on or before 2026-11-12' }))
    expect(none).toMatchObject({ gated: true, score: null, gateReason: 'no ZCZ26 settle on or before 2026-11-12' })
    expect(none.chip).toMatchObject({ stance: 'absent', value: 'Not judged: no ZCZ26 settle on or before 2026-11-12' })
    expect(() => valueSignal(valueInput({ current: { price: 110, date: '2026-11-13', label: 'x' } }))).toThrow(/look-ahead/)
  })

  it('a proxy chip (malt) is computed and shown, never scored and with no trigger (stance null)', () => {
    const s = valueSignal(valueInput({ unscoredReason: 'PBARLUSDM is a proxy (US feed barley, never a malt price)', modeled: true }))
    expect(s).toMatchObject({ gated: true, score: null, proxyOnly: true, pct: 0.25, stance: null, gateReason: 'PBARLUSDM is a proxy (US feed barley, never a malt price)' })
    expect(s.chip.stance).toBe('neutral')
    expect(s.chip.value).toMatch(/— proxy, not scored: PBARLUSDM is a proxy/)
  })

  it('a stale current gates before the window count: more than 10 days before the date a fresh one would carry (inclusive at 10)', () => {
    expect(VALUE_STALE_DAYS).toBe(10)
    const freshBy = { date: AS_OF, what: 'the as-of', fix: 'run the refresh' }
    const stale = valueSignal(valueInput({ current: { price: 111.5, date: '2026-10-30', label: 'ZCZ26 settle' }, freshBy }))
    expect(stale).toMatchObject({ gated: true, score: null, pct: null, window: null })
    expect(stale.gateReason).toBe('the latest ZCZ26 settle is dated 2026-10-30, 13 days before the as-of (2026-11-12): a stale store (over 10 days) — run the refresh')
    // 10 days is fresh; a freshBy after the as-of is clamped to it.
    expect(valueSignal(valueInput({ current: { price: 111.5, date: '2026-11-02', label: 'x' }, freshBy }))).toMatchObject({ gated: false, pct: 0.25 })
    expect(valueSignal(valueInput({ current: { price: 111.5, date: '2026-10-30', label: 'x' }, freshBy: { date: '2027-01-31', what: 'later' } })).gateReason).toBe('the latest x is dated 2026-10-30, 13 days before the as-of (2026-11-12): a stale store (over 10 days)')
    // Without freshBy nothing is judged (the decision backtest's month-t settle, malt's monthly stamp): the verifier's 4-month-old current still ranks.
    expect(valueSignal(valueInput({ current: { price: 111.5, date: '2026-07-15', label: 'x' }, months: monthRange('2022-07', 48).map((month, i) => ({ month, value: 100 + i })) }))).toMatchObject({ gated: false, window: { from: '2022-07', to: '2026-06' } })
    expect(() => valueSignal(valueInput({ freshBy: { date: '2026-11', what: 'x' } }))).toThrow(/freshBy\.date/)
  })

  it('an expiring contract keeps its last settle current to month end: judged against its last trade, never the as-of', () => {
    // ZCZ26 stops on 14 December: on 28 December its 14 December settle is current (age 0 against the last trade), 14 days old against the as-of.
    const dec = valueInput({ asOf: '2026-12-28', months: monthRange('2022-12', 48).map((month, i) => ({ month, value: 100 + i })), current: { price: 111.5, date: '2026-12-14', label: 'ZCZ26 settle' } })
    expect(valueSignal({ ...dec, freshBy: { date: '2026-12-14', what: "ZCZ26's last trade" } })).toMatchObject({ gated: false, pct: 0.25, window: { from: '2022-12', to: '2026-11' } })
    expect(valueSignal({ ...dec, freshBy: { date: '2026-12-28', what: 'the as-of' } }).gateReason).toBe('the latest ZCZ26 settle is dated 2026-12-14, 14 days before the as-of (2026-12-28): a stale store (over 10 days)')
    expect(valueStaleReason({ date: '2026-12-14', label: 'ZCZ26 settle' }, { date: '2026-12-14', what: "ZCZ26's last trade" })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// COT (decision 6)
// ---------------------------------------------------------------------------

/** Weekly CORN reports (Tuesdays from 2026-04-14), managed money net = v % of an open interest of 100,000; published report date + 3 days at 20:30Z. */
function cotReports(values: number[], market = 'CORN'): CotReport[] {
  return values.map((v, i) => {
    const reportDate = new Date(Date.UTC(2026, 3, 14) + i * 7 * 86_400_000).toISOString().slice(0, 10)
    return { market, report: 'disagg', reportDate, publishedAt: publishedAtFor(reportDate), openInterest: 100_000, positions: { mm: { long: 50_000 + v * 1000, short: 50_000 } } }
  })
}
/** 30 reports: the last one's 3-year percentile is exactly 6/30 = 0.2. */
const SHORT_EDGE = [...Array.from({ length: 24 }, (_, i) => 10 + i), 1, 2, 3, 4, 5, 6]
/** 30 reports: the last one's percentile is exactly 24/30 = 0.8. */
const LONG_EDGE = [...Array.from({ length: 29 }, (_, i) => i + 1), 23.5]

describe('COT (PURE)', () => {
  it('the score is inclusive at exactly 0.2 (crowded short, +1) and 0.8 (crowded long, −1)', () => {
    expect([COT_CROWDED_SHORT, COT_CROWDED_LONG]).toEqual([0.2, 0.8])
    expect(cotScore(0.2)).toBe(1)
    expect(cotScore(6 / 30)).toBe(1)
    expect(cotScore(0.21)).toBe(0)
    expect(cotScore(0.79)).toBe(0)
    expect(cotScore(0.8)).toBe(-1)
    expect(cotScore(24 / 30)).toBe(-1)
    expect(cotScore(null)).toBeNull()
  })

  it('deriveCot on 30 reports: the last at exactly the 0.2 and 0.8 percentiles, read from the reports published by the as-of', () => {
    const short = cotSignal({ asOf: AS_OF, market: 'CORN', points: cotPoints(cotReports(SHORT_EDGE)) })
    expect(short).toMatchObject({ key: 'cot', pct3y: 0.2, score: 1, stance: 'crowded_short', gated: false, reportDate: '2026-11-03', reports: 30 })
    expect(short.netPctOi).toBeCloseTo(0.06, 12)
    expect(short.chip).toMatchObject({ kind: 'cot', label: 'Managed-money net position (CORN)', asOf: '2026-11-03', stance: 'supports' })
    expect(short.chip.value).toBe('crowded short: net long 6.0 % of open interest, 20th percentile of 3 years (report 2026-11-03, published 2026-11-06)')
    const long = cotSignal({ asOf: AS_OF, market: 'CORN', points: cotPoints(cotReports(LONG_EDGE)) })
    expect(long).toMatchObject({ pct3y: 0.8, score: -1, stance: 'crowded_long' })
    expect(long.chip.stance).toBe('contradicts')
  })

  it('a report is read only once published: on the Thursday after the last report the one before it stands', () => {
    const points = cotPoints(cotReports(LONG_EDGE))
    // 2026-11-03's report is published 2026-11-06T20:30Z: on 2026-11-05 the 2026-10-27 report is the latest.
    const s = cotSignal({ asOf: '2026-11-05', market: 'CORN', points })
    expect(s).toMatchObject({ reportDate: '2026-10-27', reports: 29 })
    // A report without a usable stamp is skipped altogether.
    const r = cotReports(LONG_EDGE)
    r[29] = { ...r[29], publishedAt: null }
    expect(cotPoints(r)).toHaveLength(29)
  })

  it('the latest report is the latest REPORT DATE whatever order the caller passes the points in', () => {
    const points = cotPoints(cotReports(LONG_EDGE))
    const reversed = cotSignal({ asOf: AS_OF, market: 'CORN', points: [...points].reverse() })
    expect(reversed).toMatchObject({ reportDate: '2026-11-03', pct3y: 0.8, score: -1, stance: 'crowded_long', reports: 30 })
    // The verifier's shape: the newest report first, an older one last — the newest stands (crowded long, not short).
    const pair = [points[29], { ...points[28], specPercentile3y: 0.1 }]
    expect(cotSignal({ asOf: AS_OF, market: 'CORN', points: pair })).toMatchObject({ reportDate: '2026-11-03', score: -1 })
    // Point in time still holds on unsorted points: on 2026-11-05 the 2026-11-03 report is not public yet.
    expect(cotSignal({ asOf: '2026-11-05', market: 'CORN', points: [...points].reverse() })).toMatchObject({ reportDate: '2026-10-27', reports: 29 })
  })

  it('gated: fewer than 26 reports (no percentile), nothing published yet, no market', () => {
    const few = cotSignal({ asOf: AS_OF, market: 'CORN', points: cotPoints(cotReports([1, 2, 3, 4, 5])) })
    expect(few).toMatchObject({ gated: true, score: null, pct3y: null })
    expect(few.gateReason).toBe('the CORN report of 2026-05-12 has no 3-year percentile (fewer than 26 reports with a net position and open interest in its window)')
    expect(cotSignal({ asOf: '2026-01-01', market: 'CORN', points: cotPoints(cotReports(LONG_EDGE)) }).gateReason).toBe('no CORN COT report published on or before 2026-01-01')
    expect(cotSignal({ asOf: AS_OF, market: null, points: [], unavailable: 'Barley has no COT market (shared/universe.ts)' })).toMatchObject({ gated: true, gateReason: 'Barley has no COT market (shared/universe.ts)' })
  })
})

// ---------------------------------------------------------------------------
// Carry (decision 7)
// ---------------------------------------------------------------------------

const carryInput = (over: Partial<CarrySignalInput> = {}): CarrySignalInput => ({
  asOf: AS_OF,
  root: 'ZC',
  near: { symbol: 'ZCZ26', month: '2026-12', priceUsdT: 176.47 },
  far: { symbol: 'ZCH27', month: '2027-03', priceUsdT: 181.59 },
  date: '2026-11-11',
  usdPhp: 63.04,
  fxSource: 'BSP',
  params: DEFAULT_POLICY.carry,
  quantRead: { regime: 'contango', trending: false, slopeMomZ: -0.08, asOf: '2026-11-11' },
  ...over,
})

describe('carry (PURE)', () => {
  it('physical carry per month = P × wacc ÷ 12 + storage ÷ USD/PHP + P × shrink + P × insurance; no rate → null', () => {
    const p = DEFAULT_POLICY.carry
    expect(physicalCarryPerMonth(176.47, 63.04, p)).toBeCloseTo((176.47 * 0.09) / 12 + 150 / 63.04 + 176.47 * 0.002 + 176.47 * 0.0005, 12)
    expect(physicalCarryPerMonth(176.47, null, p)).toBeNull()
    expect(physicalCarryPerMonth(176.47, 0, p)).toBeNull()
  })

  it('the verdict is neutral at exactly 10 % of physical carry on both sides (float noise included) and outside it below → buy_deferred_paper, above → build_stock', () => {
    const o = { flat: false, trending: false }
    expect(CARRY_NEUTRAL_BAND).toBe(0.1)
    expect(carryVerdict(22, 20, o)).toBe('neutral')
    expect(carryVerdict(18, 20, o)).toBe('neutral')
    expect(carryVerdict(8.8, 8, o)).toBe('neutral') // 8.8 − 8 = 0.8000000000000007 vs 0.8
    expect(carryVerdict(7.2, 8, o)).toBe('neutral')
    expect(carryVerdict(17.99, 20, o)).toBe('buy_deferred_paper')
    expect(carryVerdict(22.01, 20, o)).toBe('build_stock')
    expect(carryVerdict(30, 20, { flat: false, trending: true })).toBe('neutral')
    expect(carryVerdict(30, 20, { flat: true, trending: false })).toBe('neutral')
  })

  it('c ∈ {−1, 0, +1} with the instrument hint: the corn probe (5.1 vs 12.4 USD/t) reads buy_deferred_paper', () => {
    const s = carrySignal(carryInput())
    expect(s).toMatchObject({ key: 'carry', score: -1, verdict: 'buy_deferred_paper', instrumentHint: 'cfr_basis_fix_futures', months: 3, gated: false, flat: false, trending: false })
    expect(s.spreadUsdT).toBeCloseTo(5.12, 9)
    expect(s.physicalCarryUsdT).toBeCloseTo(3 * physicalCarryPerMonth(176.47, 63.04, DEFAULT_POLICY.carry)!, 9)
    expect(s.read).toEqual({ spreadUsdT: s.spreadUsdT, physicalCarryUsdT: s.physicalCarryUsdT, verdict: 'buy_deferred_paper', trending: false, asOf: '2026-11-11', modeled: true })
    expect(s.chip).toMatchObject({ kind: 'carry', label: 'ZCZ26 → ZCH27 spread vs physical carry', stance: 'contradicts', modeled: true, asOf: '2026-11-11' })
    const stock = carrySignal(carryInput({ far: { symbol: 'ZCH27', month: '2027-03', priceUsdT: 200 } }))
    expect(stock).toMatchObject({ score: 1, verdict: 'build_stock', instrumentHint: 'physical_fixed' })
    expect(stock.chip.stance).toBe('supports')
    const trending = carrySignal(carryInput({ far: { symbol: 'ZCH27', month: '2027-03', priceUsdT: 200 }, quantRead: { regime: 'contango', trending: true, slopeMomZ: 2.4, asOf: '2026-11-11' } }))
    expect(trending).toMatchObject({ score: 0, verdict: 'neutral', instrumentHint: null, gated: false })
  })

  it('without a quant read flat is judged on the pair and the trend is not judged; gated without a rate or a pair; a later quant read throws', () => {
    const flat = carrySignal(carryInput({ quantRead: null, far: { symbol: 'ZCH27', month: '2027-03', priceUsdT: 176.6 } }))
    expect(flat).toMatchObject({ verdict: 'neutral', flat: true, trending: false, score: 0 })
    expect(flat.notes[0]).toMatch(/^no quant curve read on or before 2026-11-12: flat judged on the pair/)
    const noFx = carrySignal(carryInput({ usdPhp: null }))
    expect(noFx).toMatchObject({ gated: true, score: null, read: null })
    expect(noFx.gateReason).toBe('no USD/PHP rate on or before 2026-11-12: the storage leg (₱150/t/month) cannot be converted')
    expect(carrySignal(carryInput({ near: null, date: null, unavailable: 'no session' })).gateReason).toBe('no session')
    expect(() => carrySignal(carryInput({ quantRead: { regime: 'flat', trending: false, slopeMomZ: null, asOf: '2026-11-13' } }))).toThrow(/look-ahead/)
  })

  it('a proxy read names its proxy: in the source of every chip, at the end of a scored chip’s value; the hint stays the verdict’s', () => {
    const note = lineReference('feed_wheat').note!
    const scored = carrySignal(carryInput({ root: 'ZW', proxyNote: note }))
    expect(scored.chip.value.endsWith(` — ${note}`)).toBe(true)
    expect(scored.chip.source.endsWith(` · ${note}`)).toBe(true)
    expect(scored).toMatchObject({ verdict: 'buy_deferred_paper', instrumentHint: 'cfr_basis_fix_futures' })
    const gated = carrySignal(carryInput({ root: 'ZW', proxyNote: note, near: null, date: null, unavailable: 'no session' }))
    expect(gated.chip.source).toBe(`contract_bars ZW settles · policy.carry (wacc, storage, shrink, insurance) · ${note}`)
    // An own-future line carries none.
    const own = carrySignal(carryInput()).chip
    expect(own.value).not.toContain(note)
    expect(own.source).not.toContain(note)
  })

  it('the pair is the contract covering the as-of month and the next active one, closed on one common session', () => {
    expect(carryPair('ZC', AS_OF)).toEqual({ near: '2026-12', far: '2027-03' })
    expect(carryPair('SB', AS_OF)).toEqual({ near: '2027-03', far: '2027-05' })
    const bars = [
      { symbol: 'ZCZ26', date: '2026-11-10', close: 447 },
      { symbol: 'ZCZ26', date: '2026-11-11', close: 448.25 },
      { symbol: 'ZCH27', date: '2026-11-10', close: 460 },
    ]
    expect(commonSession(bars, 'ZCZ26', 'ZCH27', AS_OF)).toEqual({ date: '2026-11-10', near: 447, far: 460 })
    expect(commonSession(bars, 'ZCZ26', 'ZCK27', AS_OF)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Seasonal (decision 3)
// ---------------------------------------------------------------------------

const win = (entryDoy: number, exitDoy: number, side: 'long' | 'short', meanPct: number | null = side === 'long' ? 3.1 : -6.2): SeasonalWindowInput => ({ entryDoy, exitDoy, side, years: 16, winRate: 0.8125, meanPct })
const PASSED = { status: 'passed' as const, reason: 'OOS winRate 70%, avg $300, t=2.1' }
const FAILED_OOS = { status: 'failed' as const, reason: 'OOS edge insufficient (winRate 64%, avg $27.95, t=0.1269)' }
const seasonal = (windows: SeasonalWindowInput[], oos: SeasonalOos = PASSED, asOf = AS_OF) => seasonalSignal({ asOf, label: 'ZC', windows, oos, source: 'test', dataThrough: '2026-11-11' })

describe('seasonal (PURE)', () => {
  it('a window’s occurrence is recomputed from the as-of: upcoming, active, past (next year’s) and across the year end', () => {
    expect(dateOfDoy(2026, 326)).toBe('2026-11-22')
    expect(dateOfDoy(2028, 326)).toBe('2028-11-21') // leap year: the quant engine's day-of-year axis
    expect(windowOccurrence(win(326, 341, 'long'), AS_OF)).toMatchObject({ action: 'buy_before', entryDate: '2026-11-22', exitDate: '2026-12-07', entryMonth: '2026-11', exitMonth: '2026-12', active: false, startsInDays: 10 })
    expect(windowOccurrence(win(291, 326, 'short'), AS_OF)).toMatchObject({ action: 'defer_until', entryDate: '2026-10-18', exitDate: '2026-11-22', active: true, startsInDays: null })
    expect(windowOccurrence(win(201, 246, 'short'), AS_OF)).toMatchObject({ entryDate: '2027-07-20', exitDate: '2027-09-03', entryMonth: '2027-07', exitMonth: '2027-09', active: false })
    expect(windowOccurrence(win(6, 36, 'long'), '2026-12-20')).toMatchObject({ entryDate: '2027-01-06', startsInDays: 17, active: false })
  })

  it('a status other than passed gates the component (null, out of Σ w) with the instrument status and its reason', () => {
    const s = seasonal([win(326, 341, 'long')], FAILED_OOS)
    expect(s).toMatchObject({ key: 'seasonal', gated: true, score: null, counting: [] })
    expect(s.gateReason).toBe(`ZC ${SEASONAL_OOS_LABEL} failed: OOS edge insufficient (winRate 64%, avg $27.95, t=0.1269) — no window counts`)
    expect(s.chip.stance).toBe('absent')
    expect(s.windows).toEqual([{ entryMonth: '2026-11', exitMonth: '2026-12', meanPct: 3.1, winRate: 0.8125, years: 16, oos: 'failed' }])
  })

  it('passed: +1 for a buy_before window starting within 30 days (inclusive), −1 for an active defer_until window, 0 for both or neither', () => {
    // 2026-11-12 is day 316: an entry on day 346 starts in exactly 30 days, on day 347 in 31.
    expect(seasonal([win(346, 360, 'long')])).toMatchObject({ score: 1, gated: false })
    expect(seasonal([win(347, 360, 'long')])).toMatchObject({ score: 0, gated: false })
    const buy = seasonal([win(326, 341, 'long')])
    expect(buy.chip).toMatchObject({ label: 'Buy before 22 Nov → 7 Dec', stance: 'supports' })
    expect(buy.chip.value).toBe(`starts in 10 days: +3.1 % mean move, 81 % of 16 years; ${SEASONAL_OOS_LABEL} passed`)
    expect(seasonal([win(300, 330, 'long')])).toMatchObject({ score: 1 }) // active buy_before counts too
    const defer = seasonal([win(291, 326, 'short')])
    expect(defer).toMatchObject({ score: -1 })
    expect(defer.chip).toMatchObject({ label: 'Defer until 22 Nov (18 Oct → 22 Nov)', stance: 'contradicts' })
    expect(seasonal([win(330, 345, 'short')])).toMatchObject({ score: 0 }) // a defer window counts only while active
    const both = seasonal([win(326, 341, 'long'), win(291, 326, 'short')])
    expect(both).toMatchObject({ score: 0, gated: false })
    expect(both.chip.label).toBe('Seasonal windows conflict')
    expect(seasonal([])).toMatchObject({ score: 0, gated: false })
  })

  it('a window whose mean move runs against its side still scores by its side (decision 6), and the chip and notes say so', () => {
    // ZW.out's shape on the demo database: a short window whose years rose +1.46 % on average.
    const defer = seasonal([win(291, 326, 'short', 1.46)])
    expect(defer).toMatchObject({ score: -1, gated: false })
    expect(defer.chip.value).toBe(`active: +1.5 % mean move (against the window's falling side), 81 % of 16 years; ${SEASONAL_OOS_LABEL} passed`)
    expect(defer.notes).toEqual(['ZC short window 18 Oct → 22 Nov: its mean move (+1.46 %) runs against its side; it still scores by its side (decision 6)'])
    // The frozen list keeps the move's own sign (strat:112).
    expect(defer.windows[0].meanPct).toBe(1.46)
    const buy = seasonal([win(326, 341, 'long', -2)])
    expect(buy).toMatchObject({ score: 1 })
    expect(buy.chip.value).toMatch(/^starts in 10 days: −2\.0 % mean move \(against the window's rising side\)/)
    // A window with its own sign, or without a mean (a backtest fold), says nothing of the kind.
    expect(seasonal([win(291, 326, 'short')]).notes).toEqual([])
    expect(seasonal([win(291, 326, 'short', null)])).toMatchObject({ score: -1, notes: ['1 window without a readable mean move, years or win rate left out of the list'] })
  })

  it('meanPct is the ratio of the rebased levels, the price move’s own sign (a falling window is negative)', () => {
    const levels: Record<string, number> = { '2024-07-01': 1.1, '2024-09-30': 1.21, '2025-07-01': 1.0, '2025-09-30': 0.9 }
    expect(windowMeanPct([{ entryDate: '2024-07-01', exitDate: '2024-09-30' }], (d) => levels[d] ?? null)).toBeCloseTo(10, 12)
    expect(windowMeanPct([{ entryDate: '2024-07-01', exitDate: '2024-09-30' }, { entryDate: '2025-07-01', exitDate: '2025-09-30' }], (d) => levels[d] ?? null)).toBeCloseTo(0, 12)
    expect(windowMeanPct([{ entryDate: '2023-07-01', exitDate: '2023-09-30' }], () => null)).toBeNull()
  })
})

/** A stored seasonality of ZC.out: rebased-% paths for 2024 and 2025 (and 2026 so far), a long and a short window. */
function zcSeasonality(oos: { status: 'passed' | 'failed' | 'untested'; reason: string }): SeasonalityDetail {
  const path = (year: number, at: Record<number, number>) => ({ year, points: Object.entries(at).map(([doy, value]) => ({ doy: Number(doy), value })) })
  const w = (entryDoy: number, exitDoy: number, side: 'long' | 'short', years: number[]): SeasonalWindowView => ({
    entryDoy,
    exitDoy,
    entryLabel: entryDoy === 326 ? '22 Nov' : '15 Jun',
    exitLabel: exitDoy === 341 ? '7 Dec' : '30 Jun',
    side,
    years: years.length,
    winRate: 1,
    avgPnl: 100,
    medianPnl: 100,
    tStat: 3,
    profitFactor: 999,
    avgMae: 0,
    avgMfe: 0,
    active: false,
    perYear: years.map((year) => ({ year, entryDate: dateOfDoy(year, entryDoy), exitDate: dateOfDoy(year, exitDoy), pnl: 1, mae: 0, mfe: 1 })),
  })
  // The paths are keyed by each year's own day-of-year, as the window's entry and exit dates are (dateOfDoy).
  return {
    id: 'ZC.out',
    label: 'Corn outright',
    kind: 'outright',
    metal: 'corn',
    unit: '%',
    originDoy: 1,
    monthTicks: [{ doy: 1, label: 'Jan' }],
    rebase: 'rebasePct',
    envelope: [{ doy: 2, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, mean: 0 }],
    current: path(2026, { 2: 0, 315: 2.5 }),
    perYear: [path(2024, { 2: 0, 166: 10, 181: -1, 326: 10, 341: 21 }), path(2025, { 2: 0, 166: 20, 181: 8, 326: 20, 341: 26 })],
    monthly: { basis: 'pct', years: [], cells: [], summary: [] },
    windows: [w(326, 341, 'long', [2024, 2025]), w(166, 181, 'short', [2024, 2025])],
    oos: { status: oos.status, method: 'seasonal-window', reason: oos.reason, trades: 11, winRate: 0.64, avgPnl: 27.95, totalPnl: 307.5, sharpe: 0.04, tStat: 0.13, maxDrawdown: -1800, pnlUnit: '$', yearly: [], regime: null },
    asOf: '2026-11-11',
    dataThrough: '2026-11-11',
    provenance: { source: 'Databento', asOf: '2026-11-11' },
  }
}

describe('seasonal inputs from a stored quant seasonality (PURE)', () => {
  it('reads each window’s mean move on the per-year paths: the long window +10 % and +5 %, the short window −10 % and −10 %', () => {
    const { windows, oos } = seasonalInputsOf(zcSeasonality(PASSED))
    expect(oos).toEqual(PASSED)
    expect(windows[0]).toMatchObject({ entryDoy: 326, exitDoy: 341, side: 'long', years: 2, entryLabel: '22 Nov', exitLabel: '7 Dec' })
    expect(windows[0].meanPct).toBeCloseTo(((1.21 / 1.1 - 1) * 100 + (1.26 / 1.2 - 1) * 100) / 2, 9)
    expect(windows[1].meanPct).toBeCloseTo(((0.99 / 1.1 - 1) * 100 + (1.08 / 1.2 - 1) * 100) / 2, 9)
    expect(windows[1].meanPct!).toBeLessThan(0)
  })
})

// ---------------------------------------------------------------------------
// Coverage gap
// ---------------------------------------------------------------------------

function cell(over: Partial<CoverageCell> = {}): CoverageCell {
  return {
    month: '2027-03',
    monthsAhead: 4,
    bucket: 'M3-4',
    r10: 940,
    r50: 1000,
    r90: 1100,
    sourceUsed: 'modeled',
    inventoryT: 0,
    volumeSecuredT: 520,
    priceProtectedT: 520,
    basisFixedT: 0,
    derivativeT: 0,
    fxHedgedUsd: 0,
    openUsdExposure: null,
    pct: { inventory: 0, volumeSecured: 52, priceProtected: 52, basisFixed: 0, fxCovered: null, derivative: 0 },
    band: { minPct: 70, targetPct: 85, maxPct: 100, approver: 'desk' },
    p10CapPct: 94,
    effectiveMinPct: 70,
    effectiveMaxPct: 94,
    status: 'below_min',
    breaches: ['below_min'],
    contractIds: [],
    hedgeIds: [],
    inventoryIds: [],
    ...over,
  }
}

describe('coverage gap (PURE)', () => {
  it('shares of P50 on the effective corridor, the reachable target and the tonnes', () => {
    const g = coverageGap(cell())
    expect(g).toMatchObject({ lead: 4, bucket: 'M3-4', current: 0.52, target: 0.85, bandTarget: 0.85, min: 0.7, max: 0.94, p10Cap: 0.94, belowMin: true, aboveMax: false, modeled: true, awaitingT: 0, unfixedT: 0, protectedT: 520 })
    expect(g.gapToTarget).toBeCloseTo(0.33, 12)
    expect(g.gapToMax).toBeCloseTo(0.42, 12)
    expect(g.gapToTargetT).toBeCloseTo(330, 9)
    expect(g.gapToMaxT).toBeCloseTo(420, 9)
    expect(g.minTopUpT).toBeCloseTo(180, 9)
    expect(g.pct).toEqual({ current: 52, target: 85, min: 70, max: 94, p10Cap: 94 })
  })

  it('a capped month: the P10 cap below the band minimum lowers max, min and the reachable target', () => {
    const g = coverageGap(cell({ r10: 600, p10CapPct: 60, effectiveMaxPct: 60, effectiveMinPct: 60, status: 'capped', priceProtectedT: 100, pct: { ...cell().pct, priceProtected: 10 } }))
    expect(g).toMatchObject({ current: 0.1, target: 0.6, bandTarget: 0.85, min: 0.6, max: 0.6, belowMin: true })
    expect(g.gapToTargetT).toBeCloseTo(500, 9)
    expect(g.gapToMaxT).toBeCloseTo(500, 9)
  })

  it('above the max: negative gaps and a −1 lean; netting tonnes awaiting approval moves the current share only', () => {
    const above = coverageGap(cell({ priceProtectedT: 980 }))
    expect(above).toMatchObject({ aboveMax: true, belowMin: false, minTopUpT: 0 })
    expect(above.gapToMax!).toBeLessThan(0)
    expect(coverageChip(above, { asOf: AS_OF, policyVersion: 1 }).lean).toBe(-1)
    const netted = coverageGap(cell(), { awaitingT: 300 })
    expect(netted).toMatchObject({ protectedT: 820, awaitingT: 300, current: 0.82, belowMin: false })
    expect(coverageGapAt(cell(), 820, 300)).toEqual(netted)
    expect(() => coverageGap(cell(), { awaitingT: -1 })).toThrow(/awaitingT/)
  })

  it('no requirement or no band: null shares and gaps, never zeros; the row keeps the ladder’s figures', () => {
    const noneCell = cell({ r50: 0, r10: 0, band: null, p10CapPct: null, effectiveMinPct: null, effectiveMaxPct: null, status: 'no_requirement', priceProtectedT: 0, pct: { inventory: null, volumeSecured: null, priceProtected: null, basisFixed: null, fxCovered: null, derivative: null } })
    const none = coverageGap(noneCell)
    expect(none).toMatchObject({ current: null, target: null, gapToTarget: null, gapToTargetT: null, belowMin: null, pct: null })
    expect(coverageChip(none, { asOf: AS_OF, policyVersion: 1 }).chip).toMatchObject({ stance: 'absent', value: 'Not judged: no requirement for Mar-27' })
    const row = coverageGapRow(cell())
    expect(row).toMatchObject({ month: '2027-03', bucket: 'M3-4', r50: 1000, r10: 940, priceProtectedPct: 52, targetPct: 85, minPct: 70, maxPct: 100, effectiveMinPct: 70, effectiveMaxPct: 94, p10CapPct: 94, status: 'below_min' })
    expect(row.gapToTargetT).toBeCloseTo(330, 9)
    expect(row.gapToBandTargetT).toBeCloseTo(330, 9)
    // Capped: the reachable target is the cap (60 %), the raw band target 85 %.
    const capped = coverageGapRow(cell({ effectiveMaxPct: 60, p10CapPct: 60, priceProtectedT: 100 }))
    expect(capped.gapToTargetT).toBeCloseTo(500, 9)
    expect(capped.gapToBandTargetT).toBeCloseTo(750, 9)
    expect(coverageGapRow(noneCell)).toMatchObject({ gapToTargetT: null, gapToBandTargetT: null, targetPct: null, priceProtectedPct: null, status: 'no_requirement' })
    // A requirement without a band: null shares too, the band named in the chip.
    const noBand = coverageGap(cell({ band: null, effectiveMinPct: null, effectiveMaxPct: null, status: 'no_band' }))
    expect(noBand).toMatchObject({ current: null, gapToTargetT: null })
    expect(coverageChip(noBand, { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('Not judged: no policy band (no band)')
  })

  it('the chip: below the target supports buying, modeled with the requirement', () => {
    const { chip, lean } = coverageChip(coverageGap(cell()), { asOf: AS_OF, policyVersion: 1 })
    expect(lean).toBe(1)
    expect(chip).toEqual({ kind: 'coverage', label: 'Mar-27 price-protected', value: '52.0 % of P50 1,000 t (target 85 %, min 70 %, max 94 %)', asOf: AS_OF, stance: 'supports', modeled: true, source: 'coverage ladder v1 (modeled requirement)' })
  })

  it('a month netted EXACTLY to the P10 cap in tonnes reads 0 gaps, no breach and lean 0 (float noise of the share arithmetic snapped)', () => {
    // P50 3,000 t, P10 700 t: the cap is 100 × 700 / 3,000 % (the ladder's pctOf); 100 t protected + 600 t awaiting approval = the P10.
    const capPct = (100 * 700) / 3000
    const capped = cell({ r50: 3000, r10: 700, p10CapPct: capPct, effectiveMaxPct: capPct, effectiveMinPct: capPct, status: 'capped', priceProtectedT: 100, pct: { ...cell().pct, priceProtected: (100 * 100) / 3000 } })
    // Without the tolerance the shares disagree by an ulp: the month would read above its max (lean −1) and a −1e-13 t gap.
    expect(700 / 3000 - capPct / 100).not.toBe(0)
    const netted = coverageGap(capped, { awaitingT: 600 })
    expect(netted).toMatchObject({ protectedT: 700, awaitingT: 600, gapToTarget: 0, gapToMax: 0, gapToTargetT: 0, gapToMaxT: 0, minTopUpT: 0, belowMin: false, aboveMax: false })
    const { chip, lean } = coverageChip(netted, { asOf: AS_OF, policyVersion: 1 })
    expect(lean).toBe(0)
    expect(chip).toMatchObject({ stance: 'neutral', value: '23.3 % of P50 3,000 t (target 85 %, min 70 %, max 23.3 %: target and min capped at 23.3 % by the P10 cap; 600 t awaiting approval counted)' })
    // The same edge at the reachable target of an uncapped month: 520 + 330 = 85 % of 1,000 t.
    expect(coverageGap(cell(), { awaitingT: 330 })).toMatchObject({ gapToTarget: 0, gapToTargetT: 0, belowMin: false, aboveMax: false })
  })

  it('the chip quotes the coverage field’s figures (band target and min, effective max) and says when the P10 cap holds the target', () => {
    // The verifier's corn Jul-27: band 30 / 45 / 100, P10 cap 25 %, 10 % protected of 90,000 t.
    const jul = coverageGap(cell({ month: '2027-07', r50: 90_000, r10: 22_500, priceProtectedT: 9_000, band: { minPct: 30, targetPct: 45, maxPct: 100, approver: 'desk' }, p10CapPct: 25, effectiveMaxPct: 25, effectiveMinPct: 25, status: 'capped' }))
    expect(jul.pct).toEqual({ current: 10, target: 45, min: 30, max: 25, p10Cap: 25 })
    expect(coverageChip(jul, { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('10.0 % of P50 90,000 t (target 45 %, min 30 %, max 25 %: target and min capped at 25 % by the P10 cap)')
    // The cap between the band's min and target holds the target only.
    const held = coverageGap(cell({ p10CapPct: 80, effectiveMaxPct: 80 }))
    expect(held).toMatchObject({ target: 0.8, bandTarget: 0.85, min: 0.7 })
    expect(coverageChip(held, { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('52.0 % of P50 1,000 t (target 85 %, min 70 %, max 80 %: target capped at 80 % by the P10 cap)')
    // A fractional cap prints to one decimal, as the field holds it.
    expect(coverageChip(coverageGap(cell({ p10CapPct: 93.75, effectiveMaxPct: 93.75 })), { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('52.0 % of P50 1,000 t (target 85 %, min 70 %, max 93.8 %)')
  })

  it('5b B5: the unfixed basis tonnes are kept on the gap and said on the chip, after the tonnes awaiting approval', () => {
    // 520 t on the ladder + 300 t awaiting approval + 75 t on basis with its futures not fixed.
    const g = coverageGapAt(cell(), 895, 300, 75)
    expect(g).toMatchObject({ protectedT: 895, awaitingT: 300, unfixedT: 75, current: 0.895, belowMin: false })
    expect(coverageGap(cell(), { awaitingT: 300, unfixedT: 75 })).toEqual(g)
    expect(coverageChip(g, { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('89.5 % of P50 1,000 t (target 85 %, min 70 %, max 94 %, 300 t awaiting approval counted, 75 t on basis unfixed counted)')
    // The unfixed tonnes alone; the default of every caller that passes none (strategies.ts's synthetic cells) is 0, never said.
    const alone = coverageGap(cell(), { unfixedT: 75 })
    expect(alone).toMatchObject({ protectedT: 595, awaitingT: 0, unfixedT: 75 })
    expect(coverageChip(alone, { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe('59.5 % of P50 1,000 t (target 85 %, min 70 %, max 94 %, 75 t on basis unfixed counted)')
    expect(coverageGapAt(cell(), 520).unfixedT).toBe(0)
    // Behind the cap clause, the clauses follow it as the awaiting one does.
    const capPct = (100 * 700) / 3000
    const capped = cell({ r50: 3000, r10: 700, p10CapPct: capPct, effectiveMaxPct: capPct, effectiveMinPct: capPct, status: 'capped', priceProtectedT: 100 })
    expect(coverageChip(coverageGap(capped, { awaitingT: 500, unfixedT: 100 }), { asOf: AS_OF, policyVersion: 1 }).chip.value).toBe(
      '23.3 % of P50 3,000 t (target 85 %, min 70 %, max 23.3 %: target and min capped at 23.3 % by the P10 cap; 500 t awaiting approval counted; 100 t on basis unfixed counted)',
    )
    expect(() => coverageGap(cell(), { unfixedT: -1 })).toThrow(/unfixedT/)
    expect(() => coverageGap(cell(), { unfixedT: Number.NaN })).toThrow(/unfixedT/)
  })
})

// ---------------------------------------------------------------------------
// Substitution (decision 5)
// ---------------------------------------------------------------------------

describe('substitution (PURE)', () => {
  it('the verdict: wheat below every species’ switch, corn at or above every ME ratio, indifferent between', () => {
    expect(substitutionVerdict(0.93, RULE, MIX)).toBe('wheat') // < 0.933 (poultry) and < 0.959 (swine)
    expect(substitutionVerdict(0.933, RULE, MIX)).toBe('indifferent') // poultry's switch is strict
    expect(substitutionVerdict(0.95, RULE, MIX)).toBe('indifferent') // swine would switch, poultry not
    expect(substitutionVerdict(0.974, RULE, MIX)).toBe('corn')
    expect(substitutionVerdict(0.96, RULE, { poultry: 1, swine: 0 })).toBe('corn') // poultry alone: 0.96 ≥ 0.948
    expect(substitutionVerdict(null, RULE, MIX)).toBeNull()
  })

  it('a point: ratio, break-evens corn × (ME − hurdle) per species, the species-weighted logistic share', () => {
    const p = substitutionPoint({ date: AS_OF, deliveryMonth: '2026-12', cornPhpT: 1000, wheatPhpT: 930, rule: RULE, mix: MIX })
    expect(p.ratio).toBeCloseTo(0.93, 12)
    expect(p.verdict).toBe('wheat')
    expect(p.breakEvenWheatPhpT.poultry).toBeCloseTo(933, 9)
    expect(p.breakEvenWheatPhpT.swine).toBeCloseTo(959, 9)
    const share = (s: number): number => 1 / (1 + Math.exp(25 * (0.93 - s)))
    expect(p.wheatShare).toBeCloseTo(0.6 * share(0.933) + 0.4 * share(0.959), 12)
    expect(substitutionPoint({ date: AS_OF, deliveryMonth: '2026-12', cornPhpT: null, wheatPhpT: 930, rule: RULE, mix: MIX })).toMatchObject({ ratio: null, verdict: null, wheatShare: null })
  })

  it('the view: LP not run, no shadow prices, the history arrays and the current point', () => {
    const h = ['2026-09-30', '2026-10-31'].map((date, i) => substitutionPoint({ date, deliveryMonth: '2026-11', cornPhpT: 1000, wheatPhpT: i ? 990 : null, rule: RULE, mix: MIX }))
    const v = substitutionViewOf({ history: h, current: h[1], rule: RULE, pool: null })
    expect(v).toMatchObject({ dates: ['2026-09-30', '2026-10-31'], wheatLandedPhpT: [null, 990], cornLandedPhpT: [1000, 1000], thresholds: { poultry: 0.948, swine: 0.974, hurdlePct: 0.015 }, current: { verdict: 'corn', asOf: '2026-10-31' }, pool: null, shadowPrices: null, lpStatus: 'not_run' })
    expect(v.ratio[0]).toBeNull()
    expect(substitutionViewOf({ history: [], current: null, rule: RULE, pool: null }).current).toEqual({ ratio: null, verdict: 'indifferent', asOf: null })
  })

  it('the chip: wheat cheaper contradicts a corn buy and supports a feed-wheat buy; other lines get none', () => {
    const p = substitutionPoint({ date: AS_OF, deliveryMonth: '2027-03', cornPhpT: 1000, wheatPhpT: 900, rule: RULE, mix: MIX })
    expect(substitutionChip('corn', p, RULE)).toMatchObject({ lean: -1, chip: { kind: 'substitution', label: 'Feed wheat ÷ corn landed (Mar-27)', stance: 'contradicts', modeled: true } })
    expect(substitutionChip('feed_wheat', p, RULE)).toMatchObject({ lean: 1, chip: { stance: 'supports' } })
    expect(substitutionChip('soymeal', p, RULE)).toBeNull()
    expect(substitutionChip('corn', null, RULE)!.chip.stance).toBe('absent')
  })
})

// ---------------------------------------------------------------------------
// Readers on an in-memory database
// ---------------------------------------------------------------------------

const PARAMS: ForecastParams = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures', 'theta', 'ets'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const MANIFEST: InputManifest = { targetSource: 'contract_settles', firstOrigin: null, originCount: {}, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
const ENV = { interpreter: 'test', mode: 'lite' as const, versions: {} }
const sc = (method: ForecastMethodId, h: number, metric: 'rrmse_futures' | 'dm_p_futures' | 'rmse', value: number | null, n: number): ForecastScore => ({ method, window: 'expanding', horizon: h, bucket: horizonBucketOf(h)!, metric, value, ciLo: null, ciHi: null, n, benchmark: metric === 'rmse' ? null : 'futures', regime: null })

/** A succeeded corn backtest: futures wins at every horizon (theta 1.14 / 0.016 / 97 the best) except h3, where ets passes. */
function seedBacktest(line: 'corn' | 'sugar' = 'corn', warnings: string[] | null = null, at: { startedAt: string; finishedAt: string } = { startedAt: '2026-11-10T09:00:00Z', finishedAt: '2026-11-10T09:05:00Z' }): number {
  const id = createRun({ kind: 'backtest', commodity: line, target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: at.startedAt })
  if (warnings == null) {
    const rows: ForecastScore[] = []
    for (const h of H12) {
      if (h === 3) rows.push(sc('ets', h, 'rrmse_futures', 0.9, 30), sc('ets', h, 'dm_p_futures', 0.05, 30))
      else rows.push(sc('theta', h, 'rrmse_futures', 1.14, 97), sc('theta', h, 'dm_p_futures', 0.016, 97), sc('ets', h, 'rrmse_futures', 1.2, 97), sc('ets', h, 'dm_p_futures', 0.3, 97))
      rows.push(sc('futures', h, 'rmse', 8, 97))
    }
    insertScores(id, rows)
  }
  completeRun(id, { dataThrough: '2026-10-30', summary: { methods: PARAMS.methods, origins: warnings ? 0 : 97, warnings: warnings ?? [], bestByBucket: {} }, finishedAt: at.finishedAt })
  return id
}
/** The live vintages of an origin (ets and futures at every h; ets 10 USD/t above the futures point, band ±20). */
function seedLive(origin: string, created = '2026-11-05T08:00:00Z'): number {
  const id = createRun({ kind: 'live', commodity: 'corn', target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: created })
  const rows = H12.flatMap((h) => [
    { method: 'futures' as const, origin, horizon: h, targetMonth: `${addMonths(origin, h)}-01`, point: 180 + h, quantiles: qsOf(180 + h, 160 + h, 200 + h), modelVersion: 'futures@t', inputHash: 'sha256:t', createdAt: created },
    { method: 'ets' as const, origin, horizon: h, targetMonth: `${addMonths(origin, h)}-01`, point: 190 + h, quantiles: qsOf(190 + h, 170 + h, 210 + h), modelVersion: 'ets@t', inputHash: 'sha256:t', createdAt: created },
  ])
  getDb().transaction(() => {
    insertLive(id, rows)
    completeRun(id, { dataThrough: origin, summary: null, finishedAt: created })
  })()
  return id
}

const bar = (symbol: string, date: string, close: number) => ({ symbol, date, open: null, high: null, low: null, close, volume: null, openInterest: null, source: 'databento' })
/** Five closes (days 3–7) of each month's covering contract of a root from 2022-08 to `to`: base + step × (months since 2022-11). */
function seedRootHistory(root: 'ZC' | 'ZW' | 'SB', base: number, step: number, to = '2026-10'): void {
  const rows = []
  for (let m = '2022-08'; m <= to; m = addMonths(m, 1)) {
    const symbol = contractSymbol(root, tradingCoverMonth(root, m))
    const close = base + step * monthsAhead('2022-11', m)
    for (const day of [3, 4, 5, 6, 7]) rows.push(bar(symbol, `${m}-0${day}`, close))
  }
  upsertContractBars(rows)
}
/** ZC from 2022-08 to 2026-10 (¢/bu: 400 + months since 2022-11), and ZCZ26 at 411.5 on 2026-11-11. */
function seedZcHistory(): void {
  seedRootHistory('ZC', 400, 1)
  upsertContractBars([bar('ZCZ26', '2026-11-11', 411.5)])
}
const seedCpi = (): number => upsertMacro(monthRange('2021-01', 70).map((m) => ({ seriesId: CPI_SERIES, date: `${m}-01`, value: 300, source: 'fred' })))
const seedFx = (): number => upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-11', value: 63.04, source: 'bsp' }])
function seedQuant(id: string, detail: Record<string, unknown>, seasonality: SeasonalityDetail | null): void {
  getDb().prepare(`INSERT INTO quant_instruments (id, metal, kind, label, run_id, detail, seasonality) VALUES (?, 'corn', 'outright', ?, 1, ?, ?)`).run(id, id, JSON.stringify(detail), JSON.stringify(seasonality))
}

describe('readers', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('readForecastContext: the latest scored backtest, the live origin on or before the as-of, the cell at the origin-based h', () => {
    const bt = seedBacktest()
    seedLive(ORIGIN)
    seedLive('2026-11-30', '2026-12-02T08:00:00Z') // after the as-of: never read
    const ctx = readForecastContext('corn', AS_OF)
    expect(ctx).toMatchObject({ runLine: 'corn', backtestRunId: bt, liveOrigin: ORIGIN, unavailable: null })
    expect(ctx.live).toHaveLength(24)
    const mar = forecastSignal(ctx, '2027-03')
    expect(mar).toMatchObject({ h: 5, gateStatus: 'failed', gated: true, gateReason: 'futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins', bucket: { bucket: 'h4-6', status: 'untested' } })
    // h3 promotes ets: its live vintage (10 above the strip, band ±20 around its P50) gives a tilt of 10 / σ.
    const jan = forecastSignal(ctx, '2027-01')
    expect(jan).toMatchObject({ h: 3, allowed: true, gateStatus: 'passed', method: 'ets', p50UsdT: 193, futuresUsdT: 183 })
    expect(jan.tilt).toBeCloseTo(10 / (40 / (2 * Z90)), 12)
    // Feed wheat reads milling wheat's run: none here.
    expect(readForecastContext('feed_wheat', AS_OF)).toMatchObject({ runLine: 'milling_wheat', unavailable: 'no forecast backtest of milling_wheat yet — run npm run proc:backtest -- line=milling_wheat' })
  })

  it('readForecastContext: sugar’s no-score backtest gives its run warning; malt has no fan; molasses reads no price series; no live origin is said', () => {
    seedBacktest('sugar', ['needs 96 months of contract history; 95 available'])
    expect(readForecastContext('sugar', AS_OF).unavailable).toBe('needs 96 months of contract history; 95 available')
    expect(readForecastContext('malt', AS_OF).unavailable).toBe(NO_FAN_REASON)
    expect(readForecastContext('molasses', AS_OF).unavailable).toBe('Molasses has no free price series: no fan')
    seedBacktest()
    expect(readForecastContext('corn', AS_OF).unavailable).toBe('no live forecast of corn on or before 2026-11-12 — run npm run proc:forecast -- line=corn')
  })

  it('readForecastContext is point in time: a vintage stored after the as-of (its origin before it) and a backtest finished after it are never read', () => {
    // The demo shape: backtest #2 finished 2026-11-11T16:51:44Z, the 2026-10-31 vintages stored 2026-11-11T16:57:17Z.
    const early = seedBacktest('corn', null, { startedAt: '2026-10-01T09:00:00Z', finishedAt: '2026-10-01T09:05:00Z' })
    const late = seedBacktest('corn', ['needs 96 months of contract history; 95 available'], { startedAt: '2026-11-11T16:50:00Z', finishedAt: '2026-11-11T16:51:44Z' })
    seedLive('2026-09-30', '2026-10-03T08:00:00Z')
    seedLive(ORIGIN, '2026-11-11T16:57:17Z')
    // Pinned on 2026-11-05: the backtest of 1 October (its gates: ets passes at h3) and the 2026-09-30 vintages — the 2026-10-31 origin is before the as-of but was stored after it.
    const pinned = readForecastContext('corn', '2026-11-05')
    expect(pinned).toMatchObject({ backtestRunId: early, liveOrigin: '2026-09-30', unavailable: null })
    expect(pinned.live.every((r) => r.origin === '2026-09-30')).toBe(true)
    // Dec-2026 is h3 from the 2026-09-30 origin: ets promoted there in the early backtest, its tilt served from the early vintage.
    expect(forecastSignal(pinned, '2026-12')).toMatchObject({ h: 3, allowed: true, method: 'ets', gateStatus: 'passed' })
    // Today both later rows exist: the no-origin run supersedes the scored one (lineForecastState's rule) and says why.
    expect(readForecastContext('corn', AS_OF)).toMatchObject({ backtestRunId: late, unavailable: 'needs 96 months of contract history; 95 available' })
    // Before any backtest had finished: said, never read ahead.
    expect(readForecastContext('corn', '2026-09-15').unavailable).toBe(`no forecast backtest of corn had finished by 2026-09-15: the latest (#${late}) finished 2026-11-11T16:51:44Z, after the as-of (look-ahead)`)
    // A backtest finished on the as-of day itself is read (the cut is the end of that day).
    expect(readForecastContext('corn', '2026-11-11')).toMatchObject({ backtestRunId: late })
  })

  it('readForecastContext: the vintage cut alone — an origin on or before the as-of stored after it leaves no live origin', () => {
    seedBacktest()
    seedLive(ORIGIN, '2026-11-13T08:00:00Z')
    expect(readForecastContext('corn', AS_OF)).toMatchObject({ liveOrigin: null, unavailable: 'no live forecast of corn on or before 2026-11-12 — run npm run proc:forecast -- line=corn' })
    expect(readForecastContext('corn', '2026-11-13')).toMatchObject({ liveOrigin: ORIGIN, unavailable: null })
  })

  it('readValueSignal: the covering contract’s latest settle ranked among the 48 months of priceTargetSeries, CPI-deflated, the policy’s thresholds', () => {
    seedZcHistory()
    seedCpi()
    const v = readValueSignal('corn', AS_OF)
    // 400 … 447 ¢/bu over 2022-11 … 2026-10; 411.5 is above 12 of them: the 25th percentile, a buy under the 30th.
    expect(v).toMatchObject({ pct: 0.25, score: 1, stance: 'buy', gated: false, window: { from: '2022-11', to: '2026-10', months: 48 }, cpiThrough: '2026-09-01', thresholds: { buyPct: 0.3, restrictPct: 0.8 } })
    expect(v.current).toMatchObject({ date: '2026-11-11', label: 'ZCZ26 settle' })
    expect(v.current!.price).toBeCloseTo(411.5 * ZC_TF, 12)
    expect(v.chip).toMatchObject({ kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', stance: 'supports', modeled: false, asOf: '2026-11-11' })
    // A stale store: on 2026-11-10 the latest ZCZ26 settle is its 2026-10-07 close, 34 days old — gated before the window count, the job named.
    const stale = readValueSignal('corn', '2026-11-10')
    expect(stale).toMatchObject({ gated: true, score: null, pct: null, stance: null, window: null })
    expect(stale.gateReason).toBe('the latest ZCZ26 settle is dated 2026-10-07, 34 days before the as-of (2026-11-10): a stale store (over 10 days) — refresh contract_bars: marketdata.databento.incremental (Data Center → Jobs), or npm run data:copy-from on a demo database')
    // Point in time: with a 2026-11-06 settle stored, 2026-11-10 reads it (never the 2026-11-11 one): 405 ranks above 6 of 400 … 447.
    upsertContractBars([bar('ZCZ26', '2026-11-06', 405)])
    const early = readValueSignal('corn', '2026-11-10')
    expect(early).toMatchObject({ pct: 6 / 48, score: 1, stance: 'buy', gated: false, window: { from: '2022-11', to: '2026-10' }, current: { date: '2026-11-06' } })
    expect(early.current!.price).toBeCloseTo(405 * ZC_TF, 12)
    // ZCN26's last settle (7 July) is 7 days before its last trade (14 July): fresh; the 48-month count then gates.
    expect(readValueSignal('corn', '2026-07-31').gateReason).toBe('needs 48 complete months before 2026-07 (2022-07 → 2026-06); 47 available, missing 2022-07')
  })

  it('readValueSignal: an expiring contract’s last settle stays current to month end (judged against its last trade); a stale root is named when the covering contract has no settle', () => {
    // History through 2026-11, then ZCZ26 trading 1–14 December (its last trade): on 28 December its 14 December settle is the current price.
    seedRootHistory('ZC', 400, 1, '2026-11')
    seedCpi()
    upsertContractBars(['01', '02', '03', '04', '07', '08', '09', '10', '11', '14'].map((d) => bar('ZCZ26', `2026-12-${d}`, 420)))
    const dec = readValueSignal('corn', '2026-12-28')
    expect(dec).toMatchObject({ gated: false, pct: 20 / 48, score: 0, window: { from: '2022-12', to: '2026-11' }, current: { date: '2026-12-14', label: 'ZCZ26 settle' } })
    useTestDb()
    // Milling wheat: the store stopped on 2026-07-15 (ZWU26) and ZWZ26 has no settle at all — the reason names both.
    seedCpi()
    upsertContractBars([bar('ZWU26', '2026-07-14', 520), bar('ZWU26', '2026-07-15', 521)])
    expect(readValueSignal('milling_wheat', AS_OF).gateReason).toBe(
      'no ZWZ26 settle on or before 2026-11-12 in contract_bars (the contract covering 2026-11); the latest ZW bar in contract_bars (ZWU26) is dated 2026-07-15, 120 days before the as-of (2026-11-12): a stale store (over 10 days) — refresh contract_bars: marketdata.databento.incremental (Data Center → Jobs), or npm run data:copy-from on a demo database',
    )
  })

  it('readValueSignal: feed wheat and sugar priced on their proxies’ covering contracts (ZW, ICE No. 11), modeled and named', () => {
    seedCpi()
    seedRootHistory('ZW', 500, 1)
    upsertContractBars([bar('ZWZ26', '2026-11-11', 511.5)])
    const fw = readValueSignal('feed_wheat', AS_OF)
    const fwNote = lineReference('feed_wheat').note!
    expect(fw).toMatchObject({ pct: 0.25, score: 1, stance: 'buy', gated: false, current: { date: '2026-11-11', label: 'ZWZ26 settle' } })
    expect(fw.chip).toMatchObject({ label: 'ZW 4-year inflation-adjusted percentile (proxy)', modeled: true, stance: 'supports' })
    expect(fw.chip.source).toContain(fwNote)
    // Milling wheat reads the same contracts as its own future: not modeled, no proxy note.
    expect(readValueSignal('milling_wheat', AS_OF)).toMatchObject({ pct: 0.25, chip: { label: 'ZW 4-year inflation-adjusted percentile', modeled: false } })
    // Sugar: ¢/lb 15.0 + 0.1 a month; SBH27 covers November; 16.15 ranks above 12 of the 48 months.
    seedRootHistory('SB', 15, 0.1)
    upsertContractBars([bar('SBH27', '2026-11-11', 16.15)])
    const sugar = readValueSignal('sugar', AS_OF)
    expect(sugar).toMatchObject({ pct: 0.25, score: 1, gated: false, current: { date: '2026-11-11', label: 'SBH27 settle' }, window: { from: '2022-11', to: '2026-10' } })
    expect(sugar.chip).toMatchObject({ label: 'SB 4-year inflation-adjusted percentile (proxy)', modeled: true })
    expect(sugar.chip.source).toContain(lineReference('sugar').note!)
  })

  it('readValueSignal: feed wheat and sugar are modeled proxies; molasses and ethanol have none; malt is the PBARLUSDM proxy chip, not scored', () => {
    seedCpi()
    expect(readValueSignal('ethanol', AS_OF)).toMatchObject({ gated: true, score: null, gateReason: 'Ethanol has no free price series: no value signal' })
    expect(readValueSignal('molasses', AS_OF).gateReason).toBe('Molasses has no free price series: no value signal')
    expect(readValueSignal('feed_wheat', AS_OF).chip).toMatchObject({ label: 'ZW 4-year inflation-adjusted percentile (proxy)', modeled: true })
    upsertMacro(monthRange('2022-01', 57).map((m, i) => ({ seriesId: 'PBARLUSDM', date: `${m}-01`, value: 100 + i, source: 'fred' })))
    const malt = readValueSignal('malt', AS_OF)
    // The latest PBARLUSDM usable on 2026-11-12 (stamp + 50 days) is 2026-09 (the 57th month: 156); the 48 months before it run 2022-09 … 2026-08.
    expect(malt).toMatchObject({ gated: true, score: null, proxyOnly: true, pct: 1, stance: null, window: { from: '2022-09', to: '2026-08' } })
    expect(malt.current).toMatchObject({ date: '2026-09-01', price: 156 })
    expect(malt.chip.stance).toBe('neutral')
    expect(malt.gateReason).toMatch(/^PBARLUSDM is a proxy \(/)
  })

  it('readCotSignal: cot_positions of the asset’s market; barley has none', () => {
    upsertCotReports(cotReports(SHORT_EDGE))
    expect(readCotSignal('corn', AS_OF)).toMatchObject({ market: 'CORN', pct3y: 0.2, score: 1, stance: 'crowded_short', reportDate: '2026-11-03' })
    expect(readCotSignal('malt', AS_OF)).toMatchObject({ gated: true, market: null, gateReason: 'Barley has no COT market (shared/universe.ts)' })
    expect(readCotSignal('ethanol', AS_OF).gateReason).toBe('Ethanol has no free price series: positioning does not apply')
    expect(readCotSignal('soymeal', AS_OF).gateReason).toBe('no SOYMEAL COT report published on or before 2026-11-12')
  })

  it('readCarrySignal: the covering pair on its common session, the BSP rate, the policy carry and the quant read dated on or before the as-of', () => {
    upsertContractBars([bar('ZCZ26', '2026-11-10', 448.25), bar('ZCH27', '2026-11-10', 461.25), bar('ZCZ26', '2026-11-11', 450)])
    seedFx()
    seedQuant('ZC.out', { asOf: '2026-11-11', carry: { regime: 'contango', slope: 13, slopePctile: 0.6, slopeMomZ: -0.08, trending: false, alignment: null, detail: null } }, null)
    const c = readCarrySignal('corn', AS_OF)
    expect(c).toMatchObject({ verdict: 'buy_deferred_paper', score: -1, months: 3, near: { symbol: 'ZCZ26', month: '2026-12' }, far: { symbol: 'ZCH27', month: '2027-03' }, notes: [] })
    expect(c.read!.asOf).toBe('2026-11-10')
    expect(c.spreadUsdT).toBeCloseTo(13 * ZC_TF, 9)
    expect(c.chip.source).toMatch(/quant curve read 2026-11-11$/)
    // Pinned before the quant run: its read is not used (and said), flat is judged on the pair.
    const early = readCarrySignal('corn', '2026-11-10')
    expect(early.notes).toContain('the quant curve read of ZC.out is dated 2026-11-11, after the as-of: not used')
    expect(readCarrySignal('malt', AS_OF).gateReason).toBe('Malt has no listed future: no curve')
    expect(readCarrySignal('soymeal', AS_OF).gateReason).toBe('no session on or before 2026-11-12 on which both ZMZ26 and ZMF27 closed (contract_bars)')
  })

  it('readCarrySignal: feed wheat and sugar name their proxies (scored and gated); milling wheat, on the same ZW pair, does not', () => {
    upsertContractBars([bar('ZWZ26', '2026-11-11', 530), bar('ZWH27', '2026-11-11', 545)])
    seedFx()
    const fwNote = lineReference('feed_wheat').note!
    const fw = readCarrySignal('feed_wheat', AS_OF)
    expect(fw).toMatchObject({ gated: false, near: { symbol: 'ZWZ26' }, far: { symbol: 'ZWH27' } })
    expect(fw.chip.value.endsWith(` — ${fwNote}`)).toBe(true)
    expect(fw.chip.source).toContain(fwNote)
    const mw = readCarrySignal('milling_wheat', AS_OF)
    expect(mw).toMatchObject({ gated: false, verdict: fw.verdict, spreadUsdT: fw.spreadUsdT })
    expect(mw.chip.value).not.toContain(fwNote)
    // Sugar without SB bars: gated, its source still names ICE No. 11 as a world reference.
    const sugar = readCarrySignal('sugar', AS_OF)
    expect(sugar).toMatchObject({ gated: true, score: null })
    expect(sugar.chip.source).toContain(lineReference('sugar').note!)
  })

  it('readSeasonalSignal: the ZC.out windows mapped and scored at the as-of, the SeasonalBlock; failed gates; missing names the job; malt untested', () => {
    expect(readSeasonalSignal('corn', AS_OF)).toMatchObject({ gated: true, score: null, block: null, gateReason: `no quant seasonality for ZC.out — ${SEASONAL_FIX}` })
    seedQuant('ZC.out', { asOf: '2026-11-11' }, zcSeasonality(FAILED_OOS))
    const failed = readSeasonalSignal('corn', AS_OF)
    expect(failed).toMatchObject({ gated: true, score: null })
    expect(failed.windows.map((w) => [w.entryMonth, w.exitMonth, w.oos])).toEqual([
      ['2026-11', '2026-12', 'failed'],
      ['2027-06', '2027-06', 'failed'],
    ])
    expect(failed.block).toMatchObject({ unit: '% from the first session of each year (ZC.out)', current: { year: 2026 }, provenance: { asOf: '2026-11-11' } })
    expect(failed.block!.windows).toEqual(failed.windows)
    useTestDb()
    seedQuant('ZC.out', { asOf: '2026-11-11' }, zcSeasonality(PASSED))
    expect(readSeasonalSignal('corn', AS_OF)).toMatchObject({ gated: false, score: 1, chip: { label: 'Buy before 22 Nov → 7 Dec' } })
    expect(readSeasonalSignal('malt', AS_OF)).toMatchObject({ gated: true, score: null, gateReason: CASH_SEASONAL_REASON, oos: { status: 'untested' }, block: null })
    expect(CASH_SEASONAL_REASON).toBe('monthly cash series: no walk-forward in Stage 9')
    expect(readSeasonalSignal('ethanol', AS_OF).gateReason).toBe('Ethanol has no free price series: no seasonal signal')
  })

  it('readSeasonalSignal is point in time: a stored seasonality dated after a pinned as-of is gated (untested), no window listed, no block', () => {
    seedQuant('ZC.out', { asOf: '2026-11-11' }, zcSeasonality(PASSED))
    const pinned = readSeasonalSignal('corn', '2026-11-05')
    expect(pinned).toMatchObject({ gated: true, score: null, windows: [], counting: [], block: null, oos: { status: 'untested' } })
    expect(pinned.gateReason).toBe('the quant seasonality of ZC.out is dated 2026-11-11, after the as-of 2026-11-05: its windows and status are look-ahead — not used')
    expect(pinned.chip.stance).toBe('absent')
    // The as-of day of the quant run itself is not look-ahead.
    expect(readSeasonalSignal('corn', '2026-11-11')).toMatchObject({ gated: false, score: 1 })
  })

  it('readCoverageGaps: the first 12 ladder cells from the as-of month as frozen rows and gaps', () => {
    const req = (month: string): RequirementLine => ({ id: `R-${month}`, entityId: 'bmeg', commodity: 'corn', month, scenario: 'base', source: 'plan', p10: 90_000, p50: 100_000, p90: 110_000, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' })
    upsertRequirements(monthRange('2026-11', 12).map(req))
    const r = readCoverageGaps('corn', AS_OF)
    expect(r.cells).toHaveLength(STRATEGY_MONTHS)
    expect(r.rows.map((x) => x.month)).toEqual(monthRange('2026-11', 12))
    // M0: band 90/100/105, P10 cap 90 → effective max 90, reachable target 90 %; nothing covered.
    expect(r.gaps[0]).toMatchObject({ lead: 0, current: 0, target: 0.9, max: 0.9, min: 0.9, belowMin: true, gapToTargetT: 90_000, modeled: false })
    expect(r.rows[0]).toMatchObject({ gapToTargetT: 90_000, gapToBandTargetT: 100_000, status: 'below_min' })
  })

  it('readSubstitution: the as-of point prices corn (US) and feed wheat (AU) from the strip; month-ends without settles stay null; LP not run', () => {
    upsertContractBars([bar('ZCZ26', '2026-11-11', 448.25), bar('ZWZ26', '2026-11-11', 594.5)])
    seedFx()
    const s = readSubstitution(AS_OF, { pool: null })
    expect(s.history.map((p) => p.date)).toEqual([...monthRange('2025-11', 12).map(monthEnd), AS_OF])
    expect(s.history.slice(0, 12).every((p) => p.ratio == null)).toBe(true)
    const cur = s.history[12]
    expect(cur.deliveryMonth).toBe('2026-12')
    expect(cur.cornPhpT).toBeGreaterThan(0)
    expect(cur.wheatPhpT).toBeGreaterThan(0)
    expect(cur.ratio).toBeCloseTo(cur.wheatPhpT! / cur.cornPhpT!, 12)
    expect(s.view).toMatchObject({ lpStatus: 'not_run', shadowPrices: null, pool: null, current: { ratio: cur.ratio, asOf: AS_OF } })
    expect(s.view!.dates).toHaveLength(13)
    expect(s.forward.map((p) => p.deliveryMonth)).toEqual(monthRange('2026-11', 12))
    expect(s.notes.some((n) => n.startsWith('12 of 13 history dates not priced: 2025-11-30'))).toBe(true)
    // The as-of point prices: no "not judged" note.
    expect(s.notes.some((n) => n.startsWith('current verdict not judged'))).toBe(false)
  })

  it('readSubstitution reads the pool through coverageFor when none is passed; nothing priced → no view (never an invented verdict), said in the notes', () => {
    upsertContractBars([bar('ZCZ26', '2026-11-11', 448.25), bar('ZWZ26', '2026-11-11', 594.5)])
    seedFx()
    const s = readSubstitution(AS_OF)
    expect(s.view).not.toBeNull()
    expect(s.view!.pool).toEqual(coverageFor({ commodity: 'corn', asOf: AS_OF }).pool)
    expect(s.view!.current.ratio).toBeCloseTo(s.history[12].ratio!, 12)
    useTestDb()
    const empty = readSubstitution(AS_OF)
    expect(empty.view).toBeNull()
    expect(empty.history.every((p) => p.ratio == null && p.verdict == null)).toBe(true)
    expect(empty.notes).toContain('no substitution view: not one history date prices')
    expect(empty.notes.some((n) => n.startsWith(`current verdict not judged: no landed price pair on ${AS_OF} for 2026-12 (`))).toBe(true)
  })

  it('an empty database (the e2e shape): no reader throws on any line, every weighted signal is gated with a reason, 12 coverage gaps without a requirement', () => {
    const weighted = (line: (typeof PROC_COMMODITY_IDS)[number]) => {
      const ctx = readForecastContext(line, AS_OF)
      return [readValueSignal(line, AS_OF), readSeasonalSignal(line, AS_OF), readCarrySignal(line, AS_OF), readCotSignal(line, AS_OF), forecastSignal(ctx, '2027-03')]
    }
    for (const line of PROC_COMMODITY_IDS) {
      for (const s of weighted(line)) {
        expect(s, `${line} ${s.key}`).toMatchObject({ gated: true, score: null })
        expect(s.gateReason, `${line} ${s.key}`).toEqual(expect.any(String))
        expect(s.gateReason!.length, `${line} ${s.key}`).toBeGreaterThan(0)
        expect(s.chip.stance, `${line} ${s.key}`).toBe('absent')
      }
      const cov = readCoverageGaps(line, AS_OF)
      expect(cov.gaps, line).toHaveLength(STRATEGY_MONTHS)
      expect(cov.gaps.every((g) => g.current == null && g.pct == null && g.gapToTargetT == null), line).toBe(true)
      expect(cov.gaps.every((g) => coverageChip(g, { asOf: AS_OF, policyVersion: cov.policyVersion }).lean == null), line).toBe(true)
    }
    expect(readSubstitution(AS_OF).view).toBeNull()
  })
})
