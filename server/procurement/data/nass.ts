// USDA NASS Quick Stats adapter — raw levels, publication-gated by load_time.
//
// Port of CommodityFutures lib/data/usda-nass.ts WITHOUT its normalisers: the engine there turned
// levels into a bounded [-1, 1] index; here the raw level (bushels, $/bu) is the datum, stored as
// a release row per (series, period start, load date) so a revision is a new vintage, never an
// overwrite. The CF ASB-calendar refinement is dropped (calendar.ics is 404, research 21).
//
// Decisions (facts.md §1: "raw levels only, load_time as pub stamp, key optional"):
// - Stamp. Quick Stats gives `load_time` as 'YYYY-MM-DD HH:MM:SS' WITHOUT a zone (the moment the
//   record entered the database — the look-ahead-safe proxy for publication). NASS runs on US
//   Eastern time, so the stamp is read as Eastern and shifted +5 h to UTC: exact in EST, one hour
//   conservative in EDT — the same convention as the WASDE 17:00Z stamp. CF appended 'Z' to the
//   bare value, which reads it as UTC and makes a figure visible 4–5 h BEFORE it was public; that
//   is the T00:00Z-class defect this layer refuses. A fractional second rounds UP, the store's
//   rule for a stamp (never earlier than the true instant). The raw load_time travels in meta so
//   the stamp can be recomputed if the zone is ever documented. A record without a load_time has
//   no stamp and is skipped (CF stamped it at the period start — a fabricated instant).
// - Period. effective_date is the period start of a MONTHLY or POINT IN TIME record (or of one
//   without a freq_desc): begin_code '01'..'12', else a whole-word month token in
//   reference_period_desc ('FIRST OF MAR' → March). Every other frequency has no month here and
//   is skipped: annual rows (begin_code '00', 'MARKETING YEAR' — which CF's substring match read
//   as March) and WEEKLY rows, whose begin_code is a week number. Two records of one (period,
//   load date) with different Values are a conflict: the later one wins and the loss is counted.
// - Key / offline. OFFLINE=1 is checked first: the network is refused before the key is looked
//   at, so under OFFLINE=1 every network source reports 'skipped (offline)' alike (facts.md §1).
//   Then env.usdaNassKey (Settings → .env → '') is read at call time and an empty key throws
//   NassKeyMissingError BEFORE any request; its `.summary` is the exact string the refresh layer
//   reports: 'skipped (NASS key missing)'. The key is only ever in the query string, which
//   procFetch's errors redact; ProcResponse.finalUrl is never logged here.
// - Queries. NASS_QUERIES names the series; the stocks short_desc strings follow the Quick Stats
//   pattern '<commodity>[, <util>] - <statistic>, MEASURED IN <unit>' (CORN verified by the task;
//   WHEAT / SOYBEANS pattern-derived, unverified — a wrong descriptor is a 400 from NASS that the
//   job records, never silent data; a descriptor NASS accepts but answers with nothing usable is
//   a failure too for a required series, never a clean empty run that would silence the source
//   for its cadence). The malting-barley price is optional and DISCOVERED: the short_desc list
//   for commodity BARLEY / statistic PRICE RECEIVED is read from get_param_values and the
//   descriptor matching MALTING in the spec's own unit ($ / BU) is used; when none matches the
//   series is skipped with the candidates named — a feed-barley price, or a malting price in
//   another unit, is never stored under the malting key.
// - Terms. Quick Stats data must carry NASS_NOTICE wherever it is shown (router /status, the
//   job summary, the AI block); it is re-exported here from notices.ts.
import type { JobContext } from '../../jobs/registry.js'
import { env } from '../../lib/env.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { RELEASE_KEY_PREFIX, type ReleaseRow } from '../../../shared/procurement/releases.js'
import { parseNumber } from './csv.js'
import { OfflineError, isHttpError, isOfflineError, jsonOf, procFetch } from './http.js'
import { NASS_NOTICE } from './notices.js'
import { upsertReleases } from './repo.js'

export { NASS_NOTICE }

export const NASS_BASE = 'https://quickstats.nass.usda.gov/api'

