import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDb, useTestDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { COPY_TABLES, copyMarketData } from './copy.js'

// The source is a real database FILE with every migration applied (the copy opens it read-only on
// its own connection); the target is the in-memory test database. Nothing touches data/.

let dir = ''
let sourcePath = ''

/** A source database file holding a little of every market-data table, plus tables the copy must never read. */
function makeSource(): void {
  const src = new Database(sourcePath)
  runMigrations(src)
  src.exec(`
    INSERT INTO contracts (symbol, root, year, month, last_trade, first_notice) VALUES
      ('ZCH27', 'ZC', 2027, 3, '2027-03-12', '2027-02-26'),
      ('ZCZ26', 'ZC', 2026, 12, '2026-12-14', '2026-11-30');
    INSERT INTO contract_bars (symbol, date, open, high, low, close, volume, open_interest, source) VALUES
      ('ZCH27', '2026-11-05', 455, 458, 452, 455.25, 1000, 50000, 'databento'),
      ('ZCH27', '2026-11-06', 455, 459, 454, 457.5, 1200, 50500, 'databento'),
      ('ZCZ26', '2026-11-06', 440, 444, 439, 442.75, 9000, 400000, 'databento');
    INSERT INTO prices_daily (symbol, date, open, high, low, close, volume, open_interest, source) VALUES
      ('ZC=F', '2026-11-06', 440, 444, 439, 442.75, 9000, NULL, 'yahoo'),
      ('PHP=X', '2026-11-06', NULL, NULL, NULL, 63.14, NULL, NULL, 'yahoo');
    INSERT INTO macro_series (series_id, date, value, source) VALUES
      ('DFII10', '2026-11-06', 1.92, 'fred'),
      ('CPIAUCSL', '2026-09-01', 331.2, 'fred');
    INSERT INTO cot_reports (market, report_date, published_at, open_interest, mm_long, mm_short) VALUES
      ('CORN', '2026-11-03', '2026-11-06T20:30:00Z', 1500000, 300000, 180000);
    INSERT INTO cot_positions (market, report, report_date, published_at, open_interest, category, long, short) VALUES
      ('CORN', 'disagg', '2026-11-03', '2026-11-06T20:30:00Z', 1500000, 'mm', 300000, 180000);
    INSERT INTO settings (key, value) VALUES ('source.only', '"never copied"');
  `)
  src.close()
}

