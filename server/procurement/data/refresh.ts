// The refresh layer of the procurement data (Stage 7): one pass over every source of this folder —
// FRED, agtransport, BSP, Frankfurter, NOAA, PSA, SRA, WASDE, PSD, NASS, GAIN and the derived
// basis — in a fixed order, each in isolation, with a cadence and a last-run record per source.
// The procurement.data.refresh job (../jobs.ts), POST /api/procurement/data/refresh (router.ts) and
// `npm run proc:data` (../cli.ts) all go through refreshAll. Decisions a reader must know:
// - DATA_SOURCES holds the run order and the cadences of the vocabulary (derived last: it
//   recomputes from the stored legs, with no network, so it runs under OFFLINE=1 too). Each run()
//   calls its adapter with the adapter's REAL options: fred, agtransport and frankfurter take
//   `since` and `force`; bsp, noaa, psa, sra, psd and nass take neither; wasde runs refreshWasde, or
//   backfillWasde under `backfill` (its walk starts at the month of `since` when one is given, else
//   2010-04; `force` re-fetches the stored files). GAIN receives `force` only when the operator
//   named it in `only`: a forced GAIN re-downloads all seven PDFs (about 5.6 MB) to find them
//   unchanged, so `force=yes` alone lifts its cadence without that. `since` is a calendar date no
//   later than the run's UTC date: a future start would end ok with nothing read and then gate the
//   source as fresh.
// - Cadence gate: unless `force`, a source is skipped while it is fresh — its last attempt ended
//   ok less than its cadence minus a margin ago ('skipped (fresh — last ok run 2 h ago, cadence
//   24 h; pass force=yes)'). The margin (cadenceSlackHours: a tenth of the cadence, at most
//   CADENCE_SLACK_MAX_HOURS = 2 h, so a daily source is due from 22 h and a weekly one from 166 h)
//   exists because lastOkAt is stamped when the source's run ENDS while the scheduler starts the
//   job at the same minute every weekday, after jobs whose length varies: without it a daily
//   source checked 24 h later reads '23 h ago' and runs only every other day. Any other last
//   state (partial, failed, skipped by its adapter) makes it due at once: it is not fresh, the
//   next run retries it. Naming a source in `only` does not lift the gate; `backfill` lifts it for
//   wasde alone (an explicit request with its own up-to-date check: a daily refresh a few hours
//   earlier must not refuse it).
// - OFFLINE=1 (read at call time) skips every network source BEFORE its adapter is called —
//   'skipped (offline)' whatever the store holds — and derived still runs. An OfflineError met
//   inside a run maps to the same line.
// - Errors, per source and never fatal for the others: OfflineError → skipped (offline);
//   NassKeyMissingError → skipped, its own line ('skipped (NASS key missing)'); NotReleasedError →
//   skipped, 'not released yet' with the reason and, for wasde and psd, the next WASDE release;
//   anything else → failed, 'failed — <message>' cut at 300 characters. Credentials in a query
//   string are masked in every line (procFetch already masks its URLs; this is the second lock).
// - partial: an adapter that RETURNED a summary carrying one of its documented failure markers
//   (PARTIAL_MARKERS, keyed by source, so one source's wording never classifies another's) is not
//   fresh. The markers rest on the adapters' wording: refresh.test.ts drives each one through the
//   real adapter, and an adapter that rewords a failure must change this table.
// - The last-run record { at, state, summary (≤ 500 characters), lastOkAt } under
//   procurement.data.lastRun.<id> (DATA_LAST_RUN_KEY of drivers.ts, which the Drivers tab reads) is
//   the source's last ATTEMPT: it is written after every run that called the adapter — ok,
//   partial, failed, or skipped by the adapter itself (the NASS key missing, not released yet).
//   A skip by the cadence gate or by OFFLINE is no attempt: it leaves an existing record as it
//   stands — so a partial or failed source is still retried after an offline night, and the
//   Drivers tab keeps quoting the run that tried — and writes one (skipped, lastOkAt null) only for
//   a source that has none. Only ok moves lastOkAt; every other state carries the earlier one over.
//   A source left out of `only` is not touched. Every skip is still logged and summarised.
// - The summary: 'procurement data: A ok, B partial, C failed, D skipped — ' then one part per
//   source joined by ' | ': '<id>: <its summary without its own "<id>: " lead, at most 160
//   characters>'. refreshAll throws (RefreshAllFailedError, which carries the report) only when
//   every selected source failed.
// - ctx.progress(i / n, id) as each source starts (an adapter's own progress is mapped into its
//   slice) and ctx.log('<id> [<state>] <full summary>') as it ends.
import type { JobContext } from '../../jobs/registry.js'
import { getSetting, setSetting } from '../../db/repo.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import {
  DATA_RUN_STATES,
  DATA_RUN_SUMMARY_MAX,
  DATA_SOURCE_IDS,
  isDataSourceId,
  type DataLastRun,
  type DataRunState,
  type DataSourceId,
  type DataSourceStatus,
  type DataSourceStored,
} from '../../../shared/procurement/dataApi.js'
import { releaseInstant, type DocumentSource, type ReleaseSource } from '../../../shared/procurement/releases.js'
import { PROC_SERIES } from '../../../shared/procurement/series.js'
import { releaseLine, trackedReleaseState } from './calendar.js'
import { refreshDerived } from './derived.js'
import { DATA_LAST_RUN_KEY } from './drivers.js'
import { refreshEnso } from './enso.js'
import { refreshFredProcSeries } from './fredSeries.js'
import { refreshFreight } from './freight.js'
import { refreshBsp, refreshFrankfurter } from './fx.js'
import { GAIN_NOTICE, refreshGain } from './gain.js'
import { isNotReleasedError, isOfflineError } from './http.js'
import { isNassKeyMissingError, refreshNass } from './nass.js'
import { NASS_NOTICE } from './notices.js'
import { refreshPsa } from './psa.js'
import { refreshPsd } from './psd.js'
import { countReleases, latestVintage, listDocuments, seriesStatus } from './repo.js'
import { refreshSra } from './sra.js'
import { backfillWasde, refreshWasde } from './wasde.js'

