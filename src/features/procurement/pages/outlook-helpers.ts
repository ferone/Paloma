import { BENCHMARK_METHODS, PROC_COMMODITIES, commoditiesForAsset, type ForecastMethodId, type ProcCommodityId } from '@shared/procurement'
import {
  HEDGEHOG_BACKTEST_VINTAGES,
  HORIZON_BUCKET_IDS,
  MIN_SCORED_ORIGINS,
  OUTLOOK_HEADLINE_BUCKET,
  priceRunLine,
  validationStatus,
  type HorizonBucket,
  type MethodFamilyLabel,
  type ValidationStatus,
} from '@shared/procurement/forecast'
import type { FanView, FvaStep, LeaderboardRow, OutlookView, SkillGrid } from '@shared/procurement-views'
import { UNIVERSE, type AssetId } from '@shared/universe'
import { monthLabel } from '../../../charts/procurement-util'
import { fmtDate, fmtNum, fmtPct, fmtPerTonne, fmtPhp, fmtUsd } from '../../../design/format'
import type { ChipTone } from '../../../ui'

// PURE reading of the Price outlook view (no React, no DOM): which state the line is in, what the
// fan panel shows for the unit picked, the promotion-gate finding, the reliability read, the
// leaderboard and skill-grid lookups, and the fan at a horizon for the assistant summary. Five
// decisions: (1) a state is read from the view's structure, never from the wording of a server
// sentence — a line whose asset lists no future is the malt case (blocked once the server explains
// it, even beside a run id: no fan, no gate, no track record), any other line is blocked only
// without a run (not computed, fewer than 96 months), and a stored run without any fan is "no live
// fan yet", so a reason the server puts in `emptyReason` never hides a stored backtest's scorecard;
// the server's sentence is printed verbatim beside a page-owned title (alone: it says the whole
// state), with a page-owned fallback when the server sends none, and as a note when it stands
// beside a drawn fan; where only the server knows why a field is null (the stocks-to-use tercile,
// the landed fan of a priced line, the live vintage) the page's copy names both readings and points
// to the run notes; (2) the gate is worded as the contract defines it: a bucket's status is the gate
// of that bucket's lowest-rRMSE model on its pooled row, so a failed bucket never reads as "no model
// passed" (a runner-up may), and "futures wins" is said only for the headline bucket and only when
// no non-benchmark row of its leaderboard passes — the fan is chosen horizon by horizon, so no
// bucket result is tied to what the fan draws (the run notes say that); (3) a figure scored over
// fewer origins than the gate needs is withheld, n shown only — the heatmap's rule, applied to the
// leaderboard and its order; (4) the realised coverage counts origin × horizon outcomes (facts §5b),
// never "origins"; (5) method names are worded by what the method is, not by the implementation
// (lite mode runs statsmodels and xgboost under the contract ids ets / theta / arimax / lgbm, and
// the view's own note says so).

export type FanUnit = keyof OutlookView['fans']

export const FAN_UNITS: readonly { value: FanUnit; label: string }[] = [
  { value: 'usdT', label: 'USD/t' },
  { value: 'landedPhpT', label: 'Landed PHP/t' },
]

export const FAN_UNIT_LABEL: Record<FanUnit, string> = { usdT: 'USD/t', landedPhpT: 'landed PHP/t' }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const QUANTILE_KEYS = ['p10', 'p25', 'p50', 'p75', 'p90'] as const
/** A served fan is null or carries its dates, history and the five quantile rows the chart reads. */
const isFan = (f: unknown): boolean => f === null || (isObj(f) && Array.isArray(f.dates) && Array.isArray(f.history) && isObj(f.forecast) && QUANTILE_KEYS.every((k) => Array.isArray((f.forecast as Record<string, unknown>)[k])))

/**
 * A 200 body that is an outlook view: every key the page and the summary read without a guard —
 * the fans (both keys, each null or a fan), the skill grids with their cells, the leaderboard, FVA,
 * the hedgehog's three arrays, reliability with its horizon, the regime's flags and error rows, the
 * bucket gates, the origin counts, a string-or-null emptyReason and the provenance. Anything else is
 * rendered as a refusal, never a crash.
 */
