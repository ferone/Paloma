// HTTP surface of the procurement data layer (Stage 7), mounted at /api/procurement/data by
// ../router.ts AFTER its ensureProcurement middleware: so behind requireModule('procurement') and,
// for the two calendar writes, behind the admin PIN pre-registered in server/routes/index.ts (PUT
// and DELETE /api/procurement/data/calendar); nothing here checks the PIN. Decisions a reader
// must know:
// - createDataRouter(wrap) takes the module's error wrapper as a PARAMETER: importing it from
//   ../router.js would be an import cycle evaluated while the routes are defined. A local layer
//   maps the data repository's ProcDataError (a bound or a row it refuses) to 400 invalid with its
//   message — 409 conflict when it carries a SQLite constraint code — before handing every other
//   error to wrap (ZodError 400 with the issues, JobBusyError 409, anything else 500).
// - Every read answers ONE shape (shared/procurement/dataApi.ts) with `empty`: null, or { message,
//   action } naming the command or the Data Center path that fills it — or saying that no command
//   does (PSD sugar; an empty calendar window, whose rows are the publishers' schedules). An empty
//   store is never a 404; a 404 is an unknown id (a series outside the catalog and the referenced
//   ids, a PSD commodity without a code, a document key not stored).
// - Reads only, except POST /refresh (it starts the job: 202, or 409 while a run is in progress;
//   GET /status and Data Center → Jobs follow it) and the two calendar writes. Replacing tentative
//   placeholders with a publisher's verified dates is TWO calls, in this order: PUT /calendar with
//   the verified rows (tentative false) FIRST, then DELETE /calendar?source=usda&report=WASDE&from=…
//   &to=… (tentativeOnly defaults to true) for the placeholders they replace. The seed skips a
//   placeholder whose window holds a verified row of its report, so the deletion survives the next
//   boot; a placeholder deleted with no verified row in its window comes back on the next boot.
// - The two calendar writes are audited like the module's other reference-row writes
//   (proc_audit_log through ../repo.ts auditProc, inside the write's transaction): entity
//   'release_calendar', entity id '<source>:<report>', actor admin. PUT writes one audit row per
//   publisher / report it wrote, with the rows stored at those instants before (null when there
//   were none: action 'create', else 'update') and after; DELETE one per publisher / report it
//   removed rows of (action 'update', the log has no delete), with those rows and the filter, and
//   none when it removed nothing. The rows before are read OUTSIDE the transaction: data/repo.ts
//   seeds the calendar once per connection and sets that flag only outside a transaction, so a
//   first seed run inside one would let the next read seed again and bring back the placeholders a
//   DELETE had just removed.
// - GET /releases: the rows of one series key under the filters (readReleases: availableAt is the
//   leakage-safe view, a bare date the START of that UTC day), or the series keys of a source;
//   neither is a 400, and so are the row filters without a key and a key outside the release
//   namespaces (WASDE:, PSD:, NASS:).
// - GET /releases/wasde/latest: the latest vintage visible at the as-of (latestWasdeVintage), the
//   vintage before it, and per table of WASDE_SELECTION that the vintage carries its three
//   marketing years × the attribute rows (the selection's order, the stocks-to-use ratio last),
//   each cell with the prior vintage's value for the same marketing year and the change; `next`
//   and `release` are the WASDE calendar state at the as-of (now without one). An as-of the schema
//   reads but whose offset carries it outside the years the calendar holds (0000–9999 UTC) is a 400.
// - GET /releases/psd/:commodity: psdBalance at the as-of (the last six market years) and the
//   revision history of the latest one for Production, Imports, Domestic Consumption, Feed Dom.
//   Consumption and Ending Stocks where stored; a vintage published after the cut is left out.
//   PSD sugar sits only in the all-data file, which the refresh does not read: its empty state says so.
import { Router, type Request, type Response } from 'express'
import type { Provenance } from '../../../shared/api.js'
import {
  MACRO_REFRESH_ACTION,
  PSD_BALANCE_YEARS,
  PSD_REVISION_ATTRIBUTES,
  WASDE_LATEST_YEARS,
  calendarDeleteQuerySchema,
  dataRefreshAction,
  isDataSourceId,
  psdQuerySchema,
  refreshBodySchema,
  releaseAction,
  type CalendarDeleteResult,
  type CalendarWriteResult,
  type DataCalendarResponse,
  type DataEmpty,
  type DataReleaseState,
  type DataSeriesEntry,
  type DataSeriesListResponse,
  type DataSeriesResponse,
  type DataStatusResponse,
  type DocumentResponse,
  type DocumentsResponse,
  type PsdBalanceResponse,
  type PsdRevisionView,
  type RefreshAccepted,
  type ReleasesResponse,
  type WasdeColumn,
  type WasdeLatestResponse,
  type WasdeRowView,
  type WasdeTableView,
  type WasdeVintageRef,
} from '../../../shared/procurement/dataApi.js'
import {
  RELEASE_KEY_PREFIX,
  RELEASE_SOURCES,
  asOfQuerySchema,
  calendarPutSchema,
  calendarQuerySchema,
  documentsQuerySchema,
  releaseInstant,
  releasesQuerySchema,
  seriesQuerySchema,
  type CalendarRow,
  type ReleaseSource,
} from '../../../shared/procurement/releases.js'
import { PROC_REFERENCED_SERIES, PROC_SERIES, procSeries, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import { jobStatus, runJob } from '../../jobs/registry.js'
import { JOB_DATA_REFRESH } from '../jobs.js'
import { auditProc, withTransaction } from '../repo.js'
import { calendarView, trackedReleaseState } from './calendar.js'
import { GAIN_NOTICE } from './gain.js'
import { PSD_CODES, psdBalance, psdSeriesKey, revisionHistory, type PsdCommodity } from './psd.js'
import { dataStatus } from './refresh.js'
import { ProcDataError, deleteCalendarRows, getDocument, listCalendar, listDocuments, readReleases, readSeries, releaseSeriesKeys, releaseVintages, seriesStatus, upsertCalendarRows } from './repo.js'
import { STOCKS_TO_USE, WASDE_REPORT, WASDE_SELECTION, WASDE_SOURCE, latestWasdeVintage, wasdeSeriesKey } from './wasde.js'

export type DataRouteHandler = (req: Request, res: Response) => unknown
/** The module's error wrapper (../router.ts `wrap`), handed in to avoid the import cycle (header). */
export type DataRouteWrap = (fn: DataRouteHandler) => (req: Request, res: Response) => Promise<void>

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
/** The query as strings (a repeated key keeps its first value) for the zod query schemas. */
const query = (req: Request): Record<string, string | undefined> => Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, str(Array.isArray(v) ? v[0] : v)]))
const provenance = (source: string, asOf: string | null, note?: string): Provenance => ({ source, asOf, ...(note ? { note } : {}) })
/** The newest date part among dated values; null when none. */
const latestDate = (dates: readonly (string | null | undefined)[]): string | null => dates.reduce<string | null>((m, d) => (d && (!m || d.slice(0, 10) > m) ? d.slice(0, 10) : m), null)
const invalid = (res: Response, message: string): void => void res.status(400).json({ error: 'invalid', message })
/** The release source whose namespace a series key is in; null outside the three. */
const keySource = (key: string): ReleaseSource | null => RELEASE_SOURCES.find((s) => key.startsWith(RELEASE_KEY_PREFIX[s])) ?? null
const vintageRef = (v: { vintage: string; pubTimestamp: string }): WasdeVintageRef => ({ number: v.vintage, releaseDate: v.pubTimestamp.slice(0, 10), pubTimestamp: v.pubTimestamp })

