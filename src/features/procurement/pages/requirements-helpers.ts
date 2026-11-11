import { BUSINESS_UNITS, PROC_COMMODITIES, type BusinessUnitId, type FigureState, type ProcCommodityId } from '@shared/procurement'
import { DRIVER_AFTER_ASOF_HEAD, DRIVER_JOB, DRIVER_NOT_LOADED_HEAD, DRIVER_RAN_EMPTY_HEAD, driverIdsFor } from '@shared/procurement/drivers'
import type { DriverSeries, RequirementCell, RequirementsView, SeasonalityPrior } from '@shared/procurement-views'
import { monthLabel } from '../../../charts/procurement-util'
import { fmtCompact, fmtKt, fmtNum, fmtTonnes } from '../../../design/format'
import { PALETTE } from '../../../design/tokens'
import { overrideKind } from '../components/units'

// PURE shaping and wording of the Requirements page (no React, no DOM): the business-unit × line
// matrix over the plan window, its totals, the heat tint, the P10–P90 band sentence, the entry
// point of a client figure, the seasonal-prior profiles and the Drivers empty state. Four
// decisions: a sum's state follows the weakest source over its months (a sum with one modeled
// month is modeled; only an all-actual sum is actual) and a sum carries NO derivation anchor — a
// month's anchor is one business unit and one month, so the way into a derivation is named in
// words instead; the "enter a client figure" action targets the first modeled cell in month order
// then matrix-row order (the server's own first-modeled-anchor order, month then entity) whose
// anchor the server can override; the heat tint mixes the surface with the INK, never the brand
// gold or an asset hue — the design context keeps gold a signal and asset colours chart-only, and
// the figure is always printed; and the Drivers empty state is worded by whether any series is
// mapped to the commodity's lines at all (the shared mapping) — "nothing to show yet" with the
// job that loads it, or "no free series" with no job named, because no refresh can fill that —
// and, when series are mapped, by which of the server's sentences it was served (their exported
// heads): "no data yet" is printed only while no sentence says points are stored after the as-of.

/** Months the plan matrix shows (the server serves 24; the 12-month figures sum the first 12). */
export const PLAN_MONTHS = 12
/** Scored quarters before a demand-skill figure is shown ("Track record building" until then). */
export const SCORECARD_MIN_QUARTERS = 8
export const SEED_FIX = 'DB_PATH=data/demo.db npm run proc:seed-demo'
/** Where a driver panel's points come from: the stored catalog series, kept current by the job named beside it. */
export const DRIVERS_STORE = 'Stored catalog series'
export const DRIVERS_REFRESH = `refreshed by ${DRIVER_JOB}`
/** Share of the national balance a buyer of this size plausibly holds; outside it the scale is questioned. */
export const SHARE_BAND = { lowPct: 10, highPct: 25 } as const

export type MatrixUnit = 'tonnes' | 'kt'
export const MATRIX_UNITS: readonly { value: MatrixUnit; label: string }[] = [
  { value: 'tonnes', label: 'Tonnes' },
  { value: 'kt', label: 'kt' },
]

export function fmtUnit(value: number | null | undefined, unit: MatrixUnit): string {
  return unit === 'kt' ? fmtKt(value) : fmtTonnes(value)
}

/** A 200 body that is a requirements view (months and cells present); anything else is rendered as a refusal. */
export function isRequirementsView(x: unknown): x is RequirementsView {
  const v = x as Partial<RequirementsView> | null
  return typeof v === 'object' && v !== null && Array.isArray(v.months) && Array.isArray(v.cells) && Array.isArray(v.lines)
}

const BU_SHORT: Record<string, string> = Object.fromEntries(BUSINESS_UNITS.map((b) => [b.id, b.short]))
const BU_ORDER: Record<string, number> = Object.fromEntries(BUSINESS_UNITS.map((b, i) => [b.id, i]))

export const buShort = (bu: BusinessUnitId): string => BU_SHORT[bu] ?? bu

