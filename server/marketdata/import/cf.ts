import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { DATABENTO_ROOTS, historyStartOf, isDatabentoRoot } from '../../../shared/marketdata.js'
import { getDb } from '../../db/client.js'
import { upsertContractBars, upsertContracts, type ContractBar } from '../../db/shared-repo.js'
import type { JobContext } from '../../jobs/registry.js'
import { canonicalSymbol, contractRow, type ParsedContract } from '../contracts.js'
import { refreshFrontMonth } from '../continuous.js'
import { foldWeekendBars, type DecodedBar } from '../databento/parse.js'
import { CF_IMPORT_SOURCE, databentoSpend, recordImportCoverage } from '../repo.js'

// Import of the sibling CommodityFutures repo's Databento store — history that
// was already paid for there, so it costs $0 here.
//
//   <cfDataDir>/contracts/<ROOT><M><YY>.json      CME/CBOT per-contract files
//     { symbol, product, month, year, instrumentId, bars: [{ date, open, high, low, close, volume, openInterest? }] }
//   <cfDataDir>/.bars-cache-softs/<ROOT>-YYYY-MM.json   ICE softs, one contract month per file
//     [{ date, instrumentId, open, high, low, close, volume }, …]  (ICE emits two records a day)
//
// Both are raw Databento daily bars: UTC-day aggregates (Sunday-dated Globex
// opens) with the float noise of the fixed-point conversion. They go through
// the same `foldWeekendBars` / `pickDailyBar` path as a paid pull, so the stored
// series is indistinguishable from one Paloma downloaded itself. Bars are stored
// with source 'databento' (that is what they are); provenance lives in the
// pulls ledger as a $0 row with source 'cf-import', which `pullCovers` then
// honours so the same window is never bought again.

export interface CfBar {
  date: string
  open?: number | null
  high?: number | null
  low?: number | null
  close: number
  volume?: number | null
  openInterest?: number | null
}

export interface CfContractFile {
  symbol: string
  product: string
  month: number
  year: number
  instrumentId?: number
  bars: CfBar[]
}

export interface CfSoftRow {
  date: string
  instrumentId?: number
  open?: number | null
  high?: number | null
  low?: number | null
  close: number
  volume?: number | null
}

/** One contract's clean daily bars plus the open interest known for them (key `symbol|date`). */
export interface MappedContract {
  contract: ParsedContract
  bars: DecodedBar[]
  openInterest: Map<string, number>
  /** Raw records read from the file, before dedupe and folding. */
  records: number
}

export interface CfRootResult {
  root: string
  files: number
  /** Files not imported, with the reason (half-written JSON, wrong product, no usable bar). */
  skipped: string[]
  contracts: number
  bars: number
  /** Bars that carry open interest. */
  openInterest: number
  start: string | null
  end: string | null
  frontMonthRows: number
  /** Window claimed in the pulls ledger (null on a dry run or when nothing was imported). */
  coverage: { start: string; end: string } | null
}

export interface CfImportResult {
  cfDataDir: string
  dryRun: boolean
  roots: CfRootResult[]
}

export interface CfImportOptions {
  cfDataDir: string
  roots: readonly string[]
  /** Default true: read, map and count, write nothing. */
  dryRun?: boolean
  jobRunId?: number | null
}

/** Within this many days of the dataset's licence floor, the coverage row claims the floor itself. */
export const FLOOR_SLACK_DAYS = 7

const MONTH_CODES = 'FGHJKMNQUVXZ'