/** The audit entity of the two calendar writes (header): proc_release_calendar's noun. */
const CALENDAR_AUDIT_ENTITY = 'release_calendar'

/** Calendar rows grouped by '<source>:<report>' (the audit entity id), in first-seen order. */
function byReport(rows: readonly CalendarRow[]): Map<string, CalendarRow[]> {
  const out = new Map<string, CalendarRow[]>()
  for (const r of rows) {
    const key = `${r.source}:${r.report}`
    const group = out.get(key)
    if (group) group.push(r)
    else out.set(key, [r])
  }
  return out
}

/** The WASDE vintage published just before `number` (by stamp); null for the first stored. */
function priorWasdeVintage(number: string): WasdeVintageRef | null {
  const all = releaseVintages(WASDE_SOURCE, WASDE_REPORT)
  const i = all.findIndex((v) => v.vintage === number)
  return i > 0 ? vintageRef(all[i - 1]) : null
}

/** The selection's tables in one vintage against the prior one (header); a table the vintage does not carry is left out. */
function wasdeTables(vintage: string, prior: string | null): WasdeTableView[] {
  const tables: WasdeTableView[] = []
  for (const sel of WASDE_SELECTION) {
    const attributes = [...sel.attributes.map((a) => ({ name: a.name, ratio: false })), ...(sel.stocksToUse ? [{ name: STOCKS_TO_USE, ratio: true }] : [])]
    const read = attributes
      .map((a) => {
        const key = wasdeSeriesKey(sel.commodity, sel.region, a.name)
        return { ...a, key, now: readReleases(key, { vintage }), before: prior == null ? [] : readReleases(key, { vintage: prior }) }
      })
      .filter((r) => r.now.length > 0)
    if (read.length === 0) continue
    const byDate = new Map<string, WasdeColumn>()
    for (const r of read) {
      for (const row of r.now) {
        const flag = typeof row.meta.projEstFlag === 'string' && row.meta.projEstFlag.trim() !== '' ? row.meta.projEstFlag.trim() : null
        const column = byDate.get(row.effectiveDate)
        if (!column) byDate.set(row.effectiveDate, { marketYear: typeof row.meta.marketYear === 'string' ? row.meta.marketYear : row.effectiveDate, effectiveDate: row.effectiveDate, flag })
        else if (column.flag == null && flag) column.flag = flag
      }
    }
    const columns = [...byDate.values()].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)).slice(-WASDE_LATEST_YEARS)
    const rows: WasdeRowView[] = read
      .map((r) => {
        const now = new Map(r.now.map((x) => [x.effectiveDate, x.value]))
        const before = new Map(r.before.map((x) => [x.effectiveDate, x.value]))
        const cells = columns.map((c) => {
          const value = now.get(c.effectiveDate) ?? null
          const was = before.get(c.effectiveDate) ?? null
          return { value, prior: was, change: value != null && was != null ? Number((value - was).toFixed(6)) : null }
        })
        return { attribute: r.name, unit: r.now.find((x) => x.unit != null)?.unit ?? null, key: r.key, ratio: r.ratio, cells }
      })
      .filter((row) => row.cells.some((c) => c.value != null))
    if (rows.length > 0) tables.push({ commodity: sel.commodity, region: sel.region, title: sel.table, columns, rows })
  }
  return tables
}

