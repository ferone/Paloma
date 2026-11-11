// Strategy engine (Stage 9, S9-2, decision 7 of data/scratch/stage9/facts.md): CARRY — does the futures
// curve pay a buyer to store? Decisions a reader must know:
// - The pair: the contract covering the as-of month (tradingCoverMonth, the value signal's rule) and the
//   next active month after it, on the latest session on or before the as-of on which BOTH closed
//   (contract_bars; a spread needs one session). spread = far − near in USD/t (the universe tonne factor).
// - Physical carry = the policy's carry per month — P × waccPct ÷ 12 + storagePhpPerTMonth ÷ USD/PHP +
//   P × shrinkPctPerMonth + P × insurancePctPerMonth, P the near price in USD/t — times the months
//   between the two contracts. The storage leg is in pesos: without a USD/PHP rate the component is
//   gated (never a storage of 0). The parameters are policy settings: the read is modeled.
// - Verdict (carryVerdict): neutral when the curve is trending or flat, or when |spread − physical| ≤ 10 %
//   of physical (inclusive, 1e-9 relative tolerance); else buy_deferred_paper (the spread is below
//   physical carry: storing costs more than the market pays — fix deferred paper / basis, do not build
//   stock) or build_stock (the spread pays more than storage). c = +1 build_stock, −1
//   buy_deferred_paper, 0 neutral; the instrument hint: physical_fixed for build_stock,
//   cfr_basis_fix_futures for buy_deferred_paper, none for neutral.
// - Flat and trending come from the quant engine's read of the root (`<root>.out` instrument detail's
//   carry: regime 'flat' = |c1 − c0| ≤ 0.001 × c0; trending = |slope momentum z| ≥ 2), an ARGUMENT of
//   the PURE core used only when its as-of is on or before the strategy as-of (a later read would be
//   look-ahead). Without one, flat is judged on the pair itself with the quant engine's epsilon
//   (CARRY_FLAT_EPS) and the trend is not judged — both said in the notes.
// - A proxy line (lineReference: feed wheat on CBOT ZW, sugar on ICE No. 11) reads its proxy's curve: the
//   chip's source always names the proxy and a scored chip's value ends with it, as positioning and value
//   do. The instrument hint is the verdict's alone: the policy layer checks it against the band's allowed
//   instruments (sugar's ladder is physical only).
// PURE: physicalCarryPerMonth, carryVerdict, carrySignal; readCarrySignal does the I/O.
import { PROC_COMMODITIES, addMonths, monthOf, monthsAhead, type CarryParams, type HedgeRoot, type ProcCommodityId, type ProcPolicy } from '../../../shared/procurement.js'
import type { CarryRead, CarryVerdict, StrategyInstrument } from '../../../shared/procurement/strategy.js'
import { usdPerTonne } from '../../../shared/universe.js'
import { readInstrumentDetail } from '../../quant/store.js'
import { barsBySymbol, readRootContractBars, tradingCoverMonth, type TargetBar } from '../forecast/targets.js'
import { fxRate } from '../fx.js'
import { contractSymbol, coveringMonth } from '../prices.js'
import { currentPolicy } from '../repo.js'
import { assertAsOf, fmtNum, fmtSigned, lineReference, stanceFor, type SignalComponent } from './skillGate.js'

/** |spread − physical carry| within this share of physical carry reads neutral (decision 7). */
export const CARRY_NEUTRAL_BAND = 0.1
/** The quant engine's flat epsilon (server/quant/engine/profiles.ts carry.flatEps): |c1 − c0| ≤ eps × c0 is flat. */
export const CARRY_FLAT_EPS = 0.001
const REL_EPS = 1e-9

/** One leg of the carry pair. */
export interface CarryLeg {
  symbol: string
  /** Contract month 'YYYY-MM'. */
  month: string
  priceUsdT: number
}

/** The quant engine's read of the root's curve (instrument detail `<root>.out`.carry). */
export interface CarryQuantRead {
  regime: 'contango' | 'backwardation' | 'flat'
  trending: boolean
  slopeMomZ: number | null
  /** The quant run's as-of. */
  asOf: string
}