export function isOutlookView(x: unknown): x is OutlookView {
  if (!isObj(x)) return false
  const { fans, hedgehog, reliability, regime } = x
  return (
    typeof x.asset === 'string' &&
    typeof x.line === 'string' &&
    typeof x.asOf === 'string' &&
    typeof x.validation === 'string' &&
    isObj(x.validationByBucket) &&
    isObj(fans) &&
    'usdT' in fans &&
    'landedPhpT' in fans &&
    isFan(fans.usdT) &&
    isFan(fans.landedPhpT) &&
    Array.isArray(x.skill) &&
    x.skill.every((g) => isObj(g) && Array.isArray(g.cells)) &&
    Array.isArray(x.leaderboard) &&
    Array.isArray(x.fva) &&
    isObj(hedgehog) &&
    Array.isArray(hedgehog.dates) &&
    Array.isArray(hedgehog.realised) &&
    Array.isArray(hedgehog.vintages) &&
    isObj(reliability) &&
    typeof reliability.h === 'number' &&
    isObj(regime) &&
    Array.isArray(regime.flags) &&
    Array.isArray(regime.errorByRegime) &&
    typeof x.scoredOrigins === 'number' &&
    typeof x.requiredOrigins === 'number' &&
    (x.emptyReason == null || typeof x.emptyReason === 'string') &&
    isObj(x.provenance)
  )
}

/** The unit the fan opens in: landed PHP/t when the view serves it, else USD/t. */
export function defaultFanUnit(v: Pick<OutlookView, 'fans'>): FanUnit {
  return v.fans.landedPhpT ? 'landedPhpT' : 'usdT'
}

/** A per-tonne figure of a fan unit in text (legend, captions, the summary): '$173.0 /t', '₱21,846 /t'. */
export function fanFormat(unit: FanUnit): (v: number) => string {
  return unit === 'usdT' ? (v) => fmtPerTonne(v, 'USD') : (v) => fmtPerTonne(v, 'PHP')
}

/** The chart's axis and tooltip values: the currency without the per-tonne suffix (the eyebrow names the unit), so a peso tick fits the axis margin. */
export function fanAxisFormat(unit: FanUnit): (v: number) => string {
  return unit === 'usdT' ? (v) => fmtUsd(v, 1) : (v) => fmtPhp(v, 0)
}

/** Fan and hedgehog months are 'YYYY-MM'; the date axis wants a calendar date, so each month reads as its first day. */
export function chartDates(dates: readonly string[]): string[] {
  return dates.map((d) => (/^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d))
}

export const lineLabel = (line: ProcCommodityId): string => PROC_COMMODITIES[line]?.label ?? line
export const assetLabel = (asset: AssetId): string => UNIVERSE[asset]?.label ?? asset

/** 'CBOT Corn (ZC)': the listed contract the line's run prices off; null for an asset without a listed future. */
export function contractName(asset: AssetId): string | null {
  const f = UNIVERSE[asset]?.futures[0]
  return f ? `${f.name} (${f.root})` : null
}

/** True when the asset lists a future: without one (barley) there is no target, no strip and no fan. */
export function hasListedFuture(asset: AssetId): boolean {
  return (UNIVERSE[asset]?.futures.length ?? 0) > 0
}

/** The eyebrow of a regulated line (domestic sugar): the listed contract is a world reference only, and the domestic SRA price is charted on Requirements › Drivers. Null for every other line. */
export function worldReferenceNote(v: Pick<OutlookView, 'asset' | 'line'>): string | null {
  if (PROC_COMMODITIES[v.line]?.priceBasis !== 'regulated') return null
  const f = UNIVERSE[v.asset]?.futures[0]
  return `${f ? f.name : 'The listed contract'} — world reference; the domestic SRA millsite price is charted on Requirements › Drivers`
}

/** Other hedgeable lines of the asset that read this line's run (feed wheat reads the milling-wheat ZW run). */
export function sharedRunLines(v: Pick<OutlookView, 'asset' | 'line'>): ProcCommodityId[] {
  return commoditiesForAsset(v.asset).filter((l) => l !== v.line && priceRunLine(l) === v.line && PROC_COMMODITIES[l].hedgeable)
}

/** A server sentence split on its backtick spans: odd parts are commands, rendered as code. PURE. */
export function codeSpans(s: string): { text: string; code: boolean }[] {
  return s
    .split('`')
    .map((text, i) => ({ text, code: i % 2 === 1 }))
    .filter((p) => p.text !== '')
}

