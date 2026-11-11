// Covariates and regimes of the forecasting pipeline (Stage 8, facts §3): covariates.csv is LONG
// (name, ds, available_at, value) so vintage semantics stay exact — the Python as-of pivot takes,
// per name, the latest value with available_at ≤ the origin at 23:59:59Z. Every value carries the
// instant it became public, by source:
// - catalog series (shared/procurement/series.ts): the stored date stamp + publicationLagDays at
//   T00:00:00Z — availableAt() of the catalog, lags measured from the STORED stamp (SERIES_LAG_DAYS),
//   so a monthly value stamped on the 1st is never usable before its month has ended. enso_oni is
//   ENSO_ONI (70 days from the season's centre-month stamp).
// - macro-catalog series (server/macro/catalog.ts FRED_SERIES: DTWEXBGS → dxy_broad, DCOILWTICO →
//   wti, DEXBZUS → usdbrl for sugar only) have no catalog lag: MACRO_LAG_DAYS — 2 days for a daily
//   series, 50 for a monthly one — said in the manifest notes. Read with readMacro (DTWEXBGS is not
//   a PROC_REFERENCED_SERIES id, so readSeries would refuse it).
// - WASDE releases: available_at = pub_timestamp. wasde_stu_us / wasde_stu_world are the U.S. and
//   World stocks-to-use ratios of the line's commodity, ONE ROW PER VINTAGE: the vintage's new-crop
//   marketing year (its greatest effective date), ds = the release date. Every stored vintage is
//   read (readReleases without a cut): each row's own stamp is its gate.
// - COT: available_at = published_at (cot_positions, managed money, the market of the line's asset
//   in shared/universe.ts; cot_reports when cot_positions holds nothing for it). cot_mm_net_oi =
//   (long − short) / open interest, ds = the report (Tuesday) date. A bare-date published_at is read
//   as the END of that day; a row without a usable stamp is skipped and counted. The stamp is not an
//   observed release: the COT ingest writes the SCHEDULED one (server/macro/cot.ts publishedAtFor:
//   report date + 3 days at 20:30Z — at or after a normal Friday 15:30 ET release, but early for a
//   release CFTC delayed), so the stamps equal to it are counted into `modeled` (manifest.modeled).
// - price-derived values (curve_slope_c2c1, rv60) at T23:59:59Z of the session date they are
//   computed on. At the end of month M the NEARBY is the contract covering M+1 (prices.ts
//   coveringMonth — still trading at that month-end for CBOT and ICE alike) and the SECOND nearby
//   the next active month after it. curve_slope_c2c1 = (c2 − c1) / c1 on the latest session of M on
//   which both closed; rv60 = the sample standard deviation of the nearby's own last 60 daily log
//   returns × √252 (server/ml/features.ts rv60), computed inside ONE contract so a roll never
//   enters a return; the window must end inside M. A month without the bars is simply absent.
// A source with no rows is ABSENT — no row, a line in `absent` (the manifest notes), never an error.
// Rows are cut at the as-of: nothing with available_at after the as-of day's last second is written.
// regimes.csv: per origin the ENSO phase usable on that day (ensoState: the latest ONI season whose
// catalog availableAt is on or before it), the strong phases folded into their base, 'unknown' when
// no season is usable yet.
import { readCot, readMacro } from '../../db/shared-repo.js'
import { readSpeculator } from '../../macro/cot-repo.js'
import { publishedAtFor } from '../../macro/cot.js'
import { FRED_SERIES } from '../../macro/catalog.js'
import { releaseInstant, type ReleaseRow } from '../../../shared/procurement/releases.js'
import { availableAt, procSeries } from '../../../shared/procurement/series.js'
import { addMonths, isCalendarDate, monthOf, type HedgeRoot, type ProcCommodityId } from '../../../shared/procurement.js'
import { UNIVERSE, type AssetId } from '../../../shared/universe.js'
import { ensoState, type EnsoPhase } from '../data/enso.js'
import { readReleases, readSeries } from '../data/repo.js'
import { STOCKS_TO_USE, wasdeSeriesKey } from '../data/wasde.js'
import { contractSymbol, coveringMonth } from '../prices.js'
import { WASDE_COMMODITY_BY_ASSET, originCut } from './strip.js'
import { barsBySymbol, originOf, readRootContractBars, targetRootOf, todayUtc, type TargetBar } from './targets.js'

/** The covariate names of covariates.csv, in file order (facts §3). */
export const COVARIATE_NAMES = ['wasde_stu_us', 'wasde_stu_world', 'enso_oni', 'curve_slope_c2c1', 'rv60', 'cot_mm_net_oi', 'dxy_broad', 'wti', 'usdbrl'] as const
export type CovariateName = (typeof COVARIATE_NAMES)[number]

