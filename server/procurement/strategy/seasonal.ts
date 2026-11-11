// Strategy engine (Stage 9, S9-2, decision 3 of data/scratch/stage9/facts.md): the SEASONAL signal —
// buy before a window in which prices tend to rise, defer until a window in which they tend to fall.
// Decisions a reader must know:
// - Windows are the quant engine's for `<root>.out` (readSeasonalityDetail: the top windows found on
//   PRIOR seasons only, calendar day-of-year axis, never wrapping the year). A 'long' window (prices
//   rise inside it) is a buy_before window; a 'short' one (prices fall) is a defer_until window.
// - Validation (decision 3): one status for every window of the root — the INSTRUMENT walk-forward of
//   the seasonal-window strategy (SeasonalityDetail.oos), labelled "instrument walk-forward
//   (seasonal-window strategy)". No per-window test exists. A window counts only when that status is
//   'passed'; otherwise the component is GATED (score null, out of Σ w) with the status and its reason.
//   Passed with no qualifying window → 0, not gated.
// - Score (decision 6): +1 when a counting buy_before window is active at the as-of or starts within 30
//   days, −1 when a counting defer_until window is active; both at once cancel to 0 (said in the chip).
//   Active / within-30-days are recomputed from the as-of and the window's entry and exit days (the
//   stored `active` is the quant run's day): the window's occurrence is this year's while its exit is
//   not past, else next year's, so a January window seen in late December is "starting soon".
// - BuyWindow mapping (frozen): entryMonth / exitMonth = the calendar months of that occurrence;
//   meanPct = the mean over the window's years of the % price move from entry to exit, read on the
//   rebased per-year paths as a ratio ((1 + exit/100) ÷ (1 + entry/100) − 1) — the price move's own
//   sign, negative when prices fall into the window (strat:112; the fixture's harvest low is −6.2 %);
//   winRate and years as the quant engine stores them; oos = the instrument status. A window whose mean
//   move cannot be read is left out of the list (counted in `notes`). A window whose mean move runs
//   against its side (a short window whose years rose on average — the quant engine picks windows on
//   prior seasons, the mean is over its recorded years) still scores by its side (decision 6 reads only
//   the days and the side, as the backtest folds do, whose mean may be unknown); its chip and `notes`
//   say so, never silently.
// - Point in time: a stored seasonality dated after the as-of (the later of its quant run's as-of and its
//   data-through, compared as dates) is look-ahead for a pinned as-of: the component is gated
//   ('untested', the reason), no window is listed and no block drawn — carry refuses a later quant read
//   the same way. At as-of = today the stored one is always on or before it.
// - Malt (a monthly cash series) is 'untested': "monthly cash series: no walk-forward in Stage 9".
//   Molasses and ethanol have no free price series. A futures line without a stored seasonality names
//   the job that computes it. Sugar and feed wheat read SB and ZW (proxies: the chip says so).
// - The decision backtest feeds the PURE core its own walk-forward fold (the window chosen on the
//   seasons before t, the status as of t): every field the score needs is plain data.
// PURE: windowOccurrence, windowMeanPct, seasonalInputsOf, seasonalSignal, seasonalBlockOf;
// readSeasonalSignal does the I/O.
import type { SeasonalityDetail, SeasonalWindowView, YearPath } from '../../../shared/quant.js'
import { PROC_COMMODITIES, monthOf, type ProcCommodityId } from '../../../shared/procurement.js'
import type { ValidationStatus } from '../../../shared/procurement/forecast.js'
import type { BuyWindow } from '../../../shared/procurement/strategy.js'
import type { SeasonalBlock } from '../../../shared/procurement-views.js'
import { readSeasonalityDetail } from '../../quant/store.js'
import { assertAsOf, fmtNum, fmtSigned, lineReference, stanceFor, type SignalComponent } from './skillGate.js'

/** A buy_before window counts when it starts within this many days (decision 6). */
export const SEASONAL_LEAD_DAYS = 30
/** What `BuyWindow.oos` is (decision 3). */
export const SEASONAL_OOS_LABEL = 'instrument walk-forward (seasonal-window strategy)'
/** Malt's state (decision 3). */
export const CASH_SEASONAL_REASON = 'monthly cash series: no walk-forward in Stage 9'
/** What computes a missing quant seasonality. */
export const SEASONAL_FIX = 'run quant.recompute (Data Center → Jobs) or npm run quant:recompute'

export type BuyerAction = 'buy_before' | 'defer_until'

