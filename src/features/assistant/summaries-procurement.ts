import { ANALYST_LIMITS } from '@shared/analyst'
import { BUSINESS_UNITS, FIGURE_STATE_LABEL, PERSONA_LABEL, PROC_COMMODITIES, isPersona, type Actor, type BusinessUnitId, type CoverageBreach, type CoverageStatus, type FigureState, type Persona, type ProcCommodityId } from '@shared/procurement'
import { FVA_STEPS, OUTLOOK_HEADLINE_BUCKET, type LeaderboardRow } from '@shared/procurement/forecast'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL } from '@shared/procurement/strategy'
import type { ApprovalRow, AssetId, BookView, CfarSide, DoaLimitView, HedgeRow, LadderView, OutlookView, PolicyView, ProcOverview, ProcOverviewLine, ProcOverviewRow, RecommendationView, RequirementCell, RequirementsView, StrategyView } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { monthLabel } from '../../charts/procurement-util'
import { fmtKt, fmtNum, fmtPct, fmtPctPoints, fmtPctSigned, fmtPerTonne, fmtPhpCompact, fmtPhpCompactSigned, fmtQuote, fmtSigned, fmtTonnes, fmtUsdCompact } from '../../design/format'
import { ACTION_LABEL, fmtByUnit } from '../procurement/components/units'
import {
  BUCKET_LABEL,
  FAN_UNIT_LABEL,
  GATE_LABEL,
  HEDGEHOG_SCOPE,
  LANDED_NOTE,
  TERCILE_LABEL,
  byRrmse,
  contractName,
  coverageSentence,
  fanAt,
  fanFormat,
  fvaBuckets,
  gateRead,
  hasListedFuture,
  isThin,
  lastObserved,
  lineLabel,
  lineState,
  noForecastText,
  noLandedText,
  originMonth,
  plainSentence,
  regimeLabel,
  reliabilityRead,
  sharedRunLines,
  skillGridOf,
  strayReason,
  worldReferenceNote,
  type FanUnit,
} from '../procurement/pages/outlook-helpers'
import { driverNotesOf } from '../procurement/pages/requirements-helpers'
import * as sh from '../procurement/pages/strategy-helpers'
import { BOOK_TABS, OUTLOOK_TABS, STRATEGY_TABS } from '../procurement/tabs'
import type { PageContextValue } from './context'

// Page summaries of the Commodity Procurement pages for the assistant (Ctrl+J) and the AI
// Analyst: Overview, Requirements and Book (Stage 6), Price outlook (Stage 8), Strategy (Stage 9). PURE like summaries-pages.ts: built only
// from the view a page rendered, no wall-clock text, every figure through the same
// src/design/format.ts call the page makes (fmtPct over the fraction at 0 dp for a coverage level,
// fmtKt at its 1-dp default for tonnage the page shows in kt) so a reading's figure chips match
// the page. Four decisions: (1) the contract's prefixes ('MODELED …', 'DEMO PERSONA …') and the
// BFF's caveat note open every summary; (2) the budget is UTF-8 bytes: AiAnalyst digests the
// RESOLVED context (the layout layer plus the registry's '[label]' wrappers around this page
// text) and the server caps that at ANALYST_LIMITS.maxSummaryBytes before digesting, so the page
// text is clipped to the cap less a reserve for the wrapper — the client digest then always equals
// the server's and the free cache lookup finds a reading; a byte cap also bounds characters, so
// the 3,800-char clip of summaries.ts can never bind and is not applied; (3) every set of
// unbounded length (the caveat note, open alerts, regime flags, the driver sentences) is budgeted
// to whole items plus '+N more', so a long live set never crowds the figures out — the driver
// sentences the BFF appends to the requirement note travel in the Drivers line instead of the
// caveat budget, so "none served" always carries its reason; (4) the Book summary is one common
// block (counts, cover per line, MTM net per line, approvals by state, chain status) plus the
// detail of the tab on screen, so every tab's reading still sees the whole book.

export type SummaryScope = 'group' | 'asset'

/**
 * Bytes the layout layer ('[Commodity Procurement]' and its lines) and the registry's '[label]'
 * wrappers add around a page summary in the resolved context: measured ≤ 417 B on the group routes
 * (overview, book: the layout names no commodity there) and ≤ 539 B on the asset-scoped routes
 * (requirements, outlook, strategy: the layout adds the commodity line). The layout's own test
 * asserts its wrapper against these.
 */
export const LAYOUT_RESERVE_BYTES = { group: 512, asset: 640 } as const

/** The page summary's own byte budget per scope: the analyst's cap less the wrapper reserve. */
export const PAGE_SUMMARY_MAX_BYTES = {
  group: ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.group,
  asset: ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.asset,
} as const

const MARK = '…[truncated]'
const utf8 = (s: string) => new TextEncoder().encode(s).length

/** Cut to `maxBytes` of UTF-8 on a character boundary, marked the way summaries.ts marks a cut. */
function clipBytes(s: string, maxBytes: number): string {
  if (utf8(s) <= maxBytes) return s
  const budget = maxBytes - utf8(MARK)
  let used = 0
  let end = 0
  for (const ch of s) {
    const b = utf8(ch)
    if (used + b > budget) break
    used += b
    end += ch.length
  }
  return `${s.slice(0, end)}${MARK}`
}

const lines = (scope: SummaryScope, ...xs: (string | null | false | undefined)[]) => clipBytes(xs.filter((x): x is string => !!x).join('\n'), PAGE_SUMMARY_MAX_BYTES[scope])

// Budgets (characters) of the sets whose length the page does not bound.
const NOTE_CHARS = 300
const ALERT_CHARS = 360
const FLAG_CHARS = 160
/**
 * The view's sentences for what the Drivers tab does not chart. The longest set one commodity can
 * be served is corn's three (two quoting a refresh run at its 120-character budget, one naming the
 * series stored after the as-of), 547 characters joined: every servable set is quoted whole, and
 * the budget only binds on a payload this build does not know.
 */
const DRIVER_NOTE_CHARS = 560

/** The first items, whole, while they fit `maxChars` (a first item longer than that is cut, never dropped), then '+N more <noun>s'. */
function within(items: readonly string[], maxChars: number, sep: string, noun: string): string {
  const kept: string[] = []
  let used = 0
  for (const item of items) {
    const next = kept.length ? used + sep.length + item.length : item.length
    if (kept.length && next > maxChars) break
    kept.push(!kept.length && item.length > maxChars ? `${item.slice(0, maxChars - 1)}…` : item)
    used = Math.min(next, maxChars)
  }
  const more = items.length - kept.length
  return more > 0 ? `${kept.join(sep)}${sep}+${more} more ${more === 1 ? noun : `${noun}s`}` : kept.join(sep)
}

const NOTE_SEPARATOR = ' · '
/** The BFF's caveat note (' · '-separated sentences) within its budget; '' without a note. */
function notesLine(note: string | undefined): string {
  const parts = (note ?? '').split(NOTE_SEPARATOR).filter(Boolean)
  return parts.length ? `Notes: ${within(parts, NOTE_CHARS, NOTE_SEPARATOR, 'caveat')}` : ''
}

// 'n/a' for a missing figure (the page shows an em dash; the summaries say n/a, like summaries-pages.ts).
const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)
const na = (v: number | null | undefined, f: (x: number) => string): string => (fin(v) ? f(v) : 'n/a')
/** Tonnage the pages show in kt (requirements, contracts, hedges, approvals, the pool): fmtKt at its default decimals. */
const kt = (v: number | null | undefined) => na(v, (x) => fmtKt(x))
/** Tonnage the pages show in whole tonnes (stock on hand). */
const tonnes = (v: number | null | undefined) => na(v, (x) => fmtTonnes(x))
/** A 0–100 level the way the pages print it: fmtPct over the fraction, 0 dp (the same rounding path as coverageText / pctText). */
const pct0 = (v: number | null | undefined) => na(v, (x) => fmtPct(x / 100, 0))
/** A 0–100 level at 1 dp: only the national share (the panel's own precision). */
const pct1 = (v: number | null | undefined) => na(v, (x) => fmtPct(x / 100, 1))
/** A fraction 0..1 at 0 dp (supplier share, OTIF, hard rules, 80 % band coverage). */
const frac0 = (v: number | null | undefined) => na(v, (x) => fmtPct(x, 0))
/** A fraction 0..1 at 1 dp (WAPE). */
const frac1 = (v: number | null | undefined) => na(v, (x) => fmtPct(x, 1))
const num = (v: number | null | undefined, d = 2) => na(v, (x) => fmtNum(x, d))
const php = (v: number | null | undefined) => na(v, fmtPhpCompact)
const phpSigned = (v: number | null | undefined) => na(v, fmtPhpCompactSigned)
const usd = (v: number | null | undefined) => na(v, fmtUsdCompact)
const perTonne = (v: number | null | undefined) => na(v, (x) => fmtPerTonne(x, 'PHP'))
const vsBudget = (landed: number | null | undefined, budget: number | null | undefined) => (fin(landed) && fin(budget) && budget > 0 ? fmtPctSigned((landed - budget) / budget, 1) : 'n/a')

