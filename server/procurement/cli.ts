import 'dotenv/config'
import { dbPath } from '../db/client.js'
import type { JobContext } from '../jobs/registry.js'
import { PROC_COMMODITY_IDS, isProcCommodity, type ProcCommodityId } from '../../shared/procurement.js'
import type { DataSourceStored } from '../../shared/procurement/dataApi.js'
import { priceRunLine } from '../../shared/procurement/forecast.js'
import { STRATEGY_LABEL, type StrategyBacktestResult } from '../../shared/procurement/strategy.js'
import { upcomingReleases } from './data/calendar.js'
import { RefreshAllFailedError, dataStatus, refreshAll, type RefreshReport } from './data/refresh.js'
import { actualsLineText } from './forecast/actuals.js'
import { fanFor, scorecardFor } from './forecast/router.js'
import { DEFAULT_BUDGET_SEC, DEFAULT_FORECAST_LINES, hasPriceRun, runBacktest, runLiveForecast, scoreLive, type ForecastOutcome } from './forecast/service.js'
import { BACKTEST_KINDS, MAX_BACKTEST_BUDGET_SEC, strategyBacktestLineText, strategyLineText, type BacktestKind } from './jobs.js'
import { ensureProcurement } from './repo.js'
import { MAX_PATHS, MIN_PATHS } from './risk.js'
import { runStrategyBacktest, type StrategyBacktestLineResult } from './strategy/backtest/engine.js'
import { backtestAttemptText } from './strategy/recommend.js'
import { getStrategyRun, readRecommendations, readStrategyBacktests, type StoredRecommendation } from './strategy/repo.js'
import { StrategyAsOfError, assertStrategyAsOf, runStrategy, type StrategyLineResult, type StrategyRunSummary } from './strategy/service.js'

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
//   backtest [kind=forecast|strategy|both] [line=corn,soymeal] [budgetSec=1800] [asOf=YYYY-MM-DD]
//        npm run proc:backtest -- …  — kind=forecast (the default): the rolling-origin forecast
//        backtest of each line (forecast/service.ts runBacktest; about 2 min per line), then its
//        h1-3 leaderboard (rRMSE vs futures with its CI, DM/HLN p, origins) and the origins scored
//        per horizon. kind=strategy: the strategy engine's decision backtest instead
//        (strategy/backtest/engine.ts runStrategyBacktest; under 90 s per line): every line with a
//        landed path — corn, milling wheat, feed wheat on its own lane, soybean meal — each its own
//        run, the others printing their explicit state; per line its status, run id and headline,
//        and each strategy's saving vs ratable (ladder_options too, options program Stage 7). kind=both: the two, the forecast one first.
//        budgetSec= is the forecast backtest's, asOf= the decision backtest's (today's UTC date when
//        omitted, never in the future): either one given to the other kind is a usage error.
//   forecast [line=corn] [force=yes] [uncalibrated=yes]
//        npm run proc:forecast -- …  — the monthly live forecast (runLiveForecast): 'already
//        forecast for <origin>' once a month is done (force=yes runs it again: the first vintage of
//        every key stays), 'waiting for settles through …' until its last sessions are stored; then
//        the fan of the stored vintages. A line without a calibrated backtest answers 'not forecast —
//        …' and stores nothing (the uncalibrated guard of forecast/service.ts, which the job shares;
//        exit 0, like the waiting state): run the backtest first, or uncalibrated=yes stores the
//        models' own bands for good.
//   score [line=corn]
//        npm run proc:score -- …  — the actuals, then the live vintages due (scoreLive).
//   strategy [line=corn,soymeal] [asOf=YYYY-MM-DD] [backtest=yes] [paths=10000]
//        npm run proc:strategy -- …  — the strategy engine (strategy/service.ts runStrategy): per
//        line one recommend run with its twelve recommendations M0..M11 clipped by policy, the CFaR
//        before and after them and the value-trigger alerts, then the procurement:strategy artifact.
//        Prints per line the run id, the strategy backtest its cards read (validation; a newer one
//        that stored no results is said beside it, as the card's chip says it) and the
//        twelve months — action, tonnes, instrument, confidence, validation, the approver tier — read
//        back from THAT run (never 'the latest': a backdated run is not the latest), then the run's
//        summary. backtest=yes runs the decision backtest of the same lines FIRST (the order the
//        gate needs: validation, confidence and the expected saving read it) and prints it as
//        backtest kind=strategy does. Without line= every line runs (one call); with it, one call
//        per line. asOf= defaults to today's UTC date; a future one is refused (a run dated in the
//        future would stay the latest and make every later run stale for the seam); paths= sets the
//        CFaR's simulation paths.
//   The forecast commands run line= (a comma list; commodity= is the same key, as the blueprint and
//   the Outlook's empty state write it; target= takes only price_usd), or without it the three lines
//   whose contract history passes 96 months: corn, milling_wheat, soymeal (the jobs run every
//   price-run line, sugar included). A line is run through its price run (feed_wheat →
//   milling_wheat); malt has none (a usage error). They spawn Python (ml/procurement/run.py) and write
//   the hand-off folder data/procurement/<database file name>/<line>/. The strategy commands (strategy,
//   backtest kind=strategy) take any line as named, feed wheat included, never mapped to a price run,
//   and spawn nothing. Exit code 1 when a line failed (a decision-backtest line answering its explicit
//   state — no history, no landed path, no decision backtest by design — is not a failure).
//   No command ever registers the jobs: a CLI process must not fail the server's running forecast or
//   strategy runs at start (jobs.ts). A server that boots during a CLI run (tsx watch restarts it on
//   every save) leaves that run alone: it carries no job_runs id, and only one still 'running' days
//   after it started (jobs.ts ORPHANED_RUN_HOURS) is failed at boot. A command and a Data Center job,
//   or two commands, never work in the same line folder at once: the folder lock
//   (forecast/service.ts) refuses the second, which prints '<line>: failed — the hand-off folder … is
//   in use by process <pid> …' and exits 1. The strategy commands write no folder; across processes
//   they only add insert-only runs.
// Every command prints the database it reads or writes first (DB_PATH, default data/gold.db; set
// DB_PATH=data/demo.db for the demo database) and ensures the module's reference rows before
// anything else — after the strategy and backtest commands' arguments are validated, so a usage
// error there writes nothing. Like the other CLIs it writes NO job_runs row, so the Data Center's "Last refresh"
// column only names runs made through the registry (Data Center → Jobs → Run now, POST
// /api/procurement/data/refresh). The per-source last-run records (procurement.data.lastRun.<id>)
// are written either way: the cadence gate, GET /api/procurement/data/status and the Drivers tab
// see a command-line run. OFFLINE=1 skips every network source; derived still runs. Nothing here
// decides anything: the logic is refresh.ts's, forecast/service.ts's and the strategy engine's, where
// the tests reach it; the argument parsers are exported for jobs.test.ts, and main() runs only when
// this file is the process entry (isCliEntry: any case, with or without the extension).