/** The `report` column of every NASS release row. */
export const NASS_REPORT = 'NASS Quick Stats'

/** load_time (US Eastern, zone-less) → UTC: +5 h (EST; one hour conservative in EDT). */
export const NASS_LOAD_TIME_OFFSET_HOURS = 5

/** What the refresh layer reports for this source when no key is configured. */
export const NASS_SKIPPED_KEY_MISSING = 'skipped (NASS key missing)'

/** Thrown before any request when USDA_NASS_API_KEY is empty (Settings and .env); `summary` is the job's line. */
export class NassKeyMissingError extends Error {
  readonly code = 'nass_key_missing'
  readonly summary = NASS_SKIPPED_KEY_MISSING
  constructor() {
    super('USDA_NASS_API_KEY is not set')
    this.name = 'NassKeyMissingError'
  }
}

export const isNassKeyMissingError = (e: unknown): e is NassKeyMissingError => e instanceof NassKeyMissingError

/** One Quick Stats api_GET record (the fields this adapter reads; the API returns ~40). */
export interface NassRecord {
  /** '11,797,000' | '6.41' | '(D)' (withheld) | '(NA)'. */
  Value: string
  /** The API returns a number; CF typed it as a string. Both accepted. */
  year: string | number
  /** '01'..'12' for monthly / point-in-time rows, '00' for annual rows. */
  begin_code?: string
  end_code?: string
  /** 'FIRST OF MAR', 'JAN', 'MARKETING YEAR', 'YEAR', … */
  reference_period_desc?: string
  /** 'POINT IN TIME', 'MONTHLY', 'ANNUAL', 'WEEKLY'. */
  freq_desc?: string
  unit_desc?: string
  /** 'YYYY-MM-DD HH:MM:SS' (US Eastern, no zone): when the record entered Quick Stats. */
  load_time?: string
  short_desc?: string
  agg_level_desc?: string
  [extra: string]: unknown
}

/** One stamped observation of a NASS level series. */
export interface NassObservation {
  /** Period start, 'YYYY-MM-01'. */
  effectiveDate: string
  /** 'YYYY-MM-DDTHH:MM:SSZ' from load_time (+5 h). */
  pubTimestamp: string
  /** The raw level, never scaled. */
  level: number
  unit: string | null
  /** reference_period_desc verbatim. */
  period: string | null
  /** load_time verbatim (so the stamp can be recomputed). */
  loadTime: string
}

export interface NassParse {
  observations: NassObservation[]
  /**
   * Records dropped and why: withheld / non-numeric Value, no month (annual and weekly rows), no
   * load_time, unreadable year, and `duplicate`: a repeated (period, load date) whose Value
   * differs from the record it replaced (the later record won; an identical repeat is not counted).
   */
  skipped: { withheld: number; noMonth: number; noLoadTime: number; badYear: number; duplicate: number }
}

/** A Quick Stats Value: '11,797,000' → 11797000; '(D)', '(NA)', '' → null (withheld, never stored). PURE. */
export function parseNassValue(v: unknown): number | null {
  return typeof v === 'string' ? parseNumber(v) : typeof v === 'number' && Number.isFinite(v) ? v : null
}

const LOAD_TIME_RE = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/

/**
 * load_time ('YYYY-MM-DD HH:MM:SS', US Eastern, no zone) → 'YYYY-MM-DDTHH:MM:SSZ' shifted by
 * NASS_LOAD_TIME_OFFSET_HOURS. A bare date is read as the END of that Eastern day (the
 * conservative reading); a non-zero fractional second rounds UP to the next whole second (the
 * store's rule for a stamp: never earlier than the true instant). null for a missing or
 * unreadable value, or a day that does not exist. PURE.
 */
