import { PROC_COMMODITIES, type AlertSeverity, type CoverageLadder, type CoverageStatus, type ProcCommodityId, type WaterfallKey } from '@shared/procurement'
import { coverageTone, type FxTile, type ProcAlert, type ProcOverview, type ProcOverviewLine, type ProcOverviewRow } from '@shared/procurement-views'
import type { AssetId } from '@shared/universe'
import { fmtNum, fmtPct, fmtPhpCompact } from '../../../design/format'
import type { ChipTone, ProvenanceProps } from '../../../ui'
import { plainRemedies, plainReportText } from '../remedies'
import { NO_RUN_SENTENCE } from './strategy-helpers'

// PURE helpers of the procurement Overview (the CFO cockpit): the row flattening the table
// renders, the wording and tone of every chip, the caveat sentences, the variance arithmetic and
// the sentences of the honest states. Three decisions: (1) an asset with ONE requirement line is
// rendered as a single merged row (the line's coverage and landed cost sit on the asset row), while
// a multi-line asset keeps an aggregate row with one sub-row per line — the view carries coverage
// and landed cost per LINE only, and a client-side weighted average would be an invented number;
// (2) the empty state keys on `rows.length === 0` (what the BFF answers for a database without
// requirement rows), not on `demo.seeded`: a live database with real requirements and no DEMO rows
// must show its data, and the Demo chip alone follows `demo.seeded`; (3) a row whose lines all lack
// a figure is an empty state (em dash, the server's reason), never the BFF's zero sum typed as a
// modeled figure.

export const SEED_COMMAND = 'DB_PATH=data/demo.db npm run proc:seed-demo'
/** The demo caveat shown beside the Demo-book chip (the chip supplies the words "Demo book"). */
export const DEMO_CAVEAT = 'fictional, never a statement about the client’s positions'
/** The same caveat as a standalone sentence, for a note no chip precedes (the fund overview slot). */
export const DEMO_NOTE = `Demo book · ${DEMO_CAVEAT}`
/** Shown in the next-action column when the BFF answers `nextAction: null`: no strategy run is stored for the asset (Stage 9 decision 16's sentence, naming the job and the command). */
export const NEXT_ACTION_PENDING = NO_RUN_SENTENCE

export type CockpitRow =
  | { kind: 'asset'; key: string; asset: AssetId; row: ProcOverviewRow; /** The asset's only line, merged into this row; null when the asset has several lines (then they follow as sub-rows). */ line: ProcOverviewLine | null }
  | { kind: 'line'; key: string; asset: AssetId; line: ProcOverviewLine }

/** The cockpit rows in view order: one row per asset, plus one sub-row per line when the asset has more than one. */
export function cockpitRows(view: Pick<ProcOverview, 'rows'>): CockpitRow[] {
  return view.rows.flatMap((row): CockpitRow[] => {
    const single = row.lines.length === 1 ? row.lines[0] : null
    const head: CockpitRow = { kind: 'asset', key: row.asset, asset: row.asset, row, line: single }
    return single ? [head] : [head, ...row.lines.map((line): CockpitRow => ({ kind: 'line', key: `${row.asset}:${line.line}`, asset: row.asset, line }))]
  })
}

/** True when at least one line carries a 12-month figure; without one the row (or the group) is an empty state, never a modeled zero. */
export function hasFigure(lines: readonly Pick<ProcOverviewLine, 'p50T'>[]): boolean {
  return lines.some((l) => l.p50T != null)
}

/** True when any line on the page carries a figure (the group total is an em dash otherwise). */
export function anyFigure(view: Pick<ProcOverview, 'rows'>): boolean {
  return view.rows.some((r) => hasFigure(r.lines))
}

// ── Policy status and the caveats ────────────────────────────────────────────

const STATUS_LABEL: Record<CoverageStatus, string> = {
  capped: 'Capped at P10',
  below_min: 'Below min',
  above_max: 'Above max',
  in_band: 'In band',
  no_band: 'No band',
  no_requirement: 'No requirement',
}

const TONE_CHIP: Record<ReturnType<typeof coverageTone>, ChipTone> = { pos: 'strong', neg: 'avoid', watch: 'watch', muted: 'neutral' }

/** Chip wording and tone of a coverage status (the hub's six values; the tone is the engine's coverageTone). */
export function policyChip(status: CoverageStatus): { label: string; tone: ChipTone } {
  return { label: STATUS_LABEL[status] ?? status, tone: TONE_CHIP[coverageTone(status)] }
}

const BASIS_HINT: Record<ProcOverviewLine['priceBasis'], string | null> = {
  futures: null,
  contract: 'Contract coverage (crop-year maltster contracts): the band asks a fixed share of the crop year, no derivative cover',
  regulated: 'SRA-regulated: physical cover only; ICE No. 11 is the world reference, never the price paid',
  none: 'No reference price: volume cover only',
}

/**
 * The basis caveat under a line's label: the regulated hint drops its reference clause there, because the
 * line's own hedgeNote (shown right after it) already names what prices it — sugar's says ICE No. 11 is a
 * world reference only — so the row never states it twice. The policy chip's title keeps the full hint.
 */
