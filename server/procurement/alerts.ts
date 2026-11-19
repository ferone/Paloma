// Alerts engine of the Commodity Procurement module: one pass over the current ladders, the book,
// the latest group mark, the prices and the policy events raises the rows the overview and the
// alert inbox show, deduplicated by key, and resolves the rows whose condition cleared. Decisions a
// reader must know:
// - Cell alerts repeat the pure ladder's verdicts, never re-judged here: below_min / above_max /
//   p10_cap / hedge_ceiling come from `cell.breaches` (judged against the EFFECTIVE corridor) and
//   `coverage_capped` from the status. A capped cell inside its lowered corridor raises the info
//   only; one under the lowered floor raises the info and the breach. The top-up target named by
//   every message and payload is the effective minimum, never the band minimum the P10 cap lowered,
//   and a maximum the P10 cap lowered is named as such.
// - Two percentages a message compares print with the same decimals: one, or as many more as it
//   takes for figures that differ to read apart (pctApart, at most four) — a breach never reads
//   '95.0 % exceeds the P10 cap of 95.0 %'. A breach over or under a limit also says its tonnes
//   ('by 2 t', '2 t over', '4 t to fix'; 'less than 1 t' for a fraction). Wording only: no tolerance.
// - The time trigger fires for a cell of the next two months (M0-2) sitting under its effective
//   floor when the as-of is within hardRules.timeTriggerBizDays business days (Mon–Fri, no holiday
//   calendar) of the end of the as-of month: the ratable top-up deadline the hard rule names.
// - Keys are `<kind>:<line>:<month>`; where a line-month cannot name the subject the third slot
//   carries the id the row is about (a policy event, an FX hedge, a price root, the FX pair), so two
//   events of one line or two hedges never collapse into one row. The commodity column keeps its
//   foreign key: a root-level or FX-level row names the root's first line or no line at all.
// - data_stale is judged on the settles the ladders, the strip, the hedge MTM and the covering
//   contracts actually price off: the newest observation date of a root's contract months
//   (prices.ts newestObservationDate: contract_bars, the KE Yahoo rows or the dated snapshots), one
//   row per root; a root with no settle stored is missing. The continuous front (prices_daily
//   'ZC=F') is a different series and rides in the payload as information only — a fresh front
//   never masks a stale strip. The FX row judges the one resolver's quote. Nothing stored is stale,
//   and the fix sentence names what refreshes THAT root (the Yahoo mirror, or the snapshots /
//   Databento import for ICE sugar, whose months Yahoo never stores).
// - The as-of must be a real calendar date (the hub's isCalendarDate): the pure ladder checks the
//   month only, so calendarDateOf() rejects a day overflow ('2026-02-30') before any read (the mark
//   job's params use the hub's isoDateSchema before any write).
// - Idempotent: raiseAlert refreshes the open row with the same key (its id, raisedAt, tag and
//   acknowledgement ride on; the message and payload follow the figures that moved), and every open
//   row of a kind this engine owns whose key did not fire is resolved. The two value triggers are
//   Stage 9's: never raised, never resolved here.
// - A raised row carries the book's tag — 'DEMO' when the book (requirements, contracts, hedges,
//   stock) is entirely DEMO, else 'live' — unless the caller names one. An open row keeps the tag of
//   its first raise while its key fires (the Alert type carries no tag to re-judge): a DEMO row that
//   keeps firing after the book turned live stays DEMO until its condition clears or the demo is
//   cleared (deleteDemoRows), after which the next pass raises it again as live.
// - A caller's coverage (the mark job's) is taken as given: the response carries no scope, so it
//   must be the whole-scope, default-horizon ladder of every line (coverageFor({ asOf })); the date,
//   the set of lines and the horizon are checked, an entity or scenario scope cannot be.
import {
  ALERT_KINDS,
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  addMonths,
  commoditiesForAsset,
  isCalendarDate,
  isFxHedge,
  isoDateSchema,
  monthOf,
  optionsPolicy,
  type Alert,
  type AlertKind,
  type Contract,
  type CoverageCell,
  type CoverageLadder,
  type CoverageResponse,
  type HedgeRoot,
  type ProcCommodityId,
  type ProcPolicy,
} from '../../shared/procurement.js'
import { futuresProduct } from '../../shared/universe.js'
import { optionExpiry } from '../../shared/procurement/optionExpiry.js'
import { businessDaysBetween } from '../../shared/procurement/optionLifecycle.js'
import { DEFAULT_HORIZON_MONTHS, coverageFor } from './coverage.js'
import { FX_FIX, dateOf, fxRate } from './fx.js'
import { frontPrice, newestObservationDate, rootOf } from './prices.js'
import {
  currentPolicy,
  demoCounts,
  ensureProcurement,
  listContracts,
  listGroupMarks,
  listHedges,
  listInventory,
  listPolicyEvents,
  listRequirements,
  openAlerts,
  raiseAlert,
  resolveAlertsNotIn,
  withTransaction,
  type AlertInput,
  type ProcTag,
} from './repo.js'

