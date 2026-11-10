import { z } from 'zod'
import { DATABENTO_HISTORY_START, DATABENTO_ROOTS, DATABENTO_SCHEMAS, type BackfillRequest } from '../../shared/marketdata.js'
import { assetOfRoot } from '../../shared/universe.js'
import { env } from '../lib/env.js'
import { enabledAssets } from '../lib/modules.js'
import { registerJob, type JobContext } from '../jobs/registry.js'
import { DatabentoClient } from './databento/client.js'
import { OverBudgetError, OverCeilingError, todayUtc } from './databento/cost.js'
import { incrementalRequests, ingestDatabento } from './databento/ingest.js'
import { cfRootsPresent, defaultCfDataDir, formatCfImport, importCfHistory } from './import/cf.js'
import { databentoSpend, rootsWithDatabentoHistory } from './repo.js'
import { ingestYahoo } from './yahoo.js'

// Marketdata background jobs (registered on import; router.ts imports this).

export const JOB_YAHOO = 'marketdata.yahoo'
export const JOB_DATABENTO_INCREMENTAL = 'marketdata.databento.incremental'
export const JOB_DATABENTO_BACKFILL = 'marketdata.databento.backfill'
export const JOB_CF_IMPORT = 'marketdata.databento.import-cf'

/** Default cap for the unattended daily incremental pull (USD). */
export const INCREMENTAL_CAP = 1

export const backfillSchema = z.object({
  roots: z.array(z.enum(DATABENTO_ROOTS)).min(1).default([...DATABENTO_ROOTS]),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(DATABENTO_HISTORY_START),
  end: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  schemas: z.array(z.enum(DATABENTO_SCHEMAS)).min(1).default([...DATABENTO_SCHEMAS]),
  maxCost: z.number().nonnegative().optional(),
  windowMonths: z.number().int().min(1).max(24).optional(),
})

export const cfImportSchema = z.object({
  cfDataDir: z.string().min(1).optional(),
  roots: z.array(z.enum(DATABENTO_ROOTS)).min(1).optional(),
  dryRun: z.boolean().default(true),
})

/** $0 import of the CommodityFutures Databento store (every root with files unless `roots` is given); a dry run unless `dryRun` is false. */
export async function runCfImport(ctx: JobContext, params: unknown): Promise<string> {
  const p = cfImportSchema.parse(params ?? {})
  const cfDataDir = p.cfDataDir ?? defaultCfDataDir()
  const roots = p.roots ?? cfRootsPresent(cfDataDir)
  const result = importCfHistory({ cfDataDir, roots, dryRun: p.dryRun }, ctx)
  if (!roots.length) return `No CommodityFutures files for any universe root under ${result.cfDataDir}`
  return formatCfImport(result)
}

export function databentoClient(): DatabentoClient | null {
  return env.databentoKey ? new DatabentoClient({ apiKey: env.databentoKey }) : null
}

function requireClient(): DatabentoClient {
  const c = databentoClient()
  if (!c) throw new Error('Databento is not configured: add the key in Settings → API keys')
  return c
}

export async function runBackfill(ctx: JobContext, params: unknown): Promise<string> {
  const req: BackfillRequest = backfillSchema.parse(params ?? {})
  const r = await ingestDatabento(req, { client: requireClient(), budget: env.databentoBudget, ceilingUsd: env.databentoCeilingUsd }, ctx)
  return `Backfill ${req.roots.join(',')} ${r.estimate.start}→${r.estimate.end}: ${r.bars} bars, ${r.openInterest} OI updates, ${r.contracts} contracts, ${r.frontMonthRows} front-month rows; spent ≈ $${r.spent.toFixed(4)} (ledger $${databentoSpend().totalUsd.toFixed(2)} of $${env.databentoCeilingUsd.toFixed(0)})`
}

export interface IncrementalDeps {
  client: DatabentoClient | null
  budget: number
  today?: string
  /** Cumulative ceiling (default Settings → Data spend guard). */
  ceilingUsd?: number
  /** Roots with stored Databento history (default: read from the DB). */
  history?: ReadonlySet<string>
  /** Roots allowed to start from scratch (default: Settings → auto-pull roots). */
  autoRoots?: readonly string[]
}

/** Databento roots that belong to the given assets, in universe order. PURE. */
export function candidateRoots(assets: readonly string[]): string[] {
  return DATABENTO_ROOTS.filter((r) => {
    const a = assetOfRoot(r)
    return a !== undefined && assets.includes(a)
  })
}