const ROW_BASIS_HINT: Record<ProcOverviewLine['priceBasis'], string | null> = { ...BASIS_HINT, regulated: 'SRA-regulated: physical cover only' }

const CAPPED_NOTE = 'The P10 cap sits below the band minimum, so the hard cap wins and the floor is lowered to it'

/**
 * The caveats a line carries, visible under its label in reading order: why it has no figure, a
 * binding cap, how its price basis limits cover, and what prices it (the hub's hedgeNote). A
 * bought-in line's empty state already says it has no price, so its basis and hedge notes are not
 * repeated.
 */
export function lineNotes(line: ProcOverviewLine): string[] {
  const bare = line.priceBasis === 'none' && line.emptyReason != null
  const notes = [line.emptyReason, line.policyStatus === 'capped' ? CAPPED_NOTE : null, bare ? null : ROW_BASIS_HINT[line.priceBasis], bare ? null : PROC_COMMODITIES[line.line].hedgeNote]
  return notes.filter((s): s is string => !!s)
}

/** Title of a line's policy chip: the price-basis caveat, plus what a binding cap means. */
export function policyTitle(line: ProcOverviewLine): string | undefined {
  const parts = [BASIS_HINT[line.priceBasis], line.policyStatus === 'capped' ? CAPPED_NOTE : null, line.emptyReason]
  const text = parts.filter((p): p is string => !!p).join(' · ')
  return text || undefined
}

/** Caveat on a line's price source (the hub's hedgeNote: proxy roots, cash-only series, no reference). */
export function priceSourceTitle(line: ProcCommodityId): string | undefined {
  return PROC_COMMODITIES[line].hedgeNote
}

// ── Coverage, landed cost, PPV ───────────────────────────────────────────────

const pct = (v: number | null | undefined) => fmtPct(v == null ? null : v / 100, 0)

/** "80% · 49%": price-protected share of the next 3 and 12 months (the summary carries 0–100 values). */
export function coverageText(c: CoverageLadder['summary'] | null): string {
  return c ? `${pct(c.next3mPriceProtectedPct)} · ${pct(c.next12mPriceProtectedPct)}` : '—'
}

/** "30 days of stock" from the summary's days-of-cover KPI; null without a figure. */
export function stockText(c: CoverageLadder['summary'] | null): string | null {
  return c?.daysOfCover == null ? null : `${fmtNum(c.daysOfCover, 0)} days of stock`
}

/** Landed cost over budget as a fraction (positive = adverse); null without both figures. */
export function landedVariance(line: Pick<ProcOverviewLine, 'budgetPhpT' | 'landed'>): number | null {
  const budget = line.budgetPhpT
  const landed = line.landed?.value
  return budget != null && budget > 0 && landed != null ? (landed - budget) / budget : null
}

const humanizeLeg = (k: WaterfallKey) => k.replace(/_/g, ' ').replace(/\b(fx|sra|vat)\b/g, (m) => m.toUpperCase())

/** Title naming the modeled legs of a landed cost; undefined when every leg is sourced. */
export function modeledLegsTitle(legs: readonly WaterfallKey[]): string | undefined {
  return legs.length ? `Modeled legs: ${legs.map(humanizeLeg).join(', ')}` : undefined
}

/** "9 modeled legs", the visible count beside a landed cost whose inputs are partly modeled; null when every leg is sourced. */
export function modeledLegsText(legs: readonly WaterfallKey[]): string | null {
  return legs.length ? `${fmtNum(legs.length, 0)} modeled ${legs.length === 1 ? 'leg' : 'legs'}` : null
}

/** Sign input for a purchase-price variance (adverse-positive): a favourable PPV reads as a gain. */
export function ppvSign(ppv: number | null): number | null {
  return ppv == null ? null : -ppv
}

/** The group figures without a column of their own, as one sentence for the totals row (earnings at risk is the contract's definition). */
export function groupNote(t: ProcOverview['totals']): string {
  return [`Expected 12-month spend ${fmtPhpCompact(t.spendPhp)}`, `earnings at risk ${fmtPhpCompact(t.earningsAtRiskPhp)} (95% quarterly MTM swing of the non-designated hedges)`].join(' · ')
}

/** True when any requirement volume on the page is still a modeled figure. */
export function volumesModeled(view: Pick<ProcOverview, 'rows'>): boolean {
  return view.rows.some((r) => r.lines.some((l) => l.p50T != null && l.state === 'modeled'))
}

// ── Presentation: unbroken figures and the cockpit's layout ──────────────────

/**
 * A formatted figure whose inner spaces never wrap ('₱21,400 /t', '903.7 kt', '63.611 ₱/$'): the number stays with its
 * unit, while a line may still break between two figures ('₱21,400 /t → ₱21,968 /t' only after the arrow). The spaces
 * become no-break spaces, which read and match as spaces.
 */
export function unbroken(figure: string): string {
  return figure.replace(/ /g, ' ')
}

