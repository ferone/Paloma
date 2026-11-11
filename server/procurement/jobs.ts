// Jobs of the Commodity Procurement module. contract.md §3.4c names six — procurement.data.refresh,
// procurement.mark, procurement.forecast, procurement.score, procurement.strategy and
// procurement.backtest — and this version registers five: the data refresh (Stage 7), the daily
// mark and the three forecast jobs (Stage 8); procurement.strategy arrives with Stage 9, which also
// adds its decision backtest to procurement.backtest. The data
// refresh is data/refresh.ts refreshAll: every source in order, cadence-gated, offline-safe, one
// last-run record per source; it skips itself when the module is off, validates its params
// (shared/procurement/dataApi.ts refreshBodySchema: only, force, backfill, since; the scheduler
// passes none) inside the registered promise, returns the run summary and fails only when every
// selected source failed. Its name is DRIVER_JOB of shared/procurement/drivers.ts, the job the
// Drivers tab names, and the Data Center's freshness matches it with LIKE 'procurement.data.%'.
// The forecast jobs (forecast/service.ts does the work; none is in DEFAULT_SCHEDULE yet):
// - procurement.forecast: the monthly live forecast of every price-run line (forecast/actuals.ts
//   priceRunLines: corn, milling_wheat, soymeal, sugar), or of params.line; params.force re-runs an
//   origin already forecast. Daily-safe: each line answers 'already forecast for <origin>' once its
//   month is done, 'waiting for settles through …' until the month's last sessions are stored, and
//   the needs-96-months sentence without Python.
// - procurement.score: the actuals (the single actuals writer) then the live vintages due.
// - procurement.backtest: the forecast backtests (≈ 2 min per line on this machine; params.budgetSec).
// - The three write the same hand-off folders (export.ts rewrites a line's inputs before every
//   command), so none starts while another of them runs: each refuses with JobBusyError inside its
//   promise (the scheduler's path) and POST /api/procurement/forecast/run checks first (a 409).
//   Across processes (a CLI command beside the server), the folder lock of forecast/service.ts
//   refuses the second command on the same line folder: that line fails with the holder's pid.
// - Each skips itself when the module is off and validates its params inside the registered promise
//   (every key optional: Data Center → Jobs and the scheduler pass none). A line that fails does not
//   stop the others; the run fails only when every line it ran failed.
// - registerProcurementJobs fails the forecast runs a previous server process left 'running'
//   (failInterruptedForecastRuns): every run carrying a job_runs id — the registry started it, and no
//   job survives a restart — but a run without one (a CLI command, maybe still running in its own
//   process while tsx watch restarts the server) only once it is older than ORPHANED_RUN_HOURS,
//   longer than any pipeline timeout. The CLI never registers, so a CLI run never fails the server's.
// Decisions a reader must know about the mark:
// - The mark is one pass over every line: the ladders (coverageFor, once), the exposure view on
//   those ladders, one group simulation and then one proc_marks row per line carrying its risk
//   slice, one proc_marks_group row, scoreDecisions and recomputeAlerts on the same ladders. It
//   never touches a forecast table (procurement.score is the single actuals writer).
// - The risk input is the ladder's: per month openT = max(0, P50 − price-protected) and coveredT =
//   the price-protected tonnes, at the reference USD/t the ladder sized its FX exposure with
//   (coverage.ts referenceUsdTFor: the budget known at the as-of, else the landed strip at the budget
//   origin), the policy's default basis at that origin (what the reference embeds; clamped to the
//   reference so a stray budget can never invert the shock), an open FX leg on the open tonnes and
//   on the covered ones whenever a counted contract of the month is USD/AUD without a locked rate or
//   the cover is derivative (a futures lock leaves the FX open). The fixed legs are not named: the
//   whole landed reference moves with the price (conservative, said in the group totals). Today's
//   fronts are the marks per root, the FX is the one resolver's spot, the factors estimateFactors'.
// - The budget is Σ budget PHP/t × P50 over the 13 cells of the 12-month horizon from the rows known
//   at the as-of (repo budgetFor with the as-of, no leakage into a past-dated mark) and only when
//   every requirement month has one: a partial budget against a full cost would inflate the
//   budget-at-risk, so it is null with the gaps counted instead.
// - Without a USD/PHP rate the engine cannot run: the line marks are still written (risk null), the
//   group row is skipped and the summary names the fix. A line with nothing priced stores risk null,
//   never the engine's zeros.
// - The group totals never hold a partial sum: hedgeMtmUsd and marginStressUsd are null whenever a
//   line that carries counted legs of that kind (commodity legs; exchange-traded ones for the margin)
//   has no figure, with the unmarked lines named beside them, as budgetMissing sits beside budgetPhp;
//   openUsd (the ladders' priced exposure) carries the count of requirement cells it could not price.
// - The group inputs re-resolve the reference USD/t per line (coverage.ts referenceUsdTFor — the
//   call coverageFor just made for the ladder and discarded): a second landed-cost resolution over
//   the 13 horizon months of each line with a requirement, accepted because the response carries no
//   reference to reuse and a cell's openUsdExposure cannot be divided back (its multiplier can be 0).
//   The figures agree by construction; the cost is a few stored reads per month.
// - The as-of must be a calendar date (the hub's isoDateSchema): a day overflow ('2026-02-30')
//   would otherwise reach the marks before the scorer refused it.
// - Tag: the book's (alerts.ts bookTag — DEMO when the book is entirely DEMO), or params.tag. Marks
//   are upserted whole, so a re-run under another tag re-tags them; an open ALERT keeps the tag of
//   its first raise until its condition clears or the demo is cleared (alerts.ts). job_run_id is the
//   registry's run id (JobContext.runId); null for a direct call.
// - The registered wrapper is async so a bad params body rejects into the registry's .catch and the
//   run closes as failed; a synchronous throw would leave the job 'running' until restart.
import { z } from 'zod'
import { JobBusyError, jobStatus, registerJob, type JobContext } from '../jobs/registry.js'
import { isModuleEnabled } from '../lib/modules.js'
import { commoditySchema, isFxHedge, isoDateSchema, tagSchema, type Contract, type CoverageCell, type CoverageResponse, type ExposureView, type FxQuote, type Hedge, type HedgeRoot, type ProcCommodityId, type ProcPolicy } from '../../shared/procurement.js'
import { refreshBodySchema, type RefreshBody } from '../../shared/procurement/dataApi.js'
import { DRIVER_JOB } from '../../shared/procurement/drivers.js'
import { bookTag, formatPhp, recomputeAlerts } from './alerts.js'
import { coverageFor, referenceUsdTFor } from './coverage.js'
import { refreshAll } from './data/refresh.js'
import { scoreDecisions } from './decisions.js'
import { exposureView } from './exposure.js'
import { failRun, listRuns } from './forecast/repo.js'
import { backtestTimeoutMs, priceRunLines, requireRunLine, runBacktest, runLiveForecast, scoreLive, type ForecastOutcome } from './forecast/service.js'
import { FX_FIX, audPhp, fxRate } from './fx.js'
import { BUDGET_ORIGINS } from './landedCost.js'
import { budgetFor, currentPolicy, ensureProcurement, listContracts, listHedges, upsertGroupMark, upsertMark, withTransaction, type MarkRow } from './repo.js'
import { MAX_PATHS, MIN_PATHS, estimateFactors, simulateCost, type CfarSimulation, type FactorEstimate, type RiskLine, type RiskMonth } from './risk.js'