/** `CF_DATA_DIR`, else the sibling checkout next to this repo. */
export function defaultCfDataDir(): string {
  return process.env.CF_DATA_DIR || resolve(process.cwd(), '..', 'CommodityFutures', 'data')
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Per-contract files of a root (`ZCH26.json`), sorted by name. Empty when the directory is missing. */
export function listCfContractFiles(cfDataDir: string, root: string): string[] {
  const dir = join(cfDataDir, 'contracts')
  if (!isDir(dir)) return []
  const re = new RegExp(`^${root}[${MONTH_CODES}]\\d{2}\\.json$`)
  return readdirSync(dir)
    .filter((f) => re.test(f))
    .sort()
    .map((f) => join(dir, f))
}

/** ICE softs cache files of a root (`SB-2026-03.json`), ascending by delivery month. */
export function listCfSoftFiles(cfDataDir: string, root: string): { path: string; year: number; month: number }[] {
  const dir = join(cfDataDir, '.bars-cache-softs')
  if (!isDir(dir)) return []
  const re = new RegExp(`^${root}-(\\d{4})-(\\d{2})\\.json$`)
  return readdirSync(dir)
    .flatMap((f) => {
      const m = re.exec(f)
      return m ? [{ path: join(dir, f), year: Number(m[1]), month: Number(m[2]) }] : []
    })
    .sort((a, b) => a.year * 12 + a.month - (b.year * 12 + b.month))
}

/** Roots of the universe that have at least one file in the store. */
export function cfRootsPresent(cfDataDir: string): string[] {
  return DATABENTO_ROOTS.filter((r) => listCfContractFiles(cfDataDir, r).length > 0 || listCfSoftFiles(cfDataDir, r).length > 0)
}

/**
 * A price from the CF store: positive and finite, rounded to 1e-6 so the fixed-point
 * conversion noise (459.50000000000006) disappears. Anything else — including the
 * zero that ICE puts in the second daily record — is "unknown" (null). PURE.
 */
export function cleanPrice(x: unknown): number | null {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.round(x * 1e6) / 1e6 : null
}

function cleanVolume(x: unknown): number {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.round(x) : 0
}

function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The weekday a raw UTC-day bar lands on after `foldWeekendBars`. */
function foldedDate(date: string): string {
  const w = dayOfWeek(date)
  return w === 6 ? addDays(date, 2) : w === 0 ? addDays(date, 1) : date
}

function decode(contract: ParsedContract, rows: CfBar[] | CfSoftRow[], instrumentId: number): DecodedBar[] {
  return rows
    .filter((r) => typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .map((r) => ({
      contract,
      date: r.date,
      instrumentId: 'instrumentId' in r && typeof r.instrumentId === 'number' ? r.instrumentId : instrumentId,
      open: cleanPrice(r.open),
      high: cleanPrice(r.high),
      low: cleanPrice(r.low),
      // A non-positive close must survive to pickDailyBar, which drops it (0 never passes `close > 0`).
      close: cleanPrice(r.close) ?? 0,
      volume: cleanVolume(r.volume),
    }))
}

/**
 * Map one CME/CBOT contract file. Null when the file is not a contract of
 * `root` (wrong product or a symbol that does not match its month/year). PURE.
 */
export function mapContractFile(file: CfContractFile, root: string): MappedContract | null {
  if (!file || file.product !== root || !Array.isArray(file.bars)) return null
  if (!Number.isInteger(file.month) || !Number.isInteger(file.year) || file.month < 1 || file.month > 12) return null
  const symbol = canonicalSymbol(root, file.month, file.year)
  if (file.symbol !== symbol) return null
  const contract: ParsedContract = { root, month: file.month, year: file.year, symbol }
  const bars = foldWeekendBars(decode(contract, file.bars, file.instrumentId ?? 0))
  const kept = new Set(bars.map((b) => `${symbol}|${b.date}`))
  // Open interest is a settlement figure: keep it on the weekday the bar folds into;
  // a weekday value always wins over one carried by a Sunday-dated record.
  const openInterest = new Map<string, number>()
  const weekend: CfBar[] = []
  for (const b of file.bars) {
    if (typeof b.openInterest !== 'number' || !Number.isFinite(b.openInterest) || b.openInterest < 0) continue
    const w = dayOfWeek(b.date)
    if (w === 0 || w === 6) weekend.push(b)
    else if (kept.has(`${symbol}|${b.date}`)) openInterest.set(`${symbol}|${b.date}`, b.openInterest)
  }
  for (const b of weekend) {
    const k = `${symbol}|${foldedDate(b.date)}`
    if (kept.has(k) && !openInterest.has(k)) openInterest.set(k, b.openInterest!)
  }
  return { contract, bars, openInterest, records: file.bars.length }
}

/**
 * Map one ICE softs cache file (a single contract month): the two daily
 * records collapse to one via `pickDailyBar`, a day with no positive close is
 * dropped. PURE.
 */
export function mapSoftFile(rows: CfSoftRow[], root: string, month: number, year: number): MappedContract {
  const symbol = canonicalSymbol(root, month, year)
  const contract: ParsedContract = { root, month, year, symbol }
  const list = Array.isArray(rows) ? rows : []
  return { contract, bars: foldWeekendBars(decode(contract, list, 0)), openInterest: new Map(), records: list.length }
}

/** Stored rows for a mapped contract; source 'databento' because that is what the bars are. */
export function toContractBars(m: MappedContract, source = 'databento'): ContractBar[] {
  return m.bars.map((b) => ({
    symbol: b.contract.symbol,
    date: b.date,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
    openInterest: m.openInterest.get(`${b.contract.symbol}|${b.date}`) ?? null,
    source,
  }))
}

/**
 * The `start` the $0 coverage row claims. Backfill windows begin at the dataset's
 * licence floor, and `pullCovers` needs `row.start <= window.start`; the first raw
 * CF bar sits on the floor itself (a Sunday that folds to Monday) or a day after it,
 * so a first bar within FLOOR_SLACK_DAYS claims the floor. A store that genuinely
 * starts later claims only what it holds. PURE.
 */
export function coverageStart(root: string, firstBar: string): string {
  const floor = historyStartOf(root)
  if (firstBar <= floor) return floor
  const days = (new Date(`${firstBar}T00:00:00Z`).getTime() - new Date(`${floor}T00:00:00Z`).getTime()) / 86_400_000
  return days <= FLOOR_SLACK_DAYS ? floor : firstBar
}

type Source = { path: string; kind: 'contract' } | { path: string; kind: 'soft'; year: number; month: number }

function mapSource(s: Source, root: string): MappedContract | null {
  const json: unknown = JSON.parse(readFileSync(s.path, 'utf8'))
  return s.kind === 'contract' ? mapContractFile(json as CfContractFile, root) : mapSoftFile(json as CfSoftRow[], root, s.month, s.year)
}

/**
 * Import the CF store for `roots`. Each file is one transaction (contract row +
 * bars, open interest inline); a file that fails to parse — the sibling repo may
 * be writing it right now — is skipped and listed, never fatal. After a root:
 * front-month series rebuilt and the $0 coverage row written (dedupe by root).
 */
export function importCfHistory(opts: CfImportOptions, ctx?: JobContext): CfImportResult {
  const dryRun = opts.dryRun ?? true
  const cfDataDir = resolve(opts.cfDataDir)
  if (!isDir(cfDataDir)) throw new Error(`CommodityFutures data directory not found: ${cfDataDir} (pass cf=<path> or set CF_DATA_DIR)`)
  const unknown = opts.roots.filter((r) => !isDatabentoRoot(r))
  if (unknown.length) throw new Error(`Unknown root(s) ${unknown.join(', ')}; expected one of ${DATABENTO_ROOTS.join(', ')}`)

  const results: CfRootResult[] = []
  opts.roots.forEach((root, i) => {
    const sources: Source[] = [
      ...listCfContractFiles(cfDataDir, root).map((path): Source => ({ path, kind: 'contract' })),
      ...listCfSoftFiles(cfDataDir, root).map((s): Source => ({ ...s, kind: 'soft' })),
    ]
    const r: CfRootResult = { root, files: sources.length, skipped: [], contracts: 0, bars: 0, openInterest: 0, start: null, end: null, frontMonthRows: 0, coverage: null }
    let records = 0
    ctx?.progress(i / opts.roots.length, `${root}: ${sources.length} CF file(s)`)
    for (const s of sources) {
      let mapped: MappedContract | null
      try {
        mapped = mapSource(s, root)
      } catch (err) {
        r.skipped.push(`${basename(s.path)}: ${err instanceof Error ? err.message : String(err)}`)
        continue
      }
      if (!mapped) {
        r.skipped.push(`${basename(s.path)}: not a ${root} contract file`)
        continue
      }
      records += mapped.records
      if (!mapped.bars.length) {
        r.skipped.push(`${basename(s.path)}: no usable bars`)
        continue
      }
      const rows = toContractBars(mapped)
      r.contracts += 1
      r.bars += rows.length
      r.openInterest += rows.filter((b) => b.openInterest != null).length
      const first = rows[0].date
      const last = rows[rows.length - 1].date
      if (r.start == null || first < r.start) r.start = first
      if (r.end == null || last > r.end) r.end = last
      if (!dryRun) {
        getDb().transaction(() => {
          upsertContracts([contractRow(mapped!.contract)])
          upsertContractBars(rows)
        })()
      }
    }
    if (!dryRun && r.bars > 0 && r.start && r.end) {
      r.frontMonthRows = refreshFrontMonth(root)
      const start = coverageStart(root, r.start)
      recordImportCoverage({
        jobRunId: opts.jobRunId ?? null,
        root,
        schema: 'ohlcv-1d',
        start,
        end: r.end,
        records,
        rowsWritten: r.bars,
        note: `from the CommodityFutures Databento store (${r.contracts} contracts, ${r.bars} bars, ${r.openInterest} with open interest, ${cfDataDir})`,
      })
      r.coverage = { start, end: r.end }
    }
    results.push(r)
  })
  ctx?.progress(1)
  return { cfDataDir, dryRun, roots: results }
}

const n = (x: number) => x.toLocaleString('en-US')

/** One line per root plus the ledger position, for the CLI and the job message. */
export function formatCfImport(r: CfImportResult): string {
  const lines = r.roots.map((x) => {
    if (!x.files) return `${x.root}: no CF files`
    const oi = x.openInterest ? ` (${n(x.openInterest)} with OI)` : ''
    const front = r.dryRun ? '' : `, ${n(x.frontMonthRows)} front-month rows`
    const cov = x.coverage ? `; ledger covers ${x.coverage.start} → ${x.coverage.end} at $0` : ''
    const skipped = x.skipped.length ? `; skipped ${x.skipped.length}: ${x.skipped.slice(0, 3).join(' | ')}${x.skipped.length > 3 ? ' | …' : ''}` : ''
    return `${x.root}: ${x.files} files → ${n(x.contracts)} contracts, ${n(x.bars)} bars${oi} ${x.start ?? '—'} → ${x.end ?? '—'}${front}${cov}${skipped}`
  })
  const head = r.dryRun ? `CF import DRY RUN from ${r.cfDataDir} (nothing written)` : `CF import from ${r.cfDataDir} — $0 (${CF_IMPORT_SOURCE} rows in the ledger)`
  const spend = databentoSpend()
  return [head, ...lines, `Databento ledger: $${spend.totalUsd.toFixed(2)} over ${spend.pulls} pull(s)`].join('\n')
}