/** One window as the PURE core reads it (the quant view, or a backtest fold). */
export interface SeasonalWindowInput {
  entryDoy: number
  exitDoy: number
  side: 'long' | 'short'
  /** Seasons the window was measured on; null for a fold that does not carry it. */
  years: number | null
  winRate: number | null
  /** Mean % move entry → exit (the price move's own sign); null when not read. */
  meanPct: number | null
  /** '22 Nov' — the quant engine's labels; null to derive from the occurrence's dates. */
  entryLabel?: string | null
  exitLabel?: string | null
}

/** The instrument status behind every window of a root (decision 3). */
export interface SeasonalOos {
  status: ValidationStatus
  reason: string
}

/** A window's current-or-next occurrence at an as-of. */
export interface WindowOccurrence {
  window: SeasonalWindowInput
  action: BuyerAction
  entryDate: string
  exitDate: string
  entryMonth: string
  exitMonth: string
  /** The as-of falls inside [entry, exit]. */
  active: boolean
  /** Days from the as-of to the entry when it is ahead; null when active. */
  startsInDays: number | null
}

const DAY_MS = 86_400_000
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
/** The date of a calendar day-of-year (the quant engine's leap-aware axis), clamped to the year's last day. PURE. */
export function dateOfDoy(year: number, doy: number): string {
  const d = Math.min(Math.max(1, Math.round(doy)), isLeap(year) ? 366 : 365)
  return new Date(Date.UTC(year, 0, d)).toISOString().slice(0, 10)
}
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
const dayLabel = (date: string): string => `${Number(date.slice(8, 10))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]}`

/** The window's occurrence at the as-of (header): this year's while its exit is not past, else next year's. PURE. */
export function windowOccurrence(w: SeasonalWindowInput, asOf: string): WindowOccurrence {
  const year = Number(asOf.slice(0, 4))
  let entry = dateOfDoy(year, w.entryDoy)
  let exit = dateOfDoy(year, w.exitDoy)
  if (exit < asOf) {
    entry = dateOfDoy(year + 1, w.entryDoy)
    exit = dateOfDoy(year + 1, w.exitDoy)
  }
  const active = entry <= asOf && asOf <= exit
  return {
    window: w,
    action: w.side === 'long' ? 'buy_before' : 'defer_until',
    entryDate: entry,
    exitDate: exit,
    entryMonth: monthOf(entry),
    exitMonth: monthOf(exit),
    active,
    startsInDays: active ? null : daysBetween(asOf, entry),
  }
}

/** Mean % move from entry to exit over the given years, from a price level per date (any positive scale); null when no year can be read. PURE. */
export function windowMeanPct(perYear: readonly { entryDate: string; exitDate: string }[], levelAt: (date: string) => number | null): number | null {
  const moves: number[] = []
  for (const y of perYear) {
    const a = levelAt(y.entryDate)
    const b = levelAt(y.exitDate)
    if (a != null && b != null && a > 0 && b > 0) moves.push((b / a - 1) * 100)
  }
  return moves.length === 0 ? null : moves.reduce((s, x) => s + x, 0) / moves.length
}

const dayOfYear = (date: string): number => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(Number(date.slice(0, 4)), 0, 1)) / DAY_MS) + 1

/** The PURE core's inputs from a stored quant seasonality: each window with its mean move read on the per-year paths, and the instrument status. PURE. */
export function seasonalInputsOf(detail: SeasonalityDetail): { windows: SeasonalWindowInput[]; oos: SeasonalOos } {
  const paths = new Map<number, Map<number, number>>()
  for (const y of [...detail.perYear, ...(detail.current ? [detail.current] : [])] as YearPath[]) paths.set(y.year, new Map(y.points.map((p) => [p.doy, p.value])))
  const levelAt = (date: string): number | null => {
    const v = paths.get(Number(date.slice(0, 4)))?.get(dayOfYear(date))
    if (v == null || !Number.isFinite(v)) return null
    if (detail.rebase === 'rebasePct') return 1 + v / 100
    if (detail.rebase === 'absolute') return v
    return null
  }
  const windows = detail.windows.map((w: SeasonalWindowView) => ({
    entryDoy: w.entryDoy,
    exitDoy: w.exitDoy,
    side: w.side,
    years: w.years,
    winRate: w.winRate,
    meanPct: windowMeanPct(w.perYear, levelAt),
    entryLabel: w.entryLabel,
    exitLabel: w.exitLabel,
  }))
  return { windows, oos: { status: detail.oos.status, reason: detail.oos.reason } }
}

export interface SeasonalSignalInput {
  asOf: string
  /** The series the windows were found on ('ZC'). */
  label: string
  windows: readonly SeasonalWindowInput[]
  oos: SeasonalOos
  source: string
  /** The last date of data behind the windows. */
  dataThrough: string | null
  /** A proxy read (sugar on SB, feed wheat on ZW): the chip says so. */
  proxyNote?: string | null
  /** A buy_before window counts when it starts within this many days (default SEASONAL_LEAD_DAYS). */
  leadDays?: number
  /** Why the line has no seasonal read at all (no stored seasonality, a cash series, no price series): gated with exactly this reason. */
  unavailable?: string | null
}

