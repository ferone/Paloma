// PSA OpenSTAT (PxWeb) refresh for the procurement catalog (Stage 7): every PROC_SERIES entry whose
// fetch kind is 'pxweb' — yellow corn farmgate, swine / broiler / layer inventories, hog and
// broiler farmgate — POSTed through the adapter core's pxweb client (fetchPxTable, one request per
// series because each pins its own Commodity / Classification / Animal Type), parsed from json-stat2
// with parseJsonStat2 and written to macro_series under source 'psa'. Decisions a reader must know:
// - The time kind follows the catalog frequency ('quarterly' → first day of the quarter's first
//   month, else the first of the month); a period label the parser cannot read THROWS on purpose
//   (the live PSA labels are unverified) — the job records the error for that series and the
//   fix is one label pattern in pxweb.ts, never a silent skip.
// - Per-series isolation (the macro refreshFred precedent): a failing table is recorded as
//   'error: …' while the others are written; the refresh throws only when no series succeeded;
//   an OfflineError is rethrown at once. psa.gov.ph requests are spaced 1 s apart by procFetch.
// - `since` / `force` do not apply: each query returns the table's whole span.
import type { JobContext } from '../../jobs/registry.js'
import { PROC_SERIES, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import type { RefreshOpts } from './fredSeries.js'
import { isOfflineError } from './http.js'
import { fetchPxTable, parseJsonStat2 } from './pxweb.js'
import { upsertSeries } from './repo.js'

type PxSpec = ProcSeriesSpec & { fetch: { kind: 'pxweb'; table: string; query: Record<string, string[]>; valueKey?: string } }

/** The catalog entries this adapter serves, in catalog order. PURE. */
export function pxwebProcSpecs(): PxSpec[] {
  return PROC_SERIES.filter((s): s is PxSpec => s.fetch.kind === 'pxweb')
}

/** The json-stat2 time kind of a catalog series. PURE. */
export const pxTimeKind = (spec: Pick<ProcSeriesSpec, 'frequency'>): 'month' | 'quarter' => (spec.frequency === 'quarterly' ? 'quarter' : 'month')

/**
 * Refresh every pxweb-kind catalog series: fetchPxTable({ table, selection: query }) →
 * parseJsonStat2(js, { timeKind }) → upsertSeries(id, points, 'psa'). Returns one line with the
 * series written, point counts and date ranges, failures as 'error: …'; throws when no series
 * succeeded, OfflineError at once.
 */
export async function refreshPsa(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  const specs = pxwebProcSpecs()
  const results: string[] = []
  const errors: string[] = []
  let points = 0
  for (const [i, s] of specs.entries()) {
    ctx.progress(i / specs.length, `PSA ${s.id}`)
    try {
      const js = await fetchPxTable({ table: s.fetch.table, selection: s.fetch.query }, opts.fetchImpl)
      const pts = parseJsonStat2(js, { timeKind: pxTimeKind(s) })
      const n = upsertSeries(s.id, pts, 'psa')
      points += n
      results.push(n > 0 ? `${s.id} ${n} pts ${pts[0].date}→${pts[pts.length - 1].date}` : `${s.id} 0 pts`)
    } catch (err) {
      if (isOfflineError(err)) throw err
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${s.id}: ${msg}`)
      ctx.log(`psa: ${s.id} failed — ${msg}`)
    }
  }
  if (results.length === 0 && errors.length > 0) throw new Error(`psa: every series failed — ${errors.join(' · ')}`)
  return [`psa: ${results.length}/${specs.length} series · ${points} points`, ...results, ...errors.map((e) => `error: ${e}`)].join(' · ')
}
