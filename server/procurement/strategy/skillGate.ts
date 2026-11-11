// Strategy engine (Stage 9, S9-2, decisions 1 and 2 of data/scratch/stage9/facts.md): the forecast SKILL
// GATE of a recommendation, and the vocabulary every signal core of this folder shares. Decisions a
// reader must know:
// - Shared vocabulary. Every weighted signal (SIGNAL_WEIGHTS: value, seasonal, forecast, carry, cot)
//   answers a SignalComponent: a score in [−1, 1] (null when gated or absent), `gated` with its reason,
//   and the frozen EvidenceChip. A chip's stance is relative to BUYING NOW (a positive score supports
//   buying, a negative one contradicts it, 0 is neutral, null is absent); a recommendation that waits or
//   restricts re-reads it with stanceFor(score, −1). lineReference() says once what a line's market
//   signals read: its own future (corn ZC, milling wheat ZW, soybean meal ZM), a proxy future (feed
//   wheat on ZW; the SRA-regulated sugar on ICE No. 11, a world reference), a monthly cash series (malt:
//   PBARLUSDM, US feed barley) or nothing (molasses, ethanol: no free price series). The price basis is
//   checked BEFORE rootOf(): rootOf('ethanol') and rootOf('molasses') answer SB.
// - The horizon cell (decision 1). A recommendation for delivery month M reads gateByHorizon of its run
//   line's latest succeeded backtest at h = monthsAhead(month of the live origin, M): h counts from the
//   live forecast's ORIGIN, the forecast's own definition (Mar-2027 from the 2026-10-31 origin is h5).
// - Point in time: only what existed by the END of the as-of day is read (stored instants are normalised
//   'YYYY-MM-DDTHH:MM:SSZ', compared with `<as-of>T23:59:59Z`). The backtest is the latest succeeded one
//   FINISHED by then (lineForecastState's rule — a no-origin run supersedes an older scored one — applied
//   at the cut; none finished by then is said); the live origin is the latest origin ≤ the as-of among the
//   vintages CREATED by then (an origin on or before a pinned as-of whose vintage was stored after it is
//   look-ahead too). At as-of = today both are the latest. A
//   tilt is allowed only where the cell's promoted method is not 'futures' (the lowest-rRMSE PASSED
//   method — it can differ from the cell's status, which is the lowest-rRMSE method's: repo.ts header);
//   the gate status reported is then 'passed'. Otherwise the gate status is the cell's ('failed' or
//   'untested'). Reasons, in this order: no listed future (malt: 'no listed future — no fan'; molasses,
//   ethanol: no free price series), no backtest, none finished by the as-of, a backtest without scores
//   (its run's own no-origin warning, e.g. 'needs 96 months of contract history; 95 available'), no live
//   origin, h outside 1..12, an untested cell, then 'futures wins at h<N>'. This file reports the GATE status; the
//   recommendation's `validation` is U4's (decision 2).
// - The tilt (BD:399), only where allowed: (P50 of the promoted method − the futures point) / σ, clamped
//   to [−1, 1], σ = the promoted method's 10–90 % width / (2 × 1.2816), all from the live vintage at
//   (origin, h); its P50 is the 0.5 quantile (the point when it has none) and the futures point is the
//   futures method's point (the strip at the origin). A positive tilt (the model sees the month above
//   the strip) supports buying now. A promoted method whose live vintage lacks those numbers gives no
//   tilt: 'untested' with the reason (the fan is never sized off anything else, decision 4).
// - Wording (decision 2). A month without a tilt: the calendar's gateReason from the cell's best
//   candidate ('futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins'), the chip's label 'No
//   forecast tilt: futures wins at h5' (else 'No forecast tilt: <reason>'; EvidenceChip has no reason
//   field), its value 'Futures-implied (model not promoted)' — 'No fan (…)' for a line without a listed
//   future — stance 'absent', modeled false.
// PURE: lineReference, stanceFor, the number words, forecastGateReason, forecastSignal. The reader
// readForecastContext does the I/O (one read per line; the twelve months then cost nothing).
import { HEDGE_ROOT_SPECS, MIN_SCORED_ORIGINS, PROC_COMMODITIES, isCalendarDate, monthOf, monthsAhead, type ForecastMethodId, type HedgeRoot, type ProcCommodityId } from '../../../shared/procurement.js'
import { HORIZONS, RELIABILITY_HORIZON, horizonBucketOf, noOriginWarning, priceRunLine, type HorizonBucket, type LiveForecast, type ValidationStatus } from '../../../shared/procurement/forecast.js'
import type { EvidenceChip, EvidenceStance, SignalKey } from '../../../shared/procurement/strategy.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { gateByBucket, gateByHorizon, listRuns, readLive, readScores, type BucketGate, type ForecastRunRecord, type GateCandidate, type HorizonGate } from '../forecast/repo.js'
import { FORECAST_TARGET, lineForecastState } from '../forecast/service.js'
import { rootOf } from '../prices.js'