const USAGE =
  'usage: npx tsx server/procurement/cli.ts data [source=fred,wasde] [force=yes] [backfill=yes] [since=YYYY-MM-DD] | status | calendar [days=30] | backtest [kind=forecast|strategy|both] [line=corn] [budgetSec=1800] [asOf=YYYY-MM-DD] | forecast [line=corn] [force=yes] [uncalibrated=yes] | score [line=corn] | strategy [line=corn] [asOf=YYYY-MM-DD] [backtest=yes] [paths=10000]   (npm run proc:data|proc:backtest|proc:forecast|proc:score|proc:strategy -- … run those commands)'

/** The keys each command takes; anything else is a usage error (a misspelt `sources=` must not run every source). */
const COMMAND_KEYS: Readonly<Record<string, readonly string[]>> = {
  data: ['source', 'force', 'backfill', 'since'],
  status: [],
  calendar: ['days'],
  backtest: ['kind', 'line', 'commodity', 'target', 'budgetSec', 'asOf'],
  forecast: ['line', 'commodity', 'target', 'force', 'uncalibrated'],
  score: ['line', 'commodity', 'target'],
  strategy: ['line', 'commodity', 'asOf', 'backtest', 'paths'],
}

/** Operator input a command cannot use: main prints the message and the usage, exit code 1. */
export class UsageError extends Error {}