/** Physical carry of one month in USD/t (header); null without a positive USD/PHP rate. PURE. */
export function physicalCarryPerMonth(priceUsdT: number, usdPhp: number | null, p: CarryParams): number | null {
  if (usdPhp == null || !Number.isFinite(usdPhp) || !(usdPhp > 0)) return null
  return (priceUsdT * p.waccPct) / 12 + p.storagePhpPerTMonth / usdPhp + priceUsdT * p.shrinkPctPerMonth + priceUsdT * p.insurancePctPerMonth
}

/** The verdict of a spread against physical carry (header): trending or flat → neutral; inside the band → neutral; else below → buy_deferred_paper, above → build_stock. PURE. */
export function carryVerdict(spreadUsdT: number, physicalCarryUsdT: number, o: { flat: boolean; trending: boolean; band?: number }): CarryVerdict {
  if (o.trending || o.flat) return 'neutral'
  const band = (o.band ?? CARRY_NEUTRAL_BAND) * Math.abs(physicalCarryUsdT)
  if (Math.abs(spreadUsdT - physicalCarryUsdT) <= band + REL_EPS * Math.max(1, Math.abs(physicalCarryUsdT))) return 'neutral'
  return spreadUsdT < physicalCarryUsdT ? 'buy_deferred_paper' : 'build_stock'
}

const SCORE: Record<CarryVerdict, number> = { build_stock: 1, buy_deferred_paper: -1, neutral: 0 }
const HINT: Record<CarryVerdict, StrategyInstrument | null> = { build_stock: 'physical_fixed', buy_deferred_paper: 'cfr_basis_fix_futures', neutral: null }
const VERDICT_WORDS: Record<CarryVerdict, string> = {
  build_stock: 'the curve pays more than storage: buy physical and build stock',
  buy_deferred_paper: 'storing costs more than the curve pays: fix deferred paper or basis, do not build stock',
  neutral: 'carry neutral',
}

export interface CarrySignalInput {
  asOf: string
  root: HedgeRoot | null
  near: CarryLeg | null
  far: CarryLeg | null
  /** The common session of the two legs (on or before the as-of). */
  date: string | null
  usdPhp: number | null
  /** Where the USD/PHP rate came from. */
  fxSource: string | null
  params: CarryParams
  /** The quant read, already checked to be dated on or before the as-of; null when none. */
  quantRead: CarryQuantRead | null
  /** Why the pair is missing (when near/far/date are null). */
  unavailable?: string | null
  /** A proxy read (feed wheat on ZW, sugar on ICE No. 11): the chip says so (header). */
  proxyNote?: string | null
}

export interface CarrySignal extends SignalComponent {
  key: 'carry'
  /** The frozen read (StrategyView.carry); null when gated. */
  read: CarryRead | null
  verdict: CarryVerdict | null
  near: CarryLeg | null
  far: CarryLeg | null
  /** Months between the two contracts. */
  months: number | null
  spreadUsdT: number | null
  physicalPerMonthUsdT: number | null
  physicalCarryUsdT: number | null
  flat: boolean | null
  trending: boolean | null
  /** The instrument the verdict pushes (decision 7); null when neutral or gated. */
  instrumentHint: StrategyInstrument | null
  notes: string[]
}

