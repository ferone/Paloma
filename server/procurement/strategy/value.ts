// Strategy engine (Stage 9, S9-2, decision 8 of data/scratch/stage9/facts.md): the VALUE signal — where
// the current price sits among the inflation-adjusted monthly prices of the four years before it.
// Decisions a reader must know:
// - Thresholds come from the VERSIONED policy (hardRules.valuePctBuy / valuePctRestrict ÷ 100: editable,
//   audited, what the policy panel shows); VALUE_TRIGGER stays the documented default and its lookback
//   (48 months) is the window. v = +1 at or below the buy threshold, −1 at or above the restrict
//   threshold, else 0 (valueScore; the boundaries are inclusive, compared with a 1e-9 tolerance so an
//   exact k/n = p/100 never falls on the wrong side by float noise).
// - The series is priceTargetSeries (the monthly mean of the contract covering each month, USD/t,
//   complete months only) for a line with a listed future (lineReference 'own' or 'proxy': feed wheat
//   reads ZW, sugar ICE No. 11 — both modeled, the chip says so). Malt reads PBARLUSDM (IMF monthly, US
//   feed barley), a PROXY CHIP: its percentile is computed and shown, never scored and with no trigger
//   (stance null; the hub: "never a malt price"), so a feed-barley percentile cannot move, restrict or
//   alert on a malt recommendation. Molasses and ethanol have no free price series: no value signal.
// - The CURRENT price is an argument of the PURE core (valueSignal), so the decision backtest calls the
//   same core with its own current price. The reader supplies the latest settle of the contract covering
//   the as-of month (tradingCoverMonth, the series' own covering rule) on or before the as-of, from the
//   same contract_bars read as the series; malt's is the latest PBARLUSDM month usable at the as-of (its
//   stamp + 50 days). The current price is ranked among the 48 complete months before ITS OWN month:
//   percentile = the share of those real prices at or below the current real price.
// - Deflator: CPIAUCSL, a value usable from its stamp + macroLagDays('CPIAUCSL') (50 days, the forecast
//   covariates' rule). ONE rule (BD:397's "months after it carry the last CPI"): a month, and the current
//   price, is deflated by the latest CPI usable at the as-of whose stamp is on or before that month's first
//   day (the current price: on or before its date). It covers the publication lag (on 12 November the
//   October CPI is not usable: October and November take September's) and a month never published (the
//   2025 US shutdown left CPIAUCSL without an October 2025 value: that month takes September 2025's).
//   Every window month deflated by an earlier stamp than its own is listed (`cpiCarried`, and in the chip's
//   source), never hidden. Real price = nominal ÷ CPI (every comparison is scale-free).
// - Missing inputs are states, never filled: fewer than 48 months before the current month, a gap month
//   (below the target's floor) inside the window, no usable CPI stamped on or before the window's first
//   month, no current price → gated with the reason. No price is interpolated.
// - A STALE current is a state too (a store the market data refresh has not reached): the caller passes
//   `freshBy`, the date a fresh observation would carry — the as-of, or the covering contract's last trade
//   when that is earlier (tradingCoverMonth keeps an expiring contract in its own month: ZCZ stops on 14
//   December and its last settle stays current to month end) — and a current more than VALUE_STALE_DAYS
//   calendar days before it gates the component with the age and what refreshes the store (the incremental
//   job, or data:copy-from on a demo database, which must never run the paid incremental). It
//   is judged right after the current price, before the 48-month count, so a stale store is named as
//   such. When the covering contract has no settle at all, the reader names a stale ROOT (its latest
//   bar older than that) beside the missing settle. Without `freshBy` no staleness is judged: the
//   decision backtest's month-t settle is current by construction, and malt's latest usable PBARLUSDM
//   is always at least 50 days old (its chip states its month).
// PURE: valueThresholds, valueScore, valueStaleReason, valueSignal; readValueSignal does the I/O.
import { PROC_COMMODITIES, addMonths, isCalendarDate, monthOf, type ProcCommodityId, type ProcPolicy } from '../../../shared/procurement.js'
import { availableAt } from '../../../shared/procurement/series.js'
import { VALUE_TRIGGER } from '../../../shared/procurement/strategy.js'
import { usdPerTonne } from '../../../shared/universe.js'
import { readMacro } from '../../db/shared-repo.js'
import { contractExpiry } from '../../quant/universe/contracts.js'
import { macroLagDays } from '../forecast/covariates.js'
import { barsBySymbol, lastBarOnOrBefore, priceTargetSeries, readRootContractBars, tradingCoverMonth, type TargetBar } from '../forecast/targets.js'
import { contractSymbol } from '../prices.js'
import { currentPolicy } from '../repo.js'
import { assertAsOf, fmtNum, lineReference, monthLabel, ordinal, stanceFor, type SignalComponent } from './skillGate.js'