export { acknowledgeAlert, listAlerts, openAlerts } from './repo.js'

/** A price or FX observation older than this many calendar days at the as-of is stale. */
export const STALE_DAYS = 5
/** Months ahead (inclusive, the M0-2 bucket) the time trigger watches. */
export const TIME_TRIGGER_MONTHS = 2
/** Kinds this engine raises and resolves; the value triggers (Stage 9) are left alone. */
export const OWNED_KINDS: readonly AlertKind[] = ALERT_KINDS.filter((k) => !k.startsWith('value_trigger'))

/**
 * What refreshes a root's settles: the Yahoo mirror for a root whose listed months it stores (the
 * universe products, and KE's .CBT months), else — ICE sugar, `yahooMonths: false` — the module's
 * dated snapshots or the sibling repo's Databento bars.
 */
export function settleFix(root: HedgeRoot): string {
  if (futuresProduct(root)?.yahooMonths === false) return `record dated ${root} settles in proc_price_snapshots (repo upsertPriceSnapshots) or import its Databento bars from the sibling repo (npm run data:import-cf -- cf=<its data dir> roots=${root}, a dry run until confirm=yes)`
  return 'run npm run data:yahoo'
}

/** The hub's isoDateSchema (an ISO date that is also a calendar date), kept under the name the callers of this engine use. */
export const calendarDateSchema = isoDateSchema

/** The date part of an as-of (a datetime is truncated), checked to be a calendar date; throws naming the input otherwise. */
export function calendarDateOf(asOf: string): string {
  const d = dateOf(asOf)
  if (!isCalendarDate(d)) throw new Error(`as-of must be a calendar date (got ${asOf})`)
  return d
}

export interface AlertRecompute {
  /** Rows created by this pass (an open row with the same key is refreshed in place, not counted). */
  raised: number
  /** Open rows of an owned kind whose key did not fire, resolved by this pass. */
  resolved: number
  /** Every open row after the pass, newest first. */
  open: Alert[]
}

export interface RecomputeOptions {
  /**
   * A coverageFor result for the same as-of over EVERY line, at the default horizon and over the
   * WHOLE scope — no entityId, no scenario: the mark job's `coverageFor({ asOf })` — used as given
   * instead of laddering again. The response carries no scope, so an entity- or scenario-scoped
   * ladder cannot be told apart here (the alerts would be judged on one unit's book and the other
   * lines' alerts resolved): that is the caller's contract. The date, the lines and the horizon
   * are checked.
   */
  coverage?: CoverageResponse
  /** Tag of the rows raised; default the book's (bookTag). */
  tag?: ProcTag
}

/** One condition that holds at the as-of: the row to raise (tag and raisedAt added at write time). */
type Firing = Omit<AlertInput, 'raisedAt' | 'tag'>

const today = (): string => new Date().toISOString().slice(0, 10)
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const key = (kind: AlertKind, line: ProcCommodityId | null, third: string | null): string => `${kind}:${line ?? ''}:${third ?? ''}`
const pctAt = (x: number | null | undefined, dp: number): string => (x == null ? '—' : `${x.toFixed(dp)} %`)
const pct = (x: number | null | undefined): string => pctAt(x, 1)
const tonnes = (t: number): string => `${Math.round(t).toLocaleString('en-US')} t`
/** Tonnes over or short of a limit: whole tonnes, or 'less than 1 t' for a positive fraction that would print as 0 t. */
const tonnesBy = (t: number): string => (t > 0 && Math.round(t) === 0 ? 'less than 1 t' : tonnes(t))
const usd = (x: number): string => `US$${Math.round(x).toLocaleString('en-US')}`