/** The line of a network source under OFFLINE=1. */
export const OFFLINE_SKIP = 'skipped (offline)'
/** The most characters of one source's part in the run summary. */
export const REFRESH_PART_MAX = 160
/** The most characters of a failed source's error message. */
export const REFRESH_FAILED_MAX = 300
/** The largest margin by which a source is due before its whole cadence has passed (header). */
export const CADENCE_SLACK_MAX_HOURS = 2

const HOUR_MS = 3_600_000

/** The cadence gate's margin (header): a tenth of the cadence, at most CADENCE_SLACK_MAX_HOURS — 2 h for the 24 h and the 168 h sources. PURE. */
export function cadenceSlackHours(cadenceHours: number): number {
  return Math.min(CADENCE_SLACK_MAX_HOURS, cadenceHours / 10)
}

/** What refreshAll hands a source's run. */
export interface DataSourceRunOpts {
  fetchImpl?: typeof fetch
  /** The operator's `force` (the cadence gate has already been lifted by it). */
  force: boolean
  /** WASDE: the whole history (backfillWasde) instead of the last two months. */
  backfill: boolean
  /** YYYY-MM-DD, validated by refreshAll (a calendar date, not after the run's UTC date). */
  since?: string
  /** The run's clock (tests, the CLI never); the adapters read their own when absent. */
  now?: Date
  /** True when the operator named this source in `only`. */
  named: boolean
}

export interface DataSourceSpec {
  id: DataSourceId
  label: string
  cadenceHours: number
  /** False for derived: no request, it runs offline too. */
  network: boolean
  /** Calls the adapter and returns its one-line summary (it throws on what the layer maps to skipped / failed). */
  run(ctx: JobContext, opts: DataSourceRunOpts): Promise<string>
}