export const JOB_MARK = 'procurement.mark'
/** The data refresh job (header): the literal the Drivers tab names (DRIVER_JOB) and the freshness pattern 'procurement.data.%' matches. */
export const JOB_DATA_REFRESH: typeof DRIVER_JOB = DRIVER_JOB
export const JOB_FORECAST = 'procurement.forecast'
export const JOB_SCORE = 'procurement.score'
export const JOB_BACKTEST = 'procurement.backtest'
/** The module's six job names (contract.md §3.4c); all but procurement.strategy (Stage 9) are registered by this version. */
export const PROCUREMENT_JOBS = ['procurement.data.refresh', 'procurement.mark', 'procurement.forecast', 'procurement.score', 'procurement.strategy', 'procurement.backtest'] as const
export type ProcurementJob = (typeof PROCUREMENT_JOBS)[number]
export const MARK_DESCRIPTION = 'Daily procurement mark: prices, coverage ladders, exposure/MTM, group CFaR/EaR, decision scoring, alerts'
export const DATA_REFRESH_DESCRIPTION = 'Procurement data: IMF / FRED prices, agtransport freight, BSP and ECB FX, NOAA ENSO, PSA, SRA, WASDE / PSD / NASS releases, GAIN reports (cadence-gated, offline-safe)'
export const FORECAST_DESCRIPTION = 'Monthly live price forecasts of every line with a listed future: one run per month-end origin, kept as immutable vintages (params line, force)'
export const SCORE_DESCRIPTION = 'Monthly actuals from the contract settles, then the live forecasts whose target month ended are scored (params line)'
export const BACKTEST_DESCRIPTION = 'Rolling-origin forecast backtests of every lite method against the futures benchmark, about 2 min per line (params line, budgetSec)'
export const SKIPPED_MODULE_OFF = 'skipped: Commodity Procurement is switched off in Settings → Modules'