// ---------------------------------------------------------------------------
// The vocabulary every signal core shares
// ---------------------------------------------------------------------------

/** One weighted signal of the window score, for one line and as-of (the forecast: one delivery month). */
export interface SignalComponent {
  key: SignalKey
  /** In [−1, 1]: +1 argues for buying now, −1 against; null when gated or absent (then out of Σ w). */
  score: number | null
  gated: boolean
  /** Why the component is gated; null when it is not. */
  gateReason: string | null
  /** The frozen evidence chip; its stance is relative to buying now (see stanceFor). */
  chip: EvidenceChip
}

/** What a line's market signals read (header). */
export type LineReference =
  | { kind: 'own'; root: HedgeRoot; series: null; note: null }
  | { kind: 'proxy'; root: HedgeRoot; series: null; note: string }
  | { kind: 'cash'; root: null; series: string; note: string }
  | { kind: 'none'; root: null; series: null; note: string }

/**
 * The reference of a line's market signals (header): 'none' for a line without a free price series
 * (price basis 'none' or a sub-line: ethanol, molasses), 'cash' for a line without a listed future (malt:
 * its asset's monthly series, PBARLUSDM), 'own' for a futures line whose price run is its own (corn,
 * milling wheat, soybean meal), 'proxy' otherwise (feed wheat on ZW, sugar on ICE No. 11). PURE.
 */
export function lineReference(line: ProcCommodityId): LineReference {
  const spec = PROC_COMMODITIES[line]
  if (spec.priceBasis === 'none' || spec.subLineOf != null) return { kind: 'none', root: null, series: null, note: `${spec.short} has no free price series` }
  const root = rootOf(line)
  if (root == null) return { kind: 'cash', root: null, series: UNIVERSE[spec.asset].spot, note: spec.hedgeNote ?? `${spec.short} has no listed future: monthly cash series ${UNIVERSE[spec.asset].spot}` }
  if (spec.priceBasis === 'futures' && priceRunLine(line) === line) return { kind: 'own', root, series: null, note: null }
  return { kind: 'proxy', root, series: null, note: spec.hedgeNote ?? `${HEDGE_ROOT_SPECS[root].label} is a proxy for ${spec.label}` }
}

/**
 * The stance of a chip whose lean is `lean` for a recommendation going in `direction` (+1 buy now / layer,
 * −1 wait / restrict): absent without a lean, neutral at 0, supports when the signs agree, else
 * contradicts. Every chip of this folder is built with direction +1. PURE.
 */
export function stanceFor(lean: number | null, direction: 1 | -1 = 1): EvidenceStance {
  if (lean == null || !Number.isFinite(lean)) return 'absent'
  if (lean === 0) return 'neutral'
  return Math.sign(lean) === direction ? 'supports' : 'contradicts'
}

/** Clamp to [lo, hi]. PURE. */
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))

