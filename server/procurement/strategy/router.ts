// HTTP surface of the procurement strategy engine (Stage 9, S9-2 part 2), mounted at
// /api/procurement/strategy by ../router.ts AFTER its ensureProcurement middleware (beside the forecast
// router), so behind requireModule('procurement'). Reads of the stored runs (strategy/repo.ts) and of the
// signal readers — none spawns Python, none simulates — plus POST /run, which starts a job.
// Decisions a reader must know:
// - createStrategyRouter(wrap) takes the module's error wrapper as a PARAMETER (importing it from
//   ../router.js would be an import cycle), as the forecast and data routers do. A local layer maps a
//   refused as-of (StrategyAsOfError) to 400 and an unregistered job (UnknownJobError) to 503, before
//   wrap (ZodError 400, the strategy repository's errors 400 / 404 / 409, JobBusyError 409, else 500).
// - GET /:line — the latest SUCCEEDED recommend run of the line with ITS recommendations (stored rows:
//   the frozen Recommendation plus horizon, score, lead, requiredTier and the seam's links), its policy
//   version and the window calendar it stored; before the first run an explicit empty state naming the
//   job, never a 404.
// - GET /:line/windows · /:line/carry · /:line/value — the signal readers at `?asOf=` (a calendar date,
//   never after today), by default the as-of of the line's latest run (so the read agrees with the
//   cards), else today; an SRA-regulated line's seasonal windows, value and carry come gated as the
//   cards read them (5b B1: service.ts regulatedGate — the windows and the block still served).
// - GET /:line/backtest — the latest strategy backtest of the line WITH results and the validation read
//   the cards use (decision 2), with `latestAttempt` (5b B3: a newer run that stored no results, its
//   reason said in `message`, beside the validation), or the explicit empty state (no run yet, or the
//   line's 'No decision backtest: …').
// - GET /:line/cfar — the CFaR before / after stored by the latest run (never re-simulated on a read).
// - POST /run { asOf?, line?, paths? } → 202 starting procurement.strategy; a future as-of is refused
//   (400): a run dated in the future would make every later run stale for the seam.
// - The AI window check of one card (Stage 10, ../ai/windowCheck.ts), registered BEFORE the /:line
//   routes, no admin PIN (as the analyst's page reading): GET /recommendations/:id/window-check never
//   bills — the fresh check of the card on the current data, else `stale` with the card's latest check,
//   the estimate and the model; POST /recommendations/:id/window-check { force? } runs one paid check
//   unless a fresh one exists (or `force`), 402 `capped` without a request when the monthly AI cap is
//   used up, `failed` for a stored, billed failed attempt. Both answer NotConfigured (200) without an
//   OpenRouter key, `ineligible` (200) with the reason for a card the check is not offered on, 404 for an
//   unknown card and 400 for a malformed id or body. Advisory: nothing here changes a recommendation.
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import type { Provenance } from '../../../shared/api.js'
import { PROC_COMMODITIES, commoditySchema, isoDateSchema, type ProcCommodityId } from '../../../shared/procurement.js'
import type { CfarView, WindowCalendarView } from '../../../shared/procurement-views.js'
import type { StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import { UnknownJobError, runJob } from '../../jobs/registry.js'
import { lookupWindowCheck, requestWindowCheck } from '../ai/windowCheck.js'
import { currentPolicy } from '../repo.js'
import { readCarrySignal } from './carry.js'
import { strategyBacktestRead, type BacktestRead } from './recommend.js'
import { latestRecommendations, latestStrategyBacktests, type StoredRecommendation, type StrategyBacktestAttempt, type StrategyRun } from './repo.js'
import { readSeasonalSignal } from './seasonal.js'
import { JOB_STRATEGY, NO_STRATEGY_BACKTEST, STRATEGY_BACKTEST_FIX, STRATEGY_RUN_FIX, StrategyAsOfError, noBacktestReason, regulatedGate, strategyJobParamsSchema, type StrategyRunSummary } from './service.js'
import { readValueSignal } from './value.js'

export type StrategyRouteHandler = (req: Request, res: Response) => unknown
/** The module's error wrapper (../router.ts `wrap`), handed in to avoid the import cycle (header). */
export type StrategyRouteWrap = (fn: StrategyRouteHandler) => (req: Request, res: Response) => Promise<void>

/** GET /:line — the latest recommend run of a line and its recommendations, or the empty state. */
export interface StrategyLineResponse {
  line: ProcCommodityId
  /** The latest succeeded recommend run; null before the first. */
  run: StrategyRun | null
  runId: number | null
  asOf: string | null
  policyVersion: number | null
  /** Its stored recommendations in delivery-month order (possibly none: a line without requirements). */
  recommendations: StoredRecommendation[]
  /** The window calendar the run stored; null before the first run. */
  calendar: WindowCalendarView | null
  /** Months the run did not recommend for, with the reason. */
  skipped: { month: string; reason: string }[]
  /** Why there is nothing to show, with what fills it; null when there is a run. */
  message: string | null
  provenance: Provenance
}

/** GET /:line/backtest. */
export interface StrategyBacktestResponse {
  line: ProcCommodityId
  /** The latest succeeded backtest run with results (else the latest without: its reason is the validation's text). */
  run: StrategyRun | null
  results: StrategyBacktestResult[]
  /** What the cards read from it (decision 2). */
  validation: BacktestRead
  /** 5b B3: a newer succeeded run that stored no results, and why; null when none. */
  latestAttempt?: StrategyBacktestAttempt | null
  message: string | null
}

/** GET /:line/cfar. */
export interface StrategyCfarResponse {
  line: ProcCommodityId
  runId: number | null
  asOf: string | null
  cfar: CfarView | null
  state: StrategyRunSummary['cfarState'] | null
  message: string | null
}

/** POST /run → 202. */
export interface StrategyRunAccepted {
  job: string
  state: string
  startedAt: string | null
  asOf: string | null
  line: ProcCommodityId | null
}

const today = (): string => new Date().toISOString().slice(0, 10)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const query = (req: Request): Record<string, string | undefined> => Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, str(Array.isArray(v) ? v[0] : v)]))
const lineParam = (req: Request): ProcCommodityId => commoditySchema.parse(req.params.line)
const notFuture = (d: string): boolean => d <= today()
const FUTURE = 'the as-of must not be after today: a run dated in the future would make every later run stale for the seam'
const asOfQuery = z.object({ asOf: isoDateSchema.refine(notFuture, { message: FUTURE }).optional() })
/** POST /run: the job's params, the as-of never after today. */
export const strategyRunBodySchema = strategyJobParamsSchema.refine((b) => b.asOf == null || notFuture(b.asOf), { message: FUTURE, path: ['asOf'] })
/** The card a window-check route names. */
const recommendationParams = z.object({ id: z.coerce.number().int().positive() })
/** POST /recommendations/:id/window-check: only `force` (generate again although a fresh check exists). */
export const windowCheckBodySchema = z.strictObject({ force: z.boolean().optional() })