/** Macro-catalog series have no catalog lag: days after the date stamp (facts §3). */
export const MACRO_LAG_DAYS = { daily: 2, monthly: 50 } as const

/** Sessions of the realised-volatility window and the annualisation of server/ml/features.ts. */
export const RV_SESSIONS = 60
const ANNUALISE = Math.sqrt(252)

/** One row of covariates.csv. */
export interface CovariateRow {
  name: CovariateName
  /** The value's own date ('YYYY-MM-DD'). */
  ds: string
  /** The instant it became public ('YYYY-MM-DDTHH:MM:SSZ'). */
  availableAt: string
  value: number
}

/** A covariate the export wrote, with where it came from and how it is gated (manifest series and notes). */
export interface CovariateSource {
  name: CovariateName
  /** The stored source ('ENSO_ONI', 'WASDE:Corn:United States:StocksToUse', 'COT CORN managed money (cot_positions)', 'DTWEXBGS', 'contract_bars ZC'). */
  source: string
  /** Days from the value's stamp to its availability (0 when available_at is the stamp itself; for COT the largest gap between a report date and its stored published_at — a scheduled stamp, modeled: see CovariateSet.modeled). */
  publicationLagDays: number
  rows: number
  /** Newest ds written. */
  dataThrough: string
  /** How available_at is set, one sentence. */
  rule: string
}

export interface CovariateSet {
  rows: CovariateRow[]
  sources: CovariateSource[]
  /** Expected covariates with no row, each with the reason. */
  absent: { name: CovariateName; reason: string }[]
  /** Rows skipped (no usable stamp, non-finite value), one line per source. */
  notes: string[]
  /** Availability instants written that are a schedule rather than an observed release (the COT stamps), for manifest.modeled; [] when none. */
  modeled: { component: string; derivation: string }[]
}

const instantOfDate = (date: string): string => `${date}T00:00:00Z`
const endOfDay = (date: string): string => `${date}T23:59:59Z`
const byDsThenAt = (a: CovariateRow, b: CovariateRow): number => (a.ds < b.ds ? -1 : a.ds > b.ds ? 1 : a.availableAt < b.availableAt ? -1 : a.availableAt > b.availableAt ? 1 : 0)

/** A dated series as covariate rows: available_at = date + lagDays at T00:00:00Z (the catalog's availableAt). Non-finite values are skipped. PURE. */
export function seriesCovariate(name: CovariateName, points: readonly { date: string; value: number }[], lagDays: number): CovariateRow[] {
  return points
    .filter((p) => isCalendarDate(p.date) && Number.isFinite(p.value))
    .map((p) => ({ name, ds: p.date, availableAt: instantOfDate(availableAt({ publicationLagDays: lagDays }, p.date)), value: p.value }))
    .sort(byDsThenAt)
}

/** a is the later vintage: numerically when both are numbers (WASDE numbers), else as text. */
const vintageAfter = (a: string, b: string): boolean => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) > Number(b) : a > b)

/**
 * Stocks-to-use rows of every stored vintage (readReleases without a cut) as ONE row per vintage:
 * the row with the greatest effective date (the vintage's new-crop marketing year), ds = the release
 * date, available_at = pub_timestamp. PURE.
 */
export function wasdeStocksToUseCovariate(name: CovariateName, rows: readonly ReleaseRow[]): CovariateRow[] {
  const newest = new Map<string, ReleaseRow>()
  for (const r of rows) {
    if (!Number.isFinite(r.value)) continue
    const prev = newest.get(r.vintage)
    if (!prev || r.effectiveDate > prev.effectiveDate) newest.set(r.vintage, r)
  }
  // Two vintages stamped at the same instant would be two rows of one (name, ds, available_at): the
  // repository's tie-break (the greater vintage) keeps one.
  const byStamp = new Map<string, ReleaseRow>()
  for (const r of newest.values()) {
    const prev = byStamp.get(r.pubTimestamp)
    if (!prev || vintageAfter(r.vintage, prev.vintage)) byStamp.set(r.pubTimestamp, r)
  }
  return [...byStamp.values()].map((r) => ({ name, ds: r.pubTimestamp.slice(0, 10), availableAt: r.pubTimestamp, value: r.value })).sort(byDsThenAt)
}

/** A stored published_at as an availability instant: an instant normalised (a fraction rounds UP), a bare date read as the END of its day; null when unusable. PURE. */
export function cotAvailableAt(publishedAt: string | null): string | null {
  if (publishedAt == null) return null
  const s = publishedAt.trim()
  if (isCalendarDate(s)) return endOfDay(s)
  try {
    return releaseInstant(s, 'start')
  } catch {
    return null
  }
}