export interface SeasonalSignal extends SignalComponent {
  key: 'seasonal'
  oos: SeasonalOos
  /** The frozen windows (SeasonalBlock.windows), in the quant engine's order. */
  windows: BuyWindow[]
  occurrences: WindowOccurrence[]
  /** The occurrences that move the score (status passed only). */
  counting: WindowOccurrence[]
  notes: string[]
}

const labelsOf = (o: WindowOccurrence): { entry: string; exit: string } => ({ entry: o.window.entryLabel ?? dayLabel(o.entryDate), exit: o.window.exitLabel ?? dayLabel(o.exitDate) })
/** The window's mean move runs against its side: a long window whose years fell on average, a short one whose years rose (header). */
const againstSide = (w: SeasonalWindowInput): boolean => w.meanPct != null && (w.side === 'long' ? w.meanPct < 0 : w.meanPct > 0)
const moveText = (o: WindowOccurrence): string => {
  const w = o.window
  const against = againstSide(w) ? ` (against the window's ${w.side === 'long' ? 'rising' : 'falling'} side)` : ''
  const parts = [w.meanPct == null ? null : `${fmtSigned(w.meanPct, 1)} % mean move${against}`, w.winRate == null ? null : `${fmtNum(w.winRate * 100, 0)} % of ${w.years ?? '—'} years`]
  return parts.filter((p) => p != null).join(', ')
}

/**
 * The seasonal component at an as-of (header): gated unless the instrument status is passed; else +1 for
 * a buy_before window active or starting within the lead, −1 for an active defer_until window, 0 when
 * neither (or both). PURE: the caller passes windows found on data before its as-of.
 */
export function seasonalSignal(input: SeasonalSignalInput): SeasonalSignal {
  const asOf = assertAsOf(input.asOf, 'seasonalSignal: asOf')
  const lead = input.leadDays ?? SEASONAL_LEAD_DAYS
  const occurrences = input.windows.map((w) => windowOccurrence(w, asOf))
  const notes: string[] = []
  const windows: BuyWindow[] = []
  for (const o of occurrences) {
    const w = o.window
    if (w.meanPct == null || w.years == null || w.winRate == null) continue
    windows.push({ entryMonth: o.entryMonth, exitMonth: o.exitMonth, meanPct: Math.round(w.meanPct * 100) / 100, winRate: w.winRate, years: w.years, oos: input.oos.status })
  }
  const unread = occurrences.length - windows.length
  if (unread > 0) notes.push(`${unread} window${unread === 1 ? '' : 's'} without a readable mean move, years or win rate left out of the list`)
  for (const o of occurrences.filter((x) => againstSide(x.window))) {
    const l = labelsOf(o)
    notes.push(`${input.label} ${o.window.side} window ${l.entry} → ${l.exit}: its mean move (${fmtSigned(o.window.meanPct!, 2)} %) runs against its side; it still scores by its side (decision 6)`)
  }
  const proxy = input.proxyNote ? ` — ${input.proxyNote}` : ''
  const base: SeasonalSignal = {
    key: 'seasonal',
    score: null,
    gated: true,
    gateReason: null,
    chip: { kind: 'seasonal', label: `Seasonal windows (${input.label})`, value: '', asOf: input.dataThrough, stance: 'absent', modeled: false, source: input.source },
    oos: input.oos,
    windows,
    occurrences,
    counting: [],
    notes,
  }
  if (input.unavailable != null) return { ...base, gateReason: input.unavailable, chip: { ...base.chip, value: `Not judged: ${input.unavailable}` } }
  if (input.oos.status !== 'passed') {
    const reason = `${input.label} ${SEASONAL_OOS_LABEL} ${input.oos.status}: ${input.oos.reason} — no window counts`
    return { ...base, gateReason: reason, chip: { ...base.chip, value: `Not judged: ${reason}${proxy}` } }
  }
  const counting = occurrences.filter((o) => (o.action === 'buy_before' ? o.active || (o.startsInDays != null && o.startsInDays <= lead) : o.active))
  const buy = counting.find((o) => o.action === 'buy_before') ?? null
  const defer = counting.find((o) => o.action === 'defer_until') ?? null
  const score = (buy ? 1 : 0) + (defer ? -1 : 0)
  let label: string
  let value: string
  if (buy && defer) {
    const b = labelsOf(buy)
    const d = labelsOf(defer)
    label = 'Seasonal windows conflict'
    value = `buy before ${b.entry} → ${b.exit} and defer until ${d.exit} (${d.entry} → ${d.exit}) both apply: neutral`
  } else if (buy) {
    const b = labelsOf(buy)
    label = `Buy before ${b.entry} → ${b.exit}`
    value = `${buy.active ? 'active' : `starts in ${buy.startsInDays} day${buy.startsInDays === 1 ? '' : 's'}`}: ${moveText(buy)}; ${SEASONAL_OOS_LABEL} passed`
  } else if (defer) {
    const d = labelsOf(defer)
    label = `Defer until ${d.exit} (${d.entry} → ${d.exit})`
    value = `active: ${moveText(defer)}; ${SEASONAL_OOS_LABEL} passed`
  } else {
    label = `Seasonal windows (${input.label})`
    value = `no buy-before window active or starting within ${lead} days and no defer-until window active; ${SEASONAL_OOS_LABEL} passed`
  }
  return { ...base, score, gated: false, gateReason: null, counting, chip: { ...base.chip, label, value: `${value}${proxy}`, stance: stanceFor(score) } }
}

