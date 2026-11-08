import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { listContracts, readContractBars } from '../../db/shared-repo.js'
import { databentoSpend, pullCovers, rootsWithDatabentoHistory } from '../repo.js'
import {
  cfRootsPresent,
  cleanPrice,
  coverageStart,
  formatCfImport,
  importCfHistory,
  listCfContractFiles,
  listCfSoftFiles,
  mapContractFile,
  mapSoftFile,
  toContractBars,
  type CfContractFile,
  type CfSoftRow,
} from './cf.js'

// Fixtures are excerpts of the real CommodityFutures store: ZCZ10 (its first five
// raw bars, the Sunday-dated Globex open included), ZCH26 (float noise, two bars
// with open interest, the last bar without), SB-2026-03 (ICE's two records a day,
// the second with low 0) and SB-2025-05 (2025-04-15, the one ICE day with no
// positive close at all).
const FIX = fileURLToPath(new URL('./__fixtures__/cf/', import.meta.url))
const read = <T>(rel: string) => JSON.parse(readFileSync(join(FIX, rel), 'utf8')) as T

describe('CommodityFutures store — pure mapping', () => {
  it('cleans the fixed-point noise and treats non-positive prices as unknown', () => {
    expect(cleanPrice(459.50000000000006)).toBe(459.5)
    expect(cleanPrice(17.720000000000002)).toBe(17.72)
    expect(cleanPrice(360)).toBe(360)
    expect(cleanPrice(0)).toBeNull()
    expect(cleanPrice(-1)).toBeNull()
    expect(cleanPrice(Number.NaN)).toBeNull()
    expect(cleanPrice('17.5')).toBeNull()
  })

  it('lists contract files and softs cache files per root, and the roots present', () => {
    expect(listCfContractFiles(FIX, 'ZC').map((p) => p.split(/[\\/]/).pop())).toEqual(['ZCH26.json', 'ZCZ10.json'])
    expect(listCfContractFiles(FIX, 'ZM')).toEqual([])
    expect(listCfContractFiles(join(FIX, 'nowhere'), 'ZC')).toEqual([])
    expect(listCfSoftFiles(FIX, 'SB').map((f) => [f.year, f.month])).toEqual([
      [2025, 5],
      [2026, 3],
    ])
    expect(listCfSoftFiles(FIX, 'ZC')).toEqual([])
    expect(cfRootsPresent(FIX)).toEqual(['ZC', 'SB'])
  })

  it('folds the Sunday-dated Globex open into Monday like a paid pull does', () => {
    const m = mapContractFile(read<CfContractFile>('contracts/ZCZ10.json'), 'ZC')!
    expect(m.contract).toEqual({ root: 'ZC', month: 12, year: 2010, symbol: 'ZCZ10' })
    expect(m.records).toBe(5)
    expect(m.bars.map((b) => b.date)).toEqual(['2010-06-07', '2010-06-08', '2010-06-09', '2010-06-10'])
    // Sunday's open, the extremes of both days, volumes summed, Monday's close.
    expect(m.bars[0]).toMatchObject({ open: 360, high: 360.75, low: 354.5, close: 355.25, volume: 1829 + 54252 })
  })

  it('carries open interest on the bars that have it and cleans the prices', () => {
    const m = mapContractFile(read<CfContractFile>('contracts/ZCH26.json'), 'ZC')!
    const rows = toContractBars(m)
    expect(rows).toHaveLength(5)
    expect(rows[1]).toMatchObject({ symbol: 'ZCH26', date: '2024-09-04', high: 459.5, close: 459.5, openInterest: null, source: 'databento' })
    expect(rows[2]).toMatchObject({ date: '2025-10-10', close: 429, openInterest: 381786 })
    expect(rows[3]).toMatchObject({ date: '2026-03-12', openInterest: 126 })
    expect(rows[4]).toMatchObject({ date: '2026-03-13', openInterest: null })
  })

  it('refuses a file that is not a contract of the root', () => {
    const file = read<CfContractFile>('contracts/ZCH26.json')
    expect(mapContractFile({ ...file, product: 'ZW' }, 'ZC')).toBeNull()
    expect(mapContractFile(file, 'ZW')).toBeNull()
    expect(mapContractFile({ ...file, symbol: 'ZCK26' }, 'ZC')).toBeNull()
  })

  it('reduces the two ICE records a day to one and drops a day without a positive close', () => {
    const m = mapSoftFile(read<CfSoftRow[]>('.bars-cache-softs/SB-2026-03.json'), 'SB', 3, 2026)
    expect(m.contract.symbol).toBe('SBH26')
    expect(m.records).toBe(4)
    expect(m.bars.map((b) => [b.date, b.close, b.low, b.volume])).toEqual([
      ['2024-12-27', 17.72, 17.65, 1711],
      ['2024-12-30', 17.67, 17.61, 3537],
    ])
    const none = mapSoftFile(read<CfSoftRow[]>('.bars-cache-softs/SB-2025-05.json'), 'SB', 5, 2025)
    expect(none.contract.symbol).toBe('SBK25')
    expect(none.bars).toEqual([])
  })

  it('claims the licence floor when the store starts within a week of it, else what it holds', () => {
    expect(coverageStart('ZC', '2010-06-07')).toBe('2010-06-06')
    expect(coverageStart('ZC', '2010-06-06')).toBe('2010-06-06')
    expect(coverageStart('SB', '2018-12-24')).toBe('2018-12-23')
    expect(coverageStart('ZC', '2012-01-03')).toBe('2012-01-03')
  })
})