/** The deflator of the value signal (FRED, monthly, stamped on the 1st). */
export const CPI_SERIES = 'CPIAUCSL'
/** The window of the percentile: complete months before the current month (VALUE_TRIGGER.lookbackMonths). */
export const VALUE_LOOKBACK_MONTHS = VALUE_TRIGGER.lookbackMonths
/** Tolerance of the threshold comparisons (an exact boundary is never lost to float noise). */
const EPS = 1e-9
/** A current observation more than this many calendar days before the date a fresh one would carry is a stale store (header). */
export const VALUE_STALE_DAYS = 10
/** What refreshes contract_bars (named in a stale reason): the incremental job, or — on a demo database, whose schedule keeps that paid job off — a copy from the real one. */
const CONTRACT_BARS_FIX = 'refresh contract_bars: marketdata.databento.incremental (Data Center → Jobs), or npm run data:copy-from on a demo database'

const DAY_MS = 86_400_000
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

/** The date a fresh current observation would carry, what it is ('the as-of', "ZCZ26's last trade") and what refreshes the store. */
export interface ValueFreshBy {
  date: string
  what: string
  fix?: string | null
}

/**
 * Why an observation is stale (header), or null when fresh: dated more than `maxDays` calendar days before
 * `freshBy.date` (never later than the as-of the caller compares at). PURE.
 */
export function valueStaleReason(obs: { date: string; label: string }, freshBy: ValueFreshBy, maxDays: number = VALUE_STALE_DAYS): string | null {
  const age = daysBetween(obs.date, freshBy.date)
  if (!(age > maxDays)) return null
  return `the latest ${obs.label} is dated ${obs.date}, ${age} days before ${freshBy.what} (${freshBy.date}): a stale store (over ${maxDays} days)${freshBy.fix ? ` — ${freshBy.fix}` : ''}`
}

/** Buy and restrict thresholds as fractions (0.3 = the 30th percentile). */
export interface ValueThresholds {
  buyPct: number
  restrictPct: number
}

/** The thresholds of the versioned policy: hardRules.valuePctBuy / valuePctRestrict ÷ 100 (decision 8). PURE. */
export function valueThresholds(policy: ProcPolicy): ValueThresholds {
  return { buyPct: policy.hardRules.valuePctBuy / 100, restrictPct: policy.hardRules.valuePctRestrict / 100 }
}

/** v of decision 6: +1 when pct ≤ buy, −1 when pct ≥ restrict, else 0 (inclusive boundaries); null without a percentile. PURE. */
export function valueScore(pct: number | null, t: ValueThresholds): number | null {
  if (pct == null || !Number.isFinite(pct)) return null
  if (pct <= t.buyPct + EPS) return 1
  if (pct >= t.restrictPct - EPS) return -1
  return 0
}

/** One month of the nominal series (USD/t); a null value is a gap. */
export interface ValueMonth {
  month: string
  value: number | null
}

/** A stored deflator value (stamp 'YYYY-MM-01'). */
export interface CpiPoint {
  date: string
  value: number
}

/** The current observation the percentile ranks (passed in: decision 8). */
export interface ValueCurrent {
  /** USD/t. */
  price: number
  /** The observation date (a settle date; malt: the month's stamp). */
  date: string
  /** What it is, for the chip ('ZCZ26 settle', 'PBARLUSDM Sep-26'). */
  label: string
}