/** The most decimals a compared percentage prints with: a float hair beyond them stays tied, and the tonnes say the rest. */
const MAX_PCT_DECIMALS = 4

/** The decimals two compared percentages print with: one, or as many more (up to MAX_PCT_DECIMALS) as figures that differ need to print differently. PURE. */
function apartDecimals(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || a === b) return 1
  let dp = 1
  while (dp < MAX_PCT_DECIMALS && a.toFixed(dp) === b.toFixed(dp)) dp++
  return dp
}

/** Two percentages a message compares, at the same decimals (apartDecimals): '95.02 %' against '95.00 %', never '95.0 %' against '95.0 %'. PURE. */
export function pctApart(a: number | null | undefined, b: number | null | undefined): [string, string] {
  const dp = apartDecimals(a, b)
  return [pctAt(a, dp), pctAt(b, dp)]
}

/** Pesos for a summary line or a message: ₱1.23 B, ₱45.6 M, ₱12,345. */
export function formatPhp(x: number): string {
  const abs = Math.abs(x)
  if (abs >= 1e9) return `₱${(x / 1e9).toFixed(2)} B`
  if (abs >= 1e6) return `₱${(x / 1e6).toFixed(1)} M`
  return `₱${Math.round(x).toLocaleString('en-US')}`
}