/** The jobs that write the forecast hand-off folders: never two at once (header). */
export const FORECAST_FOLDER_JOBS = [JOB_FORECAST, JOB_SCORE, JOB_BACKTEST] as const

/** Refuse (JobBusyError) while another forecast-folder job runs (header). */
export function assertForecastJobsIdle(self: string): void {
  for (const other of FORECAST_FOLDER_JOBS) {
    if (other !== self && jobStatus(other)?.state === 'running') throw new JobBusyError(`${other} is running; ${self} starts once it finishes (both write the forecast hand-off folders)`)
  }
}

/** procurement.forecast params (every key optional: the scheduler passes none). */
export const forecastJobParamsSchema = z.strictObject({
  /** One line (its price run: feed_wheat runs milling_wheat); every price-run line when omitted. */
  line: commoditySchema.optional(),
  /** Forecast again an origin already forecast (a new run; the first vintage of every key stays). */
  force: z.boolean().optional(),
})
/** procurement.score params. */
export const scoreJobParamsSchema = z.strictObject({ line: commoditySchema.optional() })
/** The largest params.budgetSec procurement.backtest takes (one day; the CLI's cap too). */
export const MAX_BACKTEST_BUDGET_SEC = 86_400
/** procurement.backtest params. */
export const backtestJobParamsSchema = z.strictObject({
  line: commoditySchema.optional(),
  /** run.py --budget-sec: passes not started once it is spent are skipped, with a warning (default 1800). */
  budgetSec: z.number().positive().max(MAX_BACKTEST_BUDGET_SEC).optional(),
})
/**
 * Hours after which a forecast run without a job_runs id (a CLI command) still 'running' is failed
 * at boot (header): a day beyond the longest pipeline timeout — a backtest at MAX_BACKTEST_BUDGET_SEC
 * times out after 48 h 10 min — so the process that ran it has stopped.
 */
export const ORPHANED_RUN_HOURS = Math.ceil(backtestTimeoutMs(MAX_BACKTEST_BUDGET_SEC) / 3_600_000) + 24
export type ForecastJobParams = z.input<typeof forecastJobParamsSchema>
export type ScoreJobParams = z.input<typeof scoreJobParamsSchema>
export type BacktestJobParams = z.input<typeof backtestJobParamsSchema>