/** The sentence with its backticks removed (the summary and the e2e read the words, not the markup). */
export const plainSentence = (s: string): string => s.replace(/`/g, '')

/**
 * The header's label of the ensemble's version. A live vintage's modelVersion ('<method>@lite(<library
 * versions>)#<hash>', forecast/service.ts) loses its library list — 'ensemble@lite #d54f37c44d72' — and the
 * full string goes in the title (the unbroken list overflowed a phone screen); a version that does not name
 * the method itself is prefixed with it ('ensemble ens-2026.11-r12').
 */
export function ensembleVersionLabel(v: string): string {
  const m = /^([^@(\s]+@[^(\s#]+)\([^)]*\)(#[0-9a-f]+)$/i.exec(v)
  const short = m ? `${m[1]} ${m[2]}` : v
  return short.startsWith('ensemble@') ? short : `ensemble ${short}`
}

// ---------------------------------------------------------------------------
// The state of the line
// ---------------------------------------------------------------------------

/** The page's sentence for a line without a run when the server sends none (the command naming the run line follows it). */
export const NOT_COMPUTED_FALLBACK = 'No backtest is stored for this line: run it from Data Center → Jobs (procurement.backtest).'
/** The page's sentence for malt when the server sends none (the line's own note follows it). */
export const MALT_FALLBACK = 'Malt has no fan: a cost build-up and the crop-year contracting rule apply.'
export const NO_LIVE_TITLE = 'No live fan yet'
export const NO_LANDED_TITLE = 'No landed-cost fan for this line'
/** Why the landed fan of a priced line is not served is the server's (a missing route, basis, leg or budget rate): the page names what it needs and points to the run notes. */
export const NO_LANDED_TEXT = 'No landed PHP/t fan is served for this line: it needs a budget route the contract prices, the policy basis, the landed-cost legs and a budget USD/PHP rate, and the run notes say which is missing. The USD/t fan is the forecast itself.'

/** What the landed switch shows without a landed fan: a regulated line has none by design (its budget route is the domestic regulated price, which the world contract does not price); any other line, NO_LANDED_TEXT. */
export function noLandedText(v: Pick<OutlookView, 'line'>): string {
  const spec = PROC_COMMODITIES[v.line]
  if (spec?.priceBasis === 'regulated') return `${spec.short} is bought at the domestic regulated price, which the world contract does not price, so no landed PHP/t fan is built. The USD/t fan is the world-reference forecast.`
  return NO_LANDED_TEXT
}

/**
 * Why a stored run shows no fan: the view carries no field telling a missing live vintage from one
 * that holds none of the methods the fan shows, so both readings are named and the run notes say
 * which; the command names the run line (npm run proc:forecast alone forecasts the default lines).
 */
export function noLiveText(runId: number | null, line?: ProcCommodityId): string {
  const cmd = `npm run proc:forecast${line ? ` -- line=${priceRunLine(line)}` : ''}`
  return `The backtest is stored${runId != null ? ` (run #${runId})` : ''}, but no fan is served: no live vintage is stored yet, or the stored one holds none of the methods the fan shows (the run notes say which). The monthly forecast job writes one once a calibrated backtest is stored (without one it answers “not forecast” and names both ways out): Data Center → Jobs → procurement.forecast, or \`${cmd}\`.`
}

/** The command sentence of a line without a run, naming its run line. */
export const backtestCommand = (line: ProcCommodityId): string => `From the command line: \`npm run proc:backtest -- line=${priceRunLine(line)}\`.`

/** For a line whose asset lists no future (malt), in place of the promotion gate and the track record: there is no forecast to gate or score. */
export function noForecastText(v: Pick<OutlookView, 'asset' | 'line'>): string {
  return `No forecast is run for ${lineLabel(v.line)}: ${assetLabel(v.asset)} lists no future, so there is no promotion gate and no track record to score (a cost build-up prices the line).`
}

export type LineState =
  /** No fan and no per-line track record: no listed future (malt: with the server's emptyReason or no run), or no run at all (not computed, fewer than 96 months). */
  | { kind: 'blocked'; noFuture: boolean; title: string; body: string[] }
  /** A backtest is stored but neither fan is (no live vintage yet, or one that holds no method the fan shows). The run's scorecard stays on screen. */
  | { kind: 'no_live'; title: string; body: string[] }
  | { kind: 'ready' }

const reasonOf = (v: Pick<OutlookView, 'emptyReason'>): string | null => (v.emptyReason?.trim() ? v.emptyReason.trim() : null)

/**
 * The state of the line in focus, read from the view's structure. A line whose asset lists no future
 * is blocked as soon as the server explains it or no run exists (the malt fixture carries a run id
 * beside its emptyReason); any other line is blocked only without a run. A stored run with no fan is
 * "no live fan yet" whatever field the server's reason travels in — the view has no fan-level
 * reason, so a reason in emptyReason must never hide the stored backtest's scorecard. The server's
 * sentence stands alone (it says the whole state); the page's own fallback adds what it leaves out.
 */
export function lineState(v: Pick<OutlookView, 'asset' | 'line' | 'runId' | 'emptyReason' | 'fans'>): LineState {
  const noFuture = !hasListedFuture(v.asset)
  const reason = reasonOf(v)
  if (noFuture && (reason != null || v.runId == null)) {
    const note = PROC_COMMODITIES[v.line]?.hedgeNote
    return { kind: 'blocked', noFuture, title: `No price fan for ${lineLabel(v.line)}`, body: reason != null ? [reason] : [MALT_FALLBACK, ...(note ? [note] : [])] }
  }
  if (v.runId == null) return { kind: 'blocked', noFuture, title: `No price forecast for ${assetLabel(v.asset)} yet`, body: reason != null ? [reason] : [NOT_COMPUTED_FALLBACK, backtestCommand(v.line)] }
  if (!v.fans.usdT && !v.fans.landedPhpT) return { kind: 'no_live', title: NO_LIVE_TITLE, body: [reason ?? noLiveText(v.runId, v.line)] }
  return { kind: 'ready' }
}