const ctx: JobContext = {
  progress: (f, m) => m && console.log(`[${String(Math.round(f * 100)).padStart(3)}%] ${m}`),
  log: (m) => console.log(m),
  runId: null,
}

const todayUtc = (): string => new Date().toISOString().slice(0, 10)

/** key=value pairs; a bare key reads as key=yes; a leading '--' is dropped. PURE. */
export function parseArgs(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of argv) {
    const a = raw.replace(/^--/, '')
    const eq = a.indexOf('=')
    out[eq < 0 ? a : a.slice(0, eq)] = eq < 0 ? 'yes' : a.slice(eq + 1)
  }
  return out
}

/** The command and its key=value arguments; an unknown command or a key the command does not take is a UsageError. PURE. */
export function parseCommand(argv: readonly string[]): { cmd: string; args: Record<string, string> } {
  const [cmd, ...rest] = argv
  if (cmd === undefined || !Object.hasOwn(COMMAND_KEYS, cmd)) throw new UsageError(cmd === undefined ? 'no command given' : `unknown command ${JSON.stringify(cmd)}`)
  const keys = COMMAND_KEYS[cmd]
  const args = parseArgs(rest)
  const unknown = Object.keys(args).filter((k) => !keys.includes(k))
  if (unknown.length > 0) throw new UsageError(`${cmd} does not take ${unknown.map((k) => `${k}=`).join(', ')}`)
  return { cmd, args }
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
// Arguments of the forecast and strategy commands (PURE: exported for jobs.test.ts)
// ---------------------------------------------------------------------------

/** The lines a command names: line= or commodity= (one key, a comma list), as given; null when neither is given. */
function namedLines(args: Record<string, string>): string[] | null {
  if (args.line !== undefined && args.commodity !== undefined && args.line !== args.commodity) throw new UsageError('line= and commodity= are the same key: give one')
  const named = args.line ?? args.commodity
  if (named === undefined) return null
  const asked = named.split(',').map((s) => s.trim()).filter((s) => s !== '')
  if (asked.length === 0) throw new UsageError('line= needs at least one line, e.g. line=corn')
  return asked
}

const unknownLine = (l: string): UsageError => new UsageError(`unknown line ${JSON.stringify(l)} (one of ${PROC_COMMODITY_IDS.join(', ')})`)

/** The run lines of a forecast command (header): line= or commodity= (a comma list), mapped to their price run; the default three without either. */
function forecastLines(args: Record<string, string>): ProcCommodityId[] {
  if (args.target !== undefined && args.target !== 'price_usd') throw new UsageError(`target=${args.target}: only price_usd is forecast`)
  const asked = namedLines(args)
  if (asked == null) return [...DEFAULT_FORECAST_LINES]
  const out: ProcCommodityId[] = []
  for (const l of asked) {
    if (!isProcCommodity(l)) throw unknownLine(l)
    const run = priceRunLine(l)
    if (!hasPriceRun(run)) throw new UsageError(`${l} has no listed future: no price forecast (a cost build-up applies)`)
    if (!out.includes(run)) out.push(run)
  }
  return out
}

/** The lines of a strategy command or a decision backtest (header): any line as named, deduplicated, never mapped to a price run; null = every line. */
function strategyLines(args: Record<string, string>): ProcCommodityId[] | null {
  const asked = namedLines(args)
  if (asked == null) return null
  const out: ProcCommodityId[] = []
  for (const l of asked) {
    if (!isProcCommodity(l)) throw unknownLine(l)
    if (!out.includes(l)) out.push(l)
  }
  return out
}

/** The as-of of a strategy command (header): asOf=, a calendar date never after `today`; `today` when omitted. */
function strategyAsOf(args: Record<string, string>, today: string): string {
  if (args.asOf === undefined) return today
  try {
    return assertStrategyAsOf(args.asOf, today)
  } catch (err) {
    if (err instanceof StrategyAsOfError) throw new UsageError(`asOf=${args.asOf}: ${err.message}`)
    throw err
  }
}

/** budgetSec= of the forecast backtest: seconds above 0 and at most MAX_BACKTEST_BUDGET_SEC; DEFAULT_BUDGET_SEC when omitted. */
function budgetSecArg(args: Record<string, string>): number {
  if (args.budgetSec === undefined) return DEFAULT_BUDGET_SEC
  const budgetSec = Number(args.budgetSec)
  if (args.budgetSec.trim() === '' || !Number.isFinite(budgetSec) || budgetSec <= 0 || budgetSec > MAX_BACKTEST_BUDGET_SEC) throw new UsageError(`budgetSec=${args.budgetSec}: a number of seconds above 0 and at most ${MAX_BACKTEST_BUDGET_SEC}`)
  return budgetSec
}

/** paths= of the strategy command: a whole number of simulation paths from MIN_PATHS to MAX_PATHS; the engine's default when omitted. */
function pathsArg(args: Record<string, string>): number | undefined {
  if (args.paths === undefined) return undefined
  const n = Number(args.paths)
  if (args.paths.trim() === '' || !Number.isInteger(n) || n < MIN_PATHS || n > MAX_PATHS) throw new UsageError(`paths=${args.paths}: a whole number of simulation paths from ${MIN_PATHS} to ${MAX_PATHS}`)
  return n
}

/** What the backtest command runs (header). */
export interface BacktestCliOptions {
  kind: BacktestKind
  /** The forecast backtest (kind forecast or both): its run lines and time budget; null for kind strategy. */
  forecast: { lines: ProcCommodityId[]; budgetSec: number } | null
  /** The decision backtest (kind strategy or both): its lines (null = every line, one call) and as-of; null for kind forecast. */
  strategy: { lines: ProcCommodityId[] | null; asOf: string } | null
}

/** The backtest command's arguments (header), validated against `today` (a UsageError for anything it cannot run). PURE. */
export function backtestOptions(args: Record<string, string>, today: string): BacktestCliOptions {
  if (args.kind !== undefined && !(BACKTEST_KINDS as readonly string[]).includes(args.kind)) throw new UsageError(`kind=${args.kind}: one of ${BACKTEST_KINDS.join(', ')}`)
  const kind = (args.kind ?? 'forecast') as BacktestKind
  if (kind === 'forecast' && args.asOf !== undefined) throw new UsageError('asOf= is the decision backtest’s as-of: give kind=strategy or kind=both (the forecast backtest takes none)')
  if (kind === 'strategy') {
    for (const key of ['budgetSec', 'target']) if (args[key] !== undefined) throw new UsageError(`${key}= is the forecast backtest’s: give kind=forecast or kind=both (the decision backtest takes none)`)
  }
  return {
    kind,
    forecast: kind === 'strategy' ? null : { lines: forecastLines(args), budgetSec: budgetSecArg(args) },
    strategy: kind === 'forecast' ? null : { lines: strategyLines(args), asOf: strategyAsOf(args, today) },
  }
}

/** What the strategy command runs (header). */
export interface StrategyCliOptions {
  /** The lines as named (null = every line, one call). */
  lines: ProcCommodityId[] | null
  asOf: string
  /** Run the decision backtest of the same lines first. */
  backtest: boolean
  /** The CFaR's simulation paths (the engine's default when undefined). */
  paths: number | undefined
}

/** The strategy command's arguments (header), validated against `today`. PURE. */
export function strategyOptions(args: Record<string, string>, today: string): StrategyCliOptions {
  return { lines: strategyLines(args), asOf: strategyAsOf(args, today), backtest: flag(args, 'backtest'), paths: pathsArg(args) }
}

/** What the forecast command runs (header). */
export interface ForecastCliOptions {
  /** The run lines (line= mapped to its price run; the default three without it). */
  lines: ProcCommodityId[]
  /** force=yes: forecast again an origin already forecast. */
  force: boolean
  /** uncalibrated=yes: store the models' own bands when no calibrated backtest exists (the uncalibrated guard). */
  uncalibrated: boolean
}

/** The forecast command's arguments (header); a UsageError for anything it cannot run. PURE. */
export function forecastOptions(args: Record<string, string>): ForecastCliOptions {
  return { lines: forecastLines(args), force: flag(args, 'force'), uncalibrated: flag(args, 'uncalibrated') }
}

// ---------------------------------------------------------------------------
// The forecast commands
// ---------------------------------------------------------------------------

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

/** The forecast backtest of each run line, then its leaderboard; true when a line failed. */
async function forecastBacktests(lines: readonly ProcCommodityId[], budgetSec: number): Promise<boolean> {
  return perLine(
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
}

async function backtest(o: BacktestCliOptions): Promise<number> {
  let failed = false
  if (o.forecast) failed = (await forecastBacktests(o.forecast.lines, o.forecast.budgetSec)) || failed
  if (o.strategy) failed = (await strategyBacktests(o.strategy.lines, o.strategy.asOf)) || failed
  return failed ? 1 : 0
}

async function forecast(args: Record<string, string>): Promise<number> {
  const { lines, force, uncalibrated } = forecastOptions(args)
  const failed = await perLine(
    lines,
    (line) => runLiveForecast(ctx, line, { force, uncalibrated }),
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

// ---------------------------------------------------------------------------
// The strategy commands
// ---------------------------------------------------------------------------

const tonnesText = (t: number): string => Math.round(t).toLocaleString('en-US')

/** The months of a stored recommend run, one table row each (what the strategy command prints). PURE. */
export function strategyRows(recs: readonly StoredRecommendation[]): { month: string; action: string; tonnes: string; instrument: string; confidence: string; validation: string; tier: string }[] {
  return recs.map((r) => ({ month: r.deliveryMonth, action: r.action, tonnes: tonnesText(r.tonnes), instrument: r.instrument, confidence: r.confidence, validation: r.validation, tier: r.requiredTier }))
}

/** The strategies of a stored decision backtest, one table row each: the saving vs ratable (PHP/t) with its CI and the permutation p. PURE. */
export function backtestRows(results: readonly StrategyBacktestResult[]): { strategy: string; savingPhpT: string; ci: string; permutationP: string; beatRatable: string; worst12mPhpT: string }[] {
  return results.map((r) => ({
    strategy: STRATEGY_LABEL[r.strategy],
    savingPhpT: fixed(r.savingPhpPerT.mean, 0),
    ci: `${fixed(r.savingPhpPerT.ciLo, 0)}…${fixed(r.savingPhpPerT.ciHi, 0)}`,
    permutationP: r.permutation ? `${fixed(r.permutation.pValue, 3)} (${r.permutation.nShifts} shifts)` : '—',
    beatRatable: fixed(r.pBeatRatable, 2),
    worst12mPhpT: fixed(r.worst12m, 0),
  }))
}

/** One decision-backtest line: its status, run id and headline; its strategies when it stored rows. */
function printBacktestLine(l: StrategyBacktestLineResult): void {
  if (l.status === 'failed') return void console.error(strategyBacktestLineText(l))
  console.log(strategyBacktestLineText(l))
  if (l.status === 'succeeded' && l.runId != null) console.table(backtestRows(readStrategyBacktests(l.runId)))
}

/** The decision backtest of the lines (every line when null: one engine call; else one per line), printed per line; true when a line failed. */
async function strategyBacktests(lines: readonly ProcCommodityId[] | null, asOf: string): Promise<boolean> {
  let failed = false
  for (const line of lines ?? [undefined]) {
    const res = await runStrategyBacktest(ctx, { asOf, line })
    for (const l of res.lines) {
      printBacktestLine(l)
      if (l.status === 'failed') failed = true
    }
    console.log(res.summary)
  }
  return failed
}

/**
 * One strategy line: its run id and outcome, the strategy backtest its cards read (with a newer one that
 * stored no results said beside it, 5b B3, in the card chip's words), its months read back from that
 * run, then the months it did not recommend for with the run's reason (one small table).
 */
function printStrategyLine(l: StrategyLineResult): void {
  if (l.status === 'failed' || l.runId == null) return void console.error(strategyLineText(l))
  console.log(strategyLineText(l))
  const s = (getStrategyRun(l.runId)?.summary ?? null) as Partial<StrategyRunSummary> | null
  if (s?.validation) {
    const v = s.validation
    const run = v.backtestRunId != null ? ` (strategy backtest run #${v.backtestRunId})` : ''
    const attempt = v.latestAttempt ? ` · ${backtestAttemptText(v.latestAttempt)}` : ''
    console.log(`${l.line}: validation ${v.status} — ${v.text}${run}${attempt}`)
  }
  const recs = readRecommendations(l.runId)
  if (recs.length > 0) console.table(strategyRows(recs))
  const skipped = s?.skipped ?? []
  if (skipped.length > 0) {
    console.log(`${l.line}: ${skipped.length} month${skipped.length === 1 ? '' : 's'} not recommended`)
    console.table(skipped.map((x) => ({ month: x.month, reason: x.reason })))
  }
}

async function strategy(o: StrategyCliOptions): Promise<number> {
  let failed = false
  if (o.backtest) {
    console.log(`decision backtest first, as of ${o.asOf}: the cards' validation, confidence and expected saving read it`)
    failed = await strategyBacktests(o.lines, o.asOf)
  }
  for (const line of o.lines ?? [undefined]) {
    const res = await runStrategy(ctx, { asOf: o.asOf, line, paths: o.paths })
    for (const l of res.lines) {
      printStrategyLine(l)
      if (l.status === 'failed') failed = true
    }
    console.log(res.summary)
  }
  return failed ? 1 : 0
}

/**
 * Run one command (header); resolves to the exit code. The strategy and backtest arguments are validated
 * before the database is touched; a UsageError rejects (the entry prints it with the usage, exit 1).
 */
export async function main(argv: readonly string[]): Promise<number> {
  const { cmd, args } = parseCommand(argv)
  const today = todayUtc()
  const backtestOpts = cmd === 'backtest' ? backtestOptions(args, today) : null
  const strategyOpts = cmd === 'strategy' ? strategyOptions(args, today) : null
  console.log(`database: ${dbPath()}`)
  ensureProcurement()
  if (cmd === 'data') return data(args)
  if (backtestOpts) return backtest(backtestOpts)
  if (strategyOpts) return strategy(strategyOpts)
  if (cmd === 'forecast') return forecast(args)
  if (cmd === 'score') return score(args)
  if (cmd === 'status') status()
  else calendar(args)
  return 0
}

/**
 * Whether `entry` (process.argv[1]) is this file: …/procurement/cli in any case, with or without its
 * extension (.ts, .js, .mts …). Windows opens server/procurement/CLI.ts and tsx server/procurement/cli
 * as this file while Node keeps argv[1] as typed, so a narrower match would make those spellings a
 * silent exit 0. False under vitest (argv[1] is vitest's own entry), so a test importing the parsers
 * starts nothing. PURE.
 */
export function isCliEntry(entry: string | undefined): boolean {
  return entry != null && /procurement[\\/]cli(\.[cm]?[jt]s)?$/i.test(entry)
}

if (isCliEntry(process.argv[1])) {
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
}