/** The data refresh job's params: the POST /api/procurement/data/refresh body (only, force, backfill, since; unknown keys refused). */
export const dataRefreshParamsSchema = refreshBodySchema
export type DataRefreshParams = RefreshBody
/** Months ahead (inclusive, 13 cells) the group simulation and its budget cover: the policy's 12-month cost-at-risk. */
export const RISK_HORIZON_MONTHS = 12

/** Instruments the exchange margins (exposure.ts and risk.ts keep theirs private; the same three). */
const EXCHANGE_INSTRUMENTS = new Set<Hedge['instrument']>(['futures', 'option_call', 'option_put'])

export const markParamsSchema = z.object({
  /** The mark date, a calendar date (UTC today when omitted). */
  asOf: isoDateSchema.optional(),
  /** Simulation paths (the engine's default when omitted; a test or a quick manual run passes fewer). */
  paths: z.number().int().min(MIN_PATHS).max(MAX_PATHS).optional(),
  /** Tag of the rows written (the book's when omitted). */
  tag: tagSchema.optional(),
})
export type MarkParams = z.input<typeof markParamsSchema>

const today = (): string => new Date().toISOString().slice(0, 10)
const noop: JobContext = { progress() {}, log() {}, runId: null }

// ---------------------------------------------------------------------------
// The group simulation's inputs
// ---------------------------------------------------------------------------

interface GroupInputs {
  lines: RiskLine[]
  /** Today's front per root (the exposure's price snapshots). */
  marks: Partial<Record<HedgeRoot, number>>
  /** Σ P50 over the horizon cells of every line. */
  requirementT: number
  /** Σ open USD exposure of the priced horizon cells (the ladder's figure). */
  openUsd: number
  /** Horizon cells with a P50 requirement and no reference USD/t (their exposure is not in openUsd). */
  openUsdUnpriced: number
  budgetPhp: number | null
  /** Line-months with a P50 requirement inside the horizon and no budget row known at the as-of. */
  budgetMissing: number
}

/** The group row's totals (proc_marks_group.totals): the task's four figures, each with what it leaves out, and what the simulation was fed. */
export type GroupTotals = {
  requirementT: number
  openUsd: number
  openUsdUnpriced: number
  /** Σ hedge MTM of the lines carrying counted commodity legs; null when any of them is unmarked (named in hedgeMtmUnmarked) or none carries legs. */
  hedgeMtmUsd: number | null
  hedgeMtmUnmarked: ProcCommodityId[]
  /** Σ margin stress of the lines carrying counted exchange-traded legs; null when any of them has no figure (named) or none carries such legs. */
  marginStressUsd: number | null
  marginStressUnmarked: ProcCommodityId[]
  lines: ProcCommodityId[]
  horizonMonths: number
  budgetPhp: number | null
  budgetMissing: number
  fx: { usdPhp: number; source: string; asOf: string | null } | null
  marks: Partial<Record<HedgeRoot, number>>
  factors: FactorEstimate['source'] | null
  fixedLegs: string
}

/** The covered tonnes' FX leg is locked only when none of the cover is derivative and every counted contract of the month is peso-priced or rate-locked (header). */
function coveredFxLocked(cell: CoverageCell, contracts: Map<string, Contract>): boolean {
  if (cell.derivativeT > 0) return false
  return cell.contractIds.every((id) => {
    const c = contracts.get(id)
    return c == null || c.currency === 'PHP' || c.fxRateLocked != null
  })
}