describe('CommodityFutures import — database', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('a dry run reads and counts everything but writes nothing', () => {
    const r = importCfHistory({ cfDataDir: FIX, roots: ['ZC', 'SB'], dryRun: true })
    expect(r.dryRun).toBe(true)
    expect(r.roots[0]).toMatchObject({ root: 'ZC', files: 2, contracts: 2, bars: 9, openInterest: 2, start: '2010-06-07', end: '2026-03-13', frontMonthRows: 0, coverage: null })
    expect(r.roots[1]).toMatchObject({ root: 'SB', files: 2, contracts: 1, bars: 2, start: '2024-12-27', end: '2024-12-30' })
    expect(r.roots[1].skipped).toEqual(['SB-2025-05.json: no usable bars'])
    expect(listContracts('ZC')).toEqual([])
    expect(databentoSpend()).toMatchObject({ totalUsd: 0, pulls: 0 })
    expect(formatCfImport(r)).toMatch(/DRY RUN/)
    expect(formatCfImport(r)).toMatch(/ZC: 2 files → 2 contracts, 9 bars \(2 with OI\) 2010-06-07 → 2026-03-13/)
  })

  it('imports at $0, rebuilds the front month, claims the licence floor and is idempotent', () => {
    const first = importCfHistory({ cfDataDir: FIX, roots: ['ZC', 'SB'], dryRun: false })
    expect(first.roots[0].frontMonthRows).toBeGreaterThanOrEqual(4)
    expect(first.roots[0].coverage).toEqual({ start: '2010-06-06', end: '2026-03-13' })
    expect(first.roots[1].coverage).toEqual({ start: '2024-12-27', end: '2024-12-30' })

    expect(listContracts('ZC').map((c) => c.symbol).sort()).toEqual(['ZCH26', 'ZCZ10'])
    expect(listContracts('SB').map((c) => c.symbol)).toEqual(['SBH26']) // SBK25 had no usable bar: no contract row either
    const z10 = readContractBars('ZCZ10')
    expect(z10.map((b) => b.date)).toEqual(['2010-06-07', '2010-06-08', '2010-06-09', '2010-06-10'])
    expect(z10[0]).toMatchObject({ open: 360, close: 355.25, volume: 56081, source: 'databento' })
    expect(readContractBars('ZCH26').find((b) => b.date === '2025-10-10')?.openInterest).toBe(381786)
    expect(readContractBars('SBH26').map((b) => b.close)).toEqual([17.72, 17.67])

    // The ledger: one $0 row per root, and the windows a backfill would ask for are covered.
    expect(databentoSpend()).toMatchObject({ totalUsd: 0, pulls: 2 })
    expect(rootsWithDatabentoHistory()).toEqual(expect.arrayContaining(['SB', 'ZC']))
    expect(pullCovers('ZC', 'ohlcv-1d', '2010-06-06', '2011-06-04')).toBe(true)
    expect(pullCovers('ZC', 'ohlcv-1d', '2010-06-06', '2026-03-14')).toBe(false)
    expect(pullCovers('ZC', 'statistics', '2010-06-06', '2011-06-04')).toBe(false) // OI is partial: never claimed
    expect(pullCovers('SB', 'ohlcv-1d', '2024-12-27', '2024-12-30')).toBe(true)

    const again = importCfHistory({ cfDataDir: FIX, roots: ['ZC', 'SB'], dryRun: false })
    expect(again.roots.map((r) => r.bars)).toEqual(first.roots.map((r) => r.bars))
    expect(readContractBars('ZCZ10')).toHaveLength(4)
    expect(databentoSpend()).toMatchObject({ totalUsd: 0, pulls: 2 })
    expect(formatCfImport(again)).toMatch(/ledger covers 2010-06-06 → 2026-03-13 at \$0/)
  })

  it('skips a half-written file and keeps going', () => {
    const dir = mkdtempSync(join(tmpdir(), 'paloma-cf-'))
    try {
      mkdirSync(join(dir, 'contracts'))
      cpSync(join(FIX, 'contracts/ZCZ10.json'), join(dir, 'contracts/ZCZ10.json'))
      writeFileSync(join(dir, 'contracts/ZCH26.json'), readFileSync(join(FIX, 'contracts/ZCH26.json'), 'utf8').slice(0, 120))
      const r = importCfHistory({ cfDataDir: dir, roots: ['ZC'], dryRun: false })
      expect(r.roots[0]).toMatchObject({ files: 2, contracts: 1, bars: 4 })
      expect(r.roots[0].skipped).toHaveLength(1)
      expect(r.roots[0].skipped[0]).toMatch(/^ZCH26\.json: /)
      expect(readContractBars('ZCZ10')).toHaveLength(4)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an unknown root or a missing store directory with a clear message', () => {
    expect(() => importCfHistory({ cfDataDir: FIX, roots: ['XX'], dryRun: true })).toThrow(/Unknown root\(s\) XX/)
    expect(() => importCfHistory({ cfDataDir: join(FIX, 'nowhere'), roots: ['ZC'], dryRun: true })).toThrow(/data directory not found/)
  })

  afterEach(() => {
    // nothing: useTestDb() replaces the connection per test
  })
})