/** Weakest source over a set of cell states: any modeled month → modeled; all actual → actual; else client. */
export function rowState(states: readonly FigureState[]): FigureState {
  if (states.length === 0 || states.some((s) => s === 'modeled')) return 'modeled'
  return states.every((s) => s === 'actual') ? 'actual' : 'client'
}

/** The weakest state of a line per month of the window (over its business units); only months holding a cell. */
export function lineMonthStates(cells: readonly RequirementCell[], line: ProcCommodityId, months: readonly string[]): FigureState[] {
  return months
    .map((m) => cells.filter((c) => c.line === line && c.month === m).map((c) => c.state))
    .filter((states) => states.length > 0)
    .map(rowState)
}

/** The state of a whole line over the given months, or over every served cell when no window is given (the national-share central's chip). */
export function lineState(cells: readonly RequirementCell[], line: ProcCommodityId, months?: readonly string[]): FigureState {
  return rowState(months ? lineMonthStates(cells, line, months) : cells.filter((c) => c.line === line).map((c) => c.state))
}

/** What a sum of months is: a partial sum names the gap, a full one its modeled months and the way into a derivation (a sum has no anchor of its own). */
export function sumNote(states: readonly FigureState[], window: number): string {
  const present = states.length
  if (present < window) return `Σ of ${present} of ${window} months — extend the requirement horizon or enter plan volumes`
  const modeled = states.filter((s) => s === 'modeled').length
  if (modeled === 0) return `Σ of ${window} months of ${rowState(states) === 'actual' ? 'actuals' : 'client figures'}`
  return `Σ of ${window} months, ${modeled === window ? 'all' : modeled} modeled — open a month for its derivation`
}

/** The way into a line's 12-month central, which is a sum with no anchor of its own. */
export function centralNote(state: FigureState, window: number): string {
  if (state === 'modeled') return `Modeled over the ${window}-month window — open a month in the matrix for its derivation`
  return `${state === 'actual' ? 'Actuals' : 'Client figures'} over the ${window}-month window`
}

/** What the footer's grand total is: the rows' weakest state and, when modeled, the way into a derivation. */
export function footerNote(state: FigureState): string {
  if (state === 'modeled') return 'Sum of the rows above, modeled wherever a row is — open a month for its derivation'
  return `Sum of the rows above, all ${state === 'actual' ? 'actuals' : 'client figures'}`
}

export interface MatrixRow {
  key: string
  line: ProcCommodityId
  bu: BusinessUnitId
  /** "B-MEG · Corn" */
  label: string
  /** One slot per month of the window; null where the server holds no cell. */
  cells: (RequirementCell | null)[]
  total: { p10: number; p50: number; p90: number }
  state: FigureState
  /** Months of the window with a cell; fewer than the window means the total is a partial sum. */
  monthsPresent: number
  /** What the total is (sumNote): its gap or its modeled months and the way into a derivation. */
  note: string
}

/** One row per (line, business unit) with a cell in the window, in line order then business-unit order. */
export function matrixRows(view: Pick<RequirementsView, 'lines' | 'cells'>, months: readonly string[]): MatrixRow[] {
  const groups = new Map<string, RequirementCell[]>()
  for (const c of view.cells) {
    if (!months.includes(c.month)) continue
    const key = `${c.line}|${c.bu}`
    const g = groups.get(key)
    if (g) g.push(c)
    else groups.set(key, [c])
  }
  return [...groups.entries()]
    .map(([key, cells]) => {
      const [line, bu] = key.split('|') as [ProcCommodityId, BusinessUnitId]
      const byMonth = months.map((m) => cells.find((c) => c.month === m) ?? null)
      const present = byMonth.filter((c): c is RequirementCell => c != null)
      const states = present.map((c) => c.state)
      const sum = (k: 'p10' | 'p50' | 'p90'): number => present.reduce((s, c) => s + c[k], 0)
      return {
        key,
        line,
        bu,
        label: `${buShort(bu)} · ${PROC_COMMODITIES[line].short}`,
        cells: byMonth,
        total: { p10: sum('p10'), p50: sum('p50'), p90: sum('p90') },
        state: rowState(states),
        monthsPresent: present.length,
        note: sumNote(states, months.length),
      }
    })
    .sort((a, b) => view.lines.indexOf(a.line) - view.lines.indexOf(b.line) || (BU_ORDER[a.bu] ?? 99) - (BU_ORDER[b.bu] ?? 99))
}

