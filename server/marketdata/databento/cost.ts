import {
  DATABENTO_HISTORY_START,
  DATASET_INFO,
  type CostEstimate,
  type CostLine,
  type EstimateRequest,
} from '../../../shared/marketdata.js'
import { datasetOfRoot, type DatabentoDataset } from '../../../shared/universe.js'
import type { DatabentoClient } from './client.js'

// Credit guard. Every paid pull is preceded by the FREE metadata.get_cost
// estimate; the pull is refused when the estimate exceeds the allowed limit
// (per pull) or when the install's cumulative ledger would pass its ceiling.

export class OverBudgetError extends Error {
  constructor(
    readonly estimate: CostEstimate,
    readonly limit: number,
  ) {
    super(
      `Estimated cost $${estimate.total.toFixed(4)} exceeds the allowed $${limit.toFixed(2)}` +
        (limit === estimate.budget ? ' (DATABENTO_BUDGET). Pass an explicit maxCost to override.' : ' (maxCost).'),
    )
  }
}

/** The cumulative ceiling (all pulls of this install) would be passed by the next download. Never overridable per pull. */
export class OverCeilingError extends Error {
  constructor(
    readonly spentUsd: number,
    readonly nextCostUsd: number,
    readonly ceilingUsd: number,
  ) {
    super(
      `Cumulative Databento spend $${spentUsd.toFixed(2)} + $${nextCostUsd.toFixed(4)} would pass the $${ceilingUsd.toFixed(2)} ceiling (Settings → Data spend guard → Cumulative ceiling)`,
    )
  }
}

/**
 * The spending limit for a pull: an explicit `maxCost` when given (it may
 * raise the cap above DATABENTO_BUDGET, or tighten it), otherwise the budget.
 */
export function costLimit(budget: number, maxCost?: number | null): number {
  return maxCost != null && Number.isFinite(maxCost) && maxCost >= 0 ? maxCost : budget
}

/** Throw OverBudgetError unless the estimate fits the limit. PURE. */
export function assertWithinBudget(estimate: CostEstimate, maxCost?: number | null): void {
  const limit = costLimit(estimate.budget, maxCost)
  if (!(estimate.total <= limit)) throw new OverBudgetError(estimate, limit)
}

/** Throw OverCeilingError unless spent + next stays under the cumulative ceiling. PURE. */
export function assertUnderCeiling(spentUsd: number, nextCostUsd: number, ceilingUsd: number): void {
  if (!(spentUsd + nextCostUsd <= ceilingUsd + 1e-9)) throw new OverCeilingError(spentUsd, nextCostUsd, ceilingUsd)
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Clamp a request to the licensed window: start ≥ the dataset's first licensed
 * date (`floor`, GLBX 2010-06-06 by default), end ≤ the dataset's available end
 * (Databento rejects ranges past it). Dates are YYYY-MM-DD; `end` is exclusive.
 */
export function clampRange(start: string, end: string | undefined, availableEnd: string, floor: string = DATABENTO_HISTORY_START): { start: string; end: string } {
  if (!ISO.test(start)) throw new Error(`Invalid start date: ${start}`)
  if (end && !ISO.test(end)) throw new Error(`Invalid end date: ${end}`)
  const s = start < floor ? floor : start
  const availDay = availableEnd.slice(0, 10)
  const e = !end || end > availDay ? availDay : end
  if (e <= s) throw new Error(`Empty range: ${s} → ${e} (data available through ${availDay})`)
  return { start: s, end: e }
}

/**
 * FREE estimate of a request: one get_cost per (root, schema). Roots are
 * grouped by dataset, each group clamped to its own licence window (so an ICE
 * root never asks for 2010); the estimate's start/end span every group.
 */
export async function estimate(
  client: DatabentoClient,
  req: EstimateRequest,
  budget: number,
  availableEnd?: string,
): Promise<CostEstimate> {
  const groups = new Map<DatabentoDataset, string[]>()
  for (const root of req.roots) {
    const ds = datasetOfRoot(root)
    groups.set(ds, [...(groups.get(ds) ?? []), root])
  }
  const lines: CostLine[] = []
  const datasets: DatabentoDataset[] = []
  let start = null as string | null
  let end = null as string | null
  let emptyError: Error | null = null
  for (const [ds, roots] of groups) {
    const avail = availableEnd ?? (await client.getDatasetRange(ds)).end
    let range: { start: string; end: string }
    try {
      range = clampRange(req.start, req.end, avail, DATASET_INFO[ds].historyStart)
    } catch (err) {
      // A window entirely before this dataset's licence (e.g. sugar in 2012) adds nothing; the
      // request is empty only if EVERY group is.
      if (err instanceof Error && /Empty range/.test(err.message) && groups.size > 1) {
        emptyError = err
        continue
      }
      throw err
    }
    datasets.push(ds)
    start = start == null || range.start < start ? range.start : start
    end = end == null || range.end > end ? range.end : end
    // get_cost is free but slow for long ranges: ask for every (root, schema) in parallel.
    const pairs = roots.flatMap((root) => req.schemas.map((schema) => ({ root, schema })))
    lines.push(
      ...(await Promise.all(
        pairs.map(async ({ root, schema }) => ({
          root,
          schema,
          dataset: ds,
          cost: await client.getCost({ symbols: [`${root}.FUT`], stypeIn: 'parent', schema, start: range.start, end: range.end, dataset: ds }),
        })),
      )),
    )
  }
  if (start == null || end == null) throw emptyError ?? new Error('Nothing to estimate')
  const total = Math.round(lines.reduce((s, l) => s + l.cost, 0) * 1e6) / 1e6
  return { dataset: datasets.join(' · '), start, end, lines, total, budget, withinBudget: total <= budget }
}