/** A server emptyReason beside a fan that is drawn (the state does not print it): shown as a note, never dropped. */
export function strayReason(v: Pick<OutlookView, 'asset' | 'line' | 'runId' | 'emptyReason' | 'fans'>): string | null {
  return lineState(v).kind === 'ready' ? reasonOf(v) : null
}

export type FanRead = { kind: 'fan'; fan: FanView } | { kind: 'empty'; title: string; body: string[] }

/** What the fan panel shows for the unit picked: the fan, or the explicit state with its sentences. */
export function fanRead(v: Pick<OutlookView, 'asset' | 'line' | 'runId' | 'emptyReason' | 'fans'>, unit: FanUnit): FanRead {
  const s = lineState(v)
  if (s.kind !== 'ready') return { kind: 'empty', title: s.title, body: s.body }
  const fan = v.fans[unit]
  if (fan) return { kind: 'fan', fan }
  if (unit === 'landedPhpT') return { kind: 'empty', title: NO_LANDED_TITLE, body: [noLandedText(v)] }
  return { kind: 'empty', title: 'No USD/t fan served', body: ['The view carries a landed PHP/t fan only; switch to Landed PHP/t.'] }
}

// ---------------------------------------------------------------------------
// The promotion gate
// ---------------------------------------------------------------------------

/** The horizon buckets the gate is read on (h1 sits inside h1–3; 'all' pools them). */
export const GATE_BUCKETS: readonly HorizonBucket[] = ['h1-3', 'h4-6', 'h7-12']
export const BUCKET_LABEL: Record<HorizonBucket, string> = { h1: 'h1', 'h1-3': 'h1–3', 'h4-6': 'h4–6', 'h7-12': 'h7–12', all: 'all horizons' }
/** The module's gate words (RecommendationCard says the same). */
export const GATE_LABEL: Record<ValidationStatus, string> = { passed: 'Validated', failed: 'Not validated', untested: 'Untested' }
/** Futures winning is the expected, honest finding on real data (facts §5a), never an alarm: a failed gate is a neutral chip whose words carry the status. */
export const GATE_TONE: Record<ValidationStatus, ChipTone> = { passed: 'strong', failed: 'neutral', untested: 'neutral' }
export const GATE_RULE = `A model is promoted at a horizon only when it beats the futures curve: rRMSE below 1 with a Diebold–Mariano (HLN) p below 0.10 over at least ${MIN_SCORED_ORIGINS} scored origins.`
export const FAN_RULE =
  'The fan is chosen horizon by horizon: at each one it shows the lowest-rRMSE model that passed the gate at that horizon, else the futures-implied path, so a pass pooled over a bucket does not by itself put a model on the fan. The run notes say what each horizon shows.'
const UNTESTED_WHY = `fewer than ${MIN_SCORED_ORIGINS} scored origins or no test result`

/** A chip's title: the bucket's status as the contract defines it — the gate of the bucket's lowest-rRMSE model, pooled over the bucket's horizons. */
export function gateTitle(status: ValidationStatus, bucket: HorizonBucket): string {
  const b = `${BUCKET_LABEL[bucket]}, pooled over its horizons`
  if (status === 'passed') return `${b}: the bucket's lowest-rRMSE model passed the gate. The fan is chosen horizon by horizon, so a pooled pass does not by itself put a model on it. ${GATE_RULE}`
  if (status === 'failed') return `${b}: the bucket's lowest-rRMSE model did not pass the gate (a model with a higher rRMSE may still pass). ${GATE_RULE}`
  return `${b}: untested — the bucket's lowest-rRMSE model has ${UNTESTED_WHY}, or no run is stored. ${GATE_RULE}`
}

/** 'h4–6 and h7–12' */
function joinBuckets(bs: readonly HorizonBucket[]): string {
  return joinWords(bs.map((b) => BUCKET_LABEL[b]))
}

function joinWords(xs: readonly string[]): string {
  return xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}

/** The sentence of buckets sharing one status, worded on each bucket's lowest-rRMSE model. */
function bucketSentence(bs: readonly HorizonBucket[], status: ValidationStatus): string {
  const whose = bs.length > 1 ? "each bucket's" : "the bucket's"
  if (status === 'passed') return `Pooled over ${joinBuckets(bs)}, ${whose} lowest-rRMSE model passed the gate.`
  if (status === 'failed') return `Pooled over ${joinBuckets(bs)}, ${whose} lowest-rRMSE model did not pass the gate.`
  return `${joinBuckets(bs)} ${bs.length > 1 ? 'are' : 'is'} untested (${UNTESTED_WHY}).`
}

