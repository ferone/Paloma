// Strategy engine (Stage 9, S9-2): the COVERAGE GAP of each delivery month — a mapper from the coverage
// ladder's cells (shared/procurement/coverage.ts, served by coverageFor) to the frozen CoverageGapRow
// and to the shares the action rule reads (decision 6). Decisions a reader must know:
// - Units, named. Ladder cells carry PERCENTS of P50 (0–100) and tonnes. The action rule (decision 6)
//   reads SHARES of P50 (0–1): current = price-protected tonnes ÷ P50; target = the REACHABLE target,
//   min(band target, effective max) — what CoverageGapRow.gapToTargetT measures; min and max = the
//   EFFECTIVE corridor (the P10 hard cap lowers the max, the min never sits above it), so below_min /
//   above_max read as the ladder's own status. The Recommendation's `coverage` field keeps the
//   reference fixture's convention in percents: { current, band target, band min, effective max, P10
//   cap } (`pct`). Gaps in tonnes are shares × P50.
// - A cell without a requirement or without a band ('no_requirement', 'no_band') has null shares, null
//   gaps and a null `pct` — never zeros.
// - Netting (decision 20) is the service's: coverageGapAt(cell, protectedT) is the whole arithmetic as a
//   function of the price-protected tonnes, and coverageGap(cell, { awaitingT, unfixedT }) adds the tonnes
//   a caller counts as covered on top of the ladder's — the subjects awaiting approval, and the UNFIXED
//   tonnes of the counted basis contracts (5b B5: the ladder prices those only through their fixations).
//   Both are kept on the gap (awaitingT, unfixedT) so the chip says what `current` counts beyond the
//   ladder. CoverageGapRow is always the ladder as the book has it.
// - Edges are judged with a 1e-9 tolerance on the shares (the value, COT and carry rules' own): a gap within
//   it of 0 IS 0 (a month netted exactly to its reachable target or max — tonnes awaiting approval on top of
//   the ladder's — must not read a near-zero layer or a breach from float noise), below_min = current <
//   min − 1e-9, above_max = current > max + 1e-9. The tonnes derive from the snapped shares (× P50). The
//   ladder's own cell status compares percents without a tolerance: the action rule reads these booleans.
// - The chip's lean: +1 below the reachable target (the gap supports buying), −1 above the effective max,
//   0 inside; stance relative to buying (stanceFor). It is modeled when the month's requirement is. Its
//   figures are the `coverage` field's (`pct`: the band target and band min, the effective max), so the
//   chip and the field on one card never disagree; when the P10 cap holds the reachable target (and the
//   minimum) below the band's, the chip says so ('target and min capped at 25 % by the P10 cap'), and the
//   tonnes counted beyond the ladder are said after it ('30,000 t awaiting approval counted', '7,500 t on
//   basis unfixed counted').
// PURE: coverageGapAt, coverageGap, coverageGapRow, coverageChip; readCoverageGaps does the I/O.
import { type BucketKey, type CoverageCell, type CoverageLadder, type CoverageStatus, type ProcCommodityId } from '../../../shared/procurement.js'
import type { EvidenceChip } from '../../../shared/procurement/strategy.js'
import type { CoverageGapRow } from '../../../shared/procurement-views.js'
import type { Provenance } from '../../../shared/api.js'
import { coverageFor } from '../coverage.js'
import { assertAsOf, fmtNum, monthLabel, stanceFor } from './skillGate.js'

/** The months a strategy run recommends for: the ladder's first 12 cells M0..M11 (decision 9). */
export const STRATEGY_MONTHS = 12
/** Tolerance of the share comparisons (header). */
const EPS = 1e-9
/** A share within EPS of 0 is 0. */
const snap = (x: number): number => (Math.abs(x) <= EPS ? 0 : x)