/** The sources in run order with their cadences (header). DATA_SOURCE_IDS of shared/procurement/dataApi.ts is the same order (tested). */
export const DATA_SOURCES: readonly DataSourceSpec[] = [
  { id: 'fred', label: 'FRED: IMF prices, freight and grain PPIs, Gulf diesel', cadenceHours: 24, network: true, run: (ctx, o) => refreshFredProcSeries(ctx, { fetchImpl: o.fetchImpl, since: o.since, force: o.force }) },
  { id: 'agtransport', label: 'USDA agtransport: ocean freight and bunker', cadenceHours: 24, network: true, run: (ctx, o) => refreshFreight(ctx, { fetchImpl: o.fetchImpl, since: o.since, force: o.force }) },
  { id: 'bsp', label: 'BSP: daily USD/PHP rate', cadenceHours: 24, network: true, run: (ctx, o) => refreshBsp(ctx, { fetchImpl: o.fetchImpl }) },
  { id: 'frankfurter', label: 'ECB via Frankfurter: USD/PHP reference rate', cadenceHours: 24, network: true, run: (ctx, o) => refreshFrankfurter(ctx, { fetchImpl: o.fetchImpl, since: o.since, force: o.force }) },
  { id: 'noaa', label: 'NOAA CPC: ENSO ONI and RONI', cadenceHours: 168, network: true, run: (ctx, o) => refreshEnso(ctx, { fetchImpl: o.fetchImpl }) },
  { id: 'psa', label: 'PSA OpenSTAT: farmgate prices and livestock inventories', cadenceHours: 168, network: true, run: (ctx, o) => refreshPsa(ctx, { fetchImpl: o.fetchImpl }) },
  { id: 'sra', label: 'SRA: weekly millsite sugar bulletin (PDF)', cadenceHours: 168, network: true, run: (ctx, o) => refreshSra(ctx, { fetchImpl: o.fetchImpl }) },
  {
    id: 'wasde',
    label: 'USDA WASDE: US and world supply and use',
    cadenceHours: 24,
    network: true,
    run: (ctx, o) => (o.backfill ? backfillWasde(ctx, { fetchImpl: o.fetchImpl, force: o.force, now: o.now, from: o.since?.slice(0, 7) }) : refreshWasde(ctx, { fetchImpl: o.fetchImpl, now: o.now })),
  },
  { id: 'psd', label: 'USDA FAS PSD: Philippine and US balances', cadenceHours: 168, network: true, run: (ctx, o) => refreshPsd(ctx, { fetchImpl: o.fetchImpl }) },
  { id: 'nass', label: 'USDA NASS Quick Stats: US stocks and prices', cadenceHours: 168, network: true, run: (ctx, o) => refreshNass(ctx, { fetchImpl: o.fetchImpl }) },
  { id: 'gain', label: 'USDA FAS GAIN: Philippine reports (PDF)', cadenceHours: 168, network: true, run: (ctx, o) => refreshGain(ctx, { fetchImpl: o.fetchImpl, force: o.force && o.named }) },
  { id: 'derived', label: 'Derived: Gulf corn and wheat basis', cadenceHours: 24, network: false, run: (ctx) => refreshDerived(ctx) },
]

/**
 * The failure markers an adapter's RETURNED summary may carry, per source (header): the
 * ' · error: ' segments of the per-series and per-report adapters, SRA's soft 'not loaded', and
 * WASDE's refusals ('… (HTTP 403) …' for a refused CSV, a refused release-day XML probe or a
 * backfill walk stopped by a 403) and rejected files ('<month>: file rejected (…)'). WASDE's 'not
 * released yet' is a normal state; GAIN's ' · not found: ' (a name listed unverified) is not a
 * marker. A source without an entry is ok or it throws.
 */
export const PARTIAL_MARKERS: Readonly<Partial<Record<DataSourceId, readonly string[]>>> = {
  fred: [' · error: '],
  agtransport: [' · error: '],
  noaa: [' · error: '],
  psa: [' · error: '],
  sra: ['sra: not loaded'],
  wasde: ['HTTP 403', 'file rejected'],
  gain: [' · error: '],
}

