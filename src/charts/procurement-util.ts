import type { CoverageCell, CoverageStatus } from '@shared/procurement'

// PURE helpers of the procurement charts (no React, no DOM). The coverage ladder draws what the
// policy engine already computed: status, corridor, P10 cap and breaches are READ from the
// CoverageCell, never recomputed here (shared/procurement/coverage.ts is the one implementation).
// `ladderStacks` only splits the engine's tonnes into the drawn layers, each tied to an engine
// measure: fixed physical = priceProtectedT − inventoryT − max(0, derivativeT) (the engine's fixedT),
// and "contracted, price open" = volumeSecuredT − inventoryT − fixed physical (the engine's
// contractT less fixedT: unfixed basis legs, to-be-fixed and index tonnes). The basis-fixed
// MEASURE (pct.basisFixed) is not a drawable layer: basisFixedT mixes fixed and basis contract
// volume while fixedT mixes basis and tbf fixations, so no chart-side split of it ties to the
// engine when a month holds a tbf contract; it is shown as a tooltip row instead.

/** The drawn layers of one ladder month, in tonnes; `covered` is their sum, `open` the P50 remainder above it. */
export interface LadderStacks {
  inventory: number
  fixedPhysical: number
  /** Contracted tonnes whose price is still open (unfixed basis legs, to-be-fixed and index contracts): secured on volume, not on price. */
  contractedOpen: number
  /** Delta-adjusted derivative tonnes (a net short reads as 0 in the stack). */
  derivatives: number
  covered: number
  open: number
}

const fin = (x: number | null | undefined): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

export function ladderStacks(c: Pick<CoverageCell, 'r50' | 'inventoryT' | 'volumeSecuredT' | 'priceProtectedT' | 'derivativeT'>): LadderStacks {
  const inventory = Math.max(0, fin(c.inventoryT))
  const derivatives = Math.max(0, fin(c.derivativeT))
  const fixedPhysical = Math.max(0, fin(c.priceProtectedT) - inventory - derivatives)
  const contractedOpen = Math.max(0, fin(c.volumeSecuredT) - inventory - fixedPhysical)
  const covered = inventory + fixedPhysical + contractedOpen + derivatives
  return { inventory, fixedPhysical, contractedOpen, derivatives, covered, open: Math.max(0, fin(c.r50) - covered) }
}

/** Marker wording per engine status; null for the quiet states (in band, no band, no requirement). */
export const STATUS_MARKER: Record<CoverageStatus, { long: string; short: string } | null> = {
  capped: { long: 'capped', short: 'CAP' },
  below_min: { long: 'below min', short: 'LOW' },
  above_max: { long: 'above max', short: 'HIGH' },
  in_band: null,
  no_band: null,
  no_requirement: null,
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM' → "Jul ’27" (axis and tooltip titles); anything else is returned as is. */
export function monthLabel(month: string): string {
  const m = Number(month.slice(5, 7))
  return /^\d{4}-\d{2}/.test(month) && m >= 1 && m <= 12 ? `${MON[m - 1]} ’${month.slice(2, 4)}` : month
}

/** The structural minimum a waterfall leg needs: the hub's WaterfallLeg and the report's BridgeLeg both fit. */
export interface WaterfallChartLeg {
  key: string
  label: string
  phpT: number
  usdT?: number | null
  modeled: boolean
  derivationId?: string | null
  note?: string | null
}

export interface WaterfallBar {
  key: string
  label: string
  /** Leg value in the chart currency; null when the leg has no quote in it (USD view of a peso-only leg). */
  value: number | null
  from: number
  to: number
  modeled: boolean
  derivationId: string | null
  note: string | null
}

/** Running totals of the legs in the chart currency: `to` of the last bar is the sum of the quoted legs. */
export function waterfallCumulative(legs: WaterfallChartLeg[], currency: 'PHP' | 'USD' = 'PHP'): WaterfallBar[] {
  let running = 0
  return legs.map((l) => {
    const raw = currency === 'PHP' ? l.phpT : l.usdT
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    const from = running
    running += value ?? 0
    return { key: l.key, label: l.label, value, from, to: running, modeled: l.modeled, derivationId: l.derivationId ?? null, note: l.note ?? null }
  })
}

export interface WaterfallTie {
  /** Sum of the quoted legs (the last bar's running total; 0 without legs). */
  legSum: number
  /** legSum − total. */
  diff: number
  /** Within the tolerance (the server's 1e-6 contract: every stored total = strip + legs). */
  tied: boolean
  /** Legs with no quote in the chart currency. */
  unquoted: number
}

/** How the quoted legs tie to a stored total, so an untied total is shown rather than drawn silently. */
export function waterfallTie(bars: WaterfallBar[], total: number, tolerance = 1e-6): WaterfallTie {
  const legSum = bars.length ? bars[bars.length - 1].to : 0
  const diff = legSum - total
  return { legSum, diff, tied: Math.abs(diff) <= tolerance, unquoted: bars.filter((b) => b.value == null).length }
}