/** A number with `dp` decimals, thousands grouped, typographic minus ('−1,234.50'). PURE. */
export function fmtNum(x: number, dp = 2): string {
  const [int, frac] = Math.abs(x).toFixed(dp).split('.')
  const negative = x < 0 && Number(Math.abs(x).toFixed(dp)) !== 0
  return `${negative ? '−' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac ? `.${frac}` : ''}`
}

/** A signed number with `dp` decimals ('+3.10', '−6.20', '0.00'). PURE. */
export function fmtSigned(x: number, dp = 2): string {
  const s = fmtNum(x, dp)
  return x > 0 && Number(x.toFixed(dp)) !== 0 ? `+${s}` : s
}

/** An integer as an English ordinal ('1st', '22nd', '13th'). PURE. */
export function ordinal(n: number): string {
  const k = Math.round(n)
  const tens = Math.abs(k) % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][Math.abs(k) % 10] ?? 'th')
  return `${k}${suffix}`
}

/** A p-value in words: two significant digits, '< 0.001' below it ('0.016', '0.53'). PURE. */
export function pValueText(p: number): string {
  if (!Number.isFinite(p)) return '—'
  if (p < 0.001) return '< 0.001'
  return String(Number(p.toPrecision(2)))
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM' (or a date of it) as 'Mar-27'. PURE. */
export function monthLabel(month: string): string {
  return `${MONTH_ABBR[Number(month.slice(5, 7)) - 1]}-${month.slice(2, 4)}`
}

/** Throws unless `x` is a calendar date 'YYYY-MM-DD' (a core's as-of is a date: a caller bug is never a data state). */
export function assertAsOf(x: string, what: string): string {
  if (typeof x !== 'string' || !isCalendarDate(x)) throw new Error(`${what}: expected a calendar date YYYY-MM-DD, got ${JSON.stringify(x)}`)
  return x
}

/** The last instant of an as-of day as the stores write instants ('YYYY-MM-DDTHH:MM:SSZ'): what existed by the as-of is stamped at or before it. PURE. */
export const endOfAsOf = (asOf: string): string => `${asOf}T23:59:59Z`

// ---------------------------------------------------------------------------
// The forecast skill gate (decisions 1 and 2)
// ---------------------------------------------------------------------------

/** The standard normal 0.9 quantile: a 10–90 % band is 2 × Z90 σ wide. */
export const Z90 = 1.2815515655446004
/** The chip value of a futures line's month without a tilt (decision 2). */
export const FORECAST_NO_TILT_VALUE = 'Futures-implied (model not promoted)'
/** The reason of a line without a listed future (decision 2: malt). */
export const NO_FAN_REASON = 'no listed future — no fan'

/** Everything a line's twelve forecast cells read, from one I/O pass (readForecastContext). */
export interface ForecastContext {
  line: ProcCommodityId
  /** priceRunLine(line): the run the line reads (feed wheat → milling wheat). */
  runLine: ProcCommodityId
  asOf: string
  reference: LineReference
  /** Why no cell can be read for the line (header order); null when the gates and a live origin are read. */
  unavailable: string | null
  /** The latest succeeded backtest finished by the end of the as-of day; null without one. */
  backtestRunId: number | null
  /** gateByHorizon of the backtest (window 'expanding'); [] without a scored backtest. */
  gates: HorizonGate[]
  /** gateByBucket of the backtest (the secondary chip of decision 1); [] without a scored backtest. */
  buckets: BucketGate[]
  /** The latest live origin on or before the as-of among the vintages stored by the end of the as-of day; null when none. */
  liveOrigin: string | null
  /** The runs that stored the vintages of that origin. */
  liveRunIds: number[]
  /** Every live vintage of that origin (every method and horizon). */
  live: LiveForecast[]
}

/** The forecast component of one delivery month. */
export interface ForecastSignal extends SignalComponent {
  key: 'forecast'
  deliveryMonth: string
  /** monthsAhead(month of the live origin, deliveryMonth) (decision 1); null without a live origin. */
  h: number | null
  /** The cell promotes a model and its live vintage carries the numbers: the tilt is served. */
  allowed: boolean
  /** 'passed' where allowed; else the cell's status, or 'untested' with the reason. */
  gateStatus: ValidationStatus
  gate: HorizonGate | null
  /** The pooled bucket gate of h (a secondary chip only, decision 1). */
  bucket: { bucket: HorizonBucket; status: ValidationStatus } | null
  /** The promoted method (allowed only). */
  method: ForecastMethodId | null
  p50UsdT: number | null
  futuresUsdT: number | null
  sigmaUsdT: number | null
  /** The tilt in [−1, 1] (allowed only); equals `score`. */
  tilt: number | null
}

const candidateText = (c: GateCandidate): string => `${c.method} rRMSE ${c.rrmse.toFixed(2)}, DM p ${c.dmP == null ? 'not computed' : pValueText(c.dmP)}, ${c.n} origins`

/**
 * The gate of a horizon cell in words (decision 2): 'futures wins at h5: theta rRMSE 1.14, DM p 0.016,
 * 97 origins' when the cell failed; 'untested at h5: …' when it is untested; '<method> promoted at h5:
 * …' when a model is promoted. PURE.
 */
export function forecastGateReason(g: HorizonGate): string {
  if (g.promoted !== 'futures') {
    const p = g.candidates.find((c) => c.method === g.promoted)
    return `${g.promoted} promoted at h${g.horizon}${p ? `: ${candidateText(p)}` : ''}`
  }
  if (g.status === 'failed' && g.best) return `futures wins at h${g.horizon}: ${candidateText(g.best)}`
  if (g.best) return `untested at h${g.horizon}: ${candidateText(g.best)} (the gate needs ${MIN_SCORED_ORIGINS} scored origins and a DM/HLN p)`
  return `untested at h${g.horizon}: no method scored against the futures benchmark`
}

const p50Of = (r: LiveForecast | undefined): number | null => {
  if (!r) return null
  const q = r.quantiles['0.5']
  return typeof q === 'number' && Number.isFinite(q) ? q : r.point != null && Number.isFinite(r.point) ? r.point : null
}
const quantileOf = (r: LiveForecast | undefined, key: '0.1' | '0.9'): number | null => {
  const q = r?.quantiles[key]
  return typeof q === 'number' && Number.isFinite(q) ? q : null
}

/**
 * The forecast component of one delivery month from the line's context (header): the tilt where the
 * horizon cell promotes a model, else gated with the cell's reason. PURE.
 */
export function forecastSignal(ctx: ForecastContext, deliveryMonth: string): ForecastSignal {
  const futuresLine = ctx.reference.kind === 'own' || ctx.reference.kind === 'proxy'
  const origin = ctx.liveOrigin
  const source = ctx.backtestRunId == null ? `proc_forecast_runs (${ctx.runLine} price_usd)` : `proc_forecast_scores backtest #${ctx.backtestRunId} (expanding)${origin ? ` · proc_forecast_live origin ${origin}` : ''}`
  const base: ForecastSignal = {
    key: 'forecast',
    deliveryMonth,
    h: null,
    allowed: false,
    gateStatus: 'untested',
    gate: null,
    bucket: null,
    method: null,
    p50UsdT: null,
    futuresUsdT: null,
    sigmaUsdT: null,
    tilt: null,
    score: null,
    gated: true,
    gateReason: null,
    chip: { kind: 'forecast', label: '', value: '', asOf: origin, stance: 'absent', modeled: false, source },
  }
  const noTilt = (over: Partial<ForecastSignal>, headline: string, reason: string): ForecastSignal => ({
    ...base,
    ...over,
    gated: true,
    score: null,
    tilt: null,
    allowed: false,
    gateReason: reason,
    chip: {
      ...base.chip,
      label: `No forecast tilt: ${headline}`,
      value: futuresLine ? FORECAST_NO_TILT_VALUE : `No fan (${ctx.reference.kind === 'cash' ? 'no listed future' : 'no free price series'})`,
    },
  })
  if (ctx.unavailable != null || origin == null) {
    const why = ctx.unavailable ?? `no live forecast of ${ctx.runLine} on or before ${ctx.asOf} — run npm run proc:forecast -- line=${ctx.runLine}`
    return noTilt({}, why, why)
  }
  const h = monthsAhead(monthOf(origin), deliveryMonth)
  if (h < 1 || h > HORIZONS) {
    const why = h < 1 ? `${deliveryMonth} is not after the live origin month ${monthOf(origin)}` : `${deliveryMonth} is h${h} from the live origin ${origin}: beyond the ${HORIZONS} forecast horizons`
    return noTilt({ h }, why, why)
  }
  const gate = ctx.gates.find((g) => g.horizon === h) ?? null
  const bucketId = horizonBucketOf(h)
  const bucketGate = bucketId == null ? null : (ctx.buckets.find((b) => b.bucket === bucketId) ?? null)
  const bucket = bucketGate ? { bucket: bucketGate.bucket, status: bucketGate.status } : null
  if (gate == null) {
    const why = `no gate row at h${h} in backtest #${ctx.backtestRunId}`
    return noTilt({ h, bucket }, why, why)
  }
  if (gate.promoted === 'futures') {
    const reason = forecastGateReason(gate)
    return noTilt({ h, gate, bucket, gateStatus: gate.status }, gate.status === 'failed' ? `futures wins at h${h}` : `untested at h${h}`, reason)
  }
  // The cell promotes a model: the tilt from its live vintage at (origin, h) — or untested when it lacks the numbers.
  const rows = ctx.live.filter((r) => r.horizon === h)
  const model = rows.find((r) => r.method === gate.promoted)
  const futures = rows.find((r) => r.method === 'futures')
  const p50 = p50Of(model)
  const q10 = quantileOf(model, '0.1')
  const q90 = quantileOf(model, '0.9')
  const fut = futures?.point != null && Number.isFinite(futures.point) ? futures.point : null
  const sigma = q10 != null && q90 != null ? (q90 - q10) / (2 * Z90) : null
  const missing = [...(p50 == null ? ['its P50'] : []), ...(sigma == null || !(sigma > 0) ? ['a 10–90 % band'] : []), ...(fut == null ? ['the futures point'] : [])]
  if (missing.length > 0) {
    const why = `${gate.promoted} is promoted at h${h} but the live vintage of ${origin} lacks ${missing.join(', ')}: no tilt`
    return noTilt({ h, gate, bucket, method: gate.promoted, p50UsdT: p50, futuresUsdT: fut, sigmaUsdT: sigma }, why, why)
  }
  const tilt = clamp((p50! - fut!) / sigma!, -1, 1)
  const promoted = gate.candidates.find((c) => c.method === gate.promoted)
  return {
    ...base,
    h,
    allowed: true,
    gateStatus: 'passed',
    gate,
    bucket,
    method: gate.promoted,
    p50UsdT: p50,
    futuresUsdT: fut,
    sigmaUsdT: sigma,
    tilt,
    score: tilt,
    gated: false,
    gateReason: null,
    chip: {
      kind: 'forecast',
      label: `${gate.promoted} h${h} vs futures`,
      value: `P50 ${fmtNum(p50!)} USD/t vs futures ${fmtNum(fut!)} USD/t: tilt ${fmtSigned(tilt)} (σ ${fmtNum(sigma!)} USD/t${promoted ? `; ${candidateText(promoted)}` : ''})`,
      asOf: origin,
      stance: stanceFor(tilt),
      modeled: true,
      source: `proc_forecast_live origin ${origin}${ctx.liveRunIds.length ? ` (run ${ctx.liveRunIds.map((id) => `#${id}`).join(', ')})` : ''} · gate: backtest #${ctx.backtestRunId} at h${h}`,
    },
  }
}

/** Succeeded backtests scanned (newest first) for the latest one finished by a pinned as-of. */
const BACKTEST_SCAN_LIMIT = 1000

/** The run finished by the cut (an unfinished one never counts). */
const finishedBy = (run: ForecastRunRecord, cut: string): boolean => run.finishedAt != null && run.finishedAt <= cut

/**
 * The backtest a reader at the cut would have found (header): lineForecastState's run when it finished by
 * then, else the latest succeeded backtest (highest id, latestRun's order) finished by then, with its own
 * scored state and no-origin note. `run` null when none had finished by the cut.
 */
function backtestAt(runLine: ProcCommodityId, latest: ForecastRunRecord, scored: boolean, note: string | null, cut: string): { run: ForecastRunRecord | null; scored: boolean; note: string | null } {
  if (finishedBy(latest, cut)) return { run: latest, scored, note }
  const run = listRuns({ kind: 'backtest', commodity: runLine, target: FORECAST_TARGET, status: 'succeeded', limit: BACKTEST_SCAN_LIMIT }).find((r) => finishedBy(r, cut)) ?? null
  if (run == null) return { run: null, scored: false, note: null }
  const has = readScores(run.id, { metric: 'rmse', window: 'expanding', horizon: RELIABILITY_HORIZON, regime: null }).length > 0
  return { run, scored: has, note: has ? null : (noOriginWarning(run.summary?.warnings) ?? `backtest run ${run.id} holds no scored origin`) }
}

/**
 * The forecast context of a line at an as-of (header): the line's reference, its run line's latest
 * succeeded backtest finished by the end of the as-of day (lineForecastState's rule at that cut: the
 * no-origin warning of a run without scores), its horizon and bucket gates and the live vintages of the
 * latest origin on or before the as-of among those stored by then. Reads only.
 */
export function readForecastContext(line: ProcCommodityId, asOf: string): ForecastContext {
  assertAsOf(asOf, 'readForecastContext: asOf')
  const reference = lineReference(line)
  const runLine = priceRunLine(line)
  const base: ForecastContext = { line, runLine, asOf, reference, unavailable: null, backtestRunId: null, gates: [], buckets: [], liveOrigin: null, liveRunIds: [], live: [] }
  if (reference.kind === 'cash') return { ...base, unavailable: NO_FAN_REASON }
  if (reference.kind === 'none') return { ...base, unavailable: `${reference.note}: no fan` }
  const cut = endOfAsOf(asOf)
  const state = lineForecastState(runLine)
  if (state.backtest == null) return { ...base, unavailable: `no forecast backtest of ${runLine} yet — run npm run proc:backtest -- line=${runLine}` }
  const bt = backtestAt(runLine, state.backtest, state.scored, state.note, cut)
  if (bt.run == null) {
    const latest = state.backtest
    return { ...base, unavailable: `no forecast backtest of ${runLine} had finished by ${asOf}: the latest (#${latest.id}) finished ${latest.finishedAt ?? 'never'}, after the as-of (look-ahead)` }
  }
  if (!bt.scored) return { ...base, backtestRunId: bt.run.id, unavailable: bt.note ?? `backtest #${bt.run.id} of ${runLine} holds no scored origin` }
  const gates = gateByHorizon(bt.run.id)
  const buckets = gateByBucket(bt.run.id)
  const all = readLive({ commodity: runLine, target: FORECAST_TARGET }).filter((r) => r.origin <= asOf && r.createdAt <= cut)
  const liveOrigin = all.reduce<string | null>((m, r) => (m == null || r.origin > m ? r.origin : m), null)
  const live = liveOrigin == null ? [] : all.filter((r) => r.origin === liveOrigin)
  const ctx: ForecastContext = { ...base, backtestRunId: bt.run.id, gates, buckets, liveOrigin, liveRunIds: [...new Set(live.map((r) => r.runId))].sort((a, b) => a - b), live }
  if (liveOrigin == null) return { ...ctx, unavailable: `no live forecast of ${runLine} on or before ${asOf} — run npm run proc:forecast -- line=${runLine}` }
  return ctx
}
