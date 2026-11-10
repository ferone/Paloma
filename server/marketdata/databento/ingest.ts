import {
  DATABENTO_SCHEMAS,
  historyStartOf,
  type BackfillRequest,
  type CostEstimate,
  type DatabentoRoot,
  type DatabentoSchema,
} from '../../../shared/marketdata.js'
import { datasetOfRoot, futuresProduct, type DatabentoDataset } from '../../../shared/universe.js'
import { upsertContracts, upsertContractBars, type ContractBar, type ContractRow } from '../../db/shared-repo.js'
import type { JobContext } from '../../jobs/registry.js'
import { env } from '../../lib/env.js'
import { contractExpiry as quantContractExpiry, rawSymbolFor } from '../../quant/universe/contracts.js'
import { contractRow } from '../contracts.js'
import { refreshFrontMonth } from '../continuous.js'
import { incrementalResumeDate, latestOpenInterestDate } from '../open-interest.js'
import { databentoSpend, latestContractDate, pullCovers, recordDatabentoPull, updateOpenInterest } from '../repo.js'
import { DatabentoHttpError } from './client.js'
import type { DatabentoClient } from './client.js'
import { OverBudgetError, assertUnderCeiling, assertWithinBudget, costLimit, estimate, todayUtc } from './cost.js'
import {
  decodeOhlcv,
  decodeOpenInterest,
  foldWeekendBars,
  parseJsonLines,
  type DbnOhlcvRecord,
  type DbnStatRecord,
} from './parse.js'

// Databento → contracts / contract_bars / prices_daily orchestration.

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function dow(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}
function addMonths(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}

/** Saturday on or before `date`. */
export function saturdayOnOrBefore(date: string): string {
  return addDays(date, -((dow(date) + 1) % 7))
}

/**
 * Split [start, end) into windows of `months` (default 1) whose boundaries fall on Saturdays,
 * so a Sunday-evening bar always travels with its Monday. PURE.
 */
export function monthlyWindows(start: string, end: string, months = 1): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = []
  let cur = start
  while (cur < end) {
    let next = addMonths(cur, Math.max(1, Math.floor(months)))
    next = addDays(next, (6 - dow(next) + 7) % 7) // forward to Saturday
    if (next <= cur) next = addDays(cur, 7)
    if (next > end) next = end
    out.push({ start: cur, end: next })
    cur = next
  }
  return out
}

/**
 * Incremental resume point: the Saturday on/before the latest stored date (so
 * the last partial week is re-pulled idempotently), or `fallbackDays` ago for a
 * root with nothing stored.
 */
export function resumeStart(latest: string | null, today: string, fallbackDays = 30): string {
  return latest ? saturdayOnOrBefore(latest) : addDays(today, -fallbackDays)
}

export interface IngestDeps {
  client: DatabentoClient
  /** Per-pull budget (USD) a request may not exceed without an explicit maxCost. */
  budget: number
  /** Cumulative ceiling (USD) the ledger may reach; defaults to Settings → Data spend guard. */
  ceilingUsd?: number
  jobRunId?: number | null
}

export interface IngestResult {
  estimate: CostEstimate
  spent: number
  bars: number
  openInterest: number
  contracts: number
  frontMonthRows: number
  skippedSpreads: number
  /** Windows an earlier pull already covered (not paid again). */
  skippedWindows: number
}

const noopCtx: JobContext = { progress() {}, log() {}, runId: null }

/** Raw ICE contract symbols plausibly listed in a window: active months whose last trade falls in [start, end + 3 years). */
export function ifusCandidates(root: string, w: { start: string; end: string }): string[] {
  const months = futuresProduct(root)?.activeMonths ?? []
  const y0 = Number(w.start.slice(0, 4)) - 1
  const y1 = Number(w.end.slice(0, 4)) + 3
  const horizon = addMonths(w.end, 36)
  const out: string[] = []
  for (let y = y0; y <= y1; y++) {
    for (const m of months) {
      const exp = quantContractExpiry(root, m, y)
      if (!exp?.lastTrade) continue
      if (exp.lastTrade >= w.start && exp.lastTrade <= horizon) out.push(rawSymbolFor({ product: root, dataset: 'IFUS.IMPACT' }, m, y))
    }
  }
  return out
}

/** Whether `SB.FUT`-style parent symbology resolves on a dataset; probed once per dataset and root per process. */
const parentOk = new Map<string, boolean>()

/**
 * Cost-guarded pull. The FREE estimate for the whole request is checked first
 * (refused over budget unless maxCost allows it); each monthly chunk is then
 * re-estimated (free), the running total may never exceed the limit, and no
 * chunk starts once the install's cumulative ledger would pass its ceiling.
 */
