// Derived series of the procurement catalog (Stage 7): the Gulf basis of corn and wheat,
// BASIS_GULF_CORN = PMAIZMTUSDM − monthly average of the CBOT corn front settle in USD/t and
// BASIS_GULF_WHEAT = PWHEAMTUSDM − the same for the SRW wheat front (the IMF quotes HRW Gulf FOB,
// so the wheat basis is a modeled proxy, labelled so in the catalog), written to macro_series under
// source 'derived' for the months where BOTH legs exist. No network. Decisions a reader must know:
// - The catalog entry names its legs (fetch.of = [imfId, '<root>.c.0']); the front leg is read the
//   way server/procurement/prices.ts frontPrice does — the Yahoo continuous symbol of the hedge
//   root (HEDGE_ROOT_SPECS[root].yahoo, 'ZC=F', source 'yahoo') in prices_daily, else the Databento
//   continuous front ('ZC.c.0', source 'databento'); NEVER the dated snapshots (a single tick is
//   not a month of settles). Closes ≤ 0 are dropped, as views.ts's basis monitor drops them.
// - Quotes convert with usdPerTonne(asset, close) (¢/bu × tonneFactor): the one tonne conversion.
// - Months are inner-joined on YYYY-MM; a month lacking either leg yields no point (nothing is
//   interpolated), and an empty leg yields an empty series with the state named in the summary —
//   a dependency state, not an error (run npm run data:yahoo / the fred source).
// - Full recompute on every run (cheap; `since` / `force` do not apply). views.ts computes the
//   same basis live for its monitor; these stored ids feed the drivers and the forecast layer.
import type { JobContext } from '../../jobs/registry.js'
import { readDailyBars } from '../../db/repo.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { HEDGE_ROOT_SPECS, isHedgeRoot, type HedgeRoot } from '../../../shared/procurement.js'
import { PROC_SERIES, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import { usdPerTonne, type AssetId } from '../../../shared/universe.js'
import type { RefreshOpts } from './fredSeries.js'
import { readSeries, upsertSeries } from './repo.js'

type DerivedSpec = ProcSeriesSpec & { fetch: { kind: 'derived'; of: string[] } }

/** The catalog entries this adapter serves, in catalog order. PURE. */
export function derivedProcSpecs(): DerivedSpec[] {
  return PROC_SERIES.filter((s): s is DerivedSpec => s.fetch.kind === 'derived')
}

/** Means of dated values by calendar month, keyed 'YYYY-MM-01', ascending; non-finite values are ignored. PURE. */
export function monthlyAverage(points: { date: string; value: number }[]): SeriesPoint[] {
  const sums = new Map<string, { s: number; n: number }>()
  for (const p of points) {
    if (!Number.isFinite(p.value)) continue
    const m = p.date.slice(0, 7)
    const cur = sums.get(m) ?? { s: 0, n: 0 }
    sums.set(m, { s: cur.s + p.value, n: cur.n + 1 })
  }
  return [...sums.entries()]
    .map(([m, { s, n }]) => ({ date: `${m}-01`, value: s / n }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

export interface BasisLegs {
  id: string
  imfId: string
  root: HedgeRoot
  asset: AssetId
}

/** The two legs of a derived basis entry; throws for a catalog entry that names no commodity hedge root. PURE. */
export function basisLegs(spec: DerivedSpec): BasisLegs {
  const [imfId, front] = spec.fetch.of
  const root = front?.split('.')[0]
  if (!imfId || !isHedgeRoot(root) || HEDGE_ROOT_SPECS[root].kind !== 'commodity' || HEDGE_ROOT_SPECS[root].asset === null) {
    throw new Error(`derived ${spec.id}: fetch.of must name an IMF series and a commodity front '<root>.c.0' (got ${JSON.stringify(spec.fetch.of)})`)
  }
  return { id: spec.id, imfId, root, asset: HEDGE_ROOT_SPECS[root].asset }
}

export interface FrontBars {
  symbol: string
  source: 'yahoo' | 'databento'
  points: { date: string; value: number }[]
}

/** The stored daily closes of a root's continuous front: Yahoo 'ZC=F', else Databento 'ZC.c.0'; null when neither holds a positive close. */
export function frontBars(root: HedgeRoot): FrontBars | null {
  const yahoo = HEDGE_ROOT_SPECS[root].yahoo
  const candidates: { symbol: string; source: 'yahoo' | 'databento' }[] = [...(yahoo ? [{ symbol: yahoo, source: 'yahoo' as const }] : []), { symbol: `${root}.c.0`, source: 'databento' as const }]
  for (const c of candidates) {
    const points = readDailyBars(c.symbol, { source: c.source })
      .filter((b) => b.close > 0)
      .map((b) => ({ date: b.date, value: b.close }))
    if (points.length) return { ...c, points }
  }
  return null
}

const round6 = (x: number): number => Number(x.toFixed(6))

/**
 * The basis points of one entry: IMF monthly value minus the month's average front in USD/t, for
 * the months both legs cover; the second element says why a leg left it empty. PURE given its inputs.
 */
export function basisPoints(imf: { date: string; value: number }[], front: { date: string; value: number }[], asset: AssetId): SeriesPoint[] {
  const avg = new Map(monthlyAverage(front).map((p) => [p.date.slice(0, 7), p.value]))
  const out: SeriesPoint[] = []
  for (const p of imf) {
    const a = avg.get(p.date.slice(0, 7))
    if (a === undefined) continue
    const usdT = usdPerTonne(asset, a)
    if (usdT === null) throw new Error(`derived: ${asset} has no tonne conversion in the universe`)
    out.push({ date: `${p.date.slice(0, 7)}-01`, value: round6(p.value - usdT) })
  }
  return out
}

/**
 * Recompute every derived-kind catalog series (source 'derived') from the stored legs. Returns
 * one line with the months written per series, or the leg that leaves a series empty.
 */
export async function refreshDerived(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  void opts
  const specs = derivedProcSpecs()
  const results: string[] = []
  let points = 0
  for (const [i, s] of specs.entries()) {
    ctx.progress(i / specs.length, `derived ${s.id}`)
    const legs = basisLegs(s)
    const imf = readSeries(legs.imfId).map((p) => ({ date: p.date, value: p.value }))
    const front = frontBars(legs.root)
    const missing: string[] = []
    if (imf.length === 0) missing.push(`no ${legs.imfId} points stored (fred source)`)
    if (!front) missing.push(`no ${HEDGE_ROOT_SPECS[legs.root].yahoo ?? legs.root} or ${legs.root}.c.0 daily bars stored — run npm run data:yahoo`)
    if (missing.length || !front) {
      results.push(`${s.id} 0 months (${missing.join('; ')})`)
      continue
    }
    const pts = basisPoints(imf, front.points, legs.asset)
    const n = upsertSeries(s.id, pts, 'derived')
    points += n
    results.push(n > 0 ? `${s.id} ${n} months ${pts[0].date}→${pts[pts.length - 1].date} (${legs.imfId} − ${front.symbol} ${front.source})` : `${s.id} 0 months (no month holds both ${legs.imfId} and ${front.symbol})`)
  }
  ctx.progress(1)
  return [`derived: ${specs.length} series · ${points} points`, ...results].join(' · ')
}
