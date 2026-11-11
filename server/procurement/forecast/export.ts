// The hand-off of the forecasting pipeline (Stage 8, facts §3): TS reads the stored data and writes
// the files ml/procurement/run.py reads — Python never opens the database. Folder <dir>, by default
// procDataDir(line) = data/procurement/<database file name>/<line>/ (facts decision 9):
//   target_price_usd.csv  ds,y,contract,n_bars                                     (targets.ts)
//   strip.csv             origin,horizon,target_month,contract,settle_date,implied (strip.ts)
//   wasde_price.csv       origin,target_month,market_year,value,vintage,available_at,basis
//   covariates.csv        name,ds,available_at,value                               (covariates.ts)
//   regimes.csv           origin,regime
//   manifest.json         InputManifest + { commodity, target, unit, root, horizons, minTrainMonths,
//                         fixedWindowMonths, dataThrough, firstMonth, lastMonth, months, origins,
//                         gaps, notes }
// and, for `score`, live.csv + actuals.csv (exportScoreInputs). Shapes: a month is 'YYYY-MM-01', an
// origin the month's last calendar day 'YYYY-MM-DD', an instant 'YYYY-MM-DDTHH:MM:SSZ'; numbers are
// plain decimals at full precision (never exponent notation); an absent value is an EMPTY cell;
// UTF-8 without a BOM, LF line ends, a header line always (a source with no rows is a header-only
// file, never a missing one). Every (origin, h) cell of the strip and the wasde file is for the
// manifest's candidate origins only (the 96th month of the series through the last, the live
// origin included). No origin at all — origins [], header-only strip / wasde / regimes — when:
// - the series has fewer than 96 months WITH A VALUE: the note 'needs 96 months of contract
//   history; N available' counts those months (a gap row is not history; with gaps the note adds
//   the row and gap counts) — the count the Python loader's own short-history warning uses;
// - the series has a GAP (a month inside it below the floor): the Python loader refuses a gapped
//   series (it never interpolates), so an origin there could never run; the gap note says so.
//   manifest.months stays the row count of target_price_usd.csv (the loader checks it).
// Atomic: every file is first written under a temporary name in the same folder; then the old
// manifest.json — the completeness marker — is removed, the data files are renamed into place and
// manifest.json is renamed LAST. A run that dies part-way leaves a folder without a manifest, which
// the Python loader refuses: a half-written folder never reaches Python. The folder is never cleared
// (Python's RESULT files live beside the inputs) and the temporary files are removed in every case;
// a temporary file of a known name that a killed writer left (older than STALE_TEMP_MS) is swept
// before the next write.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FIXED_WINDOW_MONTHS, HORIZONS, MIN_TARGET_BARS, MIN_TRAIN_MONTHS, QUANTILES, type ForecastActual, type InputManifest, type LiveForecast } from '../../../shared/procurement/forecast.js'
import { isCalendarDate, isMonth, type HedgeRoot, type ProcCommodityId } from '../../../shared/procurement.js'
import { latestWasdeVintage } from '../data/wasde.js'
import { procDataDir } from '../python.js'
import { buildCovariates, regimesAt, type CovariateRow, type CovariateSet, type RegimeRow } from './covariates.js'
import { WASDE_COMMODITY_BY_ASSET, buildStrip, originCut, wasdePriceRows, type StripRow, type WasdePriceRow } from './strip.js'
import { buildTargetSeries, candidateOrigins, monthStart, originCountByHorizon, originOf, readRootContractBars, targetRootOf, todayUtc, type TargetSeries } from './targets.js'

/** File names of the forecast hand-off (facts §3). */
export const FORECAST_FILES = {
  target: 'target_price_usd.csv',
  strip: 'strip.csv',
  wasdePrice: 'wasde_price.csv',
  covariates: 'covariates.csv',
  regimes: 'regimes.csv',
  manifest: 'manifest.json',
} as const
export type ForecastFileKey = keyof typeof FORECAST_FILES

/** File names of the score hand-off (facts §3). */
export const SCORE_FILES = { live: 'live.csv', actuals: 'actuals.csv' } as const