const count = (table: string): number => (getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paloma-copy-'))
  sourcePath = join(dir, 'source.db')
  makeSource()
  useTestDb()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('copyMarketData', () => {
  it('merges the market-data tables by primary key: source rows replace the same key, target-only rows stay, nothing else is read', () => {
    const db = getDb()
    db.exec(`
      INSERT INTO contracts (symbol, root, year, month) VALUES ('ZCH27', 'ZC', 2027, 3);
      INSERT INTO contract_bars (symbol, date, close, source) VALUES
        ('ZCH27', '2026-11-06', 999, 'yahoo'),   -- the same key as a source row: replaced
        ('ZCH27', '2026-11-10', 461, 'yahoo');   -- only the target holds it: kept
      INSERT INTO macro_series (series_id, date, value, source) VALUES ('USDPHP_BSP', '2026-11-06', 63.143, 'bsp');
      INSERT INTO settings (key, value) VALUES ('target.only', '"kept"');
    `)
    const tables: string[] = []
    const report = copyMarketData({ from: sourcePath, onTable: (t) => tables.push(t) })

    expect(tables).toEqual([...COPY_TABLES])
    expect(report.dryRun).toBe(false)
    expect(report.tables).toEqual([
      { table: 'contracts', sourceRows: 2, before: 1, after: 2 },
      { table: 'contract_bars', sourceRows: 3, before: 2, after: 4 },
      { table: 'prices_daily', sourceRows: 2, before: 0, after: 2 },
      { table: 'macro_series', sourceRows: 2, before: 1, after: 3 },
      { table: 'cot_reports', sourceRows: 1, before: 0, after: 1 },
      { table: 'cot_positions', sourceRows: 1, before: 0, after: 1 },
    ])
    // The conflicting bar is the source's now (close, source and open interest), the target-only bar survives.
    expect(db.prepare(`SELECT close, source, open_interest AS oi FROM contract_bars WHERE symbol = 'ZCH27' AND date = '2026-11-06'`).get()).toEqual({ close: 457.5, source: 'databento', oi: 50500 })
    expect(db.prepare(`SELECT close, source FROM contract_bars WHERE symbol = 'ZCH27' AND date = '2026-11-10'`).get()).toEqual({ close: 461, source: 'yahoo' })
    // The contract row gained the source's dates.
    expect(db.prepare(`SELECT last_trade AS lastTrade FROM contracts WHERE symbol = 'ZCH27'`).get()).toEqual({ lastTrade: '2027-03-12' })
    expect(db.prepare(`SELECT value, source FROM macro_series WHERE series_id = 'USDPHP_BSP'`).get()).toEqual({ value: 63.143, source: 'bsp' })
    // Settings, the spend ledger and everything else are never copied.
    expect(db.prepare(`SELECT key FROM settings ORDER BY key`).all()).toEqual([{ key: 'target.only' }])
    expect(count('databento_pulls')).toBe(0)

    // Idempotent: a second run changes no count.
    const again = copyMarketData({ from: sourcePath })
    expect(again.tables.map((t) => [t.before, t.after])).toEqual(report.tables.map((t) => [t.after, t.after]))
  })

  it('copies only the tables asked for, in dependency order; a dry run counts and writes nothing', () => {
    const dry = copyMarketData({ from: sourcePath, dryRun: true })
    expect(dry.dryRun).toBe(true)
    expect(dry.tables.map((t) => [t.table, t.sourceRows, t.before, t.after])).toEqual([
      ['contracts', 2, 0, 0],
      ['contract_bars', 3, 0, 0],
      ['prices_daily', 2, 0, 0],
      ['macro_series', 2, 0, 0],
      ['cot_reports', 1, 0, 0],
      ['cot_positions', 1, 0, 0],
    ])
    for (const t of COPY_TABLES) expect(count(t), t).toBe(0)

    const some = copyMarketData({ from: sourcePath, tables: ['contract_bars', 'contracts'] })
    expect(some.tables.map((t) => t.table)).toEqual(['contracts', 'contract_bars'])
    expect(count('contracts')).toBe(2)
    expect(count('contract_bars')).toBe(3)
    expect(count('prices_daily')).toBe(0)
  })

  it('refuses before any write: an unknown table, a missing source file, a source whose columns differ', () => {
    expect(() => copyMarketData({ from: sourcePath, tables: ['contracts', 'settings'] })).toThrow(/Unknown table\(s\) settings; this command copies only contracts, contract_bars, prices_daily, macro_series, cot_reports, cot_positions/)
    expect(() => copyMarketData({ from: join(dir, 'missing.db') })).toThrow(/Source database not found/)
    expect(() => copyMarketData({ from: dir })).toThrow(/Source database not found/) // a folder is not a database

    // The LAST table of the walk is the one that differs: the earlier ones must not have been written.
    const src = new Database(sourcePath)
    src.exec('ALTER TABLE cot_positions DROP COLUMN published_at')
    src.close()
    expect(() => copyMarketData({ from: sourcePath })).toThrow(/cot_positions: the two databases disagree on the columns \(the source lacks published_at\) — run npm run db:migrate on both/)
    for (const t of COPY_TABLES) expect(count(t), t).toBe(0)
  })

  it('never writes the source: its row counts and its settings are unchanged after a copy', () => {
    copyMarketData({ from: sourcePath })
    const src = new Database(sourcePath, { readonly: true })
    try {
      expect((src.prepare('SELECT COUNT(*) AS n FROM contract_bars').get() as { n: number }).n).toBe(3)
      expect(src.prepare('SELECT key FROM settings').all()).toEqual([{ key: 'source.only' }])
    } finally {
      src.close()
    }
  })
})