/** The lines with a requirement inside the horizon, each month resolved for the engine (header), with the budget and the group totals. */
function groupInputs(coverage: CoverageResponse, exposure: ExposureView, asOf: string, policy: ProcPolicy): GroupInputs {
  const out: GroupInputs = { lines: [], marks: {}, requirementT: 0, openUsd: 0, openUsdUnpriced: 0, budgetPhp: null, budgetMissing: 0 }
  for (const snap of exposure.prices) if (snap.root && snap.front && out.marks[snap.root] == null) out.marks[snap.root] = snap.front.price
  let budgetPhp = 0
  for (const ladder of coverage.ladders) {
    const line = ladder.commodity
    const cells = ladder.cells.filter((c) => c.monthsAhead <= RISK_HORIZON_MONTHS)
    if (!cells.some((c) => c.r50 > 0)) continue
    const reference = referenceUsdTFor(line, cells.map((c) => c.month), asOf).byMonth
    const origin = BUDGET_ORIGINS[line]
    const basis = (origin && policy.defaultBasis[line]?.[origin]?.usdT) || 0
    const contracts = new Map(listContracts({ commodity: line }).map((c) => [c.id, c]))
    const months: RiskMonth[] = cells.map((c) => {
      const ref = reference[c.month] ?? null
      out.requirementT += c.r50
      out.openUsd += c.openUsdExposure ?? 0
      if (c.r50 > 0 && c.openUsdExposure == null) out.openUsdUnpriced++
      if (c.r50 > 0) {
        const b = budgetFor(line, c.month, asOf)
        if (b) budgetPhp += b.budgetPhpT * c.r50
        else out.budgetMissing++
      }
      return {
        month: c.month,
        openT: Math.max(0, c.r50 - c.priceProtectedT),
        coveredT: c.priceProtectedT,
        referenceUsdT: ref,
        basisUsdT: ref == null ? 0 : Math.min(basis, Math.max(0, ref)),
        fxLocked: false,
        coveredFxLocked: coveredFxLocked(c, contracts),
      }
    })
    out.lines.push({ commodity: line, months })
  }
  if (out.budgetMissing === 0 && budgetPhp > 0) out.budgetPhp = budgetPhp
  return out
}

interface GroupResult {
  risk: CfarSimulation | null
  /** Why no CFaR95 is quoted: no FX rate (no group row) or nothing priced inside the horizon; null when it is. */
  note: string | null
  fx: FxQuote | null
  inputs: GroupInputs
}

/**
 * The group simulation the mark writes and GET /api/procurement/risk reruns on fresh ladders: the
 * engine's inputs from the ladders and the exposure (header), the one FX resolver's spot, today's
 * factors; `risk` is null without a USD/PHP rate (the note names the fix) and `risk.empty` is true
 * when nothing priced falls inside the horizon. `seed` defaults to the engine's; nothing is written.
 */
export function simulateGroup(coverage: CoverageResponse, exposure: ExposureView, asOf: string, policy: ProcPolicy, paths: number | undefined, seed?: number): GroupResult {
  const inputs = groupInputs(coverage, exposure, asOf, policy)
  const fx = fxRate(asOf)
  if (!fx) return { risk: null, note: `no USD/PHP rate stored on or before ${asOf} — ${FX_FIX}`, fx: null, inputs }
  const risk = simulateCost({
    asOf,
    horizonMonths: RISK_HORIZON_MONTHS,
    lines: inputs.lines,
    hedges: listHedges(),
    marks: inputs.marks,
    fx: { usdPhp: fx.usdPhp, audPhp: audPhp(asOf)?.toPhp ?? null },
    budgetPhp: inputs.budgetPhp,
    paths,
    seed,
    factors: estimateFactors(asOf),
  })
  return { risk, note: risk.empty ? `nothing to simulate: no priced open or covered tonnes inside the ${RISK_HORIZON_MONTHS}-month horizon` : null, fx, inputs }
}

/** Σ of a figure over the lines expected to carry it; null with the lines that do not (an unmarked leg: the exposure's note says why), or when no line is expected to. */
function lineTotal(exposure: ExposureView, expected: ReadonlySet<ProcCommodityId>, pick: (l: ExposureView['byCommodity'][number]) => number | null): { sum: number | null; unmarked: ProcCommodityId[] } {
  const lines = exposure.byCommodity.filter((l) => expected.has(l.commodity))
  const unmarked = lines.filter((l) => pick(l) == null).map((l) => l.commodity)
  const sum = lines.length === 0 || unmarked.length > 0 ? null : lines.reduce((s, l) => s + (pick(l) ?? 0), 0)
  return { sum, unmarked }
}