export function nassLoadTimeToInstant(loadTime: string | null | undefined): string | null {
  if (typeof loadTime !== 'string') return null
  const m = loadTime.trim().match(LOAD_TIME_RE)
  if (!m || !isCalendarDate(m[1])) return null
  const [y, mo, d] = m[1].split('-').map(Number)
  const bare = m[2] === undefined
  const hh = bare ? 23 : Number(m[2])
  const mm = bare ? 59 : Number(m[3])
  const ss = bare ? 59 : Number(m[4] ?? '0')
  if (hh > 23 || mm > 59 || ss > 59) return null
  // '.5' → the next second (Date.UTC carries the overflow through the minute, hour and day); '.0' stays.
  const up = m[5] !== undefined && /[1-9]/.test(m[5]) ? 1 : 0
  return `${new Date(Date.UTC(y, mo - 1, d, hh + NASS_LOAD_TIME_OFFSET_HOURS, mm, ss + up)).toISOString().slice(0, 19)}Z`
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const MONTH_TOKEN_RE = /\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/

/** The frequencies whose begin_code / reference_period_desc name a month; a record without a freq_desc is read as one of them. */
const MONTHLY_FREQS: ReadonlySet<string> = new Set(['', 'MONTHLY', 'POINT IN TIME'])

/**
 * The 1–12 month of a MONTHLY / POINT IN TIME record (or of one without a freq_desc): begin_code
 * when it is '01'..'12'; otherwise the first whole-word month token of reference_period_desc
 * ('FIRST OF MAR' → 3). null for a begin_code of '00' and for every other frequency: ANNUAL
 * ('MARKETING YEAR' is not March) and WEEKLY, whose begin_code is a week number, not a month.
 * PURE.
 */
export function nassMonth(rec: Pick<NassRecord, 'begin_code' | 'reference_period_desc' | 'freq_desc'>): number | null {
  if (!MONTHLY_FREQS.has((rec.freq_desc ?? '').trim().toUpperCase())) return null
  const code = (rec.begin_code ?? '').trim()
  if (/^\d{1,2}$/.test(code)) {
    const n = Number(code)
    return n >= 1 && n <= 12 ? n : null
  }
  const m = (rec.reference_period_desc ?? '').toUpperCase().match(MONTH_TOKEN_RE)
  return m ? MONTHS.indexOf(m[1]) + 1 : null
}

/**
 * Records → stamped observations with the skip counts: a withheld Value, a row without a month
 * (annual, weekly), a record without a load_time or with an unreadable year is skipped (nothing
 * invented). Ascending by effective_date then pub_timestamp; two records of one (effective_date,
 * stamp) keep the later record, and when their Values differ the loss is counted as `duplicate`
 * so a conflicting answer is visible in the summary. Every (effective_date, load date) pair is
 * its own observation — NO de-duplication to the latest value per period (each is a vintage).
 * PURE.
 */
export function scanNassRecords(records: readonly NassRecord[]): NassParse {
  const skipped = { withheld: 0, noMonth: 0, noLoadTime: 0, badYear: 0, duplicate: 0 }
  const byKey = new Map<string, NassObservation>()
  for (const rec of records) {
    const level = parseNassValue(rec.Value)
    if (level === null) {
      skipped.withheld++
      continue
    }
    const year = typeof rec.year === 'number' ? rec.year : Number(String(rec.year).trim())
    if (!Number.isInteger(year) || year < 1800 || year > 2200) {
      skipped.badYear++
      continue
    }
    const month = nassMonth(rec)
    if (month === null) {
      skipped.noMonth++
      continue
    }
    const pubTimestamp = nassLoadTimeToInstant(rec.load_time)
    if (pubTimestamp === null) {
      skipped.noLoadTime++
      continue
    }
    const effectiveDate = `${year}-${String(month).padStart(2, '0')}-01`
    const key = `${effectiveDate}|${pubTimestamp}`
    const prior = byKey.get(key)
    if (prior !== undefined && prior.level !== level) skipped.duplicate++
    byKey.set(key, {
      effectiveDate,
      pubTimestamp,
      level,
      unit: rec.unit_desc?.trim() || null,
      period: rec.reference_period_desc?.trim() || null,
      loadTime: String(rec.load_time).trim(),
    })
  }
  const observations = [...byKey.values()].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : a.pubTimestamp.localeCompare(b.pubTimestamp)))
  return { observations, skipped }
}