/** The frozen SeasonalBlock from a stored seasonality and its mapped windows (envelope, current and ticks map 1:1). PURE. */
export function seasonalBlockOf(detail: SeasonalityDetail, windows: BuyWindow[]): SeasonalBlock {
  return {
    envelope: detail.envelope.map((e) => ({ doy: e.doy, p10: e.p10, p25: e.p25, p50: e.p50, p75: e.p75, p90: e.p90, mean: e.mean })),
    current: detail.current ? { year: detail.current.year, points: detail.current.points.map((p) => ({ doy: p.doy, value: p.value })) } : null,
    monthTicks: detail.monthTicks.map((t) => ({ doy: t.doy, label: t.label })),
    windows,
    unit: detail.rebase === 'rebasePct' ? `% from the first session of each year (${detail.id})` : detail.unit,
    provenance: { source: `quant engine seasonality ${detail.id} · ${detail.provenance.source}`, asOf: detail.dataThrough },
  }
}

/** The seasonal component of a line, with the frozen SeasonalBlock of its windows (null without a stored seasonality). */
export type SeasonalRead = SeasonalSignal & { block: SeasonalBlock | null }

/**
 * The seasonal component of a line at an as-of (header): the quant seasonality of `<root>.out`, the
 * windows mapped and scored at the as-of, and the SeasonalBlock the Strategy page draws. Reads only.
 */
export function readSeasonalSignal(line: ProcCommodityId, asOf: string): SeasonalRead {
  assertAsOf(asOf, 'readSeasonalSignal: asOf')
  const ref = lineReference(line)
  const gatedRead = (label: string, reason: string, source: string): SeasonalRead => ({ ...seasonalSignal({ asOf, label, windows: [], oos: { status: 'untested', reason }, source, dataThrough: null, unavailable: reason }), block: null })
  if (ref.kind === 'none') return gatedRead(PROC_COMMODITIES[line].short, `${ref.note}: no seasonal signal`, 'no free price series')
  if (ref.kind === 'cash') return gatedRead(ref.series, CASH_SEASONAL_REASON, `macro_series ${ref.series} (no quant instrument)`)
  const id = `${ref.root}.out`
  const detail = readSeasonalityDetail(id)
  if (detail == null) return gatedRead(ref.root, `no quant seasonality for ${id} — ${SEASONAL_FIX}`, `quant_instruments ${id}`)
  // Point in time (header): the later of the quant run's as-of and the data behind it, as dates.
  const dated = [detail.asOf, detail.dataThrough].filter((x): x is string => typeof x === 'string' && x.length >= 10).map((x) => x.slice(0, 10))
  const storedAt = dated.reduce<string | null>((m, x) => (m == null || x > m ? x : m), null)
  if (storedAt != null && storedAt > asOf) {
    return gatedRead(ref.root, `the quant seasonality of ${id} is dated ${storedAt}, after the as-of ${asOf}: its windows and status are look-ahead — not used`, `quant_instruments ${id} (dated ${storedAt})`)
  }
  const inputs = seasonalInputsOf(detail)
  const signal = seasonalSignal({
    asOf,
    label: ref.root,
    windows: inputs.windows,
    oos: inputs.oos,
    source: `quant engine ${id} (windows on prior seasons; ${SEASONAL_OOS_LABEL}) · ${detail.provenance.source}`,
    dataThrough: detail.dataThrough,
    proxyNote: ref.kind === 'proxy' ? ref.note : null,
  })
  return { ...signal, block: seasonalBlockOf(detail, signal.windows) }
}