/** One delivery month's gap in the units of decision 6 (shares of P50) and in tonnes. */
export interface CoverageGap {
  month: string
  /** Months from the as-of month (the ladder's monthsAhead): the instrument LEAD of decision 6. */
  lead: number
  bucket: BucketKey | null
  status: CoverageStatus
  r10: number
  r50: number
  /** Price-protected tonnes counted: the ladder's plus `awaitingT` and `unfixedT`. */
  protectedT: number
  /** Tonnes of subjects awaiting approval counted as covered on top of the ladder (decision 20's netting; 0 by default). */
  awaitingT: number
  /** Tonnes of approved basis (or to-be-fixed) contracts whose futures are not fixed, counted as covered on top of the ladder (5b B5; 0 by default). */
  unfixedT: number
  /** Shares of P50 (0–1); null without a requirement or a band. */
  current: number | null
  /** The reachable target: min(band target, effective max). */
  target: number | null
  bandTarget: number | null
  /** The effective corridor. */
  min: number | null
  max: number | null
  p10Cap: number | null
  /** target − current (negative above the target); exactly 0 within 1e-9 (header). */
  gapToTarget: number | null
  /** max − current (negative above the max); exactly 0 within 1e-9. */
  gapToMax: number | null
  /** current < min − 1e-9. */
  belowMin: boolean | null
  /** current > max + 1e-9. */
  aboveMax: boolean | null
  /** Tonnes from the snapped shares: gapToTarget × P50, gapToMax × P50, (min − current) × P50 when below min else 0. */
  gapToTargetT: number | null
  gapToMaxT: number | null
  minTopUpT: number | null
  /** The Recommendation's `coverage` field in percents (the reference fixture's convention); null without a band or a requirement. */
  pct: { current: number; target: number; min: number; max: number; p10Cap: number } | null
  /** The month's requirement is modeled. */
  modeled: boolean
}

/**
 * The gap of a cell for a given count of price-protected tonnes (header): `protectedT` is everything
 * counted (the ladder's plus `awaitingT` plus `unfixedT`, added by the caller); those two are kept for the
 * chip. PURE.
 */
export function coverageGapAt(cell: CoverageCell, protectedT: number, awaitingT = 0, unfixedT = 0): CoverageGap {
  const out: CoverageGap = {
    month: cell.month,
    lead: cell.monthsAhead,
    bucket: cell.bucket,
    status: cell.status,
    r10: cell.r10,
    r50: cell.r50,
    protectedT,
    awaitingT,
    unfixedT,
    current: null,
    target: null,
    bandTarget: null,
    min: null,
    max: null,
    p10Cap: null,
    gapToTarget: null,
    gapToMax: null,
    belowMin: null,
    aboveMax: null,
    gapToTargetT: null,
    gapToMaxT: null,
    minTopUpT: null,
    pct: null,
    modeled: cell.sourceUsed === 'modeled',
  }
  if (!(cell.r50 > 0) || cell.band == null || cell.effectiveMaxPct == null || cell.effectiveMinPct == null || cell.p10CapPct == null) return out
  const current = protectedT / cell.r50
  const max = cell.effectiveMaxPct / 100
  const min = cell.effectiveMinPct / 100
  const bandTarget = cell.band.targetPct / 100
  const target = Math.min(bandTarget, max)
  // Shares snapped within EPS of 0, booleans with the same tolerance (header); the tonnes from the snapped shares.
  const gapToTarget = snap(target - current)
  const gapToMax = snap(max - current)
  const belowMin = current < min - EPS
  const aboveMax = current > max + EPS
  const minTopUp = belowMin ? min - current : 0
  return {
    ...out,
    current,
    target,
    bandTarget,
    min,
    max,
    p10Cap: cell.p10CapPct / 100,
    gapToTarget,
    gapToMax,
    belowMin,
    aboveMax,
    gapToTargetT: gapToTarget * cell.r50,
    gapToMaxT: gapToMax * cell.r50,
    minTopUpT: minTopUp * cell.r50,
    // The band's own target and min beside the effective max: the coverage chip quotes them and says when the cap holds
    // them; a reader that shows one corridor shows the reachable one (reachableCoverage in shared/procurement/strategy).
    pct: { current: current * 100, target: cell.band.targetPct, min: cell.band.minPct, max: cell.effectiveMaxPct, p10Cap: cell.p10CapPct },
  }
}

/** The gap of a cell with `awaitingT` and `unfixedT` tonnes counted as covered on top of the ladder's (decision 20 and 5b B5 are the caller's). PURE. */
export function coverageGap(cell: CoverageCell, opts: { awaitingT?: number; unfixedT?: number } = {}): CoverageGap {
  const awaiting = opts.awaitingT ?? 0
  const unfixed = opts.unfixedT ?? 0
  if (!Number.isFinite(awaiting) || awaiting < 0) throw new Error(`coverageGap: awaitingT must be a finite number ≥ 0, got ${awaiting}`)
  if (!Number.isFinite(unfixed) || unfixed < 0) throw new Error(`coverageGap: unfixedT must be a finite number ≥ 0, got ${unfixed}`)
  return coverageGapAt(cell, cell.priceProtectedT + awaiting + unfixed, awaiting, unfixed)
}