/** True when a summary the source returned carries one of its failure markers. PURE. */
export function isPartialSummary(id: DataSourceId, summary: string): boolean {
  return (PARTIAL_MARKERS[id] ?? []).some((m) => summary.includes(m))
}

// ---------------------------------------------------------------------------
// Last-run records
// ---------------------------------------------------------------------------

/** A source's last-run record (its last attempt, header); null when it never ran or the stored value is not one this layer writes. */
export function readLastRun(id: DataSourceId): DataLastRun | null {
  const raw = getSetting<unknown>(`${DATA_LAST_RUN_KEY}${id}`, null)
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Partial<Record<keyof DataLastRun, unknown>>
  if (typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at)) || !(DATA_RUN_STATES as readonly unknown[]).includes(r.state)) return null
  return {
    at: r.at,
    state: r.state as DataRunState,
    summary: typeof r.summary === 'string' ? r.summary : '',
    lastOkAt: typeof r.lastOkAt === 'string' && Number.isFinite(Date.parse(r.lastOkAt)) ? r.lastOkAt : null,
  }
}

const stampOf = (d: Date): string => releaseInstant(d.toISOString(), 'asOf')

function cut(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`
}

/** Query-string credentials (the NASS key, api_key, Socrata tokens) masked: the second lock behind procFetch's own redaction. */
const SECRET_QUERY_RE = /([?&]\$*(?:key|api[_-]?key|apikey|token|app[_-]?token|access[_-]?token|secret|password)=)[^&\s#'")]+/gi
const masked = (s: string): string => s.replace(SECRET_QUERY_RE, '$1••••')

function ageText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`
}

/** The cadence gate (header): the skip line while the source is fresh — its last attempt ended ok within its cadence less the margin — else null. */
function cadenceSkip(spec: DataSourceSpec, previous: DataLastRun | null, now: Date): string | null {
  if (!previous || previous.state !== 'ok' || previous.lastOkAt == null) return null
  const ageMs = now.getTime() - Date.parse(previous.lastOkAt)
  if (ageMs >= (spec.cadenceHours - cadenceSlackHours(spec.cadenceHours)) * HOUR_MS) return null
  return `skipped (fresh — last ok run ${ageText(ageMs)} ago, cadence ${spec.cadenceHours} h; pass force=yes)`
}

// ---------------------------------------------------------------------------
// refreshAll
// ---------------------------------------------------------------------------

export interface RefreshAllOpts {
  /** The sources to run (every source when omitted); they run in DATA_SOURCES order whatever the order given. */
  only?: readonly string[]
  /** Lift the cadence gate (and pass `force` to the adapters that take it; GAIN only when named). */
  force?: boolean
  /** WASDE: backfillWasde instead of refreshWasde, not cadence-gated. */
  backfill?: boolean
  /** YYYY-MM-DD, not after the run's UTC date: the start of the adapters that take one (fred, agtransport, frankfurter; the WASDE backfill's first month). */
  since?: string
  fetchImpl?: typeof fetch
  /** The clock (tests): the gate, the record stamps, `since`'s bound and the WASDE month all read it. */
  now?: Date
}

export interface RefreshResult {
  id: DataSourceId
  state: DataRunState
  /** The full summary: the adapter's own, or the skip or failure line. */
  summary: string
}

export interface RefreshReport {
  /** 'procurement data: A ok, B partial, C failed, D skipped — <id>: … | <id>: …' */
  summary: string
  results: RefreshResult[]
}

/** Every selected source failed: the job fails with the summary; the report is still there for a caller that prints it. */
export class RefreshAllFailedError extends Error {
  readonly report: RefreshReport
  constructor(report: RefreshReport) {
    super(report.summary)
    this.name = 'RefreshAllFailedError'
    this.report = report
  }
}