/** The non-benchmark rows of the leaderboard (the headline bucket, pooled) that pass the gate — the shared validationStatus — lowest rRMSE first. */
export function pooledPasses(rows: readonly LeaderboardRow[]): LeaderboardRow[] {
  return byRrmse(rows.filter((r) => !BENCHMARK_METHODS.includes(r.method) && validationStatus(r.rrmseVsFutures, r.dmP, r.n) === 'passed'))
}

/** 'Exponential smoothing (ETS) at rRMSE 0.90 vs futures (DM/HLN p 0.04, n 28)' */
const passText = (r: LeaderboardRow): string => `${methodLabel(r.method)} at rRMSE ${fmtNum(r.rrmseVsFutures, 2)} vs futures (DM/HLN p ${fmtNum(r.dmP, 2)}, n ${fmtNum(r.n, 0)})`

export interface GateRead {
  buckets: { bucket: HorizonBucket; status: ValidationStatus }[]
  /** The leaderboard models that pass the gate pooled over the headline bucket, lowest rRMSE first. */
  pooled: LeaderboardRow[]
  finding: string
}

/**
 * The gate per served bucket and the finding, as the contract defines a bucket's status (the gate
 * of its lowest-rRMSE model, pooled). The headline bucket is read on its leaderboard too: the
 * models that pass there are named (a runner-up can pass while the lowest-rRMSE model does not),
 * and "futures wins" — a finding, never a fault — is said only when no non-benchmark row of the
 * board passes. The other buckets carry their status only. Nothing here says what the fan draws:
 * it is chosen horizon by horizon (FAN_RULE).
 */
export function gateRead(v: Pick<OutlookView, 'validationByBucket' | 'leaderboard'>): GateRead {
  const buckets = GATE_BUCKETS.flatMap((bucket) => {
    const status = v.validationByBucket[bucket]
    return status ? [{ bucket, status }] : []
  })
  const pooled = pooledPasses(v.leaderboard)
  if (buckets.length === 0 && pooled.length === 0) return { buckets, pooled, finding: 'No promotion gate is served for this line.' }
  if (pooled.length === 0 && buckets.every((b) => b.status === 'untested')) return { buckets, pooled, finding: `Untested in every horizon bucket: ${UNTESTED_WHY} yet.` }
  const head = buckets.find((b) => b.bucket === OUTLOOK_HEADLINE_BUCKET)?.status
  const H = BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]
  const parts: string[] = []
  if (pooled.length > 0) {
    const who = pooled.length === 1 ? passText(pooled[0]) : `${pooled.length} models — ${joinWords(pooled.map(passText))} —`
    const lowest = head === 'failed' ? ", while the bucket's lowest-rRMSE model did not" : head === 'untested' ? ", while the bucket's lowest-rRMSE model is untested" : ''
    parts.push(`Pooled over ${H}, ${who} passed the gate${lowest}.`)
  } else if (head === 'failed' && v.leaderboard.some((r) => !BENCHMARK_METHODS.includes(r.method))) {
    parts.push(`Pooled over ${H}, futures wins: no model on the leaderboard beat the futures curve with rRMSE below 1 and DM/HLN p below 0.10 over at least ${MIN_SCORED_ORIGINS} scored origins — a finding, not a fault.`)
  } else if (head) parts.push(bucketSentence([OUTLOOK_HEADLINE_BUCKET], head))
  const others = buckets.filter((b) => b.bucket !== OUTLOOK_HEADLINE_BUCKET)
  for (const status of ['passed', 'failed', 'untested'] as const) {
    const bs = others.filter((b) => b.status === status).map((b) => b.bucket)
    if (bs.length > 0) parts.push(bucketSentence(bs, status))
  }
  return { buckets, pooled, finding: parts.join(' ') }
}

// ---------------------------------------------------------------------------
// The fan
// ---------------------------------------------------------------------------

/** 'YYYY-MM' k months after a month ('YYYY-MM', or a date whose month is taken). PURE. */
export function monthAfter(month: string, k: number): string {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + k
  return `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`
}

/** The origin month 'YYYY-MM' of the view's origin ('YYYY-MM' or a date); null when it is not one (a view without a run may carry none). */
export function originMonth(origin: string | null | undefined): string | null {
  return origin && /^\d{4}-(0[1-9]|1[0-2])(-|$)/.test(origin) ? origin.slice(0, 7) : null
}

/** Index of the fan's h1: the first month after the origin month; without an origin month, the month after the last observed one. */
export function forecastStart(fan: Pick<FanView, 'dates' | 'history'>, origin: string | null): number {
  const o = originMonth(origin)
  if (o) {
    const i = fan.dates.findIndex((d) => d.slice(0, 7) > o)
    return i < 0 ? fan.dates.length : i
  }
  for (let i = fan.history.length - 1; i >= 0; i--) if (fan.history[i] != null) return i + 1
  return 0
}

