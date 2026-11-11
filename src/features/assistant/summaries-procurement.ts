import { ANALYST_LIMITS } from '@shared/analyst'
import { BUSINESS_UNITS, FIGURE_STATE_LABEL, PERSONA_LABEL, PROC_COMMODITIES, isPersona, type Actor, type BusinessUnitId, type CoverageBreach, type CoverageStatus, type FigureState, type Persona, type ProcCommodityId } from '@shared/procurement'
import type { ApprovalRow, AssetId, BookView, DoaLimitView, HedgeRow, LadderView, PolicyView, ProcOverview, ProcOverviewLine, ProcOverviewRow, RequirementCell, RequirementsView } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { fmtKt, fmtNum, fmtPct, fmtPctPoints, fmtPctSigned, fmtPerTonne, fmtPhpCompact, fmtPhpCompactSigned, fmtQuote, fmtTonnes, fmtUsdCompact } from '../../design/format'
import { fmtByUnit } from '../procurement/components/units'
import { driverNotesOf } from '../procurement/pages/requirements-helpers'
import { BOOK_TABS } from '../procurement/tabs'
import type { PageContextValue } from './context'

// Page summaries of the Commodity Procurement pages for the assistant (Ctrl+J) and the AI
// Analyst: Overview, Requirements and Book (Stage 6). PURE like summaries-pages.ts: built only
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