/** The frozen gap-table row of a cell (the ladder as the book has it; tonnes to the reachable and to the raw band target). PURE. */
export function coverageGapRow(cell: CoverageCell): CoverageGapRow {
  return {
    month: cell.month,
    bucket: cell.bucket,
    r50: cell.r50,
    r10: cell.r10,
    priceProtectedPct: cell.pct.priceProtected,
    targetPct: cell.band?.targetPct ?? null,
    minPct: cell.band?.minPct ?? null,
    maxPct: cell.band?.maxPct ?? null,
    effectiveMinPct: cell.effectiveMinPct,
    effectiveMaxPct: cell.effectiveMaxPct,
    p10CapPct: cell.p10CapPct,
    gapToTargetT: cell.band && cell.effectiveMaxPct != null ? (Math.min(cell.band.targetPct, cell.effectiveMaxPct) / 100) * cell.r50 - cell.priceProtectedT : null,
    gapToBandTargetT: cell.band ? (cell.band.targetPct / 100) * cell.r50 - cell.priceProtectedT : null,
    status: cell.status,
  }
}

/** A percent of P50 as the chip prints it: whole numbers bare ('85'), others to one decimal ('93.8'). */
const pctWord = (x: number): string => (Math.abs(x - Math.round(x)) < 0.05 ? fmtNum(x, 0) : fmtNum(x, 1))

/** The coverage chip of a month and its lean (header): the figures of the `coverage` field (`pct`), the P10 cap's hold on the target said. PURE. */
export function coverageChip(gap: CoverageGap, opts: { asOf: string; policyVersion: number }): { chip: EvidenceChip; lean: number | null } {
  const label = `${monthLabel(gap.month)} price-protected`
  const source = `coverage ladder v${opts.policyVersion}${gap.modeled ? ' (modeled requirement)' : ''}`
  if (gap.current == null || gap.target == null || gap.min == null || gap.max == null || gap.bandTarget == null || gap.pct == null) {
    const why = !(gap.r50 > 0) ? `no requirement for ${monthLabel(gap.month)}` : `no policy band (${gap.status.replace(/_/g, ' ')})`
    return { chip: { kind: 'coverage', label, value: `Not judged: ${why}`, asOf: opts.asOf, stance: 'absent', modeled: gap.modeled, source }, lean: null }
  }
  const lean = gap.gapToTarget! > 0 ? 1 : gap.aboveMax ? -1 : 0
  const p = gap.pct
  // The reachable target sits below the band's only when the effective max (the P10 cap, unless the band's own max is lower) holds it there.
  const held = gap.target < gap.bandTarget - EPS
  const minHeld = gap.min < p.min / 100 - EPS
  const by = p.p10Cap <= p.max + EPS * 100 ? 'the P10 cap' : "the band's max"
  const capped = held ? `: ${minHeld ? 'target and min' : 'target'} capped at ${pctWord(p.max)} % by ${by}` : ''
  // The tonnes counted beyond the ladder, each its own clause, separated as the first one is from the cap clause.
  const sep = held ? '; ' : ', '
  const awaiting = gap.awaitingT > 0 ? `${sep}${fmtNum(gap.awaitingT, 0)} t awaiting approval counted` : ''
  const unfixed = gap.unfixedT > 0 ? `${sep}${fmtNum(gap.unfixedT, 0)} t on basis unfixed counted` : ''
  const value = `${fmtNum(gap.current * 100, 1)} % of P50 ${fmtNum(gap.r50, 0)} t (target ${pctWord(p.target)} %, min ${pctWord(p.min)} %, max ${pctWord(p.max)} %${capped}${awaiting}${unfixed})`
  return { chip: { kind: 'coverage', label, value, asOf: opts.asOf, stance: stanceFor(lean), modeled: gap.modeled, source }, lean }
}

/** The coverage read of a line: its ladder (coverageFor), the first `months` cells, their rows and gaps. */
export interface CoverageRead {
  ladder: CoverageLadder
  policyVersion: number
  cells: CoverageCell[]
  rows: CoverageGapRow[]
  gaps: CoverageGap[]
  provenance: Provenance
}

/** The coverage gap of a line's first `months` ladder cells (default STRATEGY_MONTHS) at an as-of. Reads only (coverageFor). */
export function readCoverageGaps(line: ProcCommodityId, asOf: string, opts: { months?: number } = {}): CoverageRead {
  assertAsOf(asOf, 'readCoverageGaps: asOf')
  const res = coverageFor({ commodity: line, asOf })
  const ladder = res.ladders.find((l) => l.commodity === line)
  if (!ladder) throw new Error(`readCoverageGaps: coverageFor returned no ladder for ${line}`)
  const cells = ladder.cells.slice(0, opts.months ?? STRATEGY_MONTHS)
  return { ladder, policyVersion: res.policyVersion, cells, rows: cells.map(coverageGapRow), gaps: cells.map((c) => coverageGap(c)), provenance: res.provenance }
}
