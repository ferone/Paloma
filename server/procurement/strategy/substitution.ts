// Strategy engine (Stage 9, S9-2, decision 5 of data/scratch/stage9/facts.md): the feed-energy
// SUBSTITUTION monitor — feed wheat's landed price over corn's against the metabolisable-energy (ME)
// switch thresholds. Decisions a reader must know:
// - The feed least-cost LP is descoped to the master plan's rung 3: lpStatus 'not_run', shadowPrices
//   null. The break-even and the share are the existing pure rules: substitutionSignal (wheat preferred
//   for a species when ratio < meRatio − hurdle; break-even wheat = corn × (meRatio − hurdle)) and
//   poolShare (the logistic share of wheat), species-weighted with SPECIES_MIX (modeled).
// - Verdict: 'wheat' when wheat is preferred for EVERY species of the mix (ratio below the lowest
//   switch threshold); 'corn' when the ratio is at or above every species' ME ratio (corn costs less
//   per unit of energy for all of them); 'indifferent' otherwise (inside the hurdle, or the species
//   disagree). No ratio, no verdict.
// - Prices: the landed cost (COGS view, effectiveCostPhpT) of corn at its budget origin (US Gulf) and of
//   feed wheat at its own (Australia), resolved by resolveLandedInput + landedCost for the first
//   business unit that buys both pool lines (B-MEG), FX spot. A point is priced only when its chain is
//   complete (landedCost.ts `complete`, the rule of every reference and budget); else it is null with
//   the gaps in its `missing`.
// - What can be built honestly. HISTORY (the view's dates): the month-ends of the 12 months before the
//   as-of month, and the as-of itself, each priced for the PROMPT delivery month (the month after) with
//   the settles, the freight proxy and the spot FX of that date — but the landed parameters, the
//   policy's FOB basis and the routes' fixed estimates are stored as of today only, so every point
//   carries today's legs on that date's prices (modeled; the read's `notes` say so: the view has no
//   field for it). Months whose chain does not price are null. FORWARD (the recommendation grid, kept
//   apart: past and forward dates never share one array): the 12 delivery months from the as-of month,
//   priced at the as-of — what the substitution chip of a month's recommendation reads.
// - The chip: on a corn or feed-wheat recommendation only; lean +1 when the verdict favours the line,
//   −1 when it favours the other grain, 0 when indifferent; modeled.
// - No invented verdict. The frozen view's `current.verdict` has no null: substitutionViewOf writes
//   'indifferent' beside a null ratio and a null asOf, and a reader must render `current.ratio == null` as
//   "Not judged", never the verdict. readSubstitution says it in `notes` when the as-of point does not
//   price, and returns no view at all (`view: null`, StrategyView.substitution's own null) when not one
//   date of the history prices — the e2e database's state.
// PURE: substitutionVerdict, substitutionPoint, substitutionViewOf, substitutionChip; readSubstitution does
// the I/O.
import { BUSINESS_UNITS, addMonths, monthEnd, monthOf, monthRange, type BusinessUnitId, type PoolCoverage, type ProcCommodityId, type SubstitutionRule } from '../../../shared/procurement.js'
import { poolShare, substitutionSignal } from '../../../shared/procurement/coverage.js'
import { landedCost } from '../../../shared/procurement/landedCost.js'
import type { EvidenceChip } from '../../../shared/procurement/strategy.js'
import type { SubstitutionView } from '../../../shared/procurement-views.js'
import { SPECIES_MIX, coverageFor } from '../coverage.js'
import { BUDGET_ORIGINS, complete, resolveLandedInput } from '../landedCost.js'
import { currentPolicy } from '../repo.js'
import { assertAsOf, fmtNum, monthLabel, stanceFor } from './skillGate.js'

/** Month-ends of history before the as-of month (decision 5's monitor). */
export const SUBSTITUTION_HISTORY_MONTHS = 12
/** Delivery months of the forward read (the recommendation grid). */
export const SUBSTITUTION_FORWARD_MONTHS = 12