export interface CotInputRow {
  reportDate: string
  publishedAt: string | null
  openInterest: number | null
  long: number | null
  short: number | null
}

/**
 * cot_mm_net_oi rows: (long − short) / open interest at published_at; rows without a usable stamp
 * (none, unreadable, or before the report date itself), a position or a positive open interest are
 * skipped and counted. PURE.
 */
export function cotCovariate(rows: readonly CotInputRow[]): { rows: CovariateRow[]; skipped: number; maxLagDays: number } {
  const out: CovariateRow[] = []
  let skipped = 0
  let maxLagDays = 0
  for (const r of rows) {
    const at = cotAvailableAt(r.publishedAt)
    const { long, short, openInterest } = r
    if (at == null || !isCalendarDate(r.reportDate) || at < instantOfDate(r.reportDate) || long == null || short == null || openInterest == null || !(openInterest > 0)) {
      skipped++
      continue
    }
    const value = (long - short) / openInterest
    if (!Number.isFinite(value)) {
      skipped++
      continue
    }
    maxLagDays = Math.max(maxLagDays, Math.round((Date.parse(`${at.slice(0, 10)}T00:00:00Z`) - Date.parse(`${r.reportDate}T00:00:00Z`)) / 86_400_000))
    out.push({ name: 'cot_mm_net_oi', ds: r.reportDate, availableAt: at, value })
  }
  return { rows: out.sort(byDsThenAt), skipped, maxLagDays }
}

/** The nearby and second-nearby contract months ('YYYY-MM') at the end of `month`: the contract covering month + 1 and the next active month after it. PURE. */
export function nearbyPair(root: HedgeRoot, month: string): { nearby: string; second: string } {
  const nearby = coveringMonth(root, addMonths(month, 1))
  return { nearby, second: coveringMonth(root, addMonths(nearby, 1)) }
}

/** curve_slope_c2c1 at the end of each month (see the header): the latest session of the month on which both nearbys closed; a month without one is absent. PURE. */
export function curveSlopeCovariate(root: HedgeRoot, months: readonly string[], bars: readonly TargetBar[]): CovariateRow[] {
  const bySymbol = barsBySymbol(bars.filter((b) => Number.isFinite(b.close) && b.close > 0))
  const out: CovariateRow[] = []
  for (const month of months) {
    const { nearby, second } = nearbyPair(root, month)
    const c1 = bySymbol.get(contractSymbol(root, nearby)) ?? []
    const c2 = new Map((bySymbol.get(contractSymbol(root, second)) ?? []).map((b) => [b.date, b.close]))
    for (let i = c1.length - 1; i >= 0; i--) {
      const b = c1[i]
      if (monthOf(b.date) > month) continue
      if (monthOf(b.date) < month) break
      const far = c2.get(b.date)
      if (far === undefined) continue
      out.push({ name: 'curve_slope_c2c1', ds: b.date, availableAt: endOfDay(b.date), value: (far - b.close) / b.close })
      break
    }
  }
  return out.sort(byDsThenAt)
}

/** rv60 at the end of each month (see the header): the nearby's last RV_SESSIONS + 1 closes on or before the month's end, the last inside the month; else absent. PURE. */
export function realisedVolCovariate(root: HedgeRoot, months: readonly string[], bars: readonly TargetBar[], sessions: number = RV_SESSIONS): CovariateRow[] {
  const bySymbol = barsBySymbol(bars.filter((b) => Number.isFinite(b.close) && b.close > 0))
  const out: CovariateRow[] = []
  for (const month of months) {
    const list = bySymbol.get(contractSymbol(root, nearbyPair(root, month).nearby)) ?? []
    const end = originOf(month)
    let last = -1
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].date <= end) {
        last = i
        break
      }
    }
    if (last < sessions || monthOf(list[last].date) !== month) continue
    const window = list.slice(last - sessions, last + 1)
    const rets = window.slice(1).map((b, i) => Math.log(b.close / window[i].close))
    const mean = rets.reduce((s, x) => s + x, 0) / rets.length
    const sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1))
    if (Number.isFinite(sd)) out.push({ name: 'rv60', ds: list[last].date, availableAt: endOfDay(list[last].date), value: sd * ANNUALISE })
  }
  return out.sort(byDsThenAt)
}