const STATUS_WORD: Record<CoverageStatus, string> = {
  in_band: 'in band',
  below_min: 'below minimum',
  above_max: 'above maximum',
  capped: 'capped at P10',
  no_band: 'no band',
  no_requirement: 'no requirement',
}
const BREACH_WORD: Record<CoverageBreach, string> = { p10_cap: 'P10 cap', hedge_ceiling: 'hedge ceiling', above_max: 'above maximum', below_min: 'below minimum' }
const statusWord = (s: CoverageStatus) => STATUS_WORD[s] ?? s
const breachWord = (b: CoverageBreach) => BREACH_WORD[b] ?? b
const stateWord = (s: FigureState) => (FIGURE_STATE_LABEL[s] ?? s).toUpperCase()
const personaName = (p: Persona) => PERSONA_LABEL[p] ?? p
const actorName = (a: Actor) => (isPersona(a) ? personaName(a) : a)
const personaLine = (p: Persona) => `DEMO PERSONA: ${personaName(p)}, not authenticated.`
const lineShort = (id: ProcCommodityId) => PROC_COMMODITIES[id]?.short ?? id
const buShort = (id: BusinessUnitId) => BUSINESS_UNITS.find((b) => b.id === id)?.short ?? id
const assetLabel = (a: AssetId) => UNIVERSE[a]?.label ?? a
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const SEED_FIX = 'run DB_PATH=data/demo.db npm run proc:seed-demo'
/** An empty state names the fix the page's EmptyState names; the BFF's own note stands when it already does. */
const emptyFix = (note: string | undefined) => (note?.includes('proc:seed-demo') ? note : `${SEED_FIX}${note ? ` (${note})` : ''}`)
/** Sum of the finite values; null when there is none, so a book with no priced contract reads n/a rather than ₱0. */
function total<T>(xs: readonly T[], pick: (x: T) => number | null | undefined): number | null {
  let s: number | null = null
  for (const x of xs) {
    const v = pick(x)
    if (fin(v)) s = (s ?? 0) + v
  }
  return s
}
/** "3 open, 1 draft": counts per key in first-seen order. */
function countBy<T>(xs: readonly T[], key: (x: T) => string): string {
  const m = new Map<string, number>()
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
  return [...m].map(([k, n]) => `${n} ${k}`).join(', ')
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/** "landed ₱21,968 /t vs budget ₱21,400 /t (+2.7%, US, 9 MODELED legs)": the page's budget → landed pair, variance and modeled-leg count. */
function landedText(l: ProcOverviewLine): string {
  const landed = l.landed
  const legs = landed?.modeledLegs.length ?? 0
  return `landed ${perTonne(landed?.value)} vs budget ${perTonne(l.budgetPhpT)} (${vsBudget(landed?.value, l.budgetPhpT)}${landed?.origin ? `, ${landed.origin}` : ''}${legs ? `, ${legs} MODELED ${legs === 1 ? 'leg' : 'legs'}` : ''})`
}

/** A line's cover and landed cost ("cover 80% / 49%, 3 breaches, landed …"); null for a line without a figure. */
function lineFigures(l: ProcOverviewLine): string | null {
  if (l.p50T == null && l.coverage == null) return null
  const c = l.coverage
  return [`cover ${pct0(c?.next3mPriceProtectedPct)} / ${pct0(c?.next12mPriceProtectedPct)}`, c?.breaches ? plural(c.breaches, 'breach', 'breaches') : '', landedText(l)].filter(Boolean).join(', ')
}

/** One line of a multi-line asset: its own P50, status, cover and landed cost, or the server's reason for no figure. */
function overviewLine(l: ProcOverviewLine): string {
  const figures = lineFigures(l)
  return figures ? `${l.label} P50 ${kt(l.p50T)} ${stateWord(l.state)}, ${statusWord(l.policyStatus)}, ${figures}` : `${l.label}: ${l.emptyReason ?? 'no requirement model'}`
}

/** True when a line carries a 12-month figure (the page's hasFigure); without one the BFF's zero sum is never printed as a figure. */
const hasFigure = (lines: readonly Pick<ProcOverviewLine, 'p50T'>[]) => lines.some((l) => l.p50T != null)

/**
 * One asset: the 12-month requirement, policy status, PPV, CFaR and next action; a single-line
 * asset is one merged row like the page's (its cover and landed cost follow the status), a
 * multi-line asset lists its lines.
 */
function overviewRow(r: ProcOverviewRow): string {
  const q = r.requirement12m
  const single = r.lines.length === 1 ? r.lines[0] : null
  const requirement = hasFigure(r.lines) ? `requirement 12m P50 ${kt(q.p50)} (P10–P90 ${kt(q.p10)} – ${kt(q.p90)}) ${stateWord(q.state)}` : 'requirement 12m: no requirement model'
  const merged = single ? lineFigures(single) : null
  const tail = single ? (merged ? '' : ` ${overviewLine(single)}.`) : r.lines.length ? ` Lines: ${r.lines.map(overviewLine).join('; ')}.` : ''
  return `- ${assetLabel(r.asset)}: ${requirement}; policy ${statusWord(r.policyStatus)}${merged ? `; ${merged}` : ''}; PPV YTD ${phpSigned(r.ppvYtdPhp)}; CFaR95 ${php(r.cfar95Php)}${r.nextAction ? `; next: ${r.nextAction.text}` : ''}.${tail}`
}

/** /procurement: the CFO cockpit (one row per asset), FX tile, regime strip and open alerts. */
export function procurementOverviewSummary(d: ProcOverview): PageContextValue {
  const modeled = d.rows.some((r) => r.lines.some((l) => l.p50T != null && l.state === 'modeled'))
  const t = d.totals
  const fx = d.fx
  const e = d.regime.enso
  return {
    label: 'Procurement overview',
    summary: lines(
      'group',
      modeled ? 'MODELED volumes (client override where flipped): an overridden figure reads CLIENT FIGURE.' : 'Volumes: client or actual figures only (no modeled requirement on this page).',
      personaLine(d.persona),
      `Procurement overview as of ${d.asOf} (cover: price-protected % of P50, 3m / 12m); ${d.demo.seeded ? `demo book ${d.demo.db} (fictional)` : `database ${d.demo.db} not seeded`}.`,
      d.rows.length ? notesLine(d.provenance.note) : '',
      ...(d.rows.length ? d.rows.map(overviewRow) : [`No requirement rows: ${emptyFix(d.provenance.note)}.`]),
      d.rows.length
        ? `Totals: requirement ${d.rows.some((r) => hasFigure(r.lines)) ? kt(t.requirementT) : 'n/a'}; 12-month spend ${php(t.spendPhp)}; PPV YTD ${phpSigned(t.ppvYtdPhp)} (adverse-positive); CFaR95 ${php(t.cfar95Php)}; earnings at risk ${php(t.earningsAtRiskPhp)} (derivative book).`
        : '',
      `FX: BSP ${num(fx.bspRate, 3)} (${fx.bspDate ?? 'n/a'}); budget rate ${num(fx.budgetRate, 2)} MODELED; 12M forward ${num(fx.forward12m, 3)}; ${fx.source}.`,
      `Regime: ENSO ${e.phase} (ONI ${num(e.oni)}, RONI ${num(e.roni)}, as of ${e.asOf ?? 'n/a'}, ${e.source}); flags: ${d.regime.flags.length ? within(d.regime.flags.map((f) => `${f.label} — ${f.detail}`), FLAG_CHARS, '; ', 'flag') : 'none'}.`,
      d.alerts.length ? `Alerts: ${d.alerts.length} open (${countBy(d.alerts, (a) => a.severity)}): ${within(d.alerts.map((a) => a.text), ALERT_CHARS, '; ', 'alert')}.` : 'Alerts: none open.',
    ),
  }
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

interface BuTotal {
  line: ProcCommodityId
  bu: BusinessUnitId
  p10: number
  p50: number
  p90: number
}

/** Tonnes per (line, business unit) over the cells given, in first-seen order. */
function buTotals(cells: readonly RequirementCell[]): BuTotal[] {
  const out = new Map<string, BuTotal>()
  for (const c of cells) {
    const key = `${c.line}|${c.bu}`
    const cur = out.get(key) ?? { line: c.line, bu: c.bu, p10: 0, p50: 0, p90: 0 }
    cur.p10 += fin(c.p10) ? c.p10 : 0
    cur.p50 += fin(c.p50) ? c.p50 : 0
    cur.p90 += fin(c.p90) ? c.p90 : 0
    out.set(key, cur)
  }
  return [...out.values()]
}

function totalsText(d: RequirementsView, cells: readonly RequirementCell[]): string {
  const totals = buTotals(cells)
  const byLine = d.lines
    .map((line) => {
      const rows = totals.filter((x) => x.line === line)
      if (!rows.length) return `${lineShort(line)}: no cells`
      const p50 = total(rows, (x) => x.p50) ?? 0
      return `${lineShort(line)} ${kt(p50)} (P10 ${kt(total(rows, (x) => x.p10))} – P90 ${kt(total(rows, (x) => x.p90))}): ${rows.map((x) => `${buShort(x.bu)} ${kt(x.p50)}${p50 > 0 ? ` (${pct0((100 * x.p50) / p50)})` : ''}`).join(', ')}`
    })
    .join('; ')
  return `12-month P50 by business unit: ${byLine}.`
}

function priorsText(d: RequirementsView): string {
  if (!d.priors.length) return 'Seasonality priors: none.'
  const index = (xs: readonly number[]) => xs.map((x) => fmtNum(x, 3)).join('/')
  const profile = (p: RequirementsView['priors'][number]) => (p.quarters ? `Q1–Q4 ${index(p.quarters)}` : p.months ? `Jan–Dec ${index(p.months)}` : p.halves ? `H1/H2 ${index(p.halves)}` : 'no profile')
  return `Seasonality priors: ${d.priors.map((p) => `${p.label} [tier ${p.tier}${p.enabled ? '' : ', disabled'}${p.unverified ? ', unverified' : ''}] ${profile(p)} (${p.source.name}${p.source.date ? `, ${p.source.date}` : ''})`).join('; ')}.`
}

function coefficientsText(d: RequirementsView): string {
  if (!d.coefficients.length) return 'Coefficients: none served.'
  return `Coefficients: ${d.coefficients
    .map((c) => `${c.label} ${c.profile ? `${c.profile.length}-point index` : fmtByUnit(c.value, c.unit)}${c.range ? ` [range ${fmtByUnit(c.range[0], c.unit)} – ${fmtByUnit(c.range[1], c.unit)}]` : ''} tier ${c.tier}${c.state === 'client' ? ' CLIENT FIGURE' : ''}${c.askSmc ? ` (Ask SMC: ${c.askSmcQuestion ?? 'confirm the value'})` : ''}`)
    .join('; ')}.`
}

/**
 * The BFF closes the requirement note with the driver sentences (view.driverNotes). The Drivers
 * line carries them, so they are taken out of the note here: the caveat budget is not spent on
 * them, and no sentence is read twice.
 */
function requirementNote(d: RequirementsView): string | undefined {
  const drivers = new Set(driverNotesOf(d))
  const note = d.provenance.note
  if (!note || !drivers.size) return note
  return note.split(NOTE_SEPARATOR).filter((part) => !drivers.has(part)).join(NOTE_SEPARATOR) || undefined
}

/**
 * The served panels by their last observation, then the view's own sentences for what the tab
 * does not chart (not loaded with the fix, a refresh that stored nothing, points only after the
 * as-of, a line without a free series) — whole sentences within their budget, so "none served"
 * never stands without its reason.
 */
function driversText(d: RequirementsView): string {
  const notes = driverNotesOf(d)
  const missing = notes.length ? within(notes, DRIVER_NOTE_CHARS, '; ', 'note') : ''
  if (!d.drivers.length) return missing ? `Drivers: none served — ${missing}.` : 'Drivers: none served.'
  return `Drivers: ${d.drivers
    .map((s) => {
      const last = s.points.at(-1)
      return `${s.label} ${last ? `${fmtByUnit(last.value, s.unit)} (${last.date})` : 'no points'}, ${s.frequency}${s.source.name !== s.label ? `, ${s.source.name}` : ''}`
    })
    .join('; ')}${missing ? `; not shown: ${missing}` : ''}.`
}

function scorecardText(d: RequirementsView): string {
  if (!d.scoredQuarters || !d.scorecard.length) return `Demand scorecard: track record building — ${plural(d.scoredQuarters, 'quarter')} scored, no WAPE, bias or MASE yet.`
  return `Demand scorecard (${plural(d.scoredQuarters, 'quarter')} scored): ${d.scorecard.map((r) => `${lineShort(r.line)} Q${r.horizonQ} WAPE ${frac1(r.wape)}, bias ${na(r.bias, (x) => fmtPctSigned(x, 1))}, MASE vs seasonal naive ${num(r.maseVsSeasonalNaive)}, coverage80 ${frac0(r.coverage80)}, n ${r.nOrigins}`).join('; ')}.`
}

function overridesText(d: RequirementsView): string {
  if (!d.overrides.length) return 'Overrides: none.'
  const last = [...d.overrides].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3)
  return `Overrides: ${d.overrides.length} — ${last.map((o) => `${o.label} ${fmtByUnit(o.before, o.unit)} → ${fmtByUnit(o.after, o.unit)} by ${personaName(o.persona)} on ${o.at.slice(0, 10)}${o.note ? ` (${o.note})` : ''}, FVA ${o.fvaPp == null ? 'not scored' : fmtPctPoints(o.fvaPp)}`).join('; ')}.`
}

/** /procurement/requirements: the 12-month cells per business unit, national-share sanity, priors, coefficients, overrides and the demand scorecard. */
export function requirementsSummary(d: RequirementsView): PageContextValue {
  const span = d.months.slice(0, 12)
  const inSpan = new Set(span)
  const cells = d.cells.filter((c) => inSpan.has(c.month))
  const clientCells = [...new Set(cells.filter((c) => c.state === 'client').map((c) => `${lineShort(c.line)} ${buShort(c.bu)} ${c.month}`))]
  const modeled = d.provenance.modeled || cells.some((c) => c.state === 'modeled')
  const note = requirementNote(d)
  return {
    label: `Requirements — ${assetLabel(d.asset)}`,
    summary: lines(
      'asset',
      modeled ? 'MODELED requirements (client plan where flipped): the cells are modeled from consumption coefficients and public anchors; a client plan row reads CLIENT FIGURE.' : 'Requirements: client plan or actual figures only (no modeled cell).',
      personaLine(d.persona),
      `Requirements for ${assetLabel(d.asset)} as of ${d.asOf}: lines ${d.lines.map(lineShort).join(', ')}; ${span.length ? `${span.length} months ${span[0]} → ${span[span.length - 1]}` : 'no months'} of ${d.months.length} served.`,
      cells.length ? notesLine(note) : '',
      cells.length ? totalsText(d, cells) : `No requirement cells: ${emptyFix(note)}.`,
      clientCells.length ? `CLIENT FIGURE cells (plan rows): ${clientCells.join(', ')}.` : 'No client plan rows: every cell is modeled.',
      d.nationalShare.length
        ? `National share: ${d.nationalShare.map((r) => `${lineShort(r.line)} SMC central ${kt(r.smcCentralT)}${r.derivationId ? ' MODELED' : ''} of ${kt(r.nationalT)} national (${r.nationalLabel}; ${r.nationalSource.name}${r.nationalSource.date ? `, ${r.nationalSource.date}` : ''}) = ${pct1(r.sharePct)}${r.scalePrior ? `; scale prior ${kt(r.scalePrior.low)} – ${kt(r.scalePrior.high)}${r.scalePrior.note ? ` (${r.scalePrior.note})` : ''}` : ''}${r.note ? `; caveat: ${r.note}` : ''}`).join('; ')}.`
        : 'National share: not served.',
      priorsText(d),
      coefficientsText(d),
      driversText(d),
      scorecardText(d),
      overridesText(d),
      `Override: ${d.override.allowed ? `allowed for ${personaName(d.persona)}` : `not allowed — ${d.override.blockedReason ?? 'this persona may not override a modeled figure'}`}.`,
    ),
  }
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

const OPEN_CONTRACT = new Set(['submitted', 'approved', 'open', 'shipped'])
const OFF_CORRIDOR = new Set<CoverageStatus>(['below_min', 'above_max', 'capped'])
/** The page's treatment chip words ('via SMC': executed through group treasury, the desk never trades derivatives itself). */
const VIA_WORD: Record<HedgeRow['executedVia'], string> = { SMC: 'via SMC (group treasury)', bank: 'via bank', broker: 'via broker' }

/** "all via SMC (group treasury)" or "3 via SMC (group treasury), 1 via bank": who executed the hedges, from the rows. */
function viaText(hedges: readonly HedgeRow[]): string {
  const kinds = new Set(hedges.map((h) => h.executedVia))
  return kinds.size === 1 ? `all ${VIA_WORD[hedges[0].executedVia]}` : countBy(hedges, (h) => VIA_WORD[h.executedVia])
}

function positionsLine(d: BookView): string {
  const unpriced = d.contracts.filter((c) => !fin(c.valuePhp)).length
  const accounted = d.hedges.filter((h) => h.hedgeAccounted).length
  const hedges = d.hedges.length ? `${plural(d.hedges.length, 'hedge')} (${countBy(d.hedges, (h) => h.status)}), ${accounted ? `${accounted} hedge-accounted` : 'none hedge-accounted (PFRS 9: MTM through P&L)'}, ${viaText(d.hedges)}` : 'no hedges'
  return `Positions: ${plural(d.contracts.length, 'contract')}${d.contracts.length ? ` (${countBy(d.contracts, (c) => c.status)})` : ''} for ${kt(total(d.contracts, (c) => c.volumeT))}, ${php(total(d.contracts, (c) => c.valuePhp))}${unpriced ? ` (${unpriced} unpriced)` : ''}; ${hedges}; ${plural(d.suppliers.length, 'supplier')}; stock on hand ${tonnes(total(d.inventory, (i) => i.tonnes))} over ${plural(d.inventory.length, 'count')}.`
}

/** "Corn 80% / 49% (2 below minimum, 1 capped at P10 of 11 months)": the headline cover and the months outside their corridor. */
function ladderText(l: LadderView): string {
  const off = l.cells.filter((c) => OFF_CORRIDOR.has(c.status))
  const flagged = off.length ? `${countBy(off, (c) => statusWord(c.status))} of ${plural(l.cells.length, 'month')}` : `${plural(l.cells.length, 'month')} in corridor`
  return `${lineShort(l.commodity)} ${pct0(l.summary.next3mPriceProtectedPct)} / ${pct0(l.summary.next12mPriceProtectedPct)} (${flagged})`
}

function mtmLine(d: BookView): string {
  const rows = d.mtm.map((m) => `${lineShort(m.line)} net ${phpSigned(m.netPhp)} (${m.hedgeRealisedPhp === 0 && m.hedgeMtmPhp === 0 ? 'all physical' : `physical ${phpSigned(m.physicalVariancePhp)}, hedges realised ${phpSigned(m.hedgeRealisedPhp)}, open MTM ${phpSigned(m.hedgeMtmPhp)}`})`).join('; ')
  return `MTM, adverse-positive (cost above budget; a hedge result is the register P&L sign-flipped, beside the physical variance it offsets): ${rows || 'none'}.`
}

function chainText(v: BookView['audit']['verify']): string {
  if (!v) return 'chain not verified'
  return v.ok ? `chain verified over ${plural(v.rows, 'row')}` : `chain BROKEN at row ${v.brokenAt ?? 'n/a'} (${plural(v.rows, 'row')})`
}

function positionsDetail(d: BookView): string[] {
  const byLine = [...new Set(d.contracts.map((c) => c.line))].map((line) => {
    const own = d.contracts.filter((c) => c.line === line)
    return `${lineShort(line)} ${own.length} × ${kt(total(own, (c) => c.volumeT))} (${php(total(own, (c) => c.valuePhp))})`
  })
  const open = d.contracts.filter((c) => OPEN_CONTRACT.has(c.status)).sort((a, b) => b.volumeT - a.volumeT).slice(0, 5)
  const top = [...d.suppliers].sort((a, b) => (b.volumeShare12m ?? -1) - (a.volumeShare12m ?? -1)).slice(0, 3)
  const stock = [...new Set(d.inventory.map((i) => i.commodity))].map((line) => {
    const own = d.inventory.filter((i) => i.commodity === line)
    const costed = own.filter((i) => fin(i.avgCostPhpT))
    const t = total(costed, (i) => i.tonnes) ?? 0
    const avg = t > 0 ? (total(costed, (i) => i.tonnes * (i.avgCostPhpT as number)) ?? 0) / t : null
    return `${lineShort(line)} ${tonnes(total(own, (i) => i.tonnes))} at avg ${perTonne(avg)}`
  })
  return [
    byLine.length ? `Contracts by line: ${byLine.join('; ')}.` : 'Contracts: none.',
    open.length ? `Largest open contracts: ${open.map((c) => `${c.id} ${lineShort(c.line)} ${kt(c.volumeT)} ${c.origin} ${c.incoterm}, ${c.priceDetail}, ${c.deliveryMonth}, ${c.status}`).join('; ')}.` : '',
    d.hedges.length
      ? `Hedges (MTM in P&L sign, gain positive; the physical variance each offsets is in the MTM line): ${d.hedges.map((h) => `${h.id} ${lineShort(h.line)} ${h.instrument.replace(/_/g, ' ')} ${h.priceDetail}${h.tonnes != null ? `, ${kt(h.tonnes)} delta-adjusted` : ''}${h.notionalUsd != null ? `, notional ${usd(h.notionalUsd)}` : ''}, MTM ${phpSigned(h.mtmPhp)}, ${h.status}`).join('; ')}.`
      : 'Hedges: none.',
    top.length ? `Suppliers (top by 12-month share): ${top.map((s) => `${s.name} ${frac0(s.volumeShare12m)}, ${plural(s.contracts, 'contract')}, OTIF ${frac0(s.otif)}${s.accredited ? '' : ', not accredited'}`).join('; ')}.` : '',
    stock.length ? `Stock on hand: ${stock.join('; ')}.` : '',
  ]
}

/** A basis value in its series' unit, as the basis monitor's axis prints it (book-helpers basisFormatter). */
function basisValue(v: number | null | undefined, unit: string): string {
  if (!fin(v)) return 'n/a'
  if (/^USD\s*\/\s*t$/i.test(unit)) return fmtPerTonne(v, 'USD')
  if (/^PHP\s*\/\s*t$/i.test(unit)) return fmtPerTonne(v, 'PHP')
  if (unit.startsWith('¢')) return fmtQuote(v, unit)
  return `${fmtNum(v, 2)} ${unit}`
}

function coverageDetail(d: BookView): string[] {
  const breaches = d.ladders.flatMap((l) => l.cells.filter((c) => c.breaches.length).slice(0, 4).map((c) => `${lineShort(l.commodity)} ${c.month} ${pct0(c.pct.priceProtected)} vs corridor ${num(c.effectiveMinPct, 0)}–${num(c.effectiveMaxPct, 0)}% [${c.breaches.map(breachWord).join(', ')}]`))
  const pool = d.pool
  return [
    d.ladders.length ? `Cover detail: ${d.ladders.map((l) => `${lineShort(l.commodity)} volume secured 12m ${pct0(l.summary.next12mVolumeSecuredPct)}, derivatives ${pct0(l.summary.derivativeSharePct)}, ${num(l.summary.daysOfCover, 0)} days of cover`).join('; ')}.` : '',
    breaches.length ? `Breach months: ${breaches.join('; ')}.` : 'Breach months: none.',
    pool ? `Feed-energy pool (corn-equivalent: ${pool.lines.map(lineShort).join(' + ')}): ${pool.cells.slice(0, 6).map((c) => `${c.month} ${pct0(c.pct)} (${kt(c.cornEquivalentCoveredT)} of ${kt(c.cornEquivalentReqT)})`).join(', ') || 'no months'}.` : 'Feed-energy pool: not served.',
    d.mtm.length ? `Physical variance split (adverse-positive; price / basis / freight / FX / volume): ${d.mtm.map((m) => (m.varianceSplit ? `${lineShort(m.line)} ${[m.varianceSplit.price, m.varianceSplit.basis, m.varianceSplit.freight, m.varianceSplit.fx, m.varianceSplit.volume].map(phpSigned).join(' / ')}` : `${lineShort(m.line)} no split`)).join('; ')}.` : '',
    d.basis.length
      ? `Basis: ${d.basis
          .map((b) => {
            const i = b.dates.length - 1
            const local = b.local[i]
            const ref = b.reference[i]
            return `${b.label}: local ${basisValue(local, b.unit)} vs reference ${basisValue(ref, b.unit)}, spread ${fin(local) && fin(ref) ? basisValue(local - ref, b.unit) : 'n/a'} (${b.dates[i] ?? 'n/a'})${b.modeled ? ', MODELED' : ''}`
          })
          .join('; ')}.`
      : '',
  ]
}

function approvalText(a: ApprovalRow): string {
  return `#${a.id} ${a.title} — ${a.state}, ${a.ladder}, ${php(a.notionalPhp)}${a.notionalUsd != null ? ` (${usd(a.notionalUsd)})` : ''}${a.volumeT != null ? `, ${kt(a.volumeT)}` : ''}, requires ${personaName(a.requiredTier)}, maker ${personaName(a.makerPersona)}${a.decidedBy ? `, decided by ${personaName(a.decidedBy)}` : ''}${a.policyBreach ? ', POLICY BREACH' : ''}; actions: ${a.allowedActions.join(', ') || 'none'}${a.blockedReason ? ` (${a.blockedReason})` : ''}`
}

function approvalsDetail(d: BookView): string[] {
  return [d.approvals.length ? `Approval rows (actions as ${personaName(d.persona)}): ${d.approvals.map(approvalText).join('; ')}.` : 'Approval rows: none.']
}

/** A rung of a DOA ladder in the policy panel's words: ₱0 is no authority, null is unlimited (policy-bound). */
function limitWord(l: DoaLimitView): string {
  const limit = l.limitPhp === 0 ? '₱0 (no authority)' : l.limitPhp == null ? 'unlimited (policy-bound)' : `${php(l.limitPhp)}${l.limitUsd != null ? ` (≈ ${usd(l.limitUsd)})` : ''}`
  return `${personaName(l.persona)} ${limit}`
}

function policyText(p: PolicyView): string {
  const limits = (ladder: 'physical' | 'derivative') => p.limits.filter((l) => l.ladder === ladder).map(limitWord).join(', ') || 'none'
  const ceilings = Object.entries(p.policy.hedgeCeilingPct)
    .map(([line, c]) => (c ? `${lineShort(line as ProcCommodityId)} ${num(c.pct, 0)}% (${c.basis}${c.includesPhysicalForwards ? ', incl. physical forwards' : ''})` : ''))
    .filter(Boolean)
    .join(', ')
  const h = p.policy.hardRules
  return `Policy v${p.version} (set ${p.setAt.slice(0, 10)} by ${p.setBy}${p.note ? `: ${p.note}` : ''}); USD equivalents at ${num(p.fxRate, 3)} (${p.fxSource}). DOA physical: ${limits('physical')}; derivative: ${limits('derivative')}. Hedge ceilings: ${ceilings || 'none'}. Hard rules: cap at P10 (never overridable); time trigger ${h.timeTriggerBizDays} business days; value trigger buy ≤ ${h.valuePctBuy}th / restrict ≥ ${h.valuePctRestrict}th percentile; programmatic share ${frac0(h.programmaticShare)}; origin max ${frac0(h.originMaxShare)}; budget-at-risk max ${frac0(h.budgetAtRiskMax)}${h.cfar95MaxPctOfSpend != null ? `; CFaR95 max ${frac0(h.cfar95MaxPctOfSpend)} of spend` : ''}.`
}

function governanceDetail(d: BookView): string[] {
  const rows = d.audit.rows.slice(-6)
  return [
    rows.length ? `Audit (last ${rows.length} of ${d.audit.rows.length}): ${rows.map((r) => `#${r.id} ${r.at.slice(0, 10)} ${r.action} ${r.entity} ${r.entityId} by ${actorName(r.actorPersona)}${r.reason ? ` — ${r.reason}` : ''}`).join('; ')}.` : 'Audit: no rows.',
    policyText(d.policy),
  ]
}

const DETAIL: Record<(typeof BOOK_TABS)[number]['tab'], (d: BookView) => string[]> = {
  positions: positionsDetail,
  coverage: coverageDetail,
  approvals: approvalsDetail,
  governance: governanceDetail,
}

/** /procurement/book[/coverage|/approvals|/governance]: the common book picture plus the tab on screen. */
export function bookSummary(d: BookView, tab: string): PageContextValue {
  const spec = BOOK_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const empty = !d.contracts.length && !d.hedges.length && !d.inventory.length && !d.ladders.length && !d.approvals.length
  const body = empty
    ? [`No book rows: ${emptyFix(d.provenance.note)}.`]
    : [
        notesLine(d.provenance.note),
        positionsLine(d),
        `Coverage (price-protected % of P50, next 3m / 12m): ${d.ladders.map(ladderText).join('; ') || 'no ladders'}.`,
        mtmLine(d),
        `Approvals: ${d.approvals.length}${d.approvals.length ? ` (${countBy(d.approvals, (a) => a.state)})` : ''}; audit ${plural(d.audit.rows.length, 'row')}, ${chainText(d.audit.verify)}.`,
        ...DETAIL[spec?.tab ?? 'positions'](d),
      ]
  return {
    label: `Book — ${tabLabel}`,
    summary: lines(
      'group',
      d.provenance.modeled
        ? `MODELED marks and landed costs (snapshot prices) on a DEMO book (${d.demo.db}${d.demo.seeded ? '' : ', not seeded'}): fictional, never a statement about the client positions.`
        : `DEMO book (${d.demo.db}${d.demo.seeded ? '' : ', not seeded'}): fictional, never a statement about the client positions.`,
      personaLine(d.persona),
      `Book as of ${d.asOf}; tab on screen: ${tabLabel}.`,
      ...body,
    ),
  }
}

// ---------------------------------------------------------------------------
// Price outlook
// ---------------------------------------------------------------------------

/** The fan horizons a reading quotes (the chart on screen carries all twelve). */
const FAN_HORIZONS = [1, 3, 6, 12] as const
/** Budget (characters) of the Scorecard tab's leaderboard: whole rows by rRMSE, then '+N more methods'. */
const LEADER_CHARS = 560
/** Bytes the outlook summary keeps free under its budget once its notes fill the room left (the other pages keep 64 under their worst case). */
const OUTLOOK_HEADROOM = 64
/** How the fan is chosen, in the gate line (the page prints the longer FAN_RULE under the fan). */
const FAN_CHOICE = 'The fan is chosen horizon by horizon, so a pooled pass alone puts no model on it; the run notes say what each horizon shows.'
const usdT = (v: number | null | undefined) => na(v, (x) => fmtPerTonne(x, 'USD'))

/** Server sentences as plain text, each closed with a full stop. */
const sentences = (xs: readonly string[]) => xs.map((s) => `${plainSentence(s).trim().replace(/[.;:,\s]+$/, '')}.`).join(' ')

/** 'ensemble 0.93 [0.88, 0.98], DM p 0.07, cover80 80%, n 94'; a row scored over fewer origins than required is its method and n only, as on the page. */
function leaderText(r: LeaderboardRow, required: number): string {
  if (isThin(r.n, required)) return `${r.method} n ${r.n} (under ${required} origins: withheld)`
  return `${r.method} ${num(r.rrmseVsFutures)}${r.ci ? ` [${num(r.ci[0])}, ${num(r.ci[1])}]` : ''}, DM p ${num(r.dmP)}, cover80 ${frac0(r.coverage80)}, n ${r.n}`
}

/** A note cut to `maxBytes` of UTF-8 on a character boundary, closed with an ellipsis. */
function cutBytes(s: string, maxBytes: number): string {
  if (utf8(s) <= maxBytes) return s
  let used = 0
  let end = 0
  for (const ch of s) {
    const b = utf8(ch)
    if (used + b > maxBytes - 3) break
    used += b
    end += ch.length
  }
  return `${s.slice(0, end)}…`
}

/**
 * The outlook's notes line in the bytes the other lines leave under the budget: whole notes in the
 * server's order (each once, as the page's strip prints them), then '+N more caveats'. Unlike the
 * fixed 300 characters of the other pages, the outlook's notes carry state the page shows in its
 * strip — what each horizon of the fan shows, why a fan is missing — so they take the room there is.
 */
function outlookNotesLine(note: string | undefined, maxBytes: number): string {
  const parts = [...new Set((note ?? '').split(NOTE_SEPARATOR).map((s) => s.trim()).filter(Boolean))]
  if (parts.length === 0 || maxBytes <= 0) return ''
  const line = (k: number): string => {
    const more = parts.length - k
    const tail = more > 0 ? `${k > 0 ? NOTE_SEPARATOR : ''}+${more} more ${more === 1 ? 'caveat' : 'caveats'}` : ''
    return `Notes: ${parts.slice(0, k).join(NOTE_SEPARATOR)}${tail}`
  }
  for (let k = parts.length; k >= 1; k--) if (utf8(line(k)) <= maxBytes) return line(k)
  // Not even the first note fits whole: cut it and count the rest.
  const more = parts.length - 1
  const tail = more > 0 ? `${NOTE_SEPARATOR}+${more} more ${more === 1 ? 'caveat' : 'caveats'}` : ''
  const room = maxBytes - utf8('Notes: ') - utf8(tail)
  return room >= 24 ? `Notes: ${cutBytes(parts[0], room)}${tail}` : ''
}

/** The state of the line when it is not ready: the page's title and the server's sentences (no run, fewer than 96 months, malt, no live vintage); a server reason beside a drawn fan, as the page's note. */
function outlookStateText(d: OutlookView): string {
  const s = lineState(d)
  const stray = strayReason(d)
  if (s.kind === 'ready') return stray ? `Server note: ${sentences([stray])}` : ''
  return `State: ${s.title}. ${sentences(s.body)}`
}

/**
 * The gate as the contract defines it (each bucket's lowest-rRMSE model, pooled) with the page's
 * finding, and how the fan is chosen where the fan is on screen (the Outlook tab, a fan drawn); a
 * line without a listed future has neither gate nor track record.
 */
function outlookGateText(d: OutlookView, scorecard: boolean): string {
  if (!hasListedFuture(d.asset)) return `Promotion gate and track record: none. ${noForecastText(d)}`
  const g = gateRead(d)
  const buckets = g.buckets.map((b) => `${BUCKET_LABEL[b.bucket]} ${GATE_LABEL[b.status]}`).join(', ')
  const fan = !scorecard && lineState(d).kind === 'ready' ? ` ${FAN_CHOICE}` : ''
  return `Promotion gate of each bucket's lowest-rRMSE model, pooled over its horizons (headline ${BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]}): ${GATE_LABEL[d.validation]}${buckets ? `; by bucket: ${buckets}` : ''}. ${g.finding}${fan}`
}

/** The budget beside a fan, as a clause ('budget ₱21,400 /t'): budgets are landed costs, so the USD/t contract-price fan carries none (never back-solved). */
const budgetText = (unit: FanUnit, budget: number | null, fmt: (v: number) => string): string =>
  budget != null ? `budget ${fmt(budget)}` : unit === 'usdT' ? 'no budget line (budgets are landed costs, not contract prices)' : 'budget not stored'

/**
 * The fan in the unit picked, formatted by the page's own call: on the Outlook tab (on screen) at
 * h = 1, 3, 6 and 12 with the budget and the realised coverage; on the Scorecard tab one headline
 * line (the chart is on the other tab).
 */
function outlookFanText(d: OutlookView, unit: FanUnit, onScreen: boolean): string {
  if (lineState(d).kind !== 'ready') return ''
  const fan = d.fans[unit]
  if (!fan) return unit === 'landedPhpT' ? `Fan, landed PHP/t: not served. ${noLandedText(d)}` : 'Fan, USD/t: not served.'
  const fmt = fanFormat(unit)
  const f = (v: number | null) => na(v, fmt)
  if (!onScreen) {
    const [first, last] = [fanAt(fan, d.origin, 1), fanAt(fan, d.origin, 12)]
    return `Fan (Outlook tab), ${fan.unit}: P50 h1 ${f(first?.p50 ?? null)} → h12 ${f(last?.p50 ?? null)}${fan.futuresStrip ? `; futures ${f(first?.strip ?? null)} → ${f(last?.strip ?? null)}` : ''}; ${budgetText(unit, fan.budget, fmt)}.`
  }
  const lastSeen = lastObserved(fan)
  const at = FAN_HORIZONS.flatMap((h) => {
    const p = fanAt(fan, d.origin, h)
    return p ? [`h${h} ${p.month} P10 ${f(p.p10)} · P50 ${f(p.p50)} · P90 ${f(p.p90)}${fan.futuresStrip ? `, futures ${f(p.strip)}` : ''}`] : []
  })
  const budget = budgetText(unit, fan.budget, fmt)
  return `Fan, ${fan.unit}: last observed ${lastSeen ? `${lastSeen.month} ${fmt(lastSeen.value)}` : 'n/a'}; ${at.join('; ') || 'no forecast month'}. ${budget.charAt(0).toUpperCase()}${budget.slice(1)}. ${coverageSentence(fan)}`
}

/** The opening line: the modeled landed fan when it is on screen (or, on the Scorecard tab, quoted from the Outlook tab), the out-of-sample frame otherwise, or that no fan is served. */
function outlookLead(d: OutlookView, unit: FanUnit, scorecard: boolean): string {
  if (lineState(d).kind !== 'ready') return `No price fan for ${assetLabel(d.asset)}: the State line says why.`
  if (unit === 'landedPhpT' && d.fans.landedPhpT)
    return scorecard
      ? 'MODELED landed PHP/t quoted from the Outlook tab (price uncertainty only; FX risk is measured in CFaR); the scores on screen are out of sample on contract settles in USD/t.'
      : `MODELED landed cost on screen: ${LANDED_NOTE} The USD/t forecasts and every score are out of sample on contract settles.`
  if (scorecard) return 'Out-of-sample scores of the covering contract in USD/t: rolling-origin backtest and immutable live vintages.'
  return `Out-of-sample forecasts of the covering contract in USD/t: rolling-origin backtest scores and immutable live vintages${d.fans.landedPhpT ? '; the landed PHP/t fan (MODELED legs) is on the unit switch' : ''}.`
}

/**
 * The reliability read; withheld below the floor at its horizon — and only that is said: a skill
 * figure is quoted wherever its own count reaches the floor. A line without a listed future has
 * none (the gate line says why). The Scorecard tab, where the panel is not on screen, quotes the
 * figures without the server's sentence that words them, so the run notes keep their room there.
 */
function outlookReliabilityText(d: OutlookView, scorecard: boolean): string {
  const r = reliabilityRead(d)
  const rel = d.reliability
  if (r.kind === 'none') return ''
  if (r.kind === 'building') return `${r.title} at h = ${rel.h}: no reliability figure yet; a skill figure is quoted only where its own count reaches ${d.requiredOrigins}.`
  if (r.kind === 'missing') return `${r.title}.`
  const said = !scorecard && r.sentence ? `${sentences([r.sentence])} ` : ''
  return `Reliability at h = ${rel.h} (USD/t backtest${scorecard ? ', Outlook tab' : ''}): ${said}RMSE ${usdT(rel.rmse)}; 90% band ${rel.band90 != null ? `±${usdT(rel.band90)}` : 'n/a'}; years above · below the band ${rel.yearsAbove ?? 'n/a'} · ${rel.yearsBelow ?? 'n/a'}.`
}

/** The regime at the origin (at the as-of for a line without a listed future: no forecast, no origin); the release flags are the Outlook tab's (the Scorecard tab, where the panel is not on screen, leaves them to it). */
function outlookRegimeText(d: OutlookView, scorecard: boolean): string {
  const g = d.regime
  const mae = g.errorByRegime.map((r) => `${regimeLabel(r.regime)} ${usdT(r.mae)} (n ${r.n})`).join(', ')
  const flags = scorecard ? '' : ` flags: ${g.flags.length ? within(g.flags, FLAG_CHARS, '; ', 'flag') : 'none'};`
  return `Regime at the ${hasListedFuture(d.asset) ? 'origin' : 'as-of'}: ENSO ${g.enso || 'n/a'}; US stocks-to-use ${g.stocksToUseTercile ? TERCILE_LABEL[g.stocksToUseTercile].toLowerCase() : 'tercile not served (no WASDE table, or under three visible vintages)'};${flags} MAE by ENSO regime: ${mae || 'not scored'}.`
}

/** The ensemble's rRMSE vs futures per horizon for the line in focus, from the grid the heatmap opens on; a cell scored over fewer origins than required is its n only, as the heatmap shows it. */
function outlookSkillText(d: OutlookView): string {
  const grid = skillGridOf(d, 'futures', 'rrmse')
  if (!grid) return 'Skill vs futures: no grid served.'
  const required = d.requiredOrigins
  const own = grid.cells.filter((c) => c.line === d.line).sort((a, b) => a.h - b.h)
  const others = [...new Set(grid.cells.filter((c) => c.line !== d.line).map((c) => lineShort(c.line)))]
  const thin = own.some((c) => isThin(c.n, required))
  const cells = own.length ? own.map((c) => (isThin(c.n, required) ? `h${c.h} n ${c.n}` : `h${c.h} ${num(c.value)} (${num(c.dmP)}, ${c.n})`)).join(', ') : `no cell for ${lineShort(d.line)}`
  return `Skill of the ensemble vs futures (rRMSE, DM p, n${thin ? `; under ${required} origins, n only` : ''}): ${cells}${others.length ? `; the grid also covers ${others.join(', ')}` : ''}.`
}

function outlookFvaText(d: OutlookView): string {
  const buckets = fvaBuckets(d.fva)
  if (!buckets.length) return 'Forecast value added: not scored.'
  const per = buckets.map((b) => {
    const steps = d.fva.filter((s) => s.bucket === b && s.value != null).sort((x, y) => FVA_STEPS.indexOf(x.step) - FVA_STEPS.indexOf(y.step))
    return `${BUCKET_LABEL[b]} ${steps.map((s) => `${s.step} ${num(s.value, 1)}${s.deltaVsPrev != null ? ` (${fmtSigned(s.deltaVsPrev, 1)})` : ''}`).join(' → ') || 'not scored'}`
  })
  return `Forecast value added (MAE USD/t; delta vs the previous step): ${per.join('; ')}.`
}

function outlookHedgehogText(d: OutlookView): string {
  const hh = d.hedgehog
  if (!hh.dates.length || !hh.vintages.length) return 'Hedgehog: no forecast vintage yet.'
  let last: string | null = null
  for (let i = 0; i < hh.realised.length; i++) if (hh.realised[i] != null && hh.dates[i]) last = hh.dates[i]
  return `Hedgehog: ${plural(hh.vintages.length, 'vintage')} as P50 paths (${HEDGEHOG_SCOPE}), ${hh.dates[0]} → ${hh.dates[hh.dates.length - 1]}; realised through ${last ?? 'n/a'}.`
}

/** The leaderboard in the page's order (outlook-helpers byRrmse): the Scorecard tab's whole board, or the Outlook tab's three best rows scored over enough origins. */
function outlookLeaderText(d: OutlookView, all: boolean): string {
  if (!d.leaderboard.length) return 'Leaderboard: no method scored.'
  const required = d.requiredOrigins
  const ordered = byRrmse(d.leaderboard, required)
  const head = `${BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]}, by rRMSE vs futures; overlapping origins, read with the intervals`
  if (all) {
    const chronos = d.leaderboard.some((r) => r.method === 'chronos') ? '' : ' No Chronos-2 row (not run).'
    return `Leaderboard (${head}): ${within(ordered.map((r) => leaderText(r, required)), LEADER_CHARS, '; ', 'method')}.${chronos}`
  }
  const top = ordered.filter((r) => !isThin(r.n, required)).slice(0, 3)
  return `Top methods (${head}): ${top.length ? top.map((r) => leaderText(r, required)).join('; ') : `none scored over ${required} origins yet`}.`
}

/**
 * /procurement/outlook[/scorecard]: the line's state, the promotion gate with its finding, the fan
 * in the unit on screen, the reliability read and the regime (every tab), then the tab's detail —
 * the three best methods on the Outlook tab; the skill row, the whole leaderboard, the value added
 * and the hedgehog on the Scorecard tab. The run notes take the bytes the other lines leave
 * (outlookNotesLine), so the summary fits its budget less OUTLOOK_HEADROOM without a cut.
 */
export function outlookSummary(d: OutlookView, unit: FanUnit, tab: string): PageContextValue {
  const spec = OUTLOOK_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const shared = sharedRunLines(d)
  const world = worldReferenceNote(d)
  // The per-line scorecard exists once a backtest is stored: a run without a live vintage still has one.
  const scored = lineState(d).kind !== 'blocked'
  const scorecard = spec?.tab === 'scorecard'
  const run = `${d.runId != null ? `run #${d.runId}` : 'no run'}${d.ensembleVersion ? `, ensemble ${d.ensembleVersion}` : ''}`
  // A line whose asset lists no future (malt) has no forecast origin: none is quoted.
  const header = hasListedFuture(d.asset)
    ? `Price outlook for ${assetLabel(d.asset)}: run line ${lineLabel(d.line)}${shared.length ? ` (also read by ${shared.map(lineShort).join(', ')})` : ''}, ${contractName(d.asset) ?? 'no listed future'}; origin ${originMonth(d.origin) ?? 'n/a'}, data through ${d.dataThrough ?? 'n/a'}, as of ${d.asOf}; ${run}; tab ${tabLabel}, unit ${FAN_UNIT_LABEL[unit]}.`
    : `Price outlook for ${assetLabel(d.asset)}: line ${lineLabel(d.line)}, no listed future (a cost build-up prices it); data through ${d.dataThrough ?? 'n/a'}, as of ${d.asOf}; ${run}; tab ${tabLabel}, unit ${FAN_UNIT_LABEL[unit]}.`
  const detail = scorecard ? [outlookSkillText(d), scored ? outlookLeaderText(d, true) : '', scored ? outlookFvaText(d) : '', scored ? outlookHedgehogText(d) : ''] : [scored ? outlookLeaderText(d, false) : '']
  const head = [outlookLead(d, unit, scorecard), personaLine(d.persona), header]
  const rest = [world ? `World reference only: ${world}.` : '', outlookStateText(d), outlookGateText(d, scorecard), outlookFanText(d, unit, !scorecard), outlookReliabilityText(d, scorecard), outlookRegimeText(d, scorecard), ...detail]
  const others = [...head, ...rest].filter(Boolean).join('\n')
  const room = PAGE_SUMMARY_MAX_BYTES.asset - OUTLOOK_HEADROOM - utf8(others) - 1
  return {
    label: `Price outlook — ${assetLabel(d.asset)} · ${tabLabel}`,
    summary: lines('asset', ...head, outlookNotesLine(d.provenance.note, room), ...rest),
  }
}

// ---------------------------------------------------------------------------
// Strategy
// ---------------------------------------------------------------------------

/** Bytes the strategy summary keeps free under its budget once the recommendations take the room left. */
const STRATEGY_HEADROOM = 64
/** A card's counter-argument is quoted to this many characters (the card prints it whole). */
const AGAINST_CHARS = 120
/** A release blackout's reason is quoted to this many characters (the page prints it whole; the engine's sentence runs about 140). */
const BLACKOUT_CHARS = 180
/** Budgets (characters) of the strategy sets whose length the view does not bound: the gap months, the gate reasons, the origins. */
const GAP_CHARS = 480
const GATE_CHARS = 300
const ORIGIN_CHARS = 420

const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)
/** The server's sentence as plain text: backticks dropped, closed with one full stop. */
const plain = (s: string): string => `${plainSentence(s).trim().replace(/[.;:,\s]+$/, '')}.`

/** 'Value 1, Seasonal window 1, …; gated: Positioning (COT) — COT delayed …': the calendar's signals as the calendar prints them. */
function strategySignalsText(d: StrategyView): string {
  const cal = d.calendar
  if (cal.months.length === 0 || cal.components.length === 0) return `Window score: not scored for ${lineLabel(d.line)} yet (the strategy job writes it: npm run proc:strategy).`
  const weights = cal.components.map((c) => `${c.label} w ${fmtNum(c.weight, 1)}`).join(', ')
  const gated = sh.gatedComponents(cal)
  return `Window score of ${lineLabel(d.line)} (per signal −1 … +1): ${weights}; ${gated.length ? `gated: ${within(gated.map((g) => `${g.label} — ${g.reason}`), GATE_CHARS, '; ', 'gated signal')}` : 'no signal gated'}.`
}

/** 'Attractiveness by month: Dec ’26 +0.33, …' — the calendar's total row, as printed. */
function strategyTotalsText(d: StrategyView): string {
  const cal = d.calendar
  if (cal.months.length === 0) return ''
  return `Attractiveness by month: ${cal.months.map((m, i) => `${monthLabel(m)} ${sh.scoreText(cal.total[i])}`).join(', ')}.`
}

const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`
/** 'awaiting approval: 60,000 t (approval #12)' — decision 20's line as a clause; null when nothing awaits. */
const awaitingClause = (r: RecommendationView): string | null => {
  const a = sh.awaitingText(r)
  return a ? lowerFirst(a) : null
}

/**
 * One card in the page's figures: action and size, instrument, confidence, the validation and forecast lines,
 * cover with the tonnes awaiting approval it counts (decision 20), saving, the tranches and when they complete,
 * authority and actions, the clips that changed the tonnes, a release blackout holding the tranches (a row that
 * changes nothing, decision 10) and the counter-argument.
 */
function strategyCardText(r: RecommendationView, backtest: StrategyView['backtest']): string {
  const saving = r.expectedSavingVsRatablePhp
  const forecast = sh.forecastNote(r)
  const awaiting = awaitingClause(r)
  const unfixed = sh.unfixedText(r)
  const tranches = sh.tranchesText(r)
  const binding = r.clips.filter(sh.bindingClip)
  const blackout = sh.policyNotes(r).find((p) => p.rule === 'release_blackout')
  const parts = [
    `- ${monthLabel(r.deliveryMonth)}: ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)} (${fmtKt(r.sizeRangeT[0])} – ${fmtKt(r.sizeRangeT[1])})` : ''}${r.instrument !== 'none' ? `, ${STRATEGY_INSTRUMENT_LABEL[r.instrument]}` : ''}, ${r.confidence} confidence`,
    `validation: ${plainSentence(sh.validationNote(r, backtest))}`,
    forecast ? `forecast: ${forecast}` : '',
    `cover ${sh.pctText(r.coverage.current)} → target ${sh.pctText(r.coverage.target, 0)}${awaiting ? `, counting ${awaiting}` : ''}`,
    unfixed ? lowerFirst(unfixed) : '',
    saving.value != null ? `saving vs ratable ${phpSigned(saving.value)}${saving.ciLow != null && saving.ciHigh != null ? ` [${phpSigned(saving.ciLow)}, ${phpSigned(saving.ciHigh)}]` : ''}` : 'saving vs ratable n/a',
    tranches ?? '',
    `requires ${personaName(r.requiredTier)}`,
    r.state ? `${r.state}${r.approvalId != null ? ` (approval #${r.approvalId})` : ''}` : '',
    r.allowedActions.length ? `actions: ${r.allowedActions.map((a) => ACTION_LABEL[a]).join(', ')}` : r.blockedReason ? `no action: ${r.blockedReason}` : '',
    binding.length ? `clipped: ${binding.map((c) => `${c.rule.replace('_', ' ')} ${fmtKt(c.before)} → ${fmtKt(c.after)}`).join(', ')}` : '',
    blackout ? `release blackout: ${cut(blackout.reason, BLACKOUT_CHARS)}` : '',
    `against: ${cut(r.counterArgument, AGAINST_CHARS)}`,
  ]
  return `${parts.filter(Boolean).join('; ')}`
}