/** The group row's totals (header): the lines expected to carry a hedge MTM are those with counted commodity legs, a margin stress those with counted exchange-traded legs. */
function groupTotals(g: GroupResult, exposure: ExposureView): GroupTotals {
  const legs = listHedges({ status: ['approved', 'open'] }).filter((h) => !isFxHedge(h))
  const mtm = lineTotal(exposure, new Set(legs.map((h) => h.commodity)), (l) => l.hedgeMtmUsd)
  const margin = lineTotal(exposure, new Set(legs.filter((h) => EXCHANGE_INSTRUMENTS.has(h.instrument)).map((h) => h.commodity)), (l) => l.marginStressUsd)
  return {
    requirementT: g.inputs.requirementT,
    openUsd: g.inputs.openUsd,
    openUsdUnpriced: g.inputs.openUsdUnpriced,
    hedgeMtmUsd: mtm.sum,
    hedgeMtmUnmarked: mtm.unmarked,
    marginStressUsd: margin.sum,
    marginStressUnmarked: margin.unmarked,
    lines: g.inputs.lines.map((l) => l.commodity),
    horizonMonths: RISK_HORIZON_MONTHS,
    budgetPhp: g.inputs.budgetPhp,
    budgetMissing: g.inputs.budgetMissing,
    fx: g.fx ? { usdPhp: g.fx.usdPhp, source: g.fx.source, asOf: g.fx.asOf } : null,
    marks: g.inputs.marks,
    factors: g.risk?.inputs.source ?? null,
    fixedLegs: 'not named: the whole landed reference moves with the price (conservative)',
  }
}

/** The line's slice of the group simulation; null when the line was not simulated or had nothing priced (never the engine's zeros). */
function riskSlice(risk: CfarSimulation | null, line: ProcCommodityId): MarkRow['risk'] {
  const b = risk?.byCommodity.find((x) => x.commodity === line)
  return b && (b.openTonnes > 0 || b.expectedPhp > 0) ? b : null
}

// ---------------------------------------------------------------------------
// The job
// ---------------------------------------------------------------------------

/**
 * The daily mark (header): skips itself when the module is off; otherwise ladders every line at
 * `params.asOf` (UTC today when omitted), marks the exposure on those ladders, simulates the group's
 * cost-at-risk, writes one proc_marks row per line (its prices, ladder, exposure and risk slice) and
 * the proc_marks_group row, scores the due decisions and recomputes the alerts. Returns the one-line
 * summary 'marked 8 lines · group CFaR95 ₱X · scored n decisions · m alerts open' (the CFaR replaced
 * by the reason when it cannot be quoted). Bad params, an as-of that is not a calendar date among
 * them, are a ZodError before anything is read or written.
 */
export async function runMark(ctx: JobContext = noop, params: MarkParams = {}): Promise<string> {
  if (!isModuleEnabled('procurement')) return SKIPPED_MODULE_OFF
  const p = markParamsSchema.parse(params)
  ensureProcurement()
  const asOf = p.asOf ?? today()
  const tag = p.tag ?? bookTag()
  const policy = currentPolicy().policy
  ctx.progress(0.05, `coverage ladders as of ${asOf}`)
  const coverage = coverageFor({ asOf })
  ctx.progress(0.3, 'exposure, MTM and prices')
  const exposure = exposureView(asOf, { coverage })
  ctx.progress(0.5, 'group cost-at-risk')
  const group = simulateGroup(coverage, exposure, asOf, policy, p.paths)
  if (group.note) ctx.log(`group mark: ${group.note}`)
  ctx.progress(0.7, 'writing the marks')
  withTransaction(() => {
    coverage.ladders.forEach((ladder, i) => upsertMark({ asOf, commodity: ladder.commodity, prices: exposure.prices[i], coverage: ladder, exposure: exposure.byCommodity[i], risk: riskSlice(group.risk, ladder.commodity), jobRunId: ctx.runId, tag }))
    if (group.risk) upsertGroupMark({ asOf, risk: group.risk, totals: groupTotals(group, exposure), jobRunId: ctx.runId, tag })
  })
  ctx.progress(0.8, 'scoring the due decisions')
  const scored = scoreDecisions(asOf)
  ctx.progress(0.9, 'alerts')
  const alerts = recomputeAlerts(asOf, { coverage, tag })
  const cfar = group.risk && !group.risk.empty ? formatPhp(group.risk.cfar95Php) : `— (${group.note})`
  return `marked ${coverage.ladders.length} lines · group CFaR95 ${cfar} · scored ${scored.scored} decisions · ${alerts.open.length} alerts open`
}