/** Lag of a macro-catalog series from its catalog frequency (MACRO_LAG_DAYS); throws for an id outside FRED_SERIES or another frequency. */
export function macroLagDays(seriesId: string): number {
  const meta = FRED_SERIES.find((s) => s.id === seriesId)
  if (!meta) throw new Error(`macroLagDays: ${seriesId} is not in the macro catalog (server/macro/catalog.ts)`)
  if (meta.frequency === 'daily') return MACRO_LAG_DAYS.daily
  if (meta.frequency === 'monthly') return MACRO_LAG_DAYS.monthly
  throw new Error(`macroLagDays: no lag rule for a ${meta.frequency} macro series (${seriesId})`)
}

/** Macro covariates per asset: dxy_broad and wti for every line, usdbrl for sugar only. */
const MACRO_COVARIATES: readonly { name: CovariateName; seriesId: string; assets: readonly AssetId[] | null }[] = [
  { name: 'dxy_broad', seriesId: 'DTWEXBGS', assets: null },
  { name: 'wti', seriesId: 'DCOILWTICO', assets: null },
  { name: 'usdbrl', seriesId: 'DEXBZUS', assets: ['sugar'] },
]

export interface BuildCovariatesOptions {
  /** The cut 'YYYY-MM-DD' (default today, UTC): nothing public after its last second is written. */
  asOf?: string
  /** Months ('YYYY-MM') the price-derived values are computed for (the target series' months). */
  months: readonly string[]
  /** Bars already read (readRootContractBars) — the export reads them once. */
  bars?: readonly TargetBar[]
}