/** 'Apr ’27 Layer in 9.0 kt' — a card named only; a month counting tonnes not booked yet says so ('Mar ’27 Wait, awaiting approval: 60,000 t (approval #12)', '…, basis futures to fix'). */
const cardBrief = (r: RecommendationView): string => {
  const awaiting = awaitingClause(r)
  return `${monthLabel(r.deliveryMonth)} ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)}` : ''}${awaiting ? `, ${awaiting}` : ''}${sh.unfixedChipOf(r) ? ', basis futures to fix' : ''}`
}

/**
 * The recommendations in the bytes the other lines leave. Every line of the asset always gets its count,
 * its cards named and its folded months (decision 9) named; then the cards on screen are written whole, in
 * order, while the whole block still fits — so a cut never hides a card or a line, it only shortens how
 * much of each is quoted ('+3 more on screen: …'). Without a run, decision 16's sentence.
 */
function strategyCardsLines(d: StrategyView, maxBytes: number): string[] {
  if (!sh.hasRun(d)) return [`Recommendations: none. ${sh.NO_RUN_SENTENCE}.`]
  if (d.recommendations.length === 0) return [`Recommendations: run #${d.runId} holds none for ${sh.linesText(d)}.`]
  const groups = sh.cardGroups(d)
  const full = groups.map((g) => g.shown.map((r) => strategyCardText(r, d.backtest)))
  // each line names the run of its own cards (one recommend run per line, facts §5a); a line without a card names none
  const headerOf = (g: sh.CardGroup) => `Recommendations, ${g.label}${g.runId != null ? ` (run #${g.runId})` : ''}: ${plural(g.shown.length, 'card')} on screen, ${sh.foldTitle(g.folded.length)} (folded).`
  // Every card is named while the names fit; when the names alone outgrow the room, each list of names shares it equally ('+N more months').
  let namesChars = Infinity
  const names = (rs: readonly RecommendationView[]) => (Number.isFinite(namesChars) ? within(rs.map(cardBrief), namesChars, '; ', 'month') : rs.map(cardBrief).join('; '))
  const build = (whole: readonly number[]): string[] =>
    groups.flatMap((g, k) => {
      const rest = g.shown.slice(whole[k])
      return [
        headerOf(g),
        ...full[k].slice(0, whole[k]),
        ...(rest.length ? [`${whole[k] ? `+${rest.length} more on screen` : 'On screen'}: ${names(rest)}.`] : []),
        ...(g.folded.length ? [`Inside policy: ${names(g.folded)}.`] : []),
      ]
    })
  const fits = (whole: readonly number[]) => utf8(build(whole).join('\n')) + 1 <= maxBytes
  const whole = groups.map(() => 0)
  const lists = groups.reduce((n, g) => n + (g.shown.length ? 1 : 0) + (g.folded.length ? 1 : 0), 0)
  if (!fits(whole) && lists > 0) {
    // ~1.25 bytes per character in these names (’ is three bytes); each list keeps at least its first name
    const headers = utf8(groups.map(headerOf).join('\n')) + lists * 24
    namesChars = Math.max(32, Math.floor((maxBytes - headers) / lists / 1.25))
  }
  for (let k = 0; k < groups.length; k++) {
    while (whole[k] < groups[k].shown.length) {
      whole[k]++
      if (!fits(whole)) {
        whole[k]--
        break
      }
    }
  }
  return build(whole)
}

