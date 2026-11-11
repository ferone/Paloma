import 'dotenv/config'
import { dbPath } from '../db/client.js'
import type { JobContext } from '../jobs/registry.js'
import { PROC_COMMODITY_IDS, isProcCommodity, type ProcCommodityId } from '../../shared/procurement.js'
import type { DataSourceStored } from '../../shared/procurement/dataApi.js'
import { priceRunLine } from '../../shared/procurement/forecast.js'
import { upcomingReleases } from './data/calendar.js'
import { RefreshAllFailedError, dataStatus, refreshAll, type RefreshReport } from './data/refresh.js'
import { actualsLineText } from './forecast/actuals.js'
import { fanFor, scorecardFor } from './forecast/router.js'
import { DEFAULT_BUDGET_SEC, DEFAULT_FORECAST_LINES, hasPriceRun, runBacktest, runLiveForecast, scoreLive, type ForecastOutcome } from './forecast/service.js'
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
//   backtest [line=corn,soymeal] [budgetSec=1800]
//        npm run proc:backtest -- …  — the rolling-origin forecast backtest of each line
//        (forecast/service.ts runBacktest; about 2 min per line), then its h1-3 leaderboard
//        (rRMSE vs futures with its CI, DM/HLN p, origins) and the origins scored per horizon.
//   forecast [line=corn] [force=yes]
//        npm run proc:forecast -- …  — the monthly live forecast (runLiveForecast): 'already
//        forecast for <origin>' once a month is done (force=yes runs it again: the first vintage of
//        every key stays), 'waiting for settles through …' until its last sessions are stored; then
//        the fan of the stored vintages.
//   score [line=corn]
//        npm run proc:score -- …  — the actuals, then the live vintages due (scoreLive).
//   The forecast commands run line= (a comma list; commodity= is the same key, as the blueprint and
//   the Outlook's empty state write it; target= takes only price_usd), or without it the three lines
//   whose contract history passes 96 months: corn, milling_wheat, soymeal (the jobs run every
//   price-run line, sugar included). A line is run through its price run (feed_wheat →
//   milling_wheat); malt has none (a usage error). They spawn Python (ml/procurement/run.py) and write
//   the hand-off folder data/procurement/<database file name>/<line>/. Exit code 1 when a line failed.
//   They never register the jobs: a CLI process must not fail the server's running forecast runs at
//   start (jobs.ts). A server that boots during a CLI run (tsx watch restarts it on every save)
//   leaves that run alone: it carries no job_runs id, and only one still 'running' days after it
//   started (jobs.ts ORPHANED_RUN_HOURS) is failed at boot. A command and a Data Center job, or two
//   commands, never work in the same line folder at once: the folder lock (forecast/service.ts)
//   refuses the second, which prints '<line>: failed — the hand-off folder … is in use by process
//   <pid> …' and exits 1.
// Every command prints the database it reads or writes first (DB_PATH, default data/gold.db; set
// DB_PATH=data/demo.db for the demo database) and ensures the module's reference rows before
// anything else. Like the other CLIs it writes NO job_runs row, so the Data Center's "Last refresh"
// column only names runs made through the registry (Data Center → Jobs → Run now, POST
// /api/procurement/data/refresh). The per-source last-run records (procurement.data.lastRun.<id>)
// are written either way: the cadence gate, GET /api/procurement/data/status and the Drivers tab
// see a command-line run. OFFLINE=1 skips every network source; derived still runs. Nothing here
// decides anything: the logic is refresh.ts's and forecast/service.ts's, where the tests reach it.

const USAGE =
  'usage: npx tsx server/procurement/cli.ts data [source=fred,wasde] [force=yes] [backfill=yes] [since=YYYY-MM-DD] | status | calendar [days=30] | backtest [line=corn] [budgetSec=1800] | forecast [line=corn] [force=yes] | score [line=corn]   (npm run proc:data|proc:backtest|proc:forecast|proc:score -- … run those commands)'

/** The keys each command takes; anything else is a usage error (a misspelt `sources=` must not run every source). */
const COMMAND_KEYS: Readonly<Record<string, readonly string[]>> = {
  data: ['source', 'force', 'backfill', 'since'],
  status: [],
  calendar: ['days'],
  backtest: ['line', 'commodity', 'target', 'budgetSec'],
  forecast: ['line', 'commodity', 'target', 'force'],
  score: ['line', 'commodity', 'target'],
}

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

// ---------------------------------------------------------------------------
// The forecast commands
// ---------------------------------------------------------------------------