/** Every covariate of a line (see the header): rows sorted by name (COVARIATE_NAMES order), ds, available_at; absent sources listed, never thrown. */
export function buildCovariates(commodity: ProcCommodityId, opts: BuildCovariatesOptions): CovariateSet {
  const { root, asset } = targetRootOf(commodity)
  const asOf = opts.asOf ?? todayUtc()
  if (!isCalendarDate(asOf)) throw new Error(`buildCovariates: asOf must be YYYY-MM-DD, got ${JSON.stringify(asOf)}`)
  const cut = originCut(asOf)
  const bars = opts.bars ?? readRootContractBars(root, asOf)
  const sets = new Map<CovariateName, { rows: CovariateRow[]; source: string; lag: number; rule: string }>()
  const absent: { name: CovariateName; reason: string }[] = []
  const notes: string[] = []
  const modeled: CovariateSet['modeled'] = []
  const add =(name: CovariateName, rows: CovariateRow[], source: string, lag: number, rule: string, emptyReason: string): void => {
    const kept = rows.filter((r) => r.availableAt <= cut)
    if (kept.length > 0) sets.set(name, { rows: kept, source, lag, rule })
    else absent.push({ name, reason: rows.length === 0 ? emptyReason : `${source}: nothing public on or before ${asOf}` })
  }

  // WASDE stocks-to-use (U.S. and World tables of the commodity)
  const wasde = WASDE_COMMODITY_BY_ASSET[asset]
  if (!wasde) {
    const label = UNIVERSE[asset].label.toLowerCase()
    absent.push({ name: 'wasde_stu_us', reason: `WASDE carries no ${label} table in the stored selection` }, { name: 'wasde_stu_world', reason: `WASDE carries no ${label} table in the stored selection` })
  } else {
    for (const [name, commodityLabel, region] of [
      ['wasde_stu_us', wasde.us, 'United States'],
      ['wasde_stu_world', wasde.world, 'World'],
    ] as const) {
      const key = wasdeSeriesKey(commodityLabel, region, STOCKS_TO_USE)
      add(name, wasdeStocksToUseCovariate(name, readReleases(key)), key, 0, 'available_at = pub_timestamp of the vintage; one row per vintage (its new-crop marketing year), ds = the release date', `no stored WASDE vintage of ${key}`)
    }
  }

  // ENSO (catalog series, lag measured from the stored centre-month stamp)
  const enso = procSeries('ENSO_ONI')
  if (!enso) throw new Error('buildCovariates: ENSO_ONI is missing from PROC_SERIES')
  add('enso_oni', seriesCovariate('enso_oni', readSeries('ENSO_ONI'), enso.publicationLagDays), 'ENSO_ONI', enso.publicationLagDays, `available_at = the stored centre-month stamp + ${enso.publicationLagDays} days (catalog publicationLagDays) at T00:00:00Z`, 'no stored ENSO_ONI season')

  // Price-derived values from the root's contract bars
  const months = [...opts.months]
  const priceRule = 'available_at = the session date at T23:59:59Z'
  add('curve_slope_c2c1', curveSlopeCovariate(root, months, bars), `contract_bars ${root}`, 0, `${priceRule}; (second nearby − nearby) / nearby on the month's last common session, nearby = the contract covering the next month`, `no month-end with both ${root} nearbys stored`)
  add('rv60', realisedVolCovariate(root, months, bars), `contract_bars ${root}`, 0, `${priceRule}; sample sd of the nearby's last ${RV_SESSIONS} daily log returns × √252, inside one contract`, `no month-end with ${RV_SESSIONS + 1} closes of the ${root} nearby`)

  // COT managed money of the asset's market
  const cotSpec = UNIVERSE[asset].cot
  if (!cotSpec) absent.push({ name: 'cot_mm_net_oi', reason: `${asset} has no COT market in shared/universe.ts` })
  else {
    let table = 'cot_positions'
    let input: CotInputRow[] = readSpeculator(cotSpec.market, 'disagg')
    if (input.length === 0) {
      table = 'cot_reports'
      input = readCot(cotSpec.market).map((r) => ({ reportDate: r.reportDate, publishedAt: r.publishedAt, openInterest: r.openInterest, long: r.mmLong, short: r.mmShort }))
    }
    const cot = cotCovariate(input)
    if (cot.skipped > 0) notes.push(`cot_mm_net_oi: ${cot.skipped} ${cotSpec.market} report(s) skipped (no usable published_at, position or open interest)`)
    // The rows add() keeps (the as-of cut); how many of their stamps are the ingest's schedule.
    const written = cot.rows.filter((r) => r.availableAt <= cut)
    const scheduled = written.filter((r) => r.availableAt === publishedAtFor(r.ds)).length
    let rule = 'available_at = published_at of the report (a bare date read as the end of that day); ds = the report (Tuesday) date'
    if (scheduled > 0) {
      rule += `; ${scheduled} of ${written.length} stored published_at stamps are the scheduled release (report date + 3 days at 20:30Z), modeled — see manifest.modeled`
      modeled.push({
        component: 'cot_mm_net_oi available_at',
        derivation: `${scheduled} of ${written.length} ${cotSpec.market} published_at stamps are the scheduled release the COT ingest writes (report date + 3 days at 20:30Z, server/macro/cot.ts publishedAtFor), not an observed publication instant: at or after a normal Friday 15:30 ET release, but a release CFTC delayed (a holiday week, a government-shutdown backlog) reads as public before it was`,
      })
    }
    add('cot_mm_net_oi', cot.rows, `COT ${cotSpec.market} managed money (${table})`, cot.maxLagDays, rule, `no stored COT report of ${cotSpec.market}`)
  }

  // Macro-catalog series (no catalog lag: MACRO_LAG_DAYS)
  for (const m of MACRO_COVARIATES) {
    if (m.assets && !m.assets.includes(asset)) continue
    const lag = macroLagDays(m.seriesId)
    add(m.name, seriesCovariate(m.name, readMacro(m.seriesId), lag), m.seriesId, lag, `macro series without a catalog lag: available_at = the date stamp + ${lag} days at T00:00:00Z (facts §3: 2 days daily, 50 monthly)`, `no stored rows of macro series ${m.seriesId}`)
  }

  const rows: CovariateRow[] = []
  const sources: CovariateSource[] = []
  for (const name of COVARIATE_NAMES) {
    const s = sets.get(name)
    if (!s) continue
    rows.push(...s.rows)
    sources.push({ name, source: s.source, publicationLagDays: s.lag, rows: s.rows.length, dataThrough: s.rows.reduce((d, r) => (r.ds > d ? r.ds : d), s.rows[0].ds), rule: s.rule })
  }
  return { rows, sources, absent, notes, modeled }
}

// ---------------------------------------------------------------------------
// Regimes
// ---------------------------------------------------------------------------

export type RegimeLabel = 'el_nino' | 'la_nina' | 'neutral' | 'unknown'

/** One row of regimes.csv. */
export interface RegimeRow {
  origin: string
  regime: RegimeLabel
}

/** The regime label of an ENSO phase: the strong phases fold into their base; null (no usable season) → 'unknown'. PURE. */
export function regimeOf(phase: EnsoPhase | null): RegimeLabel {
  if (phase == null) return 'unknown'
  if (phase === 'el_nino' || phase === 'el_nino_strong') return 'el_nino'
  if (phase === 'la_nina' || phase === 'la_nina_strong') return 'la_nina'
  return 'neutral'
}

/** The ENSO regime usable at each origin (ensoState on the origin day), ascending by origin. */
export function regimesAt(origins: readonly string[]): RegimeRow[] {
  return [...origins].sort().map((origin) => ({ origin, regime: regimeOf(ensoState(origin)?.phase ?? null) }))
}