/** The coverage gap to the reachable target per month (Windows & actions), as the gap table prints it. */
function strategyGapText(d: StrategyView): string {
  if (d.coverageGap.length === 0) return `Coverage gap (${lineLabel(d.line)}): no month served.`
  const rows = d.coverageGap.map((g) => `${monthLabel(g.month)} ${sh.pctText(g.priceProtectedPct)}/${sh.pctText(g.targetPct, 0)} gap ${kt(g.gapToTargetT)}${sh.gapCapped(g) ? ` cap ${sh.pctText(g.p10CapPct, 0)}` : ''}${g.status !== 'in_band' ? ` ${statusWord(g.status)}` : ''}`)
  return `Coverage gap to the reachable target (${lineLabel(d.line)}, as booked; cover/target, gap, P10 cap where it binds below the band maximum): ${within(rows, GAP_CHARS, '; ', 'month')}.`
}

/** The seasonal block (Windows & actions): the windows as the table lists them, their walk-forward status, or why there is none. */
function strategySeasonalText(d: StrategyView): string {
  const b = d.seasonal
  if (!b) return plain(sh.noSeasonalText(d))
  const { rows, hidden } = sh.seasonalWindows(b)
  const status = sh.seasonalStatus(b)
  const ws = rows.map((w) => `${w.span} ${w.move}, won ${w.won} of ${w.years}`).join('; ')
  return `Seasonal windows (${b.unit}; mean price move, its own sign): ${ws || 'none listed'}${hidden ? `; +${hidden} more` : ''}; instrument walk-forward ${status ?? 'per window'} (a window feeds the signal only when it passed).`
}