/** The selected sources in run order; an empty or unknown selection throws before anything runs. */
function selectSources(only: readonly string[] | undefined): DataSourceSpec[] {
  if (only === undefined) return [...DATA_SOURCES]
  if (!Array.isArray(only) || only.length === 0) throw new Error(`refreshAll: only must name at least one source (${DATA_SOURCE_IDS.join(', ')})`)
  const unknown = only.filter((id) => !isDataSourceId(id))
  if (unknown.length) throw new Error(`refreshAll: unknown source ${unknown.map((u) => JSON.stringify(u)).join(', ')}; the sources are ${DATA_SOURCE_IDS.join(', ')}`)
  const wanted = new Set<string>(only)
  return DATA_SOURCES.filter((s) => wanted.has(s.id))
}

/** A thrown error as a state and a line (header); an OfflineError is no attempt, like the OFFLINE check before the adapter. */
function failureOf(id: DataSourceId, err: unknown, now: Date): { state: DataRunState; summary: string; attempted: boolean } {
  if (isOfflineError(err)) return { state: 'skipped', summary: OFFLINE_SKIP, attempted: false }
  if (isNassKeyMissingError(err)) return { state: 'skipped', summary: err.summary, attempted: true }
  if (isNotReleasedError(err)) {
    const next = id === 'wasde' || id === 'psd' ? ` (${releaseLine(trackedReleaseState('wasde', now))})` : ''
    return { state: 'skipped', summary: `not released yet${next}: ${masked(err.message.replace(/^not released: /, ''))}`, attempted: true }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { state: 'failed', summary: `failed — ${cut(masked(message), REFRESH_FAILED_MAX)}`, attempted: true }
}

function summarize(results: readonly RefreshResult[]): string {
  const count = (s: DataRunState): number => results.filter((r) => r.state === s).length
  const head = `procurement data: ${count('ok')} ok, ${count('partial')} partial, ${count('failed')} failed, ${count('skipped')} skipped`
  const parts = results.map((r) => `${r.id}: ${cut(r.summary.replace(new RegExp(`^${r.id}:\\s*`, 'i'), ''), REFRESH_PART_MAX)}`)
  return `${head} — ${parts.join(' | ')}`
}

/**
 * Run the selected sources in order (header): the cadence gate, OFFLINE, the adapter, the state,
 * the last-run record. Unknown ids in `only`, an empty `only`, an invalid `now` and a `since` that
 * is not a calendar date or lies after the run's UTC date throw before anything runs. Returns the
 * summary and one result per selected source; throws RefreshAllFailedError only when every
 * selected source failed.
 */
export async function refreshAll(ctx: JobContext, opts: RefreshAllOpts = {}): Promise<RefreshReport> {
  const selected = selectSources(opts.only)
  if (opts.now !== undefined && !(opts.now instanceof Date && Number.isFinite(opts.now.getTime()))) throw new RangeError('refreshAll: now must be a valid Date')
  const clock = (): Date => opts.now ?? new Date()
  if (opts.since !== undefined) {
    if (typeof opts.since !== 'string' || !isCalendarDate(opts.since)) throw new Error(`refreshAll: since must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(opts.since)}`)
    const today = clock().toISOString().slice(0, 10)
    if (opts.since > today) throw new Error(`refreshAll: since must not be after today (${today} UTC), got ${JSON.stringify(opts.since)}`)
  }
  const named = new Set<string>(opts.only ?? [])
  const n = selected.length
  const results: RefreshResult[] = []
  for (const [i, spec] of selected.entries()) {
    ctx.progress(i / n, spec.id)
    const previous = readLastRun(spec.id)
    let state: DataRunState
    let summary: string
    /** False for a skip by the gate or by OFFLINE: no attempt, so an existing record stands (header). */
    let attempted = false
    const fresh = opts.force || (opts.backfill && spec.id === 'wasde') ? null : cadenceSkip(spec, previous, clock())
    if (spec.network && process.env.OFFLINE === '1') {
      state = 'skipped'
      summary = OFFLINE_SKIP
    } else if (fresh) {
      state = 'skipped'
      summary = fresh
    } else {
      const sub: JobContext = {
        runId: ctx.runId,
        progress: (f, m) => ctx.progress((i + Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0))) / n, m),
        log: (m) => ctx.log(m),
      }
      try {
        summary = masked(await spec.run(sub, { fetchImpl: opts.fetchImpl, force: opts.force === true, backfill: opts.backfill === true, since: opts.since, now: opts.now, named: named.has(spec.id) }))
        state = isPartialSummary(spec.id, summary) ? 'partial' : 'ok'
        attempted = true
      } catch (err) {
        ;({ state, summary, attempted } = failureOf(spec.id, err, clock()))
      }
    }
    if (attempted || previous == null) {
      const at = stampOf(clock())
      const record: DataLastRun = { at, state, summary: cut(summary, DATA_RUN_SUMMARY_MAX), lastOkAt: state === 'ok' ? at : (previous?.lastOkAt ?? null) }
      setSetting(`${DATA_LAST_RUN_KEY}${spec.id}`, record)
    }
    ctx.log(`${spec.id} [${state}] ${summary}`)
    results.push({ id: spec.id, state, summary })
  }
  ctx.progress(1, 'procurement data: done')
  const report: RefreshReport = { summary: summarize(results), results }
  if (results.every((r) => r.state === 'failed')) throw new RefreshAllFailedError(report)
  return report
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