/** P50 summed over the rows per month with the weakest state of the column; null for a month no row has a cell in. */
export function monthTotals(rows: readonly MatrixRow[], months: readonly string[]): ({ p50: number; state: FigureState } | null)[] {
  return months.map((_, i) => {
    const present = rows.map((r) => r.cells[i]).filter((c): c is RequirementCell => c != null)
    return present.length ? { p50: present.reduce((s, c) => s + c.p50, 0), state: rowState(present.map((c) => c.state)) } : null
  })
}

export type EntryTarget =
  /** The first modeled cell whose anchor takes a client figure. */
  | { kind: 'cell'; row: MatrixRow; cell: RequirementCell; derivationId: string }
  /** Modeled months exist, but their anchors are derived figures the server cannot override (the first one named). */
  | { kind: 'derived'; anchorId: string }
  /** No modeled month in the window. */
  | { kind: 'none' }

/** The cell the "enter a client figure" action opens: month order first, then matrix-row order, the server's own first-modeled-anchor order. */
export function entryTarget(rows: readonly MatrixRow[], months: readonly string[]): EntryTarget {
  let derived: string | null = null
  for (let i = 0; i < months.length; i++) {
    for (const row of rows) {
      const cell = row.cells[i]
      if (!cell || cell.state !== 'modeled' || !cell.derivationId) continue
      if (overrideKind(cell.derivationId) === 'requirement') return { kind: 'cell', row, cell, derivationId: cell.derivationId }
      derived ??= cell.derivationId
    }
  }
  return derived ? { kind: 'derived', anchorId: derived } : { kind: 'none' }
}

/** The action's label and, when it cannot open anything, the sentence that stands beside the disabled button. */
export function entryWording(t: EntryTarget): { label: string; reason: string | null } {
  if (t.kind === 'cell') return { label: `Enter a client figure for ${monthLabel(t.cell.month)} · ${t.row.label}`, reason: null }
  if (t.kind === 'derived') return { label: 'Enter a client figure', reason: `The modeled months in view are derived figures (${t.anchorId}) that take no client figure directly — open a month and override one of its inputs instead.` }
  return { label: 'Enter a client figure', reason: 'No modeled month in view — every figure is already a client figure or an actual, or no requirement rows are stored.' }
}

/** Lines of the view with no cell in the window: named as an explicit empty row, never silently dropped. */
export function linesWithoutRows(lines: readonly ProcCommodityId[], rows: readonly MatrixRow[]): ProcCommodityId[] {
  return lines.filter((l) => !rows.some((r) => r.line === l))
}

/** Why a line has no rows: the bought-in line's explicit empty state, else the missing requirement rows. */
export function emptyLineReason(line: ProcCommodityId): string {
  return PROC_COMMODITIES[line].priceBasis === 'none' ? 'bought-in alcohol has no free price series and no listed reference — ask GSMI for volumes' : `no requirement rows in this window (${SEED_FIX}, or enter plan volumes)`
}

/** Tint of a heat cell as a share of the window's largest P50, capped so the printed figure keeps AA contrast; undefined leaves the cell plain. */
export function heatTint(value: number | null | undefined, max: number): string | undefined {
  if (value == null || !Number.isFinite(value) || !(max > 0) || value <= 0) return undefined
  const pct = Math.round(Math.min(1, value / max) * 26)
  return pct === 0 ? undefined : `color-mix(in oklch, ${PALETTE.surface2}, ${PALETTE.foreground} ${pct}%)`
}