/** The landed build-up at the served FX (Landed cost tab). */
function strategyLandedText(d: StrategyView): string[] {
  const l = d.landed
  if (!l) return [`Landed cost: none for ${lineLabel(d.line)} (no reference price).`]
  const fxLeg = sh.fxLegOf(l)
  const modeled = l.legs.filter((x) => x.modeled).length
  const budget = l.budgetPhpT != null ? `budget ${perTonne(l.budgetPhpT)}` : sh.noBudgetText(l.line)
  const head = `Landed cost of ${lineLabel(l.line)} from ${sh.originName(l.origin)}: ${perTonne(l.totalPhpT)} (${l.legs.length} legs, ${modeled} MODELED); ${budget}. ${sh.fxRateText(l)}.${fxLeg ? ` ${fxLeg.label} ${perTonne(fxLeg.phpT)}.` : ''}`
  const origins = l.byOrigin.map((o) => `${sh.originName(o.origin)} ${perTonne(o.landedPhpT)} (${sh.dutyText(o, l)})`)
  return [head, origins.length ? `By origin (landed, duty): ${within(origins, ORIGIN_CHARS, '; ', 'origin')}.` : '']
}

/** The substitution monitor (Landed cost tab, corn and wheat): the ratio and verdict, or Not judged; the switches; the LP state. */
function strategySubstitutionText(d: StrategyView): string {
  if (!sh.substitutionApplies(d.asset)) return ''
  const s = d.substitution
  if (!s) return 'Substitution monitor: no view (not one date prices both a corn and a feed-wheat landed cost).'
  const r = sh.substitutionRead(s)
  const lp = sh.lpState(s)
  const now = r.judged ? `${num(r.ratio, 3)} at ${s.current.asOf ?? 'n/a'}: ${r.verdict}` : `${sh.NOT_JUDGED} (no landed price pair at the as-of)`
  const be = r.breakEven ? `; with corn at ${perTonne(r.breakEven.cornPhpT)} feed wheat wins below ${perTonne(r.breakEven.poultry)} (poultry), ${perTonne(r.breakEven.swine)} (swine)` : ''
  return `Substitution (feed wheat ÷ corn landed): ${now}; switches poultry ${num(r.switches.poultry, 3)}, swine ${num(r.switches.swine, 3)}${be}. ${lp ? `${lp.title}: ${lp.text}` : 'LP shadow prices served.'}`
}