export type SubstitutionVerdict = 'corn' | 'wheat' | 'indifferent'
type Species = 'poultry' | 'swine'
const SPECIES: readonly Species[] = ['poultry', 'swine']

/** One priced date of the monitor. */
export interface SubstitutionPoint {
  /** The pricing date (a month-end or the as-of). */
  date: string
  /** The delivery month priced. */
  deliveryMonth: string
  cornPhpT: number | null
  wheatPhpT: number | null
  /** wheat ÷ corn; null unless both are priced. */
  ratio: number | null
  verdict: SubstitutionVerdict | null
  /** The species-weighted logistic share of feed wheat in the pool (poolShare). */
  wheatShare: number | null
  /** Feed-wheat landed price at which wheat becomes preferred, per species: corn × (meRatio − hurdle). */
  breakEvenWheatPhpT: Record<Species, number | null>
  /** Why a price is missing ('corn US: prices'), or a leg a priced chain was priced around ('corn US: handling (priced around)'). */
  missing: string[]
}

const weightsOf = (mix: { poultry: number; swine: number }): Record<Species, number> => {
  const p = Math.max(0, Number.isFinite(mix.poultry) ? mix.poultry : 0)
  const s = Math.max(0, Number.isFinite(mix.swine) ? mix.swine : 0)
  const total = p + s
  return total > 0 ? { poultry: p / total, swine: s / total } : { poultry: 0.5, swine: 0.5 }
}

/** The verdict of a ratio for a species mix (header). PURE. */
export function substitutionVerdict(ratio: number | null, rule: SubstitutionRule, mix: { poultry: number; swine: number }): SubstitutionVerdict | null {
  if (ratio == null || !Number.isFinite(ratio)) return null
  const w = weightsOf(mix)
  const active = SPECIES.filter((s) => w[s] > 0)
  if (active.every((s) => ratio < rule.meRatio[s] - rule.hurdlePct)) return 'wheat'
  if (active.every((s) => ratio >= rule.meRatio[s])) return 'corn'
  return 'indifferent'
}

/** One priced date (header): ratio, verdict, species-weighted wheat share and break-evens. PURE. */
export function substitutionPoint(input: { date: string; deliveryMonth: string; cornPhpT: number | null; wheatPhpT: number | null; rule: SubstitutionRule; mix: { poultry: number; swine: number }; missing?: string[] }): SubstitutionPoint {
  const { rule, mix } = input
  const corn = input.cornPhpT
  const wheat = input.wheatPhpT
  const sig = corn != null && wheat != null ? substitutionSignal(corn, wheat, 'poultry', rule) : null
  const ratio = sig?.ratio ?? null
  const w = weightsOf(mix)
  const shares = SPECIES.map((s) => ({ s, share: poolShare(ratio, rule, s) }))
  const wheatShare = shares.some((x) => x.share == null) ? null : shares.reduce((acc, x) => acc + w[x.s] * x.share!, 0)
  const breakEven = (s: Species): number | null => (corn != null && Number.isFinite(corn) && corn > 0 ? corn * (rule.meRatio[s] - rule.hurdlePct) : null)
  return {
    date: input.date,
    deliveryMonth: input.deliveryMonth,
    cornPhpT: corn,
    wheatPhpT: wheat,
    ratio,
    verdict: substitutionVerdict(ratio, rule, mix),
    wheatShare,
    breakEvenWheatPhpT: { poultry: breakEven('poultry'), swine: breakEven('swine') },
    missing: input.missing ?? [],
  }
}

/**
 * The frozen SubstitutionView from the history and the current point (LP not run, decision 5). The
 * frozen verdict has no null: without a current ratio it reads 'indifferent' with ratio and asOf null,
 * which a reader renders as "Not judged" (header). PURE.
 */