/** The observations of scanNassRecords (CF's name, kept for the port). PURE. */
export function parseNassMonthly(records: readonly NassRecord[]): NassObservation[] {
  return scanNassRecords(records).observations
}

/** One series this adapter maintains. */
export interface NassQuerySpec {
  /** The release series key, 'NASS:<NAME>'. */
  key: string
  /** Quick Stats short_desc (exact match); for a discovered query, the preferred descriptor. */
  shortDesc: string
  /** Default 'NATIONAL'. */
  aggLevel?: string
  label: string
  /** An optional series: no data / no matching descriptor is reported, never a failure. */
  optional?: boolean
  /** Resolve the short_desc at run time from get_param_values(short_desc) filtered by commodity and statistic. */
  discover?: { commodity: string; statisticcat: string; prefer: RegExp }
}

export const NASS_QUERIES: readonly NassQuerySpec[] = [
  { key: 'NASS:CORN_STOCKS', shortDesc: 'CORN, GRAIN - STOCKS, MEASURED IN BU', label: 'US corn stocks (quarterly, bu)' },
  // Pattern-derived, unverified against Quick Stats: a wrong descriptor is a 400 the job records.
  { key: 'NASS:WHEAT_STOCKS', shortDesc: 'WHEAT - STOCKS, MEASURED IN BU', label: 'US wheat stocks (quarterly, bu)' },
  { key: 'NASS:SOYBEANS_STOCKS', shortDesc: 'SOYBEANS - STOCKS, MEASURED IN BU', label: 'US soybean stocks (quarterly, bu)' },
  {
    key: 'NASS:BARLEY_PRICE_MALTING',
    shortDesc: 'BARLEY, MALTING TYPE - PRICE RECEIVED, MEASURED IN $ / BU',
    label: 'US malting barley price received ($/bu)',
    optional: true,
    // `prefer` is anchored on the spec's unit: a malting price Quick Stats lists in $ / CWT must never alternate with $ / BU under this one key.
    discover: { commodity: 'BARLEY', statisticcat: 'PRICE RECEIVED', prefer: /MALTING.*MEASURED IN \$ \/ BU$/ },
  },
]

/**
 * Release rows for the observations of one query: source 'nass', the raw level as value, the
 * load date (UTC) as vintage, meta { shortDesc, aggLevel, period, loadTime }. PURE.
 */
export function toReleases(observations: readonly NassObservation[], spec: Pick<NassQuerySpec, 'key' | 'shortDesc' | 'aggLevel'>): ReleaseRow[] {
  if (!spec.key.startsWith(RELEASE_KEY_PREFIX.nass)) throw new Error(`NASS: series key ${JSON.stringify(spec.key)} must start with ${JSON.stringify(RELEASE_KEY_PREFIX.nass)}`)
  return observations.map((o) => ({
    source: 'nass',
    report: NASS_REPORT,
    seriesKey: spec.key,
    effectiveDate: o.effectiveDate,
    pubTimestamp: o.pubTimestamp,
    vintage: o.pubTimestamp.slice(0, 10),
    value: o.level,
    unit: o.unit,
    meta: { shortDesc: spec.shortDesc, aggLevel: spec.aggLevel ?? 'NATIONAL', period: o.period, loadTime: o.loadTime },
  }))
}

export interface NassFetchOptions {
  /** Default env.usdaNassKey (Settings → .env), read at call time. */
  apiKey?: string
  fetchImpl?: typeof fetch
  /** Restrict to these years (repeated `year=`); default every year NASS holds. */
  years?: readonly number[]
}

/** `${NASS_BASE}/<path>/?key=…&…`: array values repeat the parameter. PURE. */
export function nassUrl(path: 'api_GET' | 'get_param_values', params: Record<string, string | readonly string[]>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'string') q.set(k, v)
    else for (const item of v) q.append(k, item)
  }
  return `${NASS_BASE}/${path}/?${q.toString()}`
}

/**
 * The key to send, after the offline check: OFFLINE=1 refuses the network before the key is even
 * looked at (so every network source reports 'skipped (offline)' alike); then an empty key throws
 * NassKeyMissingError. Both happen before any request, on every entry point of this adapter.
 */