/** A temporary file of writeAtomically older than this was left by a writer that died: the next write removes it. */
export const STALE_TEMP_MS = 5 * 60_000

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const KNOWN_FILE_NAMES = [...Object.values(FORECAST_FILES), ...Object.values(SCORE_FILES)].map(escapeRegExp).join('|')
/** writeAtomically's temporary names: '.<known file>.<pid>-<12 hex>.tmp' — nothing else is ever swept. */
const TEMP_NAME_RE = new RegExp(`^\\.(?:${KNOWN_FILE_NAMES})\\.\\d+-[0-9a-f]{12}\\.tmp$`)

/** The CSV headers, verbatim from facts §3. */
export const CSV_HEADERS = {
  target: ['ds', 'y', 'contract', 'n_bars'],
  strip: ['origin', 'horizon', 'target_month', 'contract', 'settle_date', 'implied'],
  wasdePrice: ['origin', 'target_month', 'market_year', 'value', 'vintage', 'available_at', 'basis'],
  covariates: ['name', 'ds', 'available_at', 'value'],
  regimes: ['origin', 'regime'],
  live: ['live_id', 'method', 'origin', 'horizon', 'target_month', 'point', ...QUANTILES.map((q) => `q${q}`)],
  actuals: ['target_month', 'actual'],
} as const