/** The decision backtest per line (Evidence tab): the strategies' savings, the permutation p with its shifts and the regime chip, or the line's explicit state. */
function strategyBacktestText(d: StrategyView): string[] {
  return sh.viewLines(d).map((line) => {
    const st = sh.backtestState(d, line)
    if (st.kind === 'none') return `${st.title}: ${plain(st.text)}`
    const b = st.backtest
    const savings = b.results.map((r) => `${sh.strategyLabel(r.strategy)} ${sh.savingText(r)}`).join('; ')
    return `Decision backtest of ${lineLabel(line)} ${b.period.from} → ${b.period.to} (${num(b.nYears, 1)} years, saving vs ratable [95% CI]): ${savings}; permutation ${sh.permutationText(b)}; ${sh.regimeChip(b.regimeRobust).label.toLowerCase()}.`
  })
}

/** Cost at risk before and after the proposed actions (Evidence tab), in the page's compact format. */
function strategyCfarText(d: StrategyView): string {
  const c = d.cfar
  if (!c) return sh.hasRun(d) ? 'Cost at risk: not served for this run.' : `Cost at risk: none. ${sh.NO_RUN_SENTENCE}.`
  const side = (label: string, s: CfarSide | null) => (s ? `${label} expected ${php(s.expectedPhp)}, P95 ${php(s.p95Php)}, CFaR95 ${php(s.cfar95Php)}, P(cost > budget) ${s.pOverBudget == null ? 'n/a' : fmtPct(s.pOverBudget, 0)}` : `${label}: not served (no tonnes proposed)`)
  const budget = c.budgetPhp != null ? `budget ${php(c.budgetPhp)}` : `${sh.noBudgetText(d.line)} over the horizon`
  return `Cost at risk, ${num(c.horizonMonths, 0)} months (MODELED, ${num(c.nPaths, 0)} paths, seed ${c.seed}): ${side('before', c.before)}; ${side('after the proposed actions', c.after)}; ${budget}.`
}