/** The carry component at an as-of (header). PURE: the caller passes the pair, the rate and the quant read filtered to its as-of. */
export function carrySignal(input: CarrySignalInput): CarrySignal {
  const asOf = assertAsOf(input.asOf, 'carrySignal: asOf')
  const label = input.near && input.far ? `${input.near.symbol} → ${input.far.symbol} spread vs physical carry` : 'Carry (curve vs physical carry)'
  const proxySource = input.proxyNote ? ` · ${input.proxyNote}` : ''
  const proxyValue = input.proxyNote ? ` — ${input.proxyNote}` : ''
  const base: CarrySignal = {
    key: 'carry',
    score: null,
    gated: true,
    gateReason: null,
    chip: { kind: 'carry', label, value: '', asOf: input.date, stance: 'absent', modeled: true, source: `${`contract_bars ${input.root ?? ''}`.trim()} settles · policy.carry (wacc, storage, shrink, insurance)${proxySource}` },
    read: null,
    verdict: null,
    near: input.near,
    far: input.far,
    months: null,
    spreadUsdT: null,
    physicalPerMonthUsdT: null,
    physicalCarryUsdT: null,
    flat: null,
    trending: null,
    instrumentHint: null,
    notes: [],
  }
  const gated = (reason: string, over: Partial<CarrySignal> = {}): CarrySignal => ({ ...base, ...over, gated: true, score: null, gateReason: reason, chip: { ...base.chip, value: `Not judged: ${reason}`, stance: 'absent' } })
  if (input.near == null || input.far == null || input.date == null) return gated(input.unavailable ?? 'no carry pair')
  if (input.date > asOf) throw new Error(`carrySignal: the pair is dated ${input.date}, after the as-of ${asOf} (look-ahead)`)
  if (input.quantRead != null && input.quantRead.asOf > asOf) throw new Error(`carrySignal: the quant read is dated ${input.quantRead.asOf}, after the as-of ${asOf} (look-ahead)`)
  const near = input.near
  const far = input.far
  const months = monthsAhead(near.month, far.month)
  if (!(months > 0)) return gated(`${far.symbol} is not after ${near.symbol}`)
  if (!(near.priceUsdT > 0) || !(far.priceUsdT > 0)) return gated(`${near.symbol} / ${far.symbol} settles are not prices`)
  const perMonth = physicalCarryPerMonth(near.priceUsdT, input.usdPhp, input.params)
  if (perMonth == null) return gated(`no USD/PHP rate on or before ${asOf}: the storage leg (₱${fmtNum(input.params.storagePhpPerTMonth, 0)}/t/month) cannot be converted`, { months })
  const spread = far.priceUsdT - near.priceUsdT
  const physical = perMonth * months
  const notes: string[] = []
  let flat: boolean
  let trending: boolean
  if (input.quantRead != null) {
    flat = input.quantRead.regime === 'flat'
    trending = input.quantRead.trending
  } else {
    flat = Math.abs(spread) <= CARRY_FLAT_EPS * Math.abs(near.priceUsdT)
    trending = false
    notes.push(`no quant curve read on or before ${asOf}: flat judged on the pair (|spread| ≤ ${CARRY_FLAT_EPS} × the near price), the trend not judged`)
  }
  const verdict = carryVerdict(spread, physical, { flat, trending })
  const score = SCORE[verdict]
  const why = trending
    ? `the curve is trending (slope momentum z ${input.quantRead?.slopeMomZ == null ? '—' : fmtNum(input.quantRead.slopeMomZ, 1)}): carry is not traded against`
    : flat
      ? 'the curve is flat'
      : verdict === 'neutral'
        ? `within ${fmtNum(CARRY_NEUTRAL_BAND * 100, 0)} % of physical carry`
        : VERDICT_WORDS[verdict]
  const read: CarryRead = { spreadUsdT: spread, physicalCarryUsdT: physical, verdict, trending, asOf: input.date, modeled: true }
  return {
    ...base,
    score,
    gated: false,
    gateReason: null,
    read,
    verdict,
    months,
    spreadUsdT: spread,
    physicalPerMonthUsdT: perMonth,
    physicalCarryUsdT: physical,
    flat,
    trending,
    instrumentHint: HINT[verdict],
    notes,
    chip: {
      ...base.chip,
      value: `${fmtSigned(spread)} USD/t over ${months} month${months === 1 ? '' : 's'} vs physical carry ${fmtNum(physical)} USD/t (${fmtNum(perMonth)} a month at USD/PHP ${fmtNum(input.usdPhp!, 3)}): ${verdict.replace(/_/g, ' ')} — ${why}${proxyValue}`,
      stance: stanceFor(score),
      source: `contract_bars ${near.symbol}/${far.symbol} ${input.date} · policy.carry (wacc ${fmtNum(input.params.waccPct * 100, 1)} %/yr, storage ₱${fmtNum(input.params.storagePhpPerTMonth, 0)}/t/month, shrink ${fmtNum(input.params.shrinkPctPerMonth * 100, 2)} %, insurance ${fmtNum(input.params.insurancePctPerMonth * 100, 2)} % a month) · ${input.fxSource ?? 'USD/PHP'}${input.quantRead ? ` · quant curve read ${input.quantRead.asOf}` : ''}${proxySource}`,
    },
  }
}