export function substitutionViewOf(input: { history: readonly SubstitutionPoint[]; current: SubstitutionPoint | null; rule: SubstitutionRule; pool: PoolCoverage | null }): SubstitutionView {
  const c = input.current
  return {
    dates: input.history.map((p) => p.date),
    ratio: input.history.map((p) => p.ratio),
    wheatLandedPhpT: input.history.map((p) => p.wheatPhpT),
    cornLandedPhpT: input.history.map((p) => p.cornPhpT),
    thresholds: { poultry: input.rule.meRatio.poultry, swine: input.rule.meRatio.swine, hurdlePct: input.rule.hurdlePct },
    current: { ratio: c?.ratio ?? null, verdict: c?.verdict ?? 'indifferent', asOf: c?.ratio != null ? c.date : null },
    pool: input.pool,
    shadowPrices: null,
    lpStatus: 'not_run',
  }
}

/** The substitution chip of a corn or feed-wheat recommendation and its lean (header); null for any other line. PURE. */
export function substitutionChip(line: ProcCommodityId, point: SubstitutionPoint | null, rule: SubstitutionRule): { chip: EvidenceChip; lean: number | null } | null {
  if (line !== rule.from && line !== rule.to) return null
  const label = `Feed wheat ÷ corn landed${point ? ` (${monthLabel(point.deliveryMonth)})` : ''}`
  const source = 'landed cost: corn US Gulf vs feed wheat Australia (B-MEG, FX spot) · policy.substitution · SPECIES_MIX (modeled)'
  if (point == null || point.ratio == null || point.verdict == null) {
    return { chip: { kind: 'substitution', label, value: `Not judged: ${point?.missing.length ? point.missing.join('; ') : 'no landed price pair'}`, asOf: point?.date ?? null, stance: 'absent', modeled: true, source }, lean: null }
  }
  const favours: ProcCommodityId | null = point.verdict === 'wheat' ? rule.to : point.verdict === 'corn' ? rule.from : null
  const lean = favours == null ? 0 : favours === line ? 1 : -1
  const words = point.verdict === 'wheat' ? 'feed wheat cheaper per unit of energy' : point.verdict === 'corn' ? 'corn cheaper per unit of energy' : 'indifferent (inside the hurdle)'
  const value = `${fmtNum(point.ratio, 3)}: ${words}; poultry switch below ${fmtNum(rule.meRatio.poultry - rule.hurdlePct, 3)}, swine below ${fmtNum(rule.meRatio.swine - rule.hurdlePct, 3)}; wheat share ${point.wheatShare == null ? '—' : `${fmtNum(point.wheatShare * 100, 0)} %`}`
  return { chip: { kind: 'substitution', label, value, asOf: point.date, stance: stanceFor(lean), modeled: true, source }, lean }
}

/** What readSubstitution returns: the frozen view, both series and why they are what they are. */
export interface SubstitutionRead {
  /** The frozen view; null when not one history date (the as-of included) prices (header). */
  view: SubstitutionView | null
  /** The view's points (month-ends, then the as-of): prompt delivery. */
  history: SubstitutionPoint[]
  /** The delivery months M0..M11 priced at the as-of (the recommendation grid). */
  forward: SubstitutionPoint[]
  /** Why the series are what they are (the view has no field for it). */
  notes: string[]
  modeled: true
}

/** The first business unit that buys both pool lines (B-MEG): the VAT position of the comparison. */
function poolBuyer(rule: SubstitutionRule): BusinessUnitId | undefined {
  return BUSINESS_UNITS.find((b) => b.buys.includes(rule.from) && b.buys.includes(rule.to))?.id
}