/** The last observed month and its value; null without history. */
export function lastObserved(fan: Pick<FanView, 'dates' | 'history'>): { month: string; value: number } | null {
  for (let i = fan.history.length - 1; i >= 0; i--) {
    const value = fan.history[i]
    if (value != null) return { month: fan.dates[i], value }
  }
  return null
}

export interface FanPoint {
  month: string
  p10: number | null
  p25: number | null
  p50: number | null
  p75: number | null
  p90: number | null
  strip: number | null
}

/** The fan at horizon h: the month h after the origin month (a target month is its origin's month + h), or the h-th month after h1 without an origin month; null when the fan does not carry it. */
export function fanAt(fan: FanView, origin: string | null, h: number): FanPoint | null {
  if (!(h >= 1)) return null
  const o = originMonth(origin)
  const i = o ? fan.dates.findIndex((d) => d.slice(0, 7) === monthAfter(o, h)) : forecastStart(fan, null) + h - 1
  if (i < 0 || i >= fan.dates.length) return null
  const q = fan.forecast
  return { month: fan.dates[i], p10: q.p10[i] ?? null, p25: q.p25[i] ?? null, p50: q.p50[i] ?? null, p75: q.p75[i] ?? null, p90: q.p90[i] ?? null, strip: fan.futuresStrip?.[i] ?? null }
}

/** Months of the fan from h1 on. */
export const forecastMonths = (fan: Pick<FanView, 'dates' | 'history'>, origin: string | null): number => fan.dates.length - forecastStart(fan, origin)

/** Months of the fan that carry an observed value. */
export const observedMonths = (fan: Pick<FanView, 'history'>): number => fan.history.filter((v) => v != null).length

/** The realised coverage of the 80 % band, counted in backtest outcomes (origin × horizon pairs). */
export function coverageSentence(fan: Pick<FanView, 'realisedCoverage80'>): string {
  const c = fan.realisedCoverage80
  if (!c || !(c.n > 0)) return 'Realised coverage of the 80% band: not scored yet.'
  return `The 80% band held ${fmtNum(c.hit, 0)} of ${fmtNum(c.n, 0)} backtest outcomes (${fmtPct(c.hit / c.n, 0)}; a calibrated band holds 80%).`
}

/** What stands for a budget the fan does not carry: budgets are landed costs (the USD/t fan is a contract price, never back-solved from them); the landed fan's budget is the stored PHP/t row. */
export function budgetMissing(unit: FanUnit): string {
  return unit === 'usdT'
    ? 'No budget line on the USD/t fan: budgets are set as landed costs, not as the contract price the fan is quoted in, and a contract price is never back-solved from them.'
    : 'No PHP/t budget is stored for these months.'
}

export const LANDED_NOTE = 'Landed PHP/t pushes the USD/t quantiles through the landed-cost formula at the budget origin, legs as stored and FX at the budget rate: the bands carry price uncertainty only (FX risk is measured in CFaR).'

// ---------------------------------------------------------------------------
// Reliability and regime
// ---------------------------------------------------------------------------

export type ReliabilityRead =
  /** The asset lists no future (malt): no forecast, so nothing to score. */
  | { kind: 'none'; title: string; text: string }
  | { kind: 'building'; title: string }
  | { kind: 'missing'; title: string }
  | { kind: 'ready'; sentence: string | null }

export function reliabilityRead(v: Pick<OutlookView, 'asset' | 'line' | 'reliability' | 'scoredOrigins' | 'requiredOrigins' | 'trackRecordBuilding'>): ReliabilityRead {
  if (!hasListedFuture(v.asset)) return { kind: 'none', title: 'No forecast to score', text: noForecastText(v) }
  if (v.trackRecordBuilding || v.scoredOrigins < v.requiredOrigins) return { kind: 'building', title: `Track record building: ${v.scoredOrigins} of ${v.requiredOrigins} origins scored` }
  const r = v.reliability
  if (r.sentence == null && r.rmse == null && r.band90 == null) return { kind: 'missing', title: `No reliability figure at h = ${r.h}` }
  return { kind: 'ready', sentence: r.sentence }
}

/** What the building state withholds, and only that: the reliability read waits for its horizon; a skill figure appears wherever its own count reaches the floor. */
export function buildingText(required: number, h: number): string {
  return `No reliability figure is shown until ${required} origins are scored at h = ${h}; a skill figure appears at each horizon, and a leaderboard row, once its own count reaches ${required}. Each origin is a forecast scored out of sample once its month is observed.`
}