/** The latest date on or before `asOf` on which both symbols closed, with the two closes; null when none. PURE. */
export function commonSession(bars: readonly TargetBar[], nearSymbol: string, farSymbol: string, asOf: string): { date: string; near: number; far: number } | null {
  const by = barsBySymbol(bars.filter((b) => b.date <= asOf && Number.isFinite(b.close) && b.close > 0))
  const far = new Map((by.get(farSymbol) ?? []).map((b) => [b.date, b.close]))
  const near = by.get(nearSymbol) ?? []
  for (let i = near.length - 1; i >= 0; i--) {
    const f = far.get(near[i].date)
    if (f !== undefined) return { date: near[i].date, near: near[i].close, far: f }
  }
  return null
}

/** The carry pair of a root at an as-of: the contract covering the as-of month and the next active month after it. PURE. */
export function carryPair(root: HedgeRoot, asOf: string): { near: string; far: string } {
  const near = tradingCoverMonth(root, monthOf(asOf))
  return { near, far: coveringMonth(root, addMonths(near, 1)) }
}

/**
 * The carry component of a line at an as-of (header): the pair's closes on their latest common session,
 * the USD/PHP spot, the versioned policy's carry and the quant read of `<root>.out` dated on or before
 * the as-of. Malt (no listed future), molasses and ethanol (no free price series) are gated. Reads only.
 */
export function readCarrySignal(line: ProcCommodityId, asOf: string, opts: { policy?: ProcPolicy; bars?: readonly TargetBar[] } = {}): CarrySignal {
  assertAsOf(asOf, 'readCarrySignal: asOf')
  const params = (opts.policy ?? currentPolicy().policy).carry
  const spec = PROC_COMMODITIES[line]
  const ref = lineReference(line)
  const empty = { asOf, near: null, far: null, date: null, usdPhp: null, fxSource: null, params, quantRead: null }
  if (ref.kind === 'none') return carrySignal({ ...empty, root: null, unavailable: `${ref.note}: no curve` })
  if (ref.kind === 'cash') return carrySignal({ ...empty, root: null, unavailable: `${spec.short} has no listed future: no curve` })
  const root = ref.root
  const pair = carryPair(root, asOf)
  const nearSymbol = contractSymbol(root, pair.near)
  const farSymbol = contractSymbol(root, pair.far)
  const bars = opts.bars ?? readRootContractBars(root, asOf, { symbols: [nearSymbol, farSymbol] })
  const session = commonSession(bars, nearSymbol, farSymbol, asOf)
  const fx = fxRate(asOf)
  const detail = readInstrumentDetail(`${root}.out`)
  const stored = detail?.carry ?? null
  // Compared as dates (the quant run's as-of is a session date; a stamp of the as-of day itself is not look-ahead).
  const quantAsOf = typeof detail?.asOf === 'string' ? detail.asOf.slice(0, 10) : null
  const quantRead: CarryQuantRead | null = stored && quantAsOf != null && quantAsOf <= asOf ? { regime: stored.regime, trending: stored.trending, slopeMomZ: stored.slopeMomZ, asOf: quantAsOf } : null
  const signal = carrySignal({
    asOf,
    root,
    near: session ? { symbol: nearSymbol, month: pair.near, priceUsdT: usdPerTonne(spec.asset, session.near)! } : null,
    far: session ? { symbol: farSymbol, month: pair.far, priceUsdT: usdPerTonne(spec.asset, session.far)! } : null,
    date: session?.date ?? null,
    usdPhp: fx?.usdPhp ?? null,
    fxSource: fx ? `${fx.source} ${fx.asOf ?? ''}`.trim() : null,
    params,
    quantRead,
    unavailable: `no session on or before ${asOf} on which both ${nearSymbol} and ${farSymbol} closed (contract_bars)`,
    proxyNote: ref.kind === 'proxy' ? ref.note : null,
  })
  if (stored && quantAsOf != null && quantAsOf > asOf) signal.notes.push(`the quant curve read of ${root}.out is dated ${quantAsOf}, after the as-of: not used`)
  return signal
}