export interface ValueSignalInput {
  asOf: string
  /** The nominal monthly series (USD/t), any order; months outside the window are ignored. */
  months: readonly ValueMonth[]
  /** The current price; null with `currentMissing` saying why. */
  current: ValueCurrent | null
  currentMissing?: string | null
  /**
   * The date a fresh current would carry (the as-of, or the covering contract's last trade when earlier;
   * clamped to the as-of): a current more than VALUE_STALE_DAYS before it gates the component (header).
   * Omitted: no staleness judged (the decision backtest's month-t settle, malt's monthly stamp).
   */
  freshBy?: ValueFreshBy | null
  /** CPIAUCSL rows, any order; only those usable at the as-of are read. */
  cpi: readonly CpiPoint[]
  /** Days from a CPI stamp to its use (macroLagDays('CPIAUCSL') = 50). */
  cpiLagDays: number
  thresholds: ValueThresholds
  /** Window length (default VALUE_LOOKBACK_MONTHS). */
  lookbackMonths?: number
  /** The chip's label and provenance. */
  label: string
  source: string
  /** The series is a proxy of the line's price (feed wheat, sugar, malt). */
  modeled: boolean
  /** A proxy chip: computed and shown, never scored (malt); the reason. */
  unscoredReason?: string | null
}

export interface ValueSignal extends SignalComponent {
  key: 'value'
  /** Share of the window's real prices at or below the current real price, 0..1; null when not computed. */
  pct: number | null
  /** The value trigger (decisions 6 and 17 read it); null when not computed, and for an unscored proxy (malt), whose percentile is shown only. */
  stance: 'buy' | 'neutral' | 'restrict' | null
  thresholds: ValueThresholds
  current: (ValueCurrent & { real: number; cpiStamp: string }) | null
  window: { from: string; to: string; months: number } | null
  /** The latest CPI stamp usable at the as-of. */
  cpiThrough: string | null
  /** Window months deflated by an earlier CPI stamp than their own (the publication lag, or a month never published). */
  cpiCarried: string[]
  /** The percentile is shown, not scored (malt's PBARLUSDM). */
  proxyOnly: boolean
}

/** CPI usable at the as-of (stamp + lag ≤ as-of), ascending by stamp. */
function usableCpi(cpi: readonly CpiPoint[], asOf: string, lagDays: number): CpiPoint[] {
  return cpi
    .filter((p) => isCalendarDate(p.date) && Number.isFinite(p.value) && p.value > 0 && availableAt({ publicationLagDays: lagDays }, p.date) <= asOf)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** The deflator of a date (header): the latest usable CPI stamped on or before it; null when none (binary search over the ascending usable CPI). PURE. */
function deflatorAt(date: string, cpi: readonly CpiPoint[]): CpiPoint | null {
  let lo = 0
  let hi = cpi.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cpi[mid].date <= date) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found < 0 ? null : cpi[found]
}

/**
 * The value component (header): the current price's percentile among the real prices of the
 * `lookbackMonths` complete months before its month, scored against the policy thresholds (unless the
 * series is an unscored proxy). PURE: the caller passes the rows filtered to its as-of.
 */