/** The landed COGS PHP/t of a line at its budget origin for a delivery month at a date; null with the gaps when the chain is incomplete. */
function landedAt(line: ProcCommodityId, month: string, asOf: string, entityId: BusinessUnitId | undefined): { phpT: number | null; missing: string[] } {
  const origin = BUDGET_ORIGINS[line]
  if (!origin) return { phpT: null, missing: [`${line}: no budget origin`] }
  try {
    const r = resolveLandedInput({ commodity: line, origin, month, asOf, entityId, fxKind: 'spot' })
    if (!r.input) return { phpT: null, missing: r.missing.map((m) => `${line} ${origin}: ${m}`) }
    const res = landedCost(r.input)
    if (!complete(res)) return { phpT: null, missing: [...new Set([...r.missing, ...res.missing])].map((m) => `${line} ${origin}: ${m}`) }
    return { phpT: res.effectiveCostPhpT, missing: [...new Set([...r.missing, ...res.missing])].map((m) => `${line} ${origin}: ${m} (priced around)`) }
  } catch (err) {
    return { phpT: null, missing: [`${line} ${origin}: ${err instanceof Error ? err.message : String(err)}`] }
  }
}

/**
 * The substitution monitor at an as-of (header): history (12 month-ends + the as-of, prompt delivery),
 * the forward grid, the frozen view (LP not run) and the notes. `pool` is the caller's coverageFor pool
 * when it has one (undefined: read here). Reads only.
 */
export function readSubstitution(asOf: string, opts: { pool?: PoolCoverage | null; historyMonths?: number; forwardMonths?: number } = {}): SubstitutionRead {
  assertAsOf(asOf, 'readSubstitution: asOf')
  const rule = currentPolicy().policy.substitution
  const mix = SPECIES_MIX
  const entity = poolBuyer(rule)
  const asOfMonth = monthOf(asOf)
  const point = (date: string, deliveryMonth: string): SubstitutionPoint => {
    const corn = landedAt(rule.from, deliveryMonth, date, entity)
    const wheat = landedAt(rule.to, deliveryMonth, date, entity)
    return substitutionPoint({ date, deliveryMonth, cornPhpT: corn.phpT, wheatPhpT: wheat.phpT, rule, mix, missing: [...corn.missing, ...wheat.missing] })
  }
  const nHist = opts.historyMonths ?? SUBSTITUTION_HISTORY_MONTHS
  const ends = monthRange(addMonths(asOfMonth, -nHist), nHist).map(monthEnd)
  const history = [...ends.map((d) => point(d, addMonths(monthOf(d), 1))), point(asOf, addMonths(asOfMonth, 1))]
  const forward = monthRange(asOfMonth, opts.forwardMonths ?? SUBSTITUTION_FORWARD_MONTHS).map((m) => point(asOf, m))
  const current = history[history.length - 1]
  const pool = opts.pool !== undefined ? opts.pool : coverageFor({ commodity: rule.from, asOf }).pool
  const unpriced = history.filter((p) => p.ratio == null)
  const anyPriced = unpriced.length < history.length
  const notes = [
    `history: each date prices the prompt delivery month with that date's settles, freight proxy and spot FX; the landed parameters, the policy's FOB basis and the routes' fixed freight estimates are stored as of today only, so every point carries today's legs (modeled)`,
    `corn at ${BUDGET_ORIGINS[rule.from]} vs feed wheat at ${BUDGET_ORIGINS[rule.to]} (budget origins), COGS view for ${entity ?? 'the first buying unit'}; species mix poultry ${fmtNum(mix.poultry * 100, 0)} % / swine ${fmtNum(mix.swine * 100, 0)} % (modeled)`,
    'feed least-cost LP not run (descoped to the break-even rule, decision 5)',
    ...(unpriced.length > 0 ? [`${unpriced.length} of ${history.length} history dates not priced: ${unpriced[0].date} — ${unpriced[0].missing.join('; ') || 'no landed price pair'}`] : []),
    // The frozen view's verdict has no null (header): say it, so no reader shows 'indifferent' as a judgement.
    ...(current.ratio == null ? [`current verdict not judged: no landed price pair on ${current.date} for ${current.deliveryMonth} (${current.missing.join('; ') || 'no landed price pair'})`] : []),
    ...(anyPriced ? [] : ['no substitution view: not one history date prices']),
  ]
  return { view: anyPriced ? substitutionViewOf({ history, current, rule, pool }) : null, history, forward, notes, modeled: true }
}