function resolveKey(apiKey: string | undefined): string {
  if (process.env.OFFLINE === '1') throw new OfflineError(NASS_BASE)
  const key = apiKey ?? env.usdaNassKey
  if (!key) throw new NassKeyMissingError()
  return key
}

/** A Quick Stats JSON body: the data array, or a throw naming the API's own error text (never the key). */
async function nassJson<T>(url: string, pick: string, fetchImpl: typeof fetch | undefined): Promise<T> {
  const res = await procFetch(url, { expect: 'json', fetchImpl })
  const body = jsonOf<Record<string, unknown>>(res)
  if (body === null || typeof body !== 'object') throw new Error(`NASS ${pick}: the response is not a JSON object`)
  if ('error' in body) {
    const err = body.error
    throw new Error(`NASS error: ${Array.isArray(err) ? err.map(String).join('; ') : String(err)}`)
  }
  if (!(pick in body)) throw new Error(`NASS: the response has no "${pick}" field (keys: ${Object.keys(body).join(', ') || 'none'})`)
  return body[pick] as T
}

/**
 * The raw records of one series (one api_GET request: short_desc, agg_level_desc, format JSON,
 * optional years). Throws OfflineError under OFFLINE=1, else NassKeyMissingError when no key is
 * configured — both before any request; HttpError (401 = key rejected; 400 = unknown
 * descriptor; 413 = over the 50,000-record limit) / a body-level NASS error propagate.
 */
export async function fetchNassRecords(q: Pick<NassQuerySpec, 'shortDesc' | 'aggLevel'>, opts: NassFetchOptions = {}): Promise<NassRecord[]> {
  const key = resolveKey(opts.apiKey)
  const params: Record<string, string | readonly string[]> = { key, short_desc: q.shortDesc, agg_level_desc: q.aggLevel ?? 'NATIONAL', format: 'JSON' }
  if (opts.years?.length) params.year = opts.years.map(String)
  const data = await nassJson<unknown>(nassUrl('api_GET', params), 'data', opts.fetchImpl)
  if (!Array.isArray(data)) throw new Error('NASS: "data" is not an array')
  return data as NassRecord[]
}

/** The values Quick Stats holds for one parameter under the given filters (get_param_values). */
export async function fetchNassParamValues(param: string, filters: Record<string, string>, opts: NassFetchOptions = {}): Promise<string[]> {
  const key = resolveKey(opts.apiKey)
  const values = await nassJson<unknown>(nassUrl('get_param_values', { key, param, ...filters }), param, opts.fetchImpl)
  if (!Array.isArray(values)) throw new Error(`NASS: "${param}" is not an array`)
  return values.map(String)
}

export interface ResolvedShortDesc {
  shortDesc: string | null
  candidates: string[]
}

/**
 * The exact short_desc of a query: the spec's own for a plain query; for a discovered query the
 * spec's descriptor when NASS lists it, else the first candidate matching `prefer`, else null
 * with the candidates (so the summary can name them). Never a candidate outside `prefer`.
 */
export async function resolveShortDesc(spec: NassQuerySpec, opts: NassFetchOptions = {}): Promise<ResolvedShortDesc> {
  if (!spec.discover) return { shortDesc: spec.shortDesc, candidates: [] }
  const candidates = await fetchNassParamValues('short_desc', { commodity_desc: spec.discover.commodity, statisticcat_desc: spec.discover.statisticcat }, opts)
  if (candidates.includes(spec.shortDesc)) return { shortDesc: spec.shortDesc, candidates }
  const match = candidates.find((c) => spec.discover!.prefer.test(c)) ?? null
  return { shortDesc: match, candidates }
}

export interface RefreshNassOptions extends NassFetchOptions {
  /** The series to refresh; default NASS_QUERIES. */
  queries?: readonly NassQuerySpec[]
}

const fmt = (n: number): string => n.toLocaleString('en-US')