const isReleaseSource = (id: DataSourceId): id is DataSourceId & ReleaseSource => id === 'wasde' || id === 'psd' || id === 'nass'
const isDocumentSource = (id: DataSourceId): id is DataSourceId & DocumentSource => id === 'gain' || id === 'sra'

/** What a source has put in the store: its catalog series (summed), its release rows, its documents. */
function storedOf(id: DataSourceId): DataSourceStored {
  const ids = PROC_SERIES.filter((s) => s.source === id).map((s) => s.id)
  const statuses = ids.map((sid) => seriesStatus(sid))
  const froms = statuses.map((s) => s.from).filter((d): d is string => d != null)
  const tos = statuses.map((s) => s.to).filter((d): d is string => d != null)
  const series = ids.length === 0 ? null : { rows: statuses.reduce((sum, s) => sum + s.rows, 0), from: froms.sort()[0] ?? null, to: tos.sort().at(-1) ?? null, ids: statuses }
  const releases = isReleaseSource(id) ? { rows: countReleases(id), latestVintage: latestVintage(id) } : null
  let documents: DataSourceStored['documents'] = null
  if (isDocumentSource(id)) {
    const docs = listDocuments(id)
    documents = { count: docs.length, latestPublishedAt: docs.map((d) => d.publishedAt).filter((d): d is string => d != null).sort().at(-1) ?? null }
  }
  return { series, releases, documents }
}

/**
 * Every source at `now`: its last-run record (its last attempt), the hours since its last ok run
 * (one decimal; null before any), stale (no ok run yet, or older than twice the cadence — a
 * skipped run never moves the age, so no source reads fresh on a skip), what it has stored, the
 * next WASDE release for wasde and the notice that comes with NASS and GAIN data. Reads only.
 */
export function dataStatus(now: Date = new Date()): DataSourceStatus[] {
  const t = now.getTime()
  if (!Number.isFinite(t)) throw new RangeError('dataStatus: now must be a valid Date')
  return DATA_SOURCES.map((spec) => {
    const lastRun = readLastRun(spec.id)
    const okMs = lastRun?.lastOkAt == null ? NaN : Date.parse(lastRun.lastOkAt)
    const hours = Number.isFinite(okMs) ? Math.max(0, (t - okMs) / HOUR_MS) : null
    return {
      id: spec.id,
      label: spec.label,
      cadenceHours: spec.cadenceHours,
      network: spec.network,
      lastRun,
      ageHours: hours == null ? null : Math.round(hours * 10) / 10,
      stale: hours == null || hours > 2 * spec.cadenceHours,
      stored: storedOf(spec.id),
      nextRelease: spec.id === 'wasde' ? trackedReleaseState('wasde', now).next : null,
      notice: spec.id === 'nass' ? NASS_NOTICE : spec.id === 'gain' ? GAIN_NOTICE : null,
    }
  })
}