const utc = (date: string): number => {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/** Business days (Mon–Fri, no holiday calendar) strictly after `date` up to and including the last day of its month. */
export function businessDaysToMonthEnd(date: string): number {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  let n = 0
  for (let day = d + 1; day <= last; day++) {
    const w = new Date(Date.UTC(y, m - 1, day)).getUTCDay()
    if (w !== 0 && w !== 6) n++
  }
  return n
}

/**
 * The tag a row written about the book carries: 'DEMO' when the book (requirements, contracts,
 * hedges, stock counts) holds DEMO rows and no live ones, else 'live'. The demo database is tagged
 * whole by its seed, so a mark or an alert on it is DEMO too and clears with it.
 */
export function bookTag(): ProcTag {
  const demo = demoCounts()
  const demoBook = (demo.proc_requirements ?? 0) + (demo.proc_contracts ?? 0) + (demo.proc_hedges ?? 0) + (demo.proc_inventory ?? 0)
  if (demoBook === 0) return 'live'
  const liveBook = listRequirements({ tag: 'live' }).length + listContracts({ tag: 'live' }).length + listHedges({ tag: 'live' }).length + listInventory({ tag: 'live' }).length
  return liveBook === 0 ? 'DEMO' : 'live'
}

// ---------------------------------------------------------------------------
// Coverage cells: corridor verdicts, hard rules, the time trigger
// ---------------------------------------------------------------------------

/** The figures every cell alert carries. */
function cellFigures(c: CoverageCell): Record<string, unknown> {
  return {
    bucket: c.bucket,
    monthsAhead: c.monthsAhead,
    r10: c.r10,
    r50: c.r50,
    priceProtectedT: c.priceProtectedT,
    pct: c.pct.priceProtected,
    derivativePct: c.pct.derivative,
    bandMinPct: c.band?.minPct ?? null,
    bandMaxPct: c.band?.maxPct ?? null,
    p10CapPct: c.p10CapPct,
    effectiveMinPct: c.effectiveMinPct,
    effectiveMaxPct: c.effectiveMaxPct,
    status: c.status,
    breaches: c.breaches,
    sourceUsed: c.sourceUsed,
  }
}

/** Tonnes to buy or fix to reach the effective floor (0 when at or above it). */
const shortfallT = (c: CoverageCell): number => (c.effectiveMinPct == null ? 0 : Math.max(0, (c.effectiveMinPct / 100) * c.r50 - c.priceProtectedT))

function cellFirings(ladder: CoverageLadder, policy: ProcPolicy, bizDaysLeft: number): Firing[] {
  const line = ladder.commodity
  const out: Firing[] = []
  for (const c of ladder.cells) {
    if (c.r50 <= 0 || c.pct.priceProtected == null) continue
    const at = `${label(line)} ${c.month}`
    const figures = cellFigures(c)
    const lowered = c.status === 'capped' || (c.band != null && c.effectiveMinPct != null && c.effectiveMinPct < c.band.minPct)
    // The floor and the maximum as a message words them, each around the figure text its comparison printed (pctApart).
    const floorOf = (min: string): string => (lowered ? `${min} effective minimum (the ${c.bucket} band minimum of ${pct(c.band?.minPct)} lowered by the P10 cap)` : `${min} minimum of the ${c.bucket} band`)
    const loweredMax = c.band != null && c.effectiveMaxPct != null && c.effectiveMaxPct < c.band.maxPct
    const maxOf = (max: string): string => (loweredMax ? `${max} effective maximum (the ${c.bucket} band maximum of ${pct(c.band?.maxPct)} lowered by the P10 cap)` : `${max} maximum of the ${c.bucket} band`)
    const [coverVsMin, minText] = pctApart(c.pct.priceProtected, c.effectiveMinPct)
    const row = (kind: AlertKind, severity: Alert['severity'], message: string, extra: Record<string, unknown> = {}): Firing => ({ kind, severity, commodity: line, month: c.month, dedupeKey: key(kind, line, c.month), message, payload: { ...figures, ...extra } })

    if (c.status === 'capped') {
      // the lowered corridor is the cap itself, so it prints at the decimals that tell the cap from the band minimum
      const dp = apartDecimals(c.p10CapPct, c.band?.minPct)
      out.push(row('coverage_capped', 'info', `${at}: the P10 cap (${pctAt(c.p10CapPct, dp)}) sits below the ${c.bucket} band minimum (${pctAt(c.band?.minPct, dp)}) — the corridor is lowered to ${pctAt(c.effectiveMinPct, dp)}–${pctAt(c.effectiveMaxPct, dp)}; not a breach by itself`))
    }
    if (c.breaches.includes('below_min')) {
      out.push(row('coverage_below_min', 'breach', `${at}: price-protected ${coverVsMin} of P50 is below the ${floorOf(minText)} — ${tonnesBy(shortfallT(c))} to fix`, { targetPct: c.effectiveMinPct, shortfallT: shortfallT(c) }))
    }
    if (c.breaches.includes('above_max')) {
      const excessT = Math.max(0, c.priceProtectedT - ((c.effectiveMaxPct ?? 0) / 100) * c.r50)
      const [cover, maxText] = pctApart(c.pct.priceProtected, c.effectiveMaxPct)
      out.push(row('coverage_above_max', 'watch', `${at}: price-protected ${cover} of P50 exceeds the ${maxOf(maxText)} — ${tonnesBy(excessT)} over`, { excessT }))
    }
    if (c.breaches.includes('p10_cap')) {
      const excessT = Math.max(0, c.priceProtectedT - c.r10)
      const [cover, capText] = pctApart(c.pct.priceProtected, c.p10CapPct)
      out.push(row('p10_cap_breach', 'breach', `${at}: price-protected ${cover} of P50 (${tonnes(c.priceProtectedT)}) exceeds the P10 cap of ${capText} (${tonnes(c.r10)} low case) by ${tonnesBy(excessT)} — hard rule, never overridable`, { excessT }))
    }
    const ceiling = policy.hedgeCeilingPct[line]
    if (c.breaches.includes('hedge_ceiling') && ceiling) {
      const excessT = Math.max(0, c.derivativeT - (ceiling.pct / 100) * c.r50)
      const [cover, ceilingText] = pctApart(c.pct.derivative, ceiling.pct)
      out.push(
        row('hedge_ceiling', 'breach', `${at}: derivative cover ${cover} of P50 exceeds the hedge ceiling (${ceiling.basis}) of ${ceilingText} by ${tonnesBy(excessT)} — ${ceiling.source}`, {
          ceilingPct: ceiling.pct,
          ceilingBasis: ceiling.basis,
          ceilingSource: ceiling.source,
          includesPhysicalForwards: ceiling.includesPhysicalForwards,
          derivativeT: c.derivativeT,
          excessT,
        }),
      )
    }
    if (c.monthsAhead <= TIME_TRIGGER_MONTHS && c.effectiveMinPct != null && c.pct.priceProtected < c.effectiveMinPct && bizDaysLeft <= policy.hardRules.timeTriggerBizDays) {
      out.push(
        row('time_trigger', 'watch', `${at}: ${bizDaysLeft} business day${bizDaysLeft === 1 ? '' : 's'} to month end and cover is ${coverVsMin} against the ${floorOf(minText)} — top up ${tonnesBy(shortfallT(c))} to ${minText}`, {
          targetPct: c.effectiveMinPct,
          topUpT: shortfallT(c),
          bizDaysLeft,
          timeTriggerBizDays: policy.hardRules.timeTriggerBizDays,
        }),
      )
    }
  }
  return out
}

/**
 * Options program Stage 6: an OPEN option inside its decision window — the policy's expiryWarnDays business days before its
 * last trading day — or past it and still open, as a time_trigger alert (the kind the time rules share; no new kind, no
 * table rebuild). A collar fires once, by its bought leg. The message names the expiry date and where the decision is
 * shown (Strategy › Monthly plan, Expiry watch, which judges lapse, sell, exercise or assignment at today's settle).
 */
function optionFirings(d: string, policy: ProcPolicy): Firing[] {
  const warn = optionsPolicy(policy).expiryWarnDays
  const out: Firing[] = []
  for (const h of listHedges({ status: ['open'] })) {
    if (h.side !== 'buy' || (h.instrument !== 'option_call' && h.instrument !== 'option_put')) continue
    const expiry = h.optionExpiry ?? optionExpiry(h.root, h.contractMonth)?.lastTrade ?? null
    if (expiry == null) continue
    const left = businessDaysBetween(d, expiry)
    if (left > warn) continue
    const kind = h.structureKind === 'collar' ? 'collar' : h.instrument === 'option_call' ? 'call' : 'put'
    const what = `${label(h.commodity)} ${kind} ${h.id} (${h.lots} lots ${h.root} ${h.contractMonth}${h.strike != null ? `, strike ${h.strike}` : ''})`
    const past = d > expiry
    out.push({
      kind: 'time_trigger',
      severity: past ? 'breach' : 'watch',
      commodity: h.commodity,
      month: h.linkedMonths[0]?.month ?? null,
      // Its own key once past: an open alert keeps its severity, so the watch resolves and the breach is raised fresh.
      dedupeKey: key('time_trigger', h.commodity, `option:${h.id}${past ? ':expired' : ''}`),
      message: past
        ? `${what} expired on ${expiry} and is still open: record the exchange's outcome with Settle at expiry on Book › Positions (Strategy › Monthly plan, Expiry watch, says what it was)`
        : `${what} expires ${expiry}: decide whether to exercise, sell or let it lapse — the advice on Strategy › Monthly plan (Expiry watch), the action on Book › Positions`,
      payload: { hedgeId: h.id, expiry, bizDaysLeft: left, expiryWarnDays: warn },
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Book and mark rules: origin concentration, budget at risk, FX documentation
// ---------------------------------------------------------------------------

/** One origin above hardRules.originMaxShare of the line's approved and open tonnes delivering in the 12 months from the as-of month. */
function originFiring(line: ProcCommodityId, asOfMonth: string, policy: ProcPolicy): Firing | null {
  const to = addMonths(asOfMonth, 11)
  const rows = listContracts({ commodity: line, status: ['approved', 'open'], deliveryFrom: asOfMonth, deliveryTo: to })
  const totalT = rows.reduce((s, c) => s + c.quantityT, 0)
  if (totalT <= 0) return null
  const byOrigin = new Map<string, Contract[]>()
  for (const c of rows) byOrigin.set(c.origin, [...(byOrigin.get(c.origin) ?? []), c])
  const [origin, own] = [...byOrigin.entries()].sort((a, b) => sumT(b[1]) - sumT(a[1]))[0]
  const share = sumT(own) / totalT
  if (share <= policy.hardRules.originMaxShare) return null
  const [shareText, limitText] = pctApart(100 * share, 100 * policy.hardRules.originMaxShare)
  return {
    kind: 'origin_concentration',
    severity: 'watch',
    commodity: line,
    month: null,
    dedupeKey: key('origin_concentration', line, null),
    message: `${label(line)}: ${origin} supplies ${shareText} of the ${tonnes(totalT)} contracted for ${asOfMonth}–${to} (approved and open), above the ${limitText} origin limit`,
    payload: { origin, sharePct: 100 * share, tonnes: sumT(own), totalT, maxSharePct: 100 * policy.hardRules.originMaxShare, from: asOfMonth, to, contractIds: own.map((c) => c.id) },
  }
}

const sumT = (rows: Contract[]): number => rows.reduce((s, c) => s + c.quantityT, 0)

/** The latest group mark dated on or before the as-of carries a budget-at-risk above hardRules.budgetAtRiskMax. */
function budgetFiring(asOf: string, policy: ProcPolicy): Firing | null {
  const mark = listGroupMarks().filter((g) => g.asOf <= asOf).at(-1)
  const bar = mark?.risk.budgetAtRisk
  if (!mark || bar == null || bar <= policy.hardRules.budgetAtRiskMax) return null
  const budget = mark.risk.budgetPhp
  const [barText, limitText] = pctApart(100 * bar, 100 * policy.hardRules.budgetAtRiskMax)
  return {
    kind: 'budget_at_risk',
    severity: 'breach',
    commodity: null,
    month: null,
    dedupeKey: key('budget_at_risk', null, null),
    message: `Budget at risk: ${barText} probability that the ${mark.risk.horizonMonths}-month cost exceeds the budget${budget == null ? '' : ` of ${formatPhp(budget)}`} (mark of ${mark.asOf}, P95 ${formatPhp(mark.risk.p95Php)}), above the ${limitText} limit`,
    payload: { budgetAtRisk: bar, budgetAtRiskMax: policy.hardRules.budgetAtRiskMax, markAsOf: mark.asOf, budgetPhp: budget, expectedCostPhp: mark.risk.expectedCostPhp, p95Php: mark.risk.p95Php, cfar95Php: mark.risk.cfar95Php },
  }
}

/** Approved and open FX legs at or above the BSP documentation threshold whose documents are not recorded as met. */
function fxDocFirings(policy: ProcPolicy): Firing[] {
  const threshold = policy.fx.docThresholdUsd
  const out: Firing[] = []
  for (const h of listHedges({ status: ['approved', 'open'] })) {
    if (!isFxHedge(h) || h.notionalUsd == null || h.notionalUsd < threshold || h.docThresholdMet === true) continue
    out.push({
      kind: 'fx_doc_threshold',
      severity: 'watch',
      commodity: h.commodity,
      month: h.contractMonth,
      dedupeKey: key('fx_doc_threshold', h.commodity, h.id),
      message: `${h.id}: ${h.instrument} of ${usd(h.notionalUsd)} (${h.status}) is at or above the BSP documentation threshold of ${usd(threshold)} and its supporting documents are ${h.docThresholdMet == null ? 'not recorded' : 'recorded as not met'}`,
      payload: { hedgeId: h.id, instrument: h.instrument, status: h.status, notionalUsd: h.notionalUsd, docThresholdUsd: threshold, docThresholdMet: h.docThresholdMet, counterparty: h.counterparty, tradeDate: h.tradeDate },
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Calendar and freshness: policy events, stale prices and FX
// ---------------------------------------------------------------------------

/** Policy events whose effective date lies between the as-of and alertDaysBefore days ahead of it. */
function eventFirings(asOf: string): Firing[] {
  const out: Firing[] = []
  for (const e of listPolicyEvents()) {
    const from = e.effectiveFrom.slice(0, 10)
    const days = daysBetween(asOf, from)
    if (days < 0 || days > e.alertDaysBefore) continue
    out.push({
      kind: 'policy_event',
      severity: 'info',
      commodity: e.commodity,
      month: monthOf(from),
      dedupeKey: key('policy_event', e.commodity, e.id),
      message: `${e.title} — effective ${from} (${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}); ${e.source}`,
      payload: { eventId: e.id, eventKind: e.kind, effectiveFrom: e.effectiveFrom, effectiveTo: e.effectiveTo, daysUntil: days, alertDaysBefore: e.alertDaysBefore, value: e.value, source: e.source, sourceUrl: e.sourceUrl, confidence: e.confidence },
    })
  }
  return out
}

/** Stale or missing settles per price root (the root's first line in display order carries the row) and a stale or missing USD/PHP quote. */
function staleFirings(asOf: string): Firing[] {
  const byRoot = new Map<HedgeRoot, ProcCommodityId[]>()
  for (const line of PROC_ASSETS.flatMap(commoditiesForAsset)) {
    if (PROC_COMMODITIES[line].priceBasis === 'none') continue
    const root = rootOf(line)
    if (root) byRoot.set(root, [...(byRoot.get(root) ?? []), line])
  }
  const out: Firing[] = []
  for (const [root, lines] of byRoot) {
    const newest = newestObservationDate(root, asOf)
    const age = newest == null ? null : daysBetween(newest, asOf)
    if (age != null && age <= STALE_DAYS) continue
    const names = lines.map(label).join(', ')
    const fix = settleFix(root)
    out.push({
      kind: 'data_stale',
      severity: 'watch',
      commodity: lines[0],
      month: null,
      dedupeKey: key('data_stale', lines[0], root),
      message: newest == null ? `${root}: no settle stored on or before ${asOf} (${names}) — ${fix}` : `${root} settles are stale: the newest ${root} contract settle on or before ${asOf} is dated ${newest}, ${age} days old (${names}) — ${fix}`,
      payload: { root, lines, newest, ageDays: age, maxAgeDays: STALE_DAYS, frontAsOf: frontPrice(root, asOf)?.asOf ?? null, fix },
    })
  }
  const fx = fxRate(asOf)
  const fxAge = fx?.asOf == null ? null : daysBetween(fx.asOf, asOf)
  if (fxAge == null || fxAge > STALE_DAYS) {
    out.push({
      kind: 'data_stale',
      severity: 'watch',
      commodity: null,
      month: null,
      dedupeKey: key('data_stale', null, 'USDPHP'),
      message: fx == null ? `no USD/PHP rate stored on or before ${asOf} — ${FX_FIX}` : `USD/PHP is stale: ${fx.source} dated ${fx.asOf}, ${fxAge} days old — ${FX_FIX}`,
      payload: { pair: 'USDPHP', source: fx?.source ?? null, newest: fx?.asOf ?? null, ageDays: fxAge, maxAgeDays: STALE_DAYS, fix: FX_FIX },
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

/** The ladders the pass judges: the caller's whole-scope, default-horizon coverage for the same as-of (RecomputeOptions), else a fresh one over every line. */
function laddersFor(asOf: string, given: CoverageResponse | undefined): CoverageResponse {
  if (!given) return coverageFor({ asOf })
  const cells = DEFAULT_HORIZON_MONTHS + 1
  for (const l of given.ladders) {
    if (l.asOf !== asOf) throw new Error(`recomputeAlerts: the given coverage is as of ${l.asOf}, not ${asOf}`)
    if (l.cells.length !== cells) throw new Error(`recomputeAlerts: the given coverage of ${l.commodity} spans ${l.cells.length} months, not the default ${cells} (a shorter ladder would resolve the alerts of the months it lacks)`)
  }
  const lines = new Set(given.ladders.map((l) => l.commodity))
  const missing = PROC_COMMODITY_IDS.filter((c) => !lines.has(c))
  if (missing.length) throw new Error(`recomputeAlerts: the given coverage lacks ${missing.join(', ')} (every line is needed, or alerts of the missing lines would be resolved)`)
  return given
}

/**
 * One alerts pass at `asOf` (today when omitted; a datetime is truncated): every condition above is
 * evaluated on the ladders of every line, the book, the latest group mark, the prices and the policy
 * events, then — in one transaction — each firing condition raises its row (an open row with the same
 * key is kept) and every open row of an owned kind whose key did not fire is resolved. Value
 * triggers are never touched. Throws on an as-of that is not a calendar date, or a coverage of
 * another date, horizon or set of lines.
 */
export function recomputeAlerts(asOf: string = today(), opts: RecomputeOptions = {}): AlertRecompute {
  ensureProcurement()
  const d = calendarDateOf(asOf)
  const coverage = laddersFor(d, opts.coverage)
  const policy = currentPolicy().policy
  const bizDaysLeft = businessDaysToMonthEnd(d)
  const asOfMonth = monthOf(d)
  const budget = budgetFiring(d, policy)
  const firings: Firing[] = [
    ...coverage.ladders.flatMap((l) => cellFirings(l, policy, bizDaysLeft)),
    ...coverage.ladders.flatMap((l) => originFiring(l.commodity, asOfMonth, policy) ?? []),
    ...(budget ? [budget] : []),
    ...fxDocFirings(policy),
    ...optionFirings(d, policy),
    ...eventFirings(d),
    ...staleFirings(d),
  ]
  const tag = opts.tag ?? bookTag()
  const before = new Set(openAlerts().map((a) => a.id))
  return withTransaction(() => {
    let raised = 0
    for (const f of firings) if (!before.has(raiseAlert({ ...f, tag }).id)) raised++
    const resolved = resolveAlertsNotIn(
      firings.map((f) => f.dedupeKey),
      [...OWNED_KINDS],
    )
    return { raised, resolved, open: openAlerts() }
  })
}
