// FRED adapter of the procurement catalog (Stage 7): every PROC_SERIES entry whose fetch kind is
// 'fred' — the IMF primary-commodity set (maize, HRW wheat, soybean meal, sugar, palm oil, rice),
// the deep-sea freight and grains PPIs and US Gulf diesel — pulled through the macro domain's
// fetchFredSeries (server/macro/fred.ts: the keyed JSON API when a FRED key is saved or set, else
// the keyless fredgraph.csv) and written to macro_series under source 'fred' with upsertSeries.
// Decisions a reader must know:
// - The network call still goes through procFetch: fetchFredSeries takes a fetch implementation,
//   and viaProcFetch() hands it one that calls procFetch (OfflineError under OFFLINE=1 at CALL
//   time, the plain client name FRED answers — http.ts PLAIN_UA_HOSTS: it never answers a claimed
//   browser — and credential-masked error messages: the FRED api_key travels in the query).
// - Incremental by default: a stored series is re-requested from its latest stored date (that
//   last point is upserted again, harmlessly); `force` restarts from FRED_HISTORY_FROM; `since`
//   names the start explicitly and wins over both.
// - PBARLUSDM is owned by the macro domain (PROC_REFERENCED_SERIES): it is not in the catalog's
//   fred entries and is skipped with a log line should it ever appear there, never written here.
// - Per-series isolation, the macro refreshFred precedent: a failing series is recorded in the
//   summary as 'error: …' while the others are written; the refresh throws only when NO series
//   succeeded, and an OfflineError is rethrown at once (every later series would be offline too).
// - Zero observations is never a legitimate answer for these series — an incremental pull
//   re-returns the stored latest point (cosd / observation_start are inclusive) and a full pull the
//   1990+ history — so a series that yields 0 points is recorded as an ERROR, not as written: a 200
//   whose body is not a FRED CSV (a text/plain outage notice) parses to nothing and must not mark
//   the source fresh. A `since` beyond the last observation is an operator error and reads the same.
import type { JobContext } from '../../jobs/registry.js'
import { env } from '../../lib/env.js'
import { fetchFredSeries } from '../../macro/fred.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { PROC_REFERENCED_SERIES, PROC_SERIES, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import { isOfflineError, procFetch } from './http.js'
import { latestSeriesDate, upsertSeries } from './repo.js'

/**
 * The options every series refresh of this layer takes: an injectable fetch (tests; nothing
 * reaches the network), an explicit start date (`since`, YYYY-MM-DD) and `force` (ignore the
 * stored history and refetch from the adapter's default start). Each adapter's doc says which of
 * the two it honours.
 */
export interface RefreshOpts {
  fetchImpl?: typeof fetch
  since?: string
  force?: boolean
}

/** Default start of a full FRED pull (the IMF monthly series begin in 1990). */
export const FRED_HISTORY_FROM = '1990-01-01'

type FredSpec = ProcSeriesSpec & { fetch: { kind: 'fred'; fredId: string } }

/** The catalog entries this adapter serves, in catalog order. PURE. */
export function fredProcSpecs(): FredSpec[] {
  return PROC_SERIES.filter((s): s is FredSpec => s.fetch.kind === 'fred')
}

function acceptOf(h: RequestInit['headers']): string | undefined {
  if (!h) return undefined
  if (h instanceof Headers) return h.get('accept') ?? undefined
  const entries = Array.isArray(h) ? h : Object.entries(h)
  return entries.find(([k]) => k.toLowerCase() === 'accept')?.[1]
}

/**
 * A fetch implementation for fetchFredSeries that routes through procFetch: the OFFLINE check at
 * call time, the User-Agent the host accepts (the plain client name for stlouisfed.org) and the
 * masked api_key in error messages come for free; a non-2xx
 * surfaces as procFetch's HttpError (fetchFredSeries never sees an `ok: false` response).
 */
export function viaProcFetch(fetchImpl?: typeof fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const res = await procFetch(url, { fetchImpl, accept: acceptOf(init?.headers ?? undefined) })
    return new Response(res.body, { status: res.status, headers: res.contentType ? { 'content-type': res.contentType } : {} })
  }) as typeof fetch
}

/** The observation start of one series: `since`, else the full history under `force`, else the latest stored date, else the full history. */
export function fredStartDate(id: string, opts: RefreshOpts): string {
  if (opts.since != null) {
    if (!isCalendarDate(opts.since)) throw new Error(`fred: since must be a calendar date (YYYY-MM-DD), got ${JSON.stringify(opts.since)}`)
    return opts.since
  }
  if (opts.force) return FRED_HISTORY_FROM
  return latestSeriesDate(id) ?? FRED_HISTORY_FROM
}

/**
 * Refresh every fred-kind catalog series: fetchFredSeries(fredId, { apiKey: env.fredKey || undefined,
 * from, fetchImpl }) → upsertSeries(id, points, 'fred'). Returns one line with the series written,
 * the point count, the date range and the transport ('api' with a key, 'csv' without); series
 * that failed — or yielded no observation — are listed as 'error: …'. Throws when no series
 * succeeded, and OfflineError at once.
 */
export async function refreshFredProcSeries(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  const specs = fredProcSpecs()
  const f = viaProcFetch(opts.fetchImpl)
  const results: string[] = []
  const errors: string[] = []
  let points = 0
  let first: string | null = null
  let last: string | null = null
  let via: 'api' | 'csv' | null = null
  for (const [i, s] of specs.entries()) {
    if (PROC_REFERENCED_SERIES.includes(s.fetch.fredId)) {
      ctx.log(`fred: skip ${s.id} — ${s.fetch.fredId} is owned by the macro domain (PROC_REFERENCED_SERIES)`)
      continue
    }
    ctx.progress(i / specs.length, `FRED ${s.fetch.fredId}`)
    try {
      const from = fredStartDate(s.id, opts)
      const r = await fetchFredSeries(s.fetch.fredId, { apiKey: env.fredKey || undefined, from, fetchImpl: f })
      via = r.via
      const n = upsertSeries(s.id, r.points, 'fred')
      if (n === 0) {
        const msg = `0 observations from ${from} (FRED answered with no parseable rows)`
        errors.push(`${s.id}: ${msg}`)
        ctx.log(`fred: ${s.id} failed — ${msg}`)
        continue
      }
      points += n
      const a = r.points[0].date
      const b = r.points[r.points.length - 1].date
      if (first == null || a < first) first = a
      if (last == null || b > last) last = b
      results.push(`${s.id} ${n} pts ${a}→${b}`)
    } catch (err) {
      if (isOfflineError(err)) throw err
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${s.id}: ${msg}`)
      ctx.log(`fred: ${s.id} failed — ${msg}`)
    }
  }
  if (results.length === 0 && errors.length > 0) throw new Error(`fred: every series failed — ${errors.join(' · ')}`)
  const head = `fred: ${results.length}/${specs.length} series · ${points} points${first && last ? ` · ${first} → ${last}` : ''}${via ? ` · via ${via}` : ''}`
  return [head, ...results, ...errors.map((e) => `error: ${e}`)].join(' · ')
}
