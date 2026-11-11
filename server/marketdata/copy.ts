import Database from 'better-sqlite3'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { getDb } from '../db/client.js'

// Copies MARKET DATA from another local database of this app into the connected one (DB_PATH):
// the futures contracts and their daily bars, the daily prices, the macro series and the CFTC
// positioning. It exists so a demo or test database can hold the history the real one already
// paid for, without a second Databento pull. Decisions a reader must know:
// - Market data only. The spend ledger (databento_pulls), settings, secrets, job runs, artifacts
//   and every domain table (portfolio, procurement, AI, ML, quant) are never copied: a ledger row
//   records money spent by the database that pulled it, and derived tables are recomputed by
//   their own jobs on the target.
// - The source is opened READ-ONLY on its own connection and never written.
// - Rows are merged by the table's primary key (INSERT OR REPLACE): a source row replaces the
//   target's row of the same key, rows only the target holds are kept. One transaction per table.
// - Both databases must agree on each table's columns (the same migrations applied); every table
//   is checked before the first write, so a mismatch copies nothing.

/** The tables this command may copy, in dependency order. */
export const COPY_TABLES = ['contracts', 'contract_bars', 'prices_daily', 'macro_series', 'cot_reports', 'cot_positions'] as const
export type CopyTable = (typeof COPY_TABLES)[number]

export interface CopyOptions {
  /** Path of the source database file. */
  from: string
  /** Tables to copy (default: all of COPY_TABLES). */
  tables?: readonly string[]
  /** Count only; write nothing. */
  dryRun?: boolean
  /** Called after each table with the rows read from the source. */
  onTable?: (table: CopyTable, sourceRows: number) => void
}

export interface CopyTableReport {
  table: CopyTable
  /** Rows in the source table. */
  sourceRows: number
  /** Rows in the target table before and after the copy (equal on a dry run). */
  before: number
  after: number
}

export interface CopyReport {
  from: string
  dryRun: boolean
  tables: CopyTableReport[]
}

const isCopyTable = (t: string): t is CopyTable => (COPY_TABLES as readonly string[]).includes(t)
const q = (id: string): string => `"${id.replace(/"/g, '""')}"`

function columnsOf(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${q(table)})`).all() as { name: string }[]).map((c) => c.name)
}

const countOf = (db: Database.Database, table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${q(table)}`).get() as { n: number }).n

/**
 * Copy the market-data tables of `from` into the connected database. Throws before any write on an
 * unknown table name, a missing source file, or a table whose columns differ between the two.
 */
export function copyMarketData(opts: CopyOptions): CopyReport {
  const requested = opts.tables?.length ? [...opts.tables] : [...COPY_TABLES]
  const unknown = requested.filter((t) => !isCopyTable(t))
  if (unknown.length) throw new Error(`Unknown table(s) ${unknown.join(', ')}; this command copies only ${COPY_TABLES.join(', ')}`)
  // Dependency order whatever order was asked for.
  const tables = COPY_TABLES.filter((t) => requested.includes(t))
  const from = resolve(opts.from)
  if (!existsSync(from) || !statSync(from).isFile()) throw new Error(`Source database not found: ${from}`)

  const dst = getDb()
  const src = new Database(from, { readonly: true, fileMustExist: true })
  try {
    const plan = tables.map((table) => {
      const target = columnsOf(dst, table)
      const source = columnsOf(src, table)
      if (!target.length) throw new Error(`${table}: the target database has no such table — run npm run db:migrate on it`)
      if (!source.length) throw new Error(`${table}: the source database has no such table — run npm run db:migrate on it`)
      const missing = target.filter((c) => !source.includes(c))
      const extra = source.filter((c) => !target.includes(c))
      if (missing.length || extra.length) {
        throw new Error(`${table}: the two databases disagree on the columns (${[missing.length ? `the source lacks ${missing.join(', ')}` : '', extra.length ? `the target lacks ${extra.join(', ')}` : ''].filter(Boolean).join('; ')}) — run npm run db:migrate on both`)
      }
      return { table, columns: target }
    })

    const report: CopyTableReport[] = []
    for (const { table, columns } of plan) {
      const sourceRows = countOf(src, table)
      const before = countOf(dst, table)
      if (!opts.dryRun) {
        const cols = columns.map(q).join(', ')
        const select = src.prepare(`SELECT ${cols} FROM ${q(table)}`).raw(true)
        const insert = dst.prepare(`INSERT OR REPLACE INTO ${q(table)} (${cols}) VALUES (${columns.map(() => '?').join(', ')})`)
        dst.transaction(() => {
          for (const row of select.iterate() as IterableIterator<unknown[]>) insert.run(row)
        })()
      }
      report.push({ table, sourceRows, before, after: countOf(dst, table) })
      opts.onTable?.(table, sourceRows)
    }
    return { from, dryRun: opts.dryRun === true, tables: report }
  } finally {
    src.close()
  }
}