export function valueSignal(input: ValueSignalInput): ValueSignal {
  const asOf = assertAsOf(input.asOf, 'valueSignal: asOf')
  const n = input.lookbackMonths ?? VALUE_LOOKBACK_MONTHS
  const t = input.thresholds
  const base: ValueSignal = {
    key: 'value',
    score: null,
    gated: true,
    gateReason: null,
    chip: { kind: 'value', label: input.label, value: '', asOf: input.current?.date ?? null, stance: 'absent', modeled: input.modeled, source: input.source },
    pct: null,
    stance: null,
    thresholds: t,
    current: null,
    window: null,
    cpiThrough: null,
    cpiCarried: [],
    proxyOnly: input.unscoredReason != null,
  }
  const gated = (reason: string, over: Partial<ValueSignal> = {}): ValueSignal => ({ ...base, ...over, gated: true, score: null, gateReason: reason, chip: { ...base.chip, value: `Not judged: ${reason}`, stance: 'absent' } })
  const cpi = usableCpi(input.cpi, asOf, input.cpiLagDays)
  const cpiThrough = cpi.at(-1)?.date ?? null
  if (input.current == null) return gated(input.currentMissing ?? 'no current price', { cpiThrough })
  const cur = input.current
  if (cur.date > asOf) throw new Error(`valueSignal: the current price is dated ${cur.date}, after the as-of ${asOf} (look-ahead)`)
  if (!Number.isFinite(cur.price) || !(cur.price > 0)) return gated(`the current price ${cur.price} is not a price`, { cpiThrough })
  // A stale store, judged before the window count so the reason names it (header).
  if (input.freshBy != null) {
    assertAsOf(input.freshBy.date, 'valueSignal: freshBy.date')
    const ref = input.freshBy.date < asOf ? input.freshBy : { ...input.freshBy, date: asOf, what: 'the as-of' }
    const stale = valueStaleReason(cur, ref)
    if (stale != null) return gated(stale, { cpiThrough })
  }
  const curMonth = monthOf(cur.date)
  const from = addMonths(curMonth, -n)
  const to = addMonths(curMonth, -1)
  const window = { from, to, months: n }
  const byMonth = new Map(input.months.map((m) => [m.month.slice(0, 7), m.value]))
  const absent: string[] = []
  const gaps: string[] = []
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    if (!byMonth.has(m)) absent.push(m)
    else {
      const v = byMonth.get(m)
      if (v == null || !Number.isFinite(v) || !(v > 0)) gaps.push(m)
    }
  }
  if (absent.length > 0) return gated(`needs ${n} complete months before ${curMonth} (${from} → ${to}); ${n - absent.length} available, missing ${absent.length === 1 ? absent[0] : `${absent[0]} … ${absent[absent.length - 1]}`}`, { window, cpiThrough })
  if (gaps.length > 0) return gated(`gap month${gaps.length === 1 ? '' : 's'} inside the window (below the target's close floor): ${gaps.join(', ')} — never interpolated`, { window, cpiThrough })
  if (cpiThrough == null || deflatorAt(`${from}-01`, cpi) == null) {
    const first = cpi[0]?.date ?? null
    return gated(`no ${CPI_SERIES} value usable on ${asOf} stamped on or before ${from} (a value is usable ${input.cpiLagDays} days after its stamp${first ? `; the first usable is ${first}` : ''})`, { window, cpiThrough })
  }

  // Every window month and the current price: the latest usable CPI stamped on or before it (header).
  const real: number[] = []
  const cpiCarried: string[] = []
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const d = deflatorAt(`${m}-01`, cpi)!
    if (d.date !== `${m}-01`) cpiCarried.push(m)
    real.push(byMonth.get(m)! / d.value)
  }
  const dCur = deflatorAt(cur.date, cpi)!
  const curReal = cur.price / dCur.value
  const pct = real.filter((r) => r <= curReal).length / real.length
  const lean = valueScore(pct, t)
  const stance = lean === 1 ? 'buy' : lean === -1 ? 'restrict' : 'neutral'
  const current = { ...cur, real: curReal, cpiStamp: dCur.date }
  const carried = cpiCarried.length > 0 ? ` · ${CPI_SERIES} of an earlier month for ${cpiCarried.join(', ')} (not usable on ${asOf} or never stored)` : ''
  const chip = { ...base.chip, source: `${input.source}${carried}` }
  const text = `${ordinal(pct * 100)} percentile: ${fmtNum(cur.price)} USD/t (${cur.label}, ${cur.date}) vs the ${n} months ${monthLabel(from)} → ${monthLabel(to)} in real terms (${CPI_SERIES} through ${monthLabel(cpiThrough)}); buy at or below the ${ordinal(t.buyPct * 100)}, hold the minimum at or above the ${ordinal(t.restrictPct * 100)}`
  const out = { pct, current, window, cpiThrough, cpiCarried }
  if (input.unscoredReason != null) {
    // A proxy chip: the percentile is shown, but no trigger is served (stance null), so no rule or alert reads it.
    return { ...base, ...out, gated: true, score: null, gateReason: input.unscoredReason, stance: null, chip: { ...chip, value: `${text} — proxy, not scored: ${input.unscoredReason}`, stance: 'neutral' } }
  }
  return { ...base, ...out, gated: false, score: lean, gateReason: null, stance, chip: { ...chip, value: text, stance: stanceFor(lean) } }
}

/** The stamp's month of a monthly cash series point ('2026-09-01' → '2026-09'). */
const monthOfStamp = (d: string): string => d.slice(0, 7)

/**
 * The value component of a line at an as-of (header): one contract_bars read (the 48-month window and
 * the current settle, judged stale against the as-of or the covering contract's last trade), the CPI rows
 * and the versioned policy's thresholds; malt from PBARLUSDM (shown, not scored); molasses and ethanol
 * gated. Reads only.
 */
