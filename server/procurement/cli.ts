import 'dotenv/config'
import { dbPath } from '../db/client.js'
import type { JobContext } from '../jobs/registry.js'
import type { DataSourceStored } from '../../shared/procurement/dataApi.js'
import { upcomingReleases } from './data/calendar.js'
import { RefreshAllFailedError, dataStatus, refreshAll, type RefreshReport } from './data/refresh.js'
import { ensureProcurement } from './repo.js'

// npx tsx server/procurement/cli.ts <command> key=value …   (key=value survives npm on Windows, unlike --flags)
//   data [source=fred,wasde] [force=yes] [backfill=yes] [since=YYYY-MM-DD]
//        npm run proc:data -- …  — every source that is due, or the named ones (data/refresh.ts
//        refreshAll, in its fixed order): the database path first, each source's full summary as
//        it ends ('<id> [<state>] …'), then one table row per source. Exit code 1 when any
//        selected source failed or nothing could run (an unknown source, a since that is not a
//        calendar date or lies after today's UTC date), else 0.
//   status
//        one row per source (data/refresh.ts dataStatus): its last run and state, the hours since
//        its last ok run, stale, what it has stored, the next WASDE release.
//   calendar [days=30]
//        the releases of the next `days` days (data/calendar.ts upcomingReleases); a number it
//        cannot use is a usage error.
// Every command prints the database it reads or writes first (DB_PATH, default data/gold.db; set
// DB_PATH=data/demo.db for the demo database) and ensures the module's reference rows before
// anything else. Like the other CLIs it writes NO job_runs row, so the Data Center's "Last refresh"
// column only names runs made through the registry (Data Center → Jobs → Run now, POST
// /api/procurement/data/refresh). The per-source last-run records (procurement.data.lastRun.<id>)
// are written either way: the cadence gate, GET /api/procurement/data/status and the Drivers tab
// see a command-line run. OFFLINE=1 skips every network source; derived still runs. Nothing here
// decides anything: the logic is refresh.ts's, where the tests reach it.

const USAGE =
  'usage: npx tsx server/procurement/cli.ts data [source=fred,wasde] [force=yes] [backfill=yes] [since=YYYY-MM-DD] | status | calendar [days=30]   (npm run proc:data -- … runs the data command)'

/** The keys each command takes; anything else is a usage error (a misspelt `sources=` must not run every source). */
const COMMAND_KEYS: Readonly<Record<string, readonly string[]>> = { data: ['source', 'force', 'backfill', 'since'], status: [], calendar: ['days'] }

class UsageError extends Error {}

const ctx: JobContext = {
  progress: (f, m) => m && console.log(`[${String(Math.round(f * 100)).padStart(3)}%] ${m}`),
  log: (m) => console.log(m),
  runId: null,
}

/** key=value pairs; a bare key reads as key=yes; a leading '--' is dropped. */
function parseArgs(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of argv) {
    const a = raw.replace(/^--/, '')
    const eq = a.indexOf('=')
    out[eq < 0 ? a : a.slice(0, eq)] = eq < 0 ? 'yes' : a.slice(eq + 1)
  }
  return out
}

function flag(args: Record<string, string>, key: string): boolean {
  const v = args[key]?.toLowerCase()
  if (v === undefined) return false
  if (v === 'yes' || v === 'true' || v === '1') return true
  if (v === 'no' || v === 'false' || v === '0') return false
  throw new UsageError(`${key}=${args[key]}: use ${key}=yes or ${key}=no`)
}

const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`)

function storedText(s: DataSourceStored): string {
  const parts: string[] = []
  if (s.series) parts.push(s.series.rows > 0 ? `${s.series.rows} points ${s.series.from} → ${s.series.to}` : '0 points')
  if (s.releases) parts.push(`${s.releases.rows} release rows${s.releases.latestVintage ? `, latest vintage ${s.releases.latestVintage.vintage} (${s.releases.latestVintage.pubTimestamp})` : ''}`)
  if (s.documents) parts.push(`${s.documents.count} documents${s.documents.latestPublishedAt ? `, latest ${s.documents.latestPublishedAt.slice(0, 10)}` : ''}`)
  return parts.join(' · ')
}

function printReport(report: RefreshReport): void {
  console.log(report.summary.slice(0, report.summary.indexOf(' — ')))
  console.table(report.results.map((r) => ({ id: r.id, state: r.state, summary: cut(r.summary, 120) })))
}

async function data(args: Record<string, string>): Promise<number> {
  let only: string[] | undefined
  if (args.source !== undefined) {
    only = args.source.split(',').map((s) => s.trim()).filter((s) => s !== '')
    if (only.length === 0) throw new UsageError('source= needs at least one source id, e.g. source=fred,wasde')
  }
  let report: RefreshReport
  try {
    report = await refreshAll(ctx, { only, force: flag(args, 'force'), backfill: flag(args, 'backfill'), since: args.since })
  } catch (err) {
    if (!(err instanceof RefreshAllFailedError)) throw err
    report = err.report
  }
  printReport(report)
  return report.results.some((r) => r.state === 'failed') ? 1 : 0
}

function status(): void {
  console.table(
    dataStatus().map((s) => ({
      id: s.id,
      state: s.lastRun?.state ?? 'never',
      lastRun: s.lastRun?.at ?? '—',
      ageHours: s.ageHours ?? '—',
      cadence: `${s.cadenceHours} h`,
      stale: s.stale,
      stored: storedText(s.stored),
      next: s.nextRelease ? `${s.nextRelease.label} ${s.nextRelease.releaseAt}${s.nextRelease.tentative ? ' (tentative)' : ''}` : '',
    })),
  )
}

function calendar(args: Record<string, string>): void {
  if (args.days === '') throw new UsageError('days= needs a number of days, e.g. days=30')
  const days = args.days === undefined ? 30 : Number(args.days)
  let rows
  try {
    rows = upcomingReleases(new Date(), days)
  } catch (err) {
    // Operator input the calendar cannot use (not a number, negative, a horizon past year 9999).
    if (err instanceof RangeError) throw new UsageError(err.message)
    throw err
  }
  if (rows.length === 0) console.log(`no release scheduled in the next ${days} days`)
  else console.table(rows.map((r) => ({ releaseAt: r.releaseAt, source: r.source, report: r.report, label: r.label, tentative: r.tentative })))
}

async function main(argv: readonly string[]): Promise<number> {
  const [cmd, ...rest] = argv
  if (cmd === undefined || !Object.hasOwn(COMMAND_KEYS, cmd)) throw new UsageError(cmd === undefined ? 'no command given' : `unknown command ${JSON.stringify(cmd)}`)
  const keys = COMMAND_KEYS[cmd]
  const args = parseArgs(rest)
  const unknown = Object.keys(args).filter((k) => !keys.includes(k))
  if (unknown.length > 0) throw new UsageError(`${cmd} does not take ${unknown.map((k) => `${k}=`).join(', ')}`)
  console.log(`database: ${dbPath()}`)
  ensureProcurement()
  if (cmd === 'data') return data(args)
  if (cmd === 'status') status()
  else calendar(args)
  return 0
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    if (err instanceof UsageError) console.error(USAGE)
    process.exitCode = 1
  },
)