/**
 * Refresh every NASS series: per query resolve the descriptor, fetch, scan, store (one upsert
 * transaction per query — a failing query never touches another's rows). Throws OfflineError
 * under OFFLINE=1, else NassKeyMissingError when no key is configured (report `.summary`), both
 * before any request; a 401 / 403 stops the run at once ('rejected the key'); any other failure
 * of a REQUIRED query — an HTTP or NASS error, or an answer with nothing usable in it — is
 * collected and thrown after the remaining queries ran, with the per-query lines in the message.
 * An optional query without a matching descriptor, without usable data or failing is a line in
 * the summary. The summary ends with NASS_NOTICE (terms of use).
 */
export async function refreshNass(ctx: JobContext, opts: RefreshNassOptions = {}): Promise<string> {
  const apiKey = resolveKey(opts.apiKey)
  const queries = opts.queries ?? NASS_QUERIES
  const fetchOpts: NassFetchOptions = { apiKey, fetchImpl: opts.fetchImpl, years: opts.years }
  const lines: string[] = []
  const failures: string[] = []
  let total = 0
  let stored = 0
  const name = (spec: NassQuerySpec): string => spec.key.slice(RELEASE_KEY_PREFIX.nass.length)
  for (let i = 0; i < queries.length; i++) {
    const spec = queries[i]
    ctx.progress(i / queries.length, `NASS ${name(spec)}`)
    try {
      const resolved = await resolveShortDesc(spec, fetchOpts)
      if (resolved.shortDesc === null) {
        const line = `${name(spec)} skipped (no NASS short_desc matches ${String(spec.discover?.prefer)} among ${resolved.candidates.length} candidate(s)${resolved.candidates.length ? `: ${resolved.candidates.join(' | ')}` : ''})`
        if (spec.optional) lines.push(line)
        else failures.push(line)
        continue
      }
      const records = await fetchNassRecords({ shortDesc: resolved.shortDesc, aggLevel: spec.aggLevel }, fetchOpts)
      const scan = scanNassRecords(records)
      const releases = toReleases(scan.observations, { key: spec.key, shortDesc: resolved.shortDesc, aggLevel: spec.aggLevel })
      const skipped = Object.entries(scan.skipped)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n} ${k}`)
        .join(', ')
      const via = resolved.shortDesc !== spec.shortDesc ? ` via "${resolved.shortDesc}"` : ''
      if (releases.length === 0) {
        // Nothing usable is never a success: a required series answered with an empty array (a descriptor
        // NASS accepts but that names nothing) must not record a clean run and silence the source for its cadence.
        const line = `${name(spec)} returned no usable observations (${fmt(records.length)} records${skipped ? `, skipped ${skipped}` : ''})`
        ctx.log(`NASS ${line}${via}`)
        if (spec.optional) lines.push(line)
        else failures.push(line)
        continue
      }
      upsertReleases(releases)
      total += releases.length
      stored++
      const line = `${name(spec)} ${fmt(releases.length)} rows (${releases[0].effectiveDate}→${releases[releases.length - 1].effectiveDate})${skipped ? `, skipped ${skipped}` : ''}`
      lines.push(line)
      ctx.log(`NASS ${line}${via}`)
    } catch (err) {
      if (isHttpError(err) && (err.status === 401 || err.status === 403)) throw new Error(`NASS rejected the key (HTTP ${err.status}); ${lines.length ? `stored before the refusal: ${lines.join(' · ')}` : 'nothing stored'}`)
      // OfflineError propagates untouched (the refresh layer maps it to 'skipped (offline)'); so does a key that vanished mid-run.
      if (isOfflineError(err) || isNassKeyMissingError(err)) throw err
      const text = err instanceof Error ? err.message : String(err)
      const line = `${name(spec)} failed: ${text}`
      ctx.log(`NASS ${line}`)
      if (spec.optional) lines.push(line)
      else failures.push(line)
    }
  }
  ctx.progress(1, 'NASS: done')
  if (failures.length) throw new Error(`NASS: ${failures.join(' · ')}${lines.length ? ` · stored: ${lines.join(' · ')}` : ''}`)
  return `NASS: ${fmt(total)} rows in ${stored} series · ${lines.join(' · ')} · ${NASS_NOTICE}`
}