/**
 * /procurement/strategy[/landed-cost|/evidence]: the run (each line's own when the lines' runs differ), the
 * window score (weights, gated signals with their reasons, the attractiveness per month), the carry read and
 * the recommendations per line under their own run — each card with decision 2's validation as the run read
 * it, the server's forecast line, the tonnes awaiting approval it counts (decision 20), its tranches and a
 * release blackout holding them, the folded months named — on every
 * tab, then the tab's detail: the coverage gap and the seasonal windows on Windows & actions; the
 * landed build-up, the origins and the substitution read on Landed cost; the decision backtest per line
 * and the cost at risk on Evidence. Every figure takes the page's own format call (strategy-helpers);
 * the recommendations take the bytes the other lines leave, so the summary fits its budget uncut.
 */
export function strategySummary(d: StrategyView, tab: string): PageContextValue {
  const spec = STRATEGY_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const run = sh.hasRun(d) ? sh.runsText(d) : `no strategy run yet (${sh.NO_RUN_SENTENCE.replace(/^No strategy run yet: /, '')})`
  const head = [
    "MODELED recommendations sized inside the policy; a card's validation is its line's strategy backtest unless a forecast tilt applies.",
    personaLine(d.persona),
    `Strategy for ${assetLabel(d.asset)}: lines ${sh.linesText(d)}; as of ${d.asOf}; ${run}; policy v${d.policyVersion}; tab ${tabLabel}.`,
    notesLine(d.provenance.note),
  ]
  const carry = sh.carryText(d.carry)
  const common = [strategySignalsText(d), strategyTotalsText(d), carry ? `Carry (${lineLabel(d.line)}): ${carry}.` : '']
  const detail =
    spec?.tab === 'landed-cost'
      ? [...strategyLandedText(d), strategySubstitutionText(d)]
      : spec?.tab === 'evidence'
        ? [...strategyBacktestText(d), strategyCfarText(d)]
        : [strategyGapText(d), strategySeasonalText(d)]
  const others = [...head, ...common, ...detail].filter(Boolean)
  const room = PAGE_SUMMARY_MAX_BYTES.asset - STRATEGY_HEADROOM - utf8(others.join('\n')) - 1
  return {
    label: `Strategy — ${assetLabel(d.asset)} · ${tabLabel}`,
    summary: lines('asset', ...head, ...common, ...strategyCardsLines(d, room), ...detail),
  }
}