/** "P10 67.3 kt · P50 70.9 kt · P90 74.4 kt" */
export function bandText(cell: Pick<RequirementCell, 'p10' | 'p50' | 'p90'>, unit: MatrixUnit): string {
  return `P10 ${fmtUnit(cell.p10, unit)} · P50 ${fmtUnit(cell.p50, unit)} · P90 ${fmtUnit(cell.p90, unit)}`
}

export const shareOutside = (sharePct: number): boolean => !Number.isFinite(sharePct) || sharePct < SHARE_BAND.lowPct || sharePct > SHARE_BAND.highPct

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface PriorProfile {
  heads: string[]
  values: number[]
}

/** The index profile a seasonal prior carries, with its period labels; null when the prior has none. */
export function priorProfile(p: Pick<SeasonalityPrior, 'quarters' | 'halves' | 'months'>): PriorProfile | null {
  if (p.quarters) return { heads: ['Q1', 'Q2', 'Q3', 'Q4'], values: [...p.quarters] }
  if (p.halves) return { heads: ['H1', 'H2'], values: [...p.halves] }
  if (p.months) return { heads: MON.slice(0, p.months.length), values: [...p.months] }
  return null
}

/** Axis formatter of a driver series by magnitude: compact above ten thousand (heads, hectolitres), else one decimal. */
export function driverFormat(v: number): string {
  return Math.abs(v) >= 10_000 ? fmtCompact(v) : fmtNum(v, 1)
}

/** The server's sentences for what the Drivers tab does not show; [] when the view carries none (an older payload has no such field). */
export function driverNotesOf(view: Pick<RequirementsView, 'driverNotes'>): string[] {
  const notes: unknown = view.driverNotes
  return Array.isArray(notes) ? notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : []
}

/** The date a driver's data runs through: its source date, else its last point; null without either (never the view's as-of, which is not an observation). */
export function driverThrough(d: Pick<DriverSeries, 'points' | 'source'>): string | null {
  return d.source.date ?? (d.points.length ? d.points[d.points.length - 1].date : null)
}

export interface DriversEmpty {
  /** What is missing, in one line. */
  title: string
  /** The panel's provenance: the store and the job that fills it, or the plain statement that no series is mapped. */
  provenance: { source: string; asOf?: null; note: string }
}

/**
 * The Drivers empty state when no panel is served, by whether any series is mapped to the
 * commodity's lines (the shared mapping): series exist but none can be shown yet — the notes name
 * them and the fix, and the provenance names the job that loads them; or no line has a free series
 * at all, and then nothing says "no data yet" or names a job, because no refresh can fill it.
 *
 * `notes` are the sentences the view was served (driverNotesOf). When one says points are stored
 * after the as-of, the store is not empty, so "no data yet" is left out; and when no sentence says
 * a series holds nothing (not loaded, or a refresh that stored nothing), every mapped series is
 * stored and only the as-of hides it — the title says that instead of "yet". Without notes (the
 * two-argument call, an older payload) the wording is the nothing-stored one.
 */
export function driversEmpty(lines: readonly ProcCommodityId[], assetLabel: string, notes: readonly string[] = []): DriversEmpty {
  if (driverIdsFor(lines).length === 0) return { title: `No free driver series for ${assetLabel}`, provenance: { source: DRIVERS_STORE, note: "no series is mapped to this commodity's lines" } }
  const storedLater = notes.some((n) => n.startsWith(DRIVER_AFTER_ASOF_HEAD))
  const nothingStored = notes.some((n) => n.startsWith(DRIVER_NOT_LOADED_HEAD) || n.startsWith(DRIVER_RAN_EMPTY_HEAD))
  if (storedLater) return { title: nothingStored ? 'No driver series to show yet' : 'No driver series on or before the as-of', provenance: { source: DRIVERS_STORE, note: DRIVERS_REFRESH } }
  return { title: 'No driver series to show yet', provenance: { source: DRIVERS_STORE, asOf: null, note: DRIVERS_REFRESH } }
}