const emptyRun = (line: ProcCommodityId): string => `No strategy run yet for ${PROC_COMMODITIES[line].label}: ${STRATEGY_RUN_FIX}`

/** The as-of a signal read answers at (header): the query's, else the line's latest run's, else today. */
function signalAsOf(line: ProcCommodityId, req: Request): string {
  const q = asOfQuery.parse(query(req))
  return q.asOf ?? latestRecommendations(line)?.run.asOf ?? today()
}

/** The strategy router (header). `wrap` is the module's error wrapper; the caller mounts it at /strategy after its ensureProcurement middleware. */
export function createStrategyRouter(wrap: StrategyRouteWrap): Router {
  const router = Router()

  /** Refusals of this surface (header), then the module's mapping. */
  const route = (fn: StrategyRouteHandler) =>
    wrap(async (req, res) => {
      try {
        await fn(req, res)
      } catch (err) {
        if (err instanceof StrategyAsOfError) return void res.status(400).json({ error: 'invalid', message: err.message })
        if (err instanceof UnknownJobError) return void res.status(503).json({ error: 'unavailable', message: `${JOB_STRATEGY} is not registered on this server (server/procurement/jobs.ts registers it)` })
        throw err
      }
    })

  router.post(
    '/run',
    route((req, res) => {
      const body = strategyRunBodySchema.parse(req.body ?? {})
      const status = runJob(JOB_STRATEGY, body)
      const out: StrategyRunAccepted = { job: status.name, state: status.state, startedAt: status.startedAt, asOf: body.asOf ?? null, line: body.line ?? null }
      res.status(202).json(out)
    }),
  )

  // The AI window check of one card (header), before the /:line routes.
  router.get(
    '/recommendations/:id/window-check',
    route((req, res) => {
      const { id } = recommendationParams.parse(req.params)
      res.json(lookupWindowCheck(id))
    }),
  )

  router.post(
    '/recommendations/:id/window-check',
    route(async (req, res) => {
      const { id } = recommendationParams.parse(req.params)
      const body = windowCheckBodySchema.parse(req.body ?? {})
      const out = await requestWindowCheck(id, body)
      res.status(out.httpStatus).json(out.body)
    }),
  )

  router.get(
    '/:line',
    route((req, res) => {
      const line = lineParam(req)
      const latest = latestRecommendations(line)
      if (latest == null) {
        const out: StrategyLineResponse = { line, run: null, runId: null, asOf: null, policyVersion: null, recommendations: [], calendar: null, skipped: [], message: emptyRun(line), provenance: { source: 'proc_strategy_runs (none)', asOf: null } }
        return void res.json(out)
      }
      const summary = latest.run.summary as Partial<StrategyRunSummary> | null
      const out: StrategyLineResponse = {
        line,
        run: latest.run,
        runId: latest.run.id,
        asOf: latest.run.asOf,
        policyVersion: latest.run.policyVersion,
        recommendations: latest.recommendations,
        calendar: summary?.calendar ?? null,
        skipped: summary?.skipped ?? [],
        message: latest.recommendations.length === 0 ? `The latest strategy run of ${PROC_COMMODITIES[line].label} (#${latest.run.id}, ${latest.run.asOf}) holds no recommendation${summary?.skipped?.length ? `: ${summary.skipped[0].reason}` : ''}` : null,
        provenance: { source: `proc_strategy_runs #${latest.run.id} · proc_recommendations · policy v${latest.run.policyVersion}`, asOf: latest.run.asOf, modeled: true },
      }
      res.json(out)
    }),
  )

  router.get(
    '/:line/windows',
    route((req, res) => {
      const line = lineParam(req)
      const asOf = signalAsOf(line, req)
      res.json({ line, asOf, ...regulatedGate(line, readSeasonalSignal(line, asOf)) })
    }),
  )

  router.get(
    '/:line/carry',
    route((req, res) => {
      const line = lineParam(req)
      const asOf = signalAsOf(line, req)
      res.json({ line, asOf, ...regulatedGate(line, readCarrySignal(line, asOf, { policy: currentPolicy().policy })) })
    }),
  )

  router.get(
    '/:line/value',
    route((req, res) => {
      const line = lineParam(req)
      const asOf = signalAsOf(line, req)
      res.json({ line, asOf, ...regulatedGate(line, readValueSignal(line, asOf, { policy: currentPolicy().policy })) })
    }),
  )

  router.get(
    '/:line/backtest',
    route((req, res) => {
      const line = lineParam(req)
      const latest = latestStrategyBacktests(line)
      const reason = noBacktestReason(line)
      const attempt = latest?.latestAttempt ?? null
      const validation = strategyBacktestRead(latest ? { run: latest.run, results: latest.results, latestAttempt: attempt } : null, reason)
      const message =
        latest == null
          ? reason === NO_STRATEGY_BACKTEST
            ? `${NO_STRATEGY_BACKTEST} for ${PROC_COMMODITIES[line].label}: ${STRATEGY_BACKTEST_FIX}`
            : reason
          : latest.results.length === 0
            ? validation.text
            : attempt
              ? `The latest strategy backtest of ${PROC_COMMODITIES[line].label} (#${attempt.run.id}, as of ${attempt.run.asOf}) stored no results: ${attempt.reason} — the validation reads #${latest.run.id} (as of ${latest.run.asOf}), the latest with results`
              : null
      const out: StrategyBacktestResponse = { line, run: latest?.run ?? null, results: latest?.results ?? [], validation, latestAttempt: attempt, message }
      res.json(out)
    }),
  )

  router.get(
    '/:line/cfar',
    route((req, res) => {
      const line = lineParam(req)
      const latest = latestRecommendations(line)
      const summary = (latest?.run.summary ?? null) as Partial<StrategyRunSummary> | null
      const out: StrategyCfarResponse = {
        line,
        runId: latest?.run.id ?? null,
        asOf: latest?.run.asOf ?? null,
        cfar: summary?.cfar ?? null,
        state: summary?.cfarState ?? null,
        message: latest == null ? emptyRun(line) : summary?.cfar ? null : (summary?.cfarNote ?? 'no CFaR stored with this run'),
      }
      res.json(out)
    }),
  )

  return router
}