/** manifest.json: the InputManifest plus the hand-off fields of facts §3. */
export interface ForecastInputManifest extends InputManifest {
  commodity: ProcCommodityId
  target: 'price_usd'
  unit: 'USD/t'
  root: HedgeRoot
  horizons: number
  minTrainMonths: number
  fixedWindowMonths: number
  /** Newest bar of the root on or before the last origin ('YYYY-MM-DD'); null for an empty series. */
  dataThrough: string | null
  /** 'YYYY-MM-01' of the first and last target months; null for an empty series. */
  firstMonth: string | null
  lastMonth: string | null
  /** Rows of target_price_usd.csv. */
  months: number
  /** Every candidate origin 'YYYY-MM-DD', ascending; [] below 96 months with a value or while the series has a gap (see the header). */
  origins: string[]
  /** Months below the floor inside the series, 'YYYY-MM-01'. */
  gaps: string[]
  notes: string[]
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** A finite number as a plain decimal at full (shortest round-trip) precision — never exponent notation; −0 is '0'. Throws on a non-finite value (the builders skip those). PURE. */
export function plainNumber(x: number): string {
  if (!Number.isFinite(x)) throw new Error(`plainNumber: ${x} is not a finite number`)
  if (x === 0) return '0'
  const s = String(x)
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s)
  if (!m) return s
  const [, sign, lead, frac = '', exp] = m
  const digits = lead + frac
  const point = 1 + Number(exp)
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

type Cell = string | number | null | undefined

function cell(x: Cell): string {
  if (x == null) return ''
  if (typeof x === 'number') return Number.isFinite(x) ? plainNumber(x) : ''
  return /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x
}

/** A CSV text: the header, one line per row, LF line ends, a final LF; null / undefined / non-finite cells empty. PURE. */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return [header.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\n') + '\n'
}

// ---------------------------------------------------------------------------
// Building the inputs
// ---------------------------------------------------------------------------

/** Everything the forecast hand-off holds, before serialisation. */
export interface ForecastInputs {
  commodity: ProcCommodityId
  target: TargetSeries
  origins: string[]
  strip: StripRow[]
  wasde: WasdePriceRow[]
  covariates: CovariateSet
  regimes: RegimeRow[]
  manifest: ForecastInputManifest
}

export interface ForecastInputsOptions {
  /** The cut 'YYYY-MM-DD' (default today, UTC): no bar, release or covariate after it is read. */
  asOf?: string
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** Read every input of a line's price_usd forecast (see the header); writes nothing. Throws for a line without a listed future (pass priceRunLine(line)). */
export function buildForecastInputs(commodity: ProcCommodityId, opts: ForecastInputsOptions = {}): ForecastInputs {
  const { root, asset } = targetRootOf(commodity)
  const asOf = opts.asOf ?? todayUtc()
  if (!isCalendarDate(asOf)) throw new Error(`buildForecastInputs: asOf must be YYYY-MM-DD, got ${JSON.stringify(asOf)}`)
  // The whole history, never cut by date: the months, origins and counts below are the series' own.
  const bars = readRootContractBars(root, asOf)
  const target = buildTargetSeries({ root, asset, bars, asOf })
  // A gapped series never runs (the Python loader refuses it): no origin until every gap is filled.
  const origins = target.gaps.length > 0 ? [] : candidateOrigins(target.months, MIN_TRAIN_MONTHS)
  const strip = buildStrip({ root, asset, origins, bars, horizons: HORIZONS })
  const wasde = wasdePriceRows(commodity, origins, { horizons: HORIZONS })
  const covariates = buildCovariates(commodity, { asOf, months: target.months.map((t) => t.month), bars })
  const regimes = regimesAt(origins)

  const notes: string[] = [
    `target: y(M) = the mean of the daily closes dated inside M of the ${root} contract covering M (the first active month on or after M that still trades in M: ICE sugar moves to the next contract), converted to USD/t with the universe tonne factor; a month needs ${MIN_TARGET_BARS} closes`,
    ...target.notes,
  ]
  // History = months WITH A VALUE: a gap row is not history (Python's short-history warning counts the same).
  const valued = target.months.length - target.gaps.length
  if (valued < MIN_TRAIN_MONTHS) notes.push(`needs ${MIN_TRAIN_MONTHS} months of contract history; ${valued} available${target.gaps.length > 0 ? ` (${plural(target.months.length, 'month')} in the series, ${target.gaps.length} of them gaps)` : ''}`)
  if (target.gaps.length > 0) notes.push(`${plural(target.gaps.length, 'gap month')} inside the series below ${MIN_TARGET_BARS} closes of the covering contract: ${target.gaps.join(', ')} — no origin is exported until they are filled (the Python loader refuses a gapped series; it never interpolates)`)
  const emptyStrip = strip.filter((s) => s.implied == null).length
  if (emptyStrip > 0) notes.push(`strip: ${emptyStrip} of ${strip.length} (origin, horizon) cells have no bar of the covering contract on or before the origin (implied empty)`)
  notes.push(...wasde.notes)
  for (const s of covariates.sources) notes.push(`covariate ${s.name} (${s.source}): ${s.rule}`)
  for (const a of covariates.absent) notes.push(`covariate ${a.name} absent: ${a.reason}`)
  notes.push(...covariates.notes)
  notes.push('regimes: the ENSO phase usable on each origin day (ensoState: the latest ONI season whose catalog availableAt is on or before it), strong phases folded into their base; unknown when no season is usable')

  const modeled: InputManifest['modeled'] = []
  const midpoints = wasde.rows.filter((r) => r.basis === 'range_midpoint' || r.basis === 'prior_year_range_midpoint').length
  if (midpoints > 0) modeled.push({ component: 'wasde_price range_midpoint', derivation: `WASDE-481 … 587 (2010-04 → 2019-04) published the season-average farm price of the new-crop year (and of the estimated year until it settled) as a range only: the midpoint of High and Low (${plural(midpoints, 'row')})` })
  const priorYear = wasde.rows.filter((r) => r.basis === 'prior_year' || r.basis === 'prior_year_range_midpoint').length
  if (priorYear > 0) modeled.push({ component: 'wasde_price prior_year', derivation: `the target month's marketing year was in no visible vintage: the latest visible marketing year's price (${plural(priorYear, 'row')})` })
  modeled.push(...covariates.modeled)

  const latest = WASDE_COMMODITY_BY_ASSET[asset] ? latestWasdeVintage(originCut(asOf)) : null
  const months = target.months
  const manifest: ForecastInputManifest = {
    targetSource: months.length > 0 ? 'contract_settles' : 'empty',
    firstOrigin: origins[0] ?? null,
    originCount: originCountByHorizon(months, origins, HORIZONS),
    series: [
      ...(target.dataThrough ? [{ id: 'target_price_usd', dataThrough: target.dataThrough, publicationLagDays: 0 }] : []),
      ...covariates.sources.map((s) => ({ id: s.name, dataThrough: s.dataThrough, publicationLagDays: s.publicationLagDays })),
    ],
    releases: latest ? [{ report: 'WASDE', latestVintage: latest.number }] : [],
    modeled,
    cleanWindowFrom: {},
    commodity,
    target: 'price_usd',
    unit: 'USD/t',
    root,
    horizons: HORIZONS,
    minTrainMonths: MIN_TRAIN_MONTHS,
    fixedWindowMonths: FIXED_WINDOW_MONTHS,
    dataThrough: target.dataThrough,
    firstMonth: months.length > 0 ? months[0].ds : null,
    lastMonth: months.length > 0 ? months[months.length - 1].ds : null,
    months: months.length,
    origins,
    gaps: target.gaps.map(monthStart),
    notes,
  }
  return { commodity, target, origins, strip, wasde: wasde.rows, covariates, regimes, manifest }
}

/** The six files of the forecast hand-off as (name, text) pairs, manifest last. PURE. */
export function forecastInputFiles(inputs: ForecastInputs): { key: ForecastFileKey; name: string; content: string }[] {
  const f = (key: ForecastFileKey, content: string) => ({ key, name: FORECAST_FILES[key], content })
  return [
    f('target', toCsv(CSV_HEADERS.target, inputs.target.months.map((t) => [t.ds, t.y, t.contract, t.nBars]))),
    f('strip', toCsv(CSV_HEADERS.strip, inputs.strip.map((s) => [s.origin, s.horizon, monthStart(s.targetMonth), s.contract, s.settleDate, s.implied]))),
    f('wasdePrice', toCsv(CSV_HEADERS.wasdePrice, inputs.wasde.map((w) => [w.origin, monthStart(w.targetMonth), w.marketYear, w.value, w.vintage, w.availableAt, w.basis]))),
    f('covariates', toCsv(CSV_HEADERS.covariates, inputs.covariates.rows.map((c: CovariateRow) => [c.name, c.ds, c.availableAt, c.value]))),
    f('regimes', toCsv(CSV_HEADERS.regimes, inputs.regimes.map((r) => [r.origin, r.regime]))),
    f('manifest', `${JSON.stringify(inputs.manifest, null, 2)}\n`),
  ]
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * Remove the temporary files a writer that died left in `dir`: names writeAtomically makes for a known
 * hand-off file, older than STALE_TEMP_MS (a younger one may be a live writer's). Best effort: a file
 * that vanishes or cannot be read is left alone, and nothing here ever fails a write.
 */
function sweepStaleTemps(dir: string, now: number = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (!TEMP_NAME_RE.test(name)) continue
    try {
      const path = join(dir, name)
      const st = statSync(path, { throwIfNoEntry: false })
      if (st?.isFile() && now - st.mtimeMs > STALE_TEMP_MS) rmSync(path, { force: true })
    } catch {
      // best effort: leave it for the next write
    }
  }
}

/**
 * Write files into `dir` so a reader never sees a half-written set: every file goes to a temporary
 * name in the same folder first; then `marker` (the file whose presence says "complete") is removed,
 * the other files are renamed into place and the marker is renamed last. Temporary files are removed
 * whatever happens; an error propagates (the folder is then left WITHOUT the marker). Stale temporary
 * files of an earlier writer that died are swept first (sweepStaleTemps).
 */
function writeAtomically(dir: string, files: readonly { name: string; content: string }[], marker: string): void {
  mkdirSync(dir, { recursive: true })
  sweepStaleTemps(dir)
  const tag = `${process.pid}-${randomBytes(6).toString('hex')}`
  const staged = files.map((f) => ({ ...f, tmp: join(dir, `.${f.name}.${tag}.tmp`), final: join(dir, f.name) }))
  try {
    for (const s of staged) writeFileSync(s.tmp, s.content, { encoding: 'utf8' })
    rmSync(join(dir, marker), { force: true })
    for (const s of staged) if (s.name !== marker) renameSync(s.tmp, s.final)
    for (const s of staged) if (s.name === marker) renameSync(s.tmp, s.final)
  } finally {
    for (const s of staged) rmSync(s.tmp, { force: true })
  }
}

export interface ForecastExport {
  /** Absolute folder. */
  dir: string
  /** Absolute path of every file written. */
  files: Record<ForecastFileKey, string>
  manifest: ForecastInputManifest
  /** Data rows per CSV (headers excluded). */
  counts: { target: number; strip: number; wasdePrice: number; covariates: number; regimes: number }
}

/**
 * Read a line's price_usd inputs and write the six files of facts §3 into `dir` (default
 * procDataDir(line): data/procurement/<database>/<line>/) atomically — manifest.json last; see
 * writeAtomically. Pass priceRunLine(line): the export does not remap a line. Throws for a line
 * without a listed future (before anything is written); a missing covariate source is never an error.
 */
export function exportForecastInputs(commodity: ProcCommodityId, dir?: string, opts: ForecastInputsOptions = {}): ForecastExport {
  const inputs = buildForecastInputs(commodity, opts)
  const abs = resolve(dir ?? procDataDir(commodity))
  const files = forecastInputFiles(inputs)
  writeAtomically(abs, files, FORECAST_FILES.manifest)
  return {
    dir: abs,
    files: Object.fromEntries(files.map((f) => [f.key, join(abs, f.name)])) as Record<ForecastFileKey, string>,
    manifest: inputs.manifest,
    counts: { target: inputs.target.months.length, strip: inputs.strip.length, wasdePrice: inputs.wasde.length, covariates: inputs.covariates.rows.length, regimes: inputs.regimes.length },
  }
}

// ---------------------------------------------------------------------------
// Score inputs
// ---------------------------------------------------------------------------

/** A live vintage as live.csv needs it (forecast/repo.ts readLive / unscoredLive rows fit). */
export type ScoreLiveInput = Pick<LiveForecast, 'id' | 'method' | 'origin' | 'horizon' | 'targetMonth' | 'point' | 'quantiles'>
/** A stored actual as actuals.csv needs it (month 'YYYY-MM' or any date of it). */
export type ScoreActualInput = Pick<ForecastActual, 'month' | 'value'>

export interface ScoreExport {
  dir: string
  files: { live: string; actuals: string }
  counts: { live: number; actuals: number }
}

function asMonth(x: string, what: string): string {
  const m = typeof x === 'string' ? x.slice(0, 7) : ''
  if (!isMonth(m) || (x.length > 7 && !isCalendarDate(x.slice(0, 10)))) throw new Error(`${what}: expected YYYY-MM or a date, got ${JSON.stringify(x)}`)
  return m
}

/** An origin as the files write it: a date stays as given, a bare month becomes its last calendar day. */
function asOrigin(x: string, what: string): string {
  if (typeof x === 'string' && isCalendarDate(x.slice(0, 10)) && x.length >= 10) return x.slice(0, 10)
  return originOf(asMonth(x, what))
}

/**
 * Write live.csv (live_id, method, origin, horizon, target_month, point, q0.05 … q0.95; ascending by
 * live_id) and actuals.csv (target_month, actual; ascending, one row per month — a second value for a
 * month throws) for `score` into `dir` (default procDataDir(line)), atomically with live.csv as the
 * completeness marker. The rows are given by the caller (the live vintages to score and the stored
 * actuals of the single actuals writer), so the scores use exactly the stored actuals. Absent or
 * non-finite values are empty cells.
 */
export function exportScoreInputs(commodity: ProcCommodityId, live: readonly ScoreLiveInput[], actuals: readonly ScoreActualInput[], dir?: string): ScoreExport {
  const abs = resolve(dir ?? procDataDir(commodity))
  const liveRows = [...live]
    .sort((a, b) => a.id - b.id)
    .map((l) => [l.id, l.method, asOrigin(l.origin, `${commodity} live ${l.id} origin`), l.horizon, monthStart(asMonth(l.targetMonth, `${commodity} live ${l.id} targetMonth`)), l.point, ...QUANTILES.map((q) => l.quantiles[String(q) as keyof typeof l.quantiles])])
  const byMonth = new Map<string, number>()
  for (const a of actuals) {
    const m = asMonth(a.month, `${commodity} actual month`)
    const prev = byMonth.get(m)
    if (prev !== undefined && prev !== a.value) throw new Error(`exportScoreInputs: two actuals for ${commodity} ${m} (${prev} and ${a.value})`)
    byMonth.set(m, a.value)
  }
  const actualRows = [...byMonth.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([m, v]) => [monthStart(m), v])
  writeAtomically(
    abs,
    [
      { name: SCORE_FILES.actuals, content: toCsv(CSV_HEADERS.actuals, actualRows) },
      { name: SCORE_FILES.live, content: toCsv(CSV_HEADERS.live, liveRows) },
    ],
    SCORE_FILES.live,
  )
  return { dir: abs, files: { live: join(abs, SCORE_FILES.live), actuals: join(abs, SCORE_FILES.actuals) }, counts: { live: liveRows.length, actuals: actualRows.length } }
}