/**
 * The narrowest panel (its content box, px) in which the cockpit's eight columns all show at their minimum width, the
 * next-action sentence wrapping and no figure broken: the demo book's table needs 992 px with the two-line heads, 999 px
 * once PPV is filled in (a signed figure never breaks after its sign), and the table's wrapper adds 8 px to the panel, so
 * the panel needs 991 px. A 1366 px screen gives it 1,036 px (1,019 with a classic 17 px scrollbar). Narrower, each row
 * reads as a card.
 */
export const COCKPIT_TABLE_MIN_PX = 1000

/** The cockpit's layout for a panel width: the table, or one card per row when the columns would not fit. A width of 0 (not laid out yet, or jsdom) keeps the table. */
export function cockpitLayout(width: number): 'table' | 'cards' {
  return width > 0 && width < COCKPIT_TABLE_MIN_PX ? 'cards' : 'table'
}

// ── FX, regime, alerts ───────────────────────────────────────────────────────

export const BSP_SERIES_LABEL: Record<FxTile['bspSeries'], string> = { weighted_avg: 'BSP daily weighted average', rerb: 'BSP reference exchange rate bulletin' }

/** Spot over the budget rate as a fraction (positive = peso weaker than budgeted, adverse for an importer). */
export function spotVsBudget(fx: Pick<FxTile, 'bspRate' | 'budgetRate'>): number | null {
  return fx.bspRate != null && fx.budgetRate != null && fx.budgetRate > 0 ? (fx.bspRate - fx.budgetRate) / fx.budgetRate : null
}

/** A moderate or stronger ENSO event is a watch state; neutral and weak phases are not a signal. */
export function ensoTone(oni: number | null): ChipTone {
  return oni != null && Math.abs(oni) >= 1 ? 'watch' : 'neutral'
}

export interface AlertGroup {
  severity: AlertSeverity
  label: string
  tone: ChipTone
  items: ProcAlert[]
}

const SEVERITY: { severity: AlertSeverity; label: string; tone: ChipTone }[] = [
  { severity: 'breach', label: 'Breach', tone: 'avoid' },
  { severity: 'watch', label: 'Watch', tone: 'watch' },
  { severity: 'info', label: 'Info', tone: 'neutral' },
]

/** Open alerts grouped by severity, most severe first; empty groups are dropped. */
export function alertGroups(alerts: readonly ProcAlert[]): AlertGroup[] {
  return SEVERITY.map((s) => ({ ...s, items: alerts.filter((a) => a.severity === s.severity) })).filter((g) => g.items.length > 0)
}

/** "3 breach · 1 watch" for the panel eyebrow; null without alerts. */
export function alertCounts(groups: readonly AlertGroup[]): string | null {
  return groups.length ? groups.map((g) => `${g.items.length} ${g.label.toLowerCase()}`).join(' · ') : null
}

/** The asset an alert's commodity is priced off, so opening it can put that commodity in focus; null for a group-level alert. */
export function alertAsset(a: Pick<ProcAlert, 'commodity'>): AssetId | null {
  return a.commodity ? PROC_COMMODITIES[a.commodity].asset : null
}

const NOTE_SEPARATOR = ' · '

/** The BFF's sentence about the alert set opens with 'Alerts' (views.ts ALERTS_NOTE). */
const isAlertsSentence = (s: string): boolean => /^alerts\b/i.test(s)

/** The BFF's own sentence about the alert set ("Alerts are the live open set …"), when the view note carries one, as served. */
export function alertsNote(note: string | null | undefined): string | undefined {
  return note?.split(NOTE_SEPARATOR).find(isAlertsSentence)
}

/**
 * The alert-set sentence as the Overview prints it: the job that raised the set in words ('the latest procurement.mark
 * raised' → 'the latest daily mark job raised', remedies.ts plainReportText). PURE.
 */
export const alertSetText = (s: string): string => plainReportText(s)

/**
 * The cockpit's provenance note: every operator remedy said as where the fix lives (plainRemedies; the Data Center keeps
 * the command), and the alert-set sentence as the alerts panel says it (alertSetText). PURE.
 */
export function cockpitNote(note: string): string {
  return note
    .split(NOTE_SEPARATOR)
    .map((s) => (isAlertsSentence(s) ? alertSetText(s) : plainRemedies(s)))
    .join(NOTE_SEPARATOR)
}

/** The date the latest open alert was raised (ISO dates compare as strings); undefined without alerts. */
export function latestAlertDate(alerts: readonly Pick<ProcAlert, 'asOf'>[]): string | undefined {
  return alerts.reduce<string | undefined>((latest, a) => (latest == null || a.asOf > latest ? a.asOf : latest), undefined)
}

/** The alerts panel's provenance, entirely from the view: the table, the latest alert's date and the server's sentence about the set, its job in words. */
export function alertsProvenance(view: Pick<ProcOverview, 'alerts' | 'provenance'>): ProvenanceProps {
  const note = alertsNote(view.provenance.note)
  return { source: 'proc_alerts', asOf: latestAlertDate(view.alerts), note: note == null ? undefined : alertSetText(note) }
}