export async function ingestDatabento(req: BackfillRequest, deps: IngestDeps, ctx: JobContext = noopCtx): Promise<IngestResult> {
  const schemas = DATABENTO_SCHEMAS.filter((s) => req.schemas.includes(s)) // ohlcv before statistics
  const ceiling = deps.ceilingUsd ?? env.databentoCeilingUsd
  const est = await estimate(deps.client, { ...req, schemas }, deps.budget)
  assertWithinBudget(est, req.maxCost)
  assertUnderCeiling(databentoSpend().totalUsd, est.total, ceiling)
  const limit = costLimit(deps.budget, req.maxCost)
  ctx.log(`Estimate $${est.total.toFixed(4)} for ${req.roots.join(',')} ${est.start}→${est.end} (limit $${limit.toFixed(2)}, ceiling $${ceiling.toFixed(2)})`)

  // Each root is windowed from its own dataset's licence start (an ICE root never asks for 2010).
  const windowsOf = (root: string) => {
    const from = est.start < historyStartOf(root) ? historyStartOf(root) : est.start
    return from < est.end ? monthlyWindows(from, est.end, req.windowMonths) : []
  }
  const steps = req.roots.reduce((n, r) => n + windowsOf(r).length * schemas.length, 0)
  let done = 0
  const result: IngestResult = { estimate: est, spent: 0, bars: 0, openInterest: 0, contracts: 0, frontMonthRows: 0, skippedSpreads: 0, skippedWindows: 0 }
  const seenContracts = new Set<string>()

  // Symbols for one window: parent symbology (`SB.FUT`) when the dataset supports it, else
  // the raw contract symbols listed in the window (ICE), each checked with a free get_cost.
  const symbolsFor = async (root: DatabentoRoot, dataset: DatabentoDataset, schema: DatabentoSchema, w: { start: string; end: string }): Promise<{ symbols: string[]; stypeIn: string; cost: number } | null> => {
    const parent = { symbols: [`${root}.FUT`], stypeIn: 'parent', schema, start: w.start, end: w.end, dataset }
    const key = `${dataset}:${root}`
    if (dataset === 'GLBX.MDP3' || parentOk.get(key) !== false) {
      try {
        const cost = await deps.client.getCost(parent)
        parentOk.set(key, true)
        return { symbols: parent.symbols, stypeIn: 'parent', cost }
      } catch (err) {
        // Before a product was listed (e.g. micro contracts in 2010) Databento cannot resolve
        // the parent symbol: there is simply no data for that window, so skip it.
        if (!(err instanceof DatabentoHttpError && err.status === 422 && /symbology_invalid|could not be resolved|could be resolved/i.test(err.message))) throw err
        if (dataset === 'GLBX.MDP3') return null
        parentOk.set(key, false)
      }
    }
    // Raw-symbol path (ICE): keep the contracts Databento can price; unresolvable ones are not listed.
    const symbols: string[] = []
    let cost = 0
    for (const sym of ifusCandidates(root, w)) {
      try {
        cost += await deps.client.getCost({ symbols: [sym], stypeIn: 'raw_symbol', schema, start: w.start, end: w.end, dataset })
        symbols.push(sym)
      } catch (err) {
        if (!(err instanceof DatabentoHttpError && err.status === 422)) throw err
      }
    }
    return symbols.length ? { symbols, stypeIn: 'raw_symbol', cost } : null
  }

  // One window: skip it when an earlier pull covered it (resuming never pays twice);
  // when the download keeps failing (dropped connections on very large or slow
  // responses), split it in half and pull each half, down to about a month.
  const pull = async (root: DatabentoRoot, schema: DatabentoSchema, w: { start: string; end: string }): Promise<number> => {
    if (pullCovers(root, schema, w.start, w.end)) {
      result.skippedWindows++
      return 0
    }
    const dataset = datasetOfRoot(root)
    const resolved = await symbolsFor(root, dataset, schema, w)
    if (!resolved) {
      result.skippedWindows++
      return 0
    }
    const { symbols, stypeIn, cost } = resolved
    if (result.spent + cost > limit + 1e-9) {
      throw new OverBudgetError({ ...est, total: Math.round((result.spent + cost) * 1e6) / 1e6 }, limit)
    }
    // The ceiling is checked against the LEDGER right before every paid download.
    assertUnderCeiling(databentoSpend().totalUsd, cost, ceiling)
    const q = { symbols, stypeIn, schema, start: w.start, end: w.end, dataset }
    let body: string
    try {
      body = await deps.client.getRange(q)
    } catch (err) {
      const days = (Date.parse(w.end) - Date.parse(w.start)) / 86_400_000
      if (err instanceof DatabentoHttpError || days <= 35) throw err
      const mid = addDays(w.start, Math.floor(days / 2))
      ctx.log(`${root} ${schema} ${w.start}→${w.end} failed (${err instanceof Error ? err.message : String(err)}); splitting at ${mid}`)
      return (await pull(root, schema, { start: w.start, end: mid })) + (await pull(root, schema, { start: mid, end: w.end }))
    }
    result.spent += cost
    const written = await applyChunk(root, schema, body, w, deps, result, seenContracts, dataset)
    recordDatabentoPull({
      jobRunId: deps.jobRunId ?? null,
      root,
      schema,
      start: w.start,
      end: w.end,
      estimatedCost: cost,
      records: written.records,
      rowsWritten: written.rows,
    })
    return written.rows
  }

  for (const root of req.roots) {
    for (const w of windowsOf(root)) {
      for (const schema of schemas) {
        const rows = await pull(root, schema, w)
        done++
        ctx.progress(done / (steps + 1), `${root} ${schema} ${w.start}→${w.end}: ${rows} rows`)
      }
    }
    if (schemas.includes('ohlcv-1d') || schemas.includes('statistics')) {
      result.frontMonthRows += refreshFrontMonth(root, addDays(est.start, -7))
    }
  }
  result.spent = Math.round(result.spent * 1e6) / 1e6
  result.contracts = seenContracts.size
  return result
}