/**
 * The data refresh (header): skips itself when the module is off; otherwise validates the params
 * (a ZodError before anything runs), ensures the reference rows and runs data/refresh.ts
 * refreshAll — every source in order unless `only` names some. Returns the run summary
 * ('procurement data: A ok, B partial, C failed, D skipped — …'); rejects only when every selected
 * source failed (or on bad params).
 */
export async function runDataRefresh(ctx: JobContext = noop, params: unknown = {}): Promise<string> {
  if (!isModuleEnabled('procurement')) return SKIPPED_MODULE_OFF
  const p = dataRefreshParamsSchema.parse(params ?? {})
  ensureProcurement()
  return (await refreshAll(ctx, p)).summary
}

// ---------------------------------------------------------------------------
// The forecast jobs (header; forecast/service.ts does the work)
// ---------------------------------------------------------------------------

/**
 * Run `fn` for each line, one after the other, each on its slice of the progress bar; a line that
 * throws is reported ('<line>: failed — <reason>') and the next one still runs. Returns the job
 * summary; throws it when every line that RAN (stored or failed) failed — a line that only answered
 * a state (no origin, already forecast, waiting) never masks the others' failure: without Python,
 * every line with history fails and the run fails, sugar's needs-96-months answer notwithstanding.
 */
async function eachLine(job: string, ctx: JobContext, lines: readonly ProcCommodityId[], fn: (lineCtx: JobContext, line: ProcCommodityId) => Promise<ForecastOutcome>): Promise<string> {
  const outcomes: ForecastOutcome[] = []
  for (const [i, line] of lines.entries()) {
    const lineCtx: JobContext = { ...ctx, progress: (f, m) => ctx.progress((i + Math.max(0, Math.min(1, f))) / lines.length, m) }
    try {
      const out = await fn(lineCtx, line)
      ctx.log(out.message)
      outcomes.push(out)
    } catch (err) {
      const message = `${line}: failed — ${err instanceof Error ? err.message : String(err)}`
      ctx.log(message)
      outcomes.push({ line, state: 'failed', runId: null, origin: null, message })
    }
  }
  const summary = `${job}: ${outcomes.map((o) => o.message).join(' · ')}`
  if (allRanFailed(outcomes)) throw new Error(summary)
  return summary
}

/** Every line that ran (stored or failed) failed — the rule of eachLine and of procurement.score. */
function allRanFailed(outcomes: readonly ForecastOutcome[]): boolean {
  const ran = outcomes.filter((o) => o.state === 'stored' || o.state === 'failed')
  return ran.length > 0 && ran.every((o) => o.state === 'failed')
}

/** The run lines a job covers: params.line's price run, else every price-run line. */
const jobLines = (line: ProcCommodityId | undefined): ProcCommodityId[] => (line ? [requireRunLine(line)] : priceRunLines())

/**
 * procurement.forecast (header): skips itself when the module is off; validates its params; refuses
 * while procurement.backtest or procurement.score runs; then the monthly live forecast of each line.
 */
export async function runForecastJob(ctx: JobContext = noop, params: unknown = {}): Promise<string> {
  if (!isModuleEnabled('procurement')) return SKIPPED_MODULE_OFF
  const p = forecastJobParamsSchema.parse(params ?? {})
  assertForecastJobsIdle(JOB_FORECAST)
  ensureProcurement()
  return eachLine(JOB_FORECAST, ctx, jobLines(p.line), (lineCtx, line) => runLiveForecast(lineCtx, line, { force: p.force }))
}