export function readValueSignal(line: ProcCommodityId, asOf: string, opts: { policy?: ProcPolicy; bars?: readonly TargetBar[] } = {}): ValueSignal {
  assertAsOf(asOf, 'readValueSignal: asOf')
  const thresholds = valueThresholds(opts.policy ?? currentPolicy().policy)
  const ref = lineReference(line)
  const lag = macroLagDays(CPI_SERIES)
  const windowStart = addMonths(monthOf(asOf), -(VALUE_LOOKBACK_MONTHS + 3))
  const cpi = readMacro(CPI_SERIES, `${addMonths(windowStart, -12)}-01`).map((p) => ({ date: p.date, value: p.value }))
  const cpiSource = `${CPI_SERIES} (fred) usable ${lag} days after its stamp`
  if (ref.kind === 'none') {
    const why = `${ref.note}: no value signal`
    return valueSignal({ asOf, months: [], current: null, currentMissing: why, cpi: [], cpiLagDays: lag, thresholds, label: 'Inflation-adjusted price percentile', source: 'no free price series', modeled: false })
  }
  if (ref.kind === 'cash') {
    const seriesLag = macroLagDays(ref.series)
    const points = readMacro(ref.series, `${windowStart}-01`).filter((p) => Number.isFinite(p.value) && p.value > 0)
    const usable = points.filter((p) => availableAt({ publicationLagDays: seriesLag }, p.date) <= asOf)
    const last = usable.reduce<(typeof usable)[number] | null>((m, p) => (m == null || p.date > m.date ? p : m), null)
    return valueSignal({
      asOf,
      months: points.map((p) => ({ month: monthOfStamp(p.date), value: p.value })),
      current: last ? { price: last.value, date: last.date, label: `${ref.series} ${monthLabel(last.date)} (IMF monthly average)` } : null,
      currentMissing: `no ${ref.series} value usable on ${asOf} (stamp + ${seriesLag} days)`,
      cpi,
      cpiLagDays: lag,
      thresholds,
      label: `${ref.series} 4-year inflation-adjusted percentile (proxy)`,
      source: `macro_series ${ref.series} (fred, usable ${seriesLag} days after its stamp) · ${cpiSource}`,
      modeled: true,
      unscoredReason: `${ref.series} is a proxy (${ref.note})`,
    })
  }
  const root = ref.root
  const asset = PROC_COMMODITIES[line].asset
  const bars = opts.bars ?? readRootContractBars(root, asOf, { from: windowStart })
  const series = priceTargetSeries(line, { asOf, bars })
  const coverMonth = tradingCoverMonth(root, monthOf(asOf))
  const symbol = contractSymbol(root, coverMonth)
  const settle = lastBarOnOrBefore(barsBySymbol(bars).get(symbol), asOf)
  const price = settle ? usdPerTonne(asset, settle.close) : null
  // The date a fresh settle would carry (header): the as-of, or the covering contract's last trade when earlier.
  const lastTrade = contractExpiry(root, Number(coverMonth.slice(5, 7)), Number(coverMonth.slice(0, 4)))?.lastTrade ?? null
  const freshBy: ValueFreshBy = lastTrade != null && isCalendarDate(lastTrade) && lastTrade < asOf ? { date: lastTrade, what: `${symbol}'s last trade`, fix: CONTRACT_BARS_FIX } : { date: asOf, what: 'the as-of', fix: CONTRACT_BARS_FIX }
  let currentMissing = `no ${symbol} settle on or before ${asOf} in contract_bars (the contract covering ${monthOf(asOf)})`
  if (settle == null) {
    // No settle of the covering contract: a stale ROOT is named beside it (the window count would hide it).
    const latest = bars.reduce<TargetBar | null>((m, b) => (b.date <= asOf && (m == null || b.date > m.date) ? b : m), null)
    const stale = latest ? valueStaleReason({ date: latest.date, label: `${root} bar in contract_bars (${latest.symbol})` }, freshBy) : null
    if (stale != null) currentMissing = `${currentMissing}; ${stale}`
  }
  return valueSignal({
    asOf,
    months: series.months.map((m) => ({ month: m.month, value: m.y })),
    current: settle && price != null ? { price, date: settle.date, label: `${symbol} settle` } : null,
    currentMissing,
    freshBy,
    cpi,
    cpiLagDays: lag,
    thresholds,
    label: `${root} 4-year inflation-adjusted percentile${ref.kind === 'proxy' ? ' (proxy)' : ''}`,
    source: `contract_bars ${root} (monthly mean of the covering contract, USD/t; ${symbol} settle for the current price) · ${cpiSource}${ref.kind === 'proxy' ? ` · ${ref.note}` : ''}`,
    modeled: ref.kind === 'proxy',
  })
}