async function applyChunk(
  root: DatabentoRoot,
  schema: DatabentoSchema,
  body: string,
  w: { start: string; end: string },
  deps: IngestDeps,
  result: IngestResult,
  seen: Set<string>,
  dataset: DatabentoDataset,
): Promise<{ records: number; rows: number }> {
  if (schema === 'ohlcv-1d') {
    const records = parseJsonLines<DbnOhlcvRecord>(body)
    let dec = decodeOhlcv(records, root, {}, dataset)
    if (dec.unmapped.length) dec = decodeOhlcv(records, root, await deps.client.resolveInstrumentIds(dec.unmapped, w.start, w.end, dataset), dataset)
    result.skippedSpreads += dec.skippedSpreads
    const bars = foldWeekendBars(dec.rows)
    const contracts = new Map<string, ContractRow>()
    for (const b of bars) {
      if (!contracts.has(b.contract.symbol)) contracts.set(b.contract.symbol, contractRow(b.contract))
      seen.add(b.contract.symbol)
    }
    upsertContracts([...contracts.values()])
    const rows: ContractBar[] = bars.map((b) => ({
      symbol: b.contract.symbol,
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      openInterest: null,
      source: 'databento',
    }))
    upsertContractBars(rows)
    result.bars += rows.length
    return { records: records.length, rows: rows.length }
  }
  const records = parseJsonLines<DbnStatRecord>(body)
  let dec = decodeOpenInterest(records, root, {}, dataset)
  if (dec.unmapped.length) dec = decodeOpenInterest(records, root, await deps.client.resolveInstrumentIds(dec.unmapped, w.start, w.end, dataset), dataset)
  result.skippedSpreads += dec.skippedSpreads
  const n = updateOpenInterest(dec.rows.map((r) => ({ symbol: r.contract.symbol, date: r.date, openInterest: r.openInterest })))
  result.openInterest += n
  return { records: records.length, rows: n }
}

export interface IncrementalGate {
  /** Roots that already hold Databento history (extended nightly). */
  history: ReadonlySet<string>
  /** Roots the operator allows the nightly job to START (a paid pull from today − 30 d). */
  autoRoots: readonly string[]
}

/**
 * Incremental request per root: resume from the latest stored Databento date
 * (or a slightly older latest open interest, see incrementalResumeDate). Both
 * schemas are pulled from there, so open interest accrues going forward. With a
 * gate, a root with nothing stored is planned only when it is on the allow-list:
 * a new asset is never pulled "from today − 30 d" by accident.
 */
export function incrementalRequests(roots: readonly DatabentoRoot[], today = todayUtc(), gate?: IncrementalGate): { root: DatabentoRoot; start: string }[] {
  return roots
    .filter((root) => !gate || gate.history.has(root) || gate.autoRoots.includes(root))
    .map((root) => ({ root, start: resumeStart(incrementalResumeDate(latestContractDate(root, 'databento'), latestOpenInterestDate(root)), today) }))
}