/**
 * procurement.score (header): skips itself when the module is off; validates its params; refuses
 * while procurement.forecast or procurement.backtest runs; then the actuals and the live scores.
 * Fails only when every line it ran scoring for failed.
 */
export async function runScoreJob(ctx: JobContext = noop, params: unknown = {}): Promise<string> {
  if (!isModuleEnabled('procurement')) return SKIPPED_MODULE_OFF
  const p = scoreJobParamsSchema.parse(params ?? {})
  assertForecastJobsIdle(JOB_SCORE)
  ensureProcurement()
  const out = await scoreLive(ctx, { lines: jobLines(p.line) })
  for (const l of out.lines) ctx.log(l.message)
  const summary = `${JOB_SCORE}: ${out.message}`
  if (allRanFailed(out.lines)) throw new Error(summary)
  return summary
}

/**
 * procurement.backtest (header): skips itself when the module is off; validates its params; refuses
 * while procurement.forecast or procurement.score runs; then the forecast backtest of each line.
 */
export async function runBacktestJob(ctx: JobContext = noop, params: unknown = {}): Promise<string> {
  if (!isModuleEnabled('procurement')) return SKIPPED_MODULE_OFF
  const p = backtestJobParamsSchema.parse(params ?? {})
  assertForecastJobsIdle(JOB_BACKTEST)
  ensureProcurement()
  return eachLine(JOB_BACKTEST, ctx, jobLines(p.line), (lineCtx, line) => runBacktest(lineCtx, line, { budgetSec: p.budgetSec }))
}

/**
 * Fail the forecast runs a previous server process left 'running' (header; registerProcurementJobs
 * calls it at boot): every one carrying a job_runs id, and one without (a CLI command, which runs in
 * its own process and may still be working) only once it started more than ORPHANED_RUN_HOURS before
 * `now`. Each is failed with failRun (its duration runs to this call). Returns the runs failed.
 */
export function failInterruptedForecastRuns(now: number = Date.now()): number {
  const orphanedBefore = now - ORPHANED_RUN_HOURS * 3_600_000
  const at = new Date(now).toISOString()
  let failed = 0
  for (const run of listRuns({ status: 'running', limit: 1000 })) {
    const byJob = run.jobRunId != null
    if (!byJob && !(Date.parse(run.startedAt) < orphanedBefore)) continue
    const why = byJob
      ? 'Interrupted: the server restarted while its job ran (no job survives a restart)'
      : `Interrupted: a command-line run still running ${ORPHANED_RUN_HOURS} h after it started (the process running it stopped)`
    if (failRun(run.id, why, at)) failed++
  }
  return failed
}

let registered = false

/**
 * Register the module's jobs with the shared registry, once per process: the data refresh, the mark
 * and the three forecast jobs. Each validates its params inside the promise, so a bad body fails the
 * run instead of wedging it (header). First fails the forecast runs a previous server left running
 * (failInterruptedForecastRuns: a CLI command's run is left to its own process).
 */
export function registerProcurementJobs(): void {
  if (registered) return
  registered = true
  failInterruptedForecastRuns()
  registerJob(JOB_DATA_REFRESH, DATA_REFRESH_DESCRIPTION, async (ctx, params) => runDataRefresh(ctx, params))
  registerJob(JOB_MARK, MARK_DESCRIPTION, async (ctx, params) => runMark(ctx, (params ?? {}) as MarkParams))
  registerJob(JOB_FORECAST, FORECAST_DESCRIPTION, async (ctx, params) => runForecastJob(ctx, params))
  registerJob(JOB_SCORE, SCORE_DESCRIPTION, async (ctx, params) => runScoreJob(ctx, params))
  registerJob(JOB_BACKTEST, BACKTEST_DESCRIPTION, async (ctx, params) => runBacktestJob(ctx, params))
}