/**
 * The unattended daily Databento pull: the roots of every ENABLED module's
 * assets that already hold Databento history (or are on the auto-pull list),
 * BOTH schemas (ohlcv-1d bars and statistics = open interest), from the latest
 * stored date. One running cap, min(DATABENTO_BUDGET, INCREMENTAL_CAP) unless
 * `maxCost` is given, is shared by all roots; a root whose free estimate does
 * not fit what is left is skipped (and retried tomorrow), never pulled. A root
 * with nothing stored is listed, not pulled: starting history is a deliberate,
 * paid backfill from the Data Center. The cumulative ceiling stops the loop.
 */
export async function runIncremental(
  ctx: JobContext,
  params: unknown,
  deps: IncrementalDeps = { client: databentoClient(), budget: env.databentoBudget },
): Promise<string> {
  const p = z.object({ maxCost: z.number().nonnegative().optional() }).parse(params ?? {})
  // Part of the default daily schedule: without a key this is a no-op, not a daily failure.
  const { client, budget } = deps
  if (!client) return 'Skipped: Databento is not configured (add the key in Settings → API keys)'
  let remaining = p.maxCost ?? Math.min(budget, INCREMENTAL_CAP)
  const ceilingUsd = deps.ceilingUsd ?? env.databentoCeilingUsd
  const autoRoots = deps.autoRoots ?? env.databentoAutoRoots
  const history = deps.history ?? new Set(rootsWithDatabentoHistory())
  // Only the roots of assets whose module is on: a switched-off module never spends.
  const candidates = [...new Set([...candidateRoots(enabledAssets()), ...autoRoots])]
  const plan = incrementalRequests(candidates, deps.today ?? todayUtc(), { history, autoRoots })
  const planned = new Set(plan.map((x) => x.root))
  const parts: string[] = candidates.filter((r) => !planned.has(r)).map((r) => `${r}: no stored history yet — backfill it once from the Data Center, or add it to the auto-pull list`)
  let i = 0
  for (const { root, start } of plan) {
    const sub: JobContext = {
      progress: (f, m) => ctx.progress((i + f) / plan.length, m),
      log: (m) => ctx.log(m),
      runId: ctx.runId,
    }
    // Spend is measured from the recorded pulls, so a root that stops half-way still counts against the cap.
    const before = databentoSpend().totalUsd
    try {
      const r = await ingestDatabento({ roots: [root], start, schemas: [...DATABENTO_SCHEMAS], maxCost: remaining }, { client, budget, ceilingUsd }, sub)
      parts.push(`${root} from ${r.estimate.start}: ${r.bars} bars, ${r.openInterest} OI ($${r.spent.toFixed(4)})`)
    } catch (err) {
      // An empty range (already current) is not a failure.
      if (err instanceof Error && /Empty range/.test(err.message)) parts.push(`${root}: up to date`)
      else if (err instanceof OverBudgetError) parts.push(`${root}: skipped, $${err.estimate.total.toFixed(4)} is over the $${remaining.toFixed(4)} left`)
      else if (err instanceof OverCeilingError) {
        parts.push(`${root}: skipped, the $${err.ceilingUsd.toFixed(2)} cumulative ceiling is reached (ledger $${err.spentUsd.toFixed(2)})`)
        break
      } else throw err
    } finally {
      remaining = Math.max(0, remaining - (databentoSpend().totalUsd - before))
    }
    i++
  }
  return `Incremental: ${parts.join('; ')}`
}

let registered = false
export function registerMarketdataJobs(): void {
  if (registered) return
  registered = true
  registerJob(JOB_YAHOO, 'Yahoo daily history: futures fronts, spot, ETFs, miners, DXY/10Y/VIX/SPY/TIP/13W/USD-PHP, HRW wheat and soy complex; listed CME and CBOT futures months', (ctx) => ingestYahoo(ctx))
  registerJob(
    JOB_DATABENTO_INCREMENTAL,
    `Databento bars and open interest for roots with stored history (${DATABENTO_ROOTS.join('/')} when enabled; cost-guarded, ≤ $${INCREMENTAL_CAP}/day, under the cumulative ceiling)`,
    (ctx, params) => runIncremental(ctx, params),
  )
  registerJob(JOB_DATABENTO_BACKFILL, 'Databento backfill (params: roots, start, end, schemas, maxCost)', runBackfill)
  registerJob(
    JOB_CF_IMPORT,
    'Import the CommodityFutures Databento store for $0 (params: cfDataDir, roots, dryRun — a dry run unless dryRun is false); never scheduled',
    (ctx, params) => runCfImport(ctx, params),
  )
}