/** The run lines of a forecast command (header): line= or commodity= (a comma list), mapped to their price run; the default three without either. */
function forecastLines(args: Record<string, string>): ProcCommodityId[] {
  if (args.target !== undefined && args.target !== 'price_usd') throw new UsageError(`target=${args.target}: only price_usd is forecast`)
  if (args.line !== undefined && args.commodity !== undefined && args.line !== args.commodity) throw new UsageError('line= and commodity= are the same key: give one')
  const named = args.line ?? args.commodity
  if (named === undefined) return [...DEFAULT_FORECAST_LINES]
  const asked = named.split(',').map((s) => s.trim()).filter((s) => s !== '')
  if (asked.length === 0) throw new UsageError('line= needs at least one line, e.g. line=corn')
  const out: ProcCommodityId[] = []
  for (const l of asked) {
    if (!isProcCommodity(l)) throw new UsageError(`unknown line ${JSON.stringify(l)} (one of ${PROC_COMMODITY_IDS.join(', ')})`)
    const run = priceRunLine(l)
    if (!hasPriceRun(run)) throw new UsageError(`${l} has no listed future: no price forecast (a cost build-up applies)`)
    if (!out.includes(run)) out.push(run)
  }
  return out
}

const fixed = (x: number | null | undefined, digits: number): string => (x == null ? '—' : x.toFixed(digits))

/** Run one service call per line, printing each outcome; true when a line failed. */
async function perLine(lines: readonly ProcCommodityId[], fn: (line: ProcCommodityId) => Promise<ForecastOutcome>, after?: (o: ForecastOutcome) => void): Promise<boolean> {
  let failed = false
  for (const line of lines) {
    try {
      const out = await fn(line)
      console.log(out.message)
      after?.(out)
    } catch (err) {
      failed = true
      console.error(`${line}: failed — ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return failed
}

async function backtest(args: Record<string, string>): Promise<number> {
  const lines = forecastLines(args)
  let budgetSec = DEFAULT_BUDGET_SEC
  if (args.budgetSec !== undefined) {
    budgetSec = Number(args.budgetSec)
    if (args.budgetSec.trim() === '' || !Number.isFinite(budgetSec) || budgetSec <= 0 || budgetSec > 86_400) throw new UsageError(`budgetSec=${args.budgetSec}: a number of seconds above 0 and at most 86400`)
  }
  const failed = await perLine(
    lines,
    (line) => runBacktest(ctx, line, { budgetSec }),
    (out) => {
      if (out.state !== 'stored') return
      const card = scorecardFor(out.line)
      console.log(`${out.line}: leaderboard ${card.bucket} (expanding window; ${card.status}${card.message ? `: ${card.message}` : ''})`)
      console.table(
        card.leaderboard.map((r) => ({
          method: r.method,
          rrmseVsFutures: fixed(r.rrmseVsFutures, 3),
          ci: r.ci ? `${r.ci[0].toFixed(3)}–${r.ci[1].toFixed(3)}` : '—',
          dmP: fixed(r.dmP, 3),
          crpsSkill: fixed(r.crpsSkill, 3),
          cov80: fixed(r.coverage80, 2),
          n: r.n,
        })),
      )
      console.log(`${out.line}: origins scored per horizon ${Object.entries(card.originsScored).map(([h, n]) => `h${h} ${n}`).join(', ')}; gate ${Object.entries(card.validation).map(([h, s]) => `h${h} ${s}`).join(', ')}`)
    },
  )
  return failed ? 1 : 0
}

async function forecast(args: Record<string, string>): Promise<number> {
  const lines = forecastLines(args)
  const force = flag(args, 'force')
  const failed = await perLine(
    lines,
    (line) => runLiveForecast(ctx, line, { force }),
    (out) => {
      if (out.state !== 'stored' || out.origin == null) return
      const fan = fanFor(out.line, { origin: out.origin })
      console.table(fan.rows.map((r) => ({ h: r.h, month: r.targetMonth, method: r.method ?? '—', p10: fixed(r.p10, 1), p50: fixed(r.p50, 1), p90: fixed(r.p90, 1), futures: fixed(r.futures, 1), gate: r.validation })))
    },
  )
  return failed ? 1 : 0
}

async function score(args: Record<string, string>): Promise<number> {
  const out = await scoreLive(ctx, { lines: forecastLines(args) })
  console.log(`actuals as of ${out.asOf}: ${out.actuals.lines.map(actualsLineText).join(' · ')}`)
  for (const l of out.lines) (l.state === 'failed' ? console.error : console.log)(l.message)
  return out.lines.some((l) => l.state === 'failed') ? 1 : 0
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
  if (cmd === 'backtest') return backtest(args)
  if (cmd === 'forecast') return forecast(args)
  if (cmd === 'score') return score(args)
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