/** '2 · 1' (years above · below the band); null when neither count is served. */
export function yearsText(r: Pick<OutlookView['reliability'], 'yearsAbove' | 'yearsBelow'>): string | null {
  if (r.yearsAbove == null && r.yearsBelow == null) return null
  return `${r.yearsAbove ?? '—'} · ${r.yearsBelow ?? '—'}`
}

export const TERCILE_LABEL: Record<NonNullable<OutlookView['regime']['stocksToUseTercile']>, string> = { low: 'Low tercile', mid: 'Middle tercile', high: 'High tercile' }

/** No tercile: only the server knows whether the commodity has no WASDE table or too few visible vintages, so both are named (a run note gives the count when there is a table). */
export const NO_TERCILE_TEXT = 'No tercile served: this commodity has no WASDE stocks-to-use table, or fewer than three vintages are visible (a run note gives the count).'

/** The ENSO regime of a score row in words: the pipeline's ids (el_nino, la_nina, neutral, unknown) are labelled, anything else (an already-worded label) passes through. */
const REGIME_LABEL: Readonly<Record<string, string>> = { el_nino: 'El Niño', la_nina: 'La Niña', neutral: 'Neutral', unknown: 'Unknown' }
export const regimeLabel = (regime: string): string => REGIME_LABEL[regime] ?? regime

/**
 * The Regime panel's eyebrow: the market state AS OF the view's as-of date. The server reads ENSO, the stocks-to-use
 * tercile and the release calendar at the as-of (views.ts outlookView), after the forecast origin, so the panel never
 * calls it the state the forecast starts from; the origin is named only to say the figures come after it. A line whose
 * asset lists no future (malt) runs no forecast. `when` names the as-of: the page prints its date, the AI summary
 * says 'today' (summaries-procurement.ts undated: the prompt states the date, so the summary's digest does not move at
 * UTC midnight), as the server's forecast block does. PURE.
 */
export function regimeEyebrow(v: Pick<OutlookView, 'asset' | 'asOf' | 'origin'>, when: string = fmtDate(v.asOf)): string {
  const head = `Market state as of ${when}`
  if (!hasListedFuture(v.asset)) return `${head} · no forecast is run for this line`
  const origin = originMonth(v.origin)
  return origin != null && origin < v.asOf.slice(0, 7) ? `${head} · after the ${monthLabel(origin)} forecast origin` : head
}

/** The Regime panel's provenance: what it reads and when — the as-of date in the source line, never a 'data through' (an as-of is not an observation). PURE. */
export const regimeSource = (v: Pick<OutlookView, 'asOf'>): string => `ENSO state, WASDE stocks-to-use and the release calendar, read as of ${fmtDate(v.asOf)}`

/** The Regime panel without a release or policy flag at its as-of date. PURE. */
export const noRegimeFlagText = (v: Pick<OutlookView, 'asOf'>): string => `No release or policy flag as of ${fmtDate(v.asOf)}.`

/** Under the error-by-regime table: the backtest's track record by the ENSO phase at each of its origins, set apart from the as-of state above it. */
export const REGIME_ERROR_NOTE = 'Backtest error by the ENSO phase at each forecast origin (MAE, expanding window): the track record per phase, not the state above.'

// ---------------------------------------------------------------------------
// Scorecard
// ---------------------------------------------------------------------------

/** What each method is, whatever implementation the run used (the view's note names the lite-mode implementations). */
export const METHOD_LABEL: Record<ForecastMethodId, string> = {
  naive: 'No change',
  snaive: 'Seasonal naive',
  futures: 'Futures-implied strip',
  wasde: 'WASDE season-average price',
  ets: 'Exponential smoothing (ETS)',
  theta: 'Theta',
  arimax: 'ARIMA with drivers',
  lgbm: 'Gradient-boosted quantiles',
  chronos: 'Chronos-2 zero-shot',
  ensemble: 'Ensemble',
  override: 'Analyst override',
  committee: 'Committee view',
}

export const FAMILY_LABEL: Record<MethodFamilyLabel, string> = { naive: 'Benchmark', futures: 'Benchmark', stat: 'Statistical', ml: 'ML', tsfm: 'Foundation', ensemble: 'Ensemble', judgment: 'Judgment' }

export const methodLabel = (m: ForecastMethodId): string => METHOD_LABEL[m] ?? m

/** A figure scored over fewer origins than the gate needs is withheld, n shown only (the skill heatmap's rule, for its cells and the leaderboard's rows). */
export const isThin = (n: number, required: number): boolean => !(n >= required)

/** The leaderboard's sort key: rRMSE vs futures; null — sorted last — for a row withheld below the required origins or without an rRMSE. */
export const leaderSortValue = (r: Pick<LeaderboardRow, 'rrmseVsFutures' | 'n'>, required: number): number | null => (isThin(r.n, required) ? null : r.rrmseVsFutures)