/**
 * The data layer's router (header). `wrap` is the module's error wrapper (../router.ts); the
 * caller mounts the result at /data after its ensureProcurement middleware.
 */
export function createDataRouter(wrap: DataRouteWrap): Router {
  const router = Router()

  /** The data repository's refusals (header), then the module's mapping. */
  const route = (fn: DataRouteHandler) =>
    wrap(async (req, res) => {
      try {
        await fn(req, res)
      } catch (err) {
        if (!(err instanceof ProcDataError)) throw err
        const conflict = err.code != null
        res.status(conflict ? 409 : 400).json({ error: conflict ? 'conflict' : 'invalid', message: err.message, ...(conflict ? { code: err.code } : {}) })
      }
    })

  // --- Series ------------------------------------------------------------------------------

  router.get(
    '/series',
    route((_req, res) => {
      const entry = (id: string, spec: ProcSeriesSpec | null): DataSeriesEntry => ({ id, referenced: spec == null, spec, status: seriesStatus(id) })
      const series = [...PROC_SERIES.map((s) => entry(s.id, s)), ...PROC_REFERENCED_SERIES.map((id) => entry(id, null))]
      const catalog = series.filter((e) => !e.referenced)
      const stored = catalog.filter((e) => e.status.rows > 0)
      const out: DataSeriesListResponse = {
        series,
        provenance: provenance('macro_series · shared/procurement/series.ts', latestDate(stored.map((e) => e.status.to)), `${stored.length} of ${catalog.length} catalog series hold points; the ${PROC_REFERENCED_SERIES.length} referenced ids are the macro domain's (read, never written here)`),
        empty: stored.length > 0 ? null : { message: 'No procurement series is stored yet', action: dataRefreshAction() },
      }
      res.json(out)
    }),
  )

  router.get(
    '/series/:id',
    route((req, res) => {
      const id = String(req.params.id)
      const spec = procSeries(id) ?? null
      const referenced = spec == null && PROC_REFERENCED_SERIES.includes(id)
      if (spec == null && !referenced) return res.status(404).json({ error: 'not_found', message: `series ${id} is neither a procurement catalog series (PROC_SERIES) nor a referenced macro series` })
      const q = seriesQuerySchema.parse(query(req))
      const status = seriesStatus(id)
      const points = readSeries(id, q.from).map((p) => ({ date: p.date, value: p.value, source: p.source }))
      const action = spec == null ? MACRO_REFRESH_ACTION : isDataSourceId(spec.source) ? dataRefreshAction(spec.source) : dataRefreshAction()
      const empty: DataEmpty | null =
        points.length > 0 ? null : { message: status.rows > 0 ? `No ${id} point on or after ${q.from} (${status.rows} stored, ${status.from} → ${status.to})` : `No ${id} point is stored yet`, action }
      const out: DataSeriesResponse = {
        id,
        referenced,
        meta: spec,
        status,
        from: q.from ?? null,
        points,
        provenance: provenance(
          spec ? `${spec.label} (${spec.url})` : `macro_series ${id} (macro domain)`,
          points.at(-1)?.date ?? null,
          spec ? `${spec.description}; a value is usable ${spec.publicationLagDays} days after its stored date` : 'Owned and refreshed by the macro domain; read here, never written',
        ),
        empty,
      }
      res.json(out)
    }),
  )

  // --- Releases ----------------------------------------------------------------------------

  router.get(
    '/releases',
    route((req, res) => {
      const q = releasesQuerySchema.parse(query(req))
      if (q.seriesKey == null && q.source == null) return invalid(res, 'pass seriesKey (the rows of one series) or source (wasde | psd | nass: the series keys it holds)')
      if (q.seriesKey == null) {
        if (q.availableAt != null || q.vintage != null || q.from != null || q.to != null) return invalid(res, 'availableAt, vintage, from and to filter the rows of one series: pass seriesKey')
        const source = q.source as ReleaseSource
        const keys = releaseSeriesKeys(source)
        const out: ReleasesResponse = {
          seriesKey: null,
          source,
          rows: [],
          seriesKeys: keys,
          provenance: provenance(`proc_releases (${source})`, null, `${keys.length} series keys`),
          empty: keys.length > 0 ? null : { message: `No ${source} release is stored yet`, action: releaseAction(source) },
        }
        return res.json(out)
      }
      const source = keySource(q.seriesKey)
      if (source == null) return invalid(res, `${q.seriesKey} is not a release series key (they start with ${RELEASE_SOURCES.map((s) => RELEASE_KEY_PREFIX[s]).join(', ')})`)
      if (q.source != null && q.source !== source) return invalid(res, `${q.seriesKey} is not a ${q.source} series key (those start with ${RELEASE_KEY_PREFIX[q.source]})`)
      const rows = readReleases(q.seriesKey, { availableAt: q.availableAt, vintage: q.vintage, from: q.from, to: q.to })
      const view = q.availableAt != null ? `the latest vintage per effective date published on or before ${releaseInstant(q.availableAt, 'asOf')}` : q.vintage != null ? `vintage ${q.vintage}` : 'every stored vintage'
      const range = q.from != null || q.to != null ? `, effective ${q.from ?? '…'} → ${q.to ?? '…'}` : ''
      const out: ReleasesResponse = {
        seriesKey: q.seriesKey,
        source,
        rows,
        seriesKeys: [],
        provenance: provenance(`proc_releases (${source})`, latestDate(rows.map((r) => r.pubTimestamp)), `${view}${range}`),
        empty: rows.length > 0 ? null : { message: `No ${q.seriesKey} row is stored for ${view}${range}`, action: releaseAction(source) },
      }
      res.json(out)
    }),
  )

  router.get(
    '/releases/wasde/latest',
    route((req, res) => {
      const q = asOfQuerySchema.parse(query(req))
      const asOf = q.asOf ?? q.availableAt
      let release: DataReleaseState
      if (asOf == null) release = trackedReleaseState('wasde', new Date())
      else {
        try {
          release = trackedReleaseState('wasde', asOf)
        } catch (err) {
          // The schema reads the value, but its offset carries it outside the years the calendar holds (calendar.ts refuses it).
          if (err instanceof RangeError) return invalid(res, `the as-of ${asOf} cannot be placed on the release calendar: ${err.message}`)
          throw err
        }
      }
      const cut = asOf == null ? null : releaseInstant(asOf, 'asOf')
      const latest = latestWasdeVintage(asOf)
      const prior = latest ? priorWasdeVintage(latest.number) : null
      const out: WasdeLatestResponse = {
        asOf: cut,
        vintage: latest,
        prior,
        tables: latest ? wasdeTables(latest.number, prior?.number ?? null) : [],
        release,
        next: release.next,
        provenance: provenance(
          'proc_releases (USDA WASDE, OCE CSV)',
          latest?.releaseDate ?? null,
          latest ? `WASDE-${latest.number}, published ${latest.pubTimestamp}${prior ? `, against WASDE-${prior.number}` : '; no earlier vintage is stored'}` : undefined,
        ),
        empty: latest ? null : { message: cut ? `No WASDE vintage published on or before ${cut} is stored` : 'No WASDE vintage is stored yet', action: releaseAction('wasde') },
      }
      res.json(out)
    }),
  )

  router.get(
    '/releases/psd/:commodity',
    route((req, res) => {
      const commodity = String(req.params.commodity)
      if (!Object.hasOwn(PSD_CODES, commodity)) return res.status(404).json({ error: 'not_found', message: `no PSD commodity ${commodity} (the codes held: ${Object.keys(PSD_CODES).join(', ')})` })
      const code = PSD_CODES[commodity as PsdCommodity]
      const q = psdQuerySchema.parse(query(req))
      const country = q.country ?? 'RP'
      const asOf = q.asOf ?? q.availableAt
      const cut = asOf == null ? null : releaseInstant(asOf, 'asOf')
      const years = psdBalance(code, country, asOf).slice(-PSD_BALANCE_YEARS)
      const last = years.at(-1) ?? null
      const attributes: Record<string, PsdRevisionView[]> = {}
      if (last) {
        for (const attribute of PSD_REVISION_ATTRIBUTES) {
          if (!(attribute in last.attributes)) continue
          const revisions = revisionHistory(psdSeriesKey(code, country, attribute), last.marketYear).filter((r) => cut == null || r.pubTimestamp <= cut)
          if (revisions.length > 0) attributes[attribute] = revisions
        }
      }
      const sugar = code === PSD_CODES.sugar
      const empty: DataEmpty | null =
        years.length > 0
          ? null
          : sugar
            ? { message: `No PSD sugar balance for ${country} is stored: sugar is only in the PSD all-data file, which ${JOB_DATA_REFRESH} does not read`, action: 'No command fills it: the PSD refresh reads only the grains and oilseeds downloads' }
            : { message: cut ? `No PSD ${commodity} balance for ${country} published on or before ${cut} is stored` : `No PSD ${commodity} balance for ${country} is stored yet`, action: releaseAction('psd') }
      const out: PsdBalanceResponse = {
        commodity,
        code,
        country,
        asOf: cut,
        years,
        revisions: { marketYear: last?.marketYear ?? null, attributes },
        provenance: provenance(
          'proc_releases (USDA FAS PSD bulk files)',
          latestDate(years.flatMap((y) => Object.values(y.attributes).map((c) => c.pubTimestamp))),
          `${commodity} (${code}) for ${country}: the latest vintage of each cell${cut ? ` published on or before ${cut}` : ''}; a vintage without a verified WASDE date is stamped on the 13th of its month`,
        ),
        empty,
      }
      res.json(out)
    }),
  )

  // --- Calendar -------------------------------------------------------------------------------

  router.get(
    '/calendar',
    route((req, res) => {
      const q = calendarQuerySchema.parse(query(req))
      const view = calendarView(new Date(), q)
      const scope = [q.source, q.report].filter((x): x is string => x != null).join(' ')
      const out: DataCalendarResponse = {
        ...view,
        provenance: provenance('proc_release_calendar', view.now.slice(0, 10), "Seeded from the publishers' schedules; a tentative row is a placeholder from the publisher's pattern and never gates a decision"),
        empty:
          view.rows.length > 0
            ? null
            : {
                message: `No release${scope ? ` of ${scope}` : ''} is scheduled between ${view.from ?? 'the first row'} and ${view.to ?? 'the last row'}`,
                action: "No command fills the calendar: it holds the publishers' announced schedules, and an administrator adds verified dates with the admin PIN",
              },
      }
      res.json(out)
    }),
  )

  router.put(
    '/calendar',
    route((req, res) => {
      const body = calendarPutSchema.parse(req.body)
      const rows: CalendarRow[] = body.rows.map((r) => ({ source: r.source, report: r.report, releaseAt: r.releaseAt, label: r.label, tentative: r.tentative, note: r.note }))
      const keys = new Set(rows.map((r) => `${r.source}\u0000${r.report}\u0000${releaseInstant(r.releaseAt)}`))
      const atKeys = (): CalendarRow[] => listCalendar().filter((r) => keys.has(`${r.source}\u0000${r.report}\u0000${r.releaseAt}`))
      // The rows stored at those instants before the write, read OUTSIDE the transaction (header).
      const before = byReport(atKeys())
      const out = withTransaction((): CalendarWriteResult => {
        const written = upsertCalendarRows(rows)
        const after = atKeys()
        for (const [entityId, group] of byReport(after)) {
          const was = before.get(entityId) ?? null
          auditProc({ entity: CALENDAR_AUDIT_ENTITY, entityId, action: was ? 'update' : 'create', actorPersona: 'admin', before: was ? { rows: was } : null, after: { rows: group } })
        }
        return { written, rows: after }
      })
      res.json(out)
    }),
  )

  router.delete(
    '/calendar',
    route((req, res) => {
      const q = calendarDeleteQuerySchema.parse(query(req))
      const tentativeOnly = q.tentativeOnly ?? true
      const from = q.from == null ? null : releaseInstant(q.from, 'start')
      const to = q.to == null ? null : releaseInstant(q.to, 'end')
      // The rows the delete removes (the same filter), read OUTSIDE the transaction (header).
      const removed = byReport(listCalendar({ source: q.source, report: q.report, from: q.from, to: q.to }).filter((r) => !tentativeOnly || r.tentative))
      const deleted = withTransaction(() => {
        const n = deleteCalendarRows({ source: q.source, report: q.report, from: q.from, to: q.to, tentativeOnly })
        for (const [entityId, group] of removed) {
          auditProc({ entity: CALENDAR_AUDIT_ENTITY, entityId, action: 'update', actorPersona: 'admin', before: { rows: group }, after: null, context: { deleted: group.length, from, to, tentativeOnly } })
        }
        return n
      })
      const out: CalendarDeleteResult = { deleted, source: q.source, report: q.report ?? null, from, to, tentativeOnly }
      res.json(out)
    }),
  )

  // --- Status, documents, refresh ----------------------------------------------------------------

  router.get(
    '/status',
    route((_req, res) => {
      const now = new Date()
      const sources = dataStatus(now)
      const job = jobStatus(JOB_DATA_REFRESH)
      const out: DataStatusResponse = {
        now: releaseInstant(now.toISOString(), 'asOf'),
        sources,
        job: job ? { name: job.name, state: job.state, startedAt: job.startedAt, finishedAt: job.finishedAt, message: job.message, progress: job.progress ?? null } : null,
        provenance: provenance(
          'settings procurement.data.lastRun.<id> · macro_series · proc_releases · proc_documents',
          latestDate(sources.map((s) => s.lastRun?.at)),
          'A source is stale before its first ok run and once that run is older than twice its cadence; a skipped run never makes it fresh',
        ),
        empty: sources.some((s) => s.lastRun != null) ? null : { message: 'The procurement data refresh has not run yet', action: dataRefreshAction() },
      }
      res.json(out)
    }),
  )

  router.get(
    '/documents',
    route((req, res) => {
      const q = documentsQuerySchema.parse(query(req))
      const rows = listDocuments(q.source)
      const what = q.source === 'gain' ? 'GAIN report' : q.source === 'sra' ? 'SRA bulletin' : 'GAIN report or SRA bulletin'
      const out: DocumentsResponse = {
        source: q.source ?? null,
        rows,
        provenance: provenance('proc_documents', latestDate(rows.map((r) => r.publishedAt)), rows.some((r) => r.source === 'gain') ? GAIN_NOTICE : undefined),
        empty: rows.length > 0 ? null : { message: `No ${what} is stored yet`, action: dataRefreshAction(q.source) },
      }
      res.json(out)
    }),
  )

  router.get(
    '/documents/:docKey',
    route((req, res) => {
      const docKey = String(req.params.docKey)
      const document = getDocument(docKey)
      if (!document) return res.status(404).json({ error: 'not_found', message: `document ${docKey} is not stored` })
      const out: DocumentResponse = {
        document,
        notice: document.source === 'gain' ? GAIN_NOTICE : null,
        provenance: provenance(`proc_documents (${document.url})`, document.publishedAt?.slice(0, 10) ?? null, `fetched ${document.fetchedAt}; sha256 ${document.sha256}`),
        empty: null,
      }
      res.json(out)
    }),
  )

  router.post(
    '/refresh',
    route((req, res) => {
      const body = refreshBodySchema.parse(req.body ?? {})
      const status = runJob(JOB_DATA_REFRESH, body)
      const out: RefreshAccepted = { job: status.name, state: status.state, startedAt: status.startedAt }
      res.status(202).json(out)
    }),
  )

  return router
}