/** Leaderboard rows in the table's order (the one ordering rule of the table, the licence line and the summary): by rRMSE vs futures ascending, then the rows without one or withheld below the required origins, in the order given. */
export function byRrmse(rows: readonly LeaderboardRow[], required: number = MIN_SCORED_ORIGINS): LeaderboardRow[] {
  return rows
    .map((r, i) => ({ r, i, k: leaderSortValue(r, required) ?? Infinity }))
    .sort((a, b) => (a.k === b.k ? a.i - b.i : a.k - b.k))
    .map((x) => x.r)
}

/** '0.93 [0.88, 0.98]' */
export function rrmseText(r: Pick<LeaderboardRow, 'rrmseVsFutures' | 'ci'>): string {
  return `${fmtNum(r.rrmseVsFutures, 2)}${r.ci ? ` [${fmtNum(r.ci[0], 2)}, ${fmtNum(r.ci[1], 2)}]` : ''}`
}

/** The licence of every method on the board, grouped, in the table's order: 'Apache-2.0 … — arimax, theta, ets; MIT … — lgbm; n/a — futures, naive'. A line under the table, not a column: the licence strings are long and the table must fit beside its figures. */
export function licenceLine(rows: readonly LeaderboardRow[], required: number = MIN_SCORED_ORIGINS): string {
  const groups = new Map<string, ForecastMethodId[]>()
  for (const r of byRrmse(rows, required)) {
    const g = groups.get(r.licence)
    if (g) g.push(r.method)
    else groups.set(r.licence, [r.method])
  }
  return [...groups].map(([licence, methods]) => `${licence} — ${methods.join(', ')}`).join('; ')
}

export type SkillBenchmark = SkillGrid['benchmark']
export type SkillMetric = SkillGrid['metric']
export const SKILL_BENCHMARKS: readonly { value: SkillBenchmark; label: string }[] = [
  { value: 'futures', label: 'vs futures' },
  { value: 'naive', label: 'vs no-change' },
]
export const SKILL_METRICS: readonly { value: SkillMetric; label: string }[] = [
  { value: 'rrmse', label: 'rRMSE' },
  { value: 'crps_skill', label: 'CRPS skill' },
]
const METRIC_WORD: Record<SkillMetric, string> = { rrmse: 'rRMSE', crps_skill: 'CRPS skill' }
const BENCHMARK_WORD: Record<SkillBenchmark, string> = { futures: 'futures', naive: 'no-change' }

/** The grid of a benchmark × metric with at least one cell; null when the view serves none. */
export function skillGridOf(v: Pick<OutlookView, 'skill'>, benchmark: SkillBenchmark, metric: SkillMetric): SkillGrid | null {
  return v.skill.find((g) => g.benchmark === benchmark && g.metric === metric && g.cells.length > 0) ?? null
}

/** 'rRMSE vs futures, CRPS skill vs no-change': the grids the view does serve. */
export function servedGrids(v: Pick<OutlookView, 'skill'>): string {
  return v.skill
    .filter((g) => g.cells.length > 0)
    .map((g) => `${METRIC_WORD[g.metric]} vs ${BENCHMARK_WORD[g.benchmark]}`)
    .join(', ')
}

export const gridName = (benchmark: SkillBenchmark, metric: SkillMetric): string => `${METRIC_WORD[metric]} vs ${BENCHMARK_WORD[benchmark]}`

/** FVA buckets served, in bucket order. */
export function fvaBuckets(fva: readonly FvaStep[]): HorizonBucket[] {
  return HORIZON_BUCKET_IDS.filter((b) => fva.some((s) => s.bucket === b))
}

/** The bucket the stairstep opens on: the Outlook headline bucket when served, else the first. */
export function defaultFvaBucket(buckets: readonly HorizonBucket[]): HorizonBucket | null {
  return buckets.includes(OUTLOOK_HEADLINE_BUCKET) ? OUTLOOK_HEADLINE_BUCKET : (buckets[0] ?? null)
}

export const OVERLAP_NOTE = `Consecutive monthly origins share most of their twelve-month outcomes, so the independent sample is far smaller than n: read every ranking with its interval. ${GATE_RULE}`

export const FVA_NOTE = 'The stat step is the best of ETS, Theta and ARIMA by MAE in the bucket; the ML step is the gradient-boosted quantile model.'

/** Backtest vintages the hedgehog shows at most: the latest ones (the shared cap the server's view applies), beside every live vintage. */
export const HEDGEHOG_BACKTEST_MAX = HEDGEHOG_BACKTEST_VINTAGES

/** What the hedgehog holds, said wherever it is drawn: never "every vintage". */
export const HEDGEHOG_SCOPE = `the latest backtest vintages, at most ${HEDGEHOG_BACKTEST_MAX}, and every live vintage`
