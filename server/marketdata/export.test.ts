import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Writable } from 'node:stream'
import express, { type Response } from 'express'
import { isExportDataset } from '../../shared/marketdata.js'
import { getDb, useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertContracts } from '../db/shared-repo.js'
import { RELEASE_CALENDAR_ROWS, ensureCalendar, upsertDocument, upsertReleases } from '../procurement/data/repo.js'
import { csvField, csvRow, toCsv } from './csv.js'
import { ExportNotFoundError, buildExportQuery, dateColumn, exportFilename, streamExport, tableColumns, type ExportFilters } from './export.js'
import { router } from './router.js'

// ── Byte-identity of the exports that existed before Stage 7 part B ──────────────────────────
// The literals below are the output of the implementation BEFORE the procurement tables joined
// the export whitelist (commit 2547b33), captured by running these very tests against it. Never
// edit a literal to make a test pass: a difference means an existing export changed.

const MARKET_BEFORE = ['prices_daily', 'contracts', 'contract_bars', 'macro_series', 'cot_reports']
const GENERIC_BEFORE = ['pf_transactions', 'pf_nav_snapshots', 'pf_physical_items', 'pf_fund_units', 'cot_positions', 'ai_reports', 'ml_predictions', 'ml_runs']

/** Before part B: { dataset, sql, params } for symbol GC, source yahoo, 2026-09-01 to 2026-09-30. */
const BEFORE_FILTERED = [
  String.raw`{"dataset":"prices_daily","sql":"SELECT symbol, date, open, high, low, close, volume, open_interest, source FROM prices_daily WHERE symbol = ? AND source = ? AND date >= ? AND date <= ? ORDER BY symbol, source, date","params":["GC","yahoo","2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"contracts","sql":"SELECT symbol, root, year, month, last_trade, first_notice FROM contracts WHERE root = ? ORDER BY root, year, month","params":["GC"]}`,
  String.raw`{"dataset":"contract_bars","sql":"SELECT b.symbol, c.root, b.date, b.open, b.high, b.low, b.close, b.volume, b.open_interest, b.source\n             FROM contract_bars b LEFT JOIN contracts c ON c.symbol = b.symbol WHERE c.root = ? AND b.source = ? AND b.date >= ? AND b.date <= ? ORDER BY c.root, c.year, c.month, b.symbol, b.date","params":["GC","yahoo","2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"macro_series","sql":"SELECT series_id, date, value, source FROM macro_series WHERE series_id = ? AND source = ? AND date >= ? AND date <= ? ORDER BY series_id, date","params":["GC","yahoo","2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"cot_reports","sql":"SELECT * FROM cot_reports WHERE market = ? AND report_date >= ? AND report_date <= ? ORDER BY market, report_date","params":["GC","2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"pf_transactions","sql":"SELECT * FROM \"pf_transactions\" WHERE \"trade_date\" >= ? AND \"trade_date\" <= ? ORDER BY \"trade_date\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"pf_nav_snapshots","sql":"SELECT * FROM \"pf_nav_snapshots\" WHERE \"date\" >= ? AND \"date\" <= ? ORDER BY \"date\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"pf_physical_items","sql":"SELECT * FROM \"pf_physical_items\" WHERE \"created_at\" >= ? AND \"created_at\" <= ? ORDER BY \"created_at\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"pf_fund_units","sql":"SELECT * FROM \"pf_fund_units\" WHERE \"date\" >= ? AND \"date\" <= ? ORDER BY \"date\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"cot_positions","sql":"SELECT * FROM \"cot_positions\" WHERE \"report_date\" >= ? AND \"report_date\" <= ? ORDER BY \"report_date\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"ai_reports","sql":"SELECT * FROM \"ai_reports\" WHERE \"as_of\" >= ? AND \"as_of\" <= ? ORDER BY \"as_of\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"ml_predictions","sql":"SELECT * FROM \"ml_predictions\" WHERE \"date\" >= ? AND \"date\" <= ? ORDER BY \"date\"","params":["2026-09-01","2026-09-30~"]}`,
  String.raw`{"dataset":"ml_runs","sql":"SELECT * FROM \"ml_runs\"","params":[]}`,
].join('\n')

/** Before part B: { dataset, sql, params } without any filter. */
const BEFORE_UNFILTERED = [
  String.raw`{"dataset":"prices_daily","sql":"SELECT symbol, date, open, high, low, close, volume, open_interest, source FROM prices_daily ORDER BY symbol, source, date","params":[]}`,
  String.raw`{"dataset":"contracts","sql":"SELECT symbol, root, year, month, last_trade, first_notice FROM contracts ORDER BY root, year, month","params":[]}`,
  String.raw`{"dataset":"contract_bars","sql":"SELECT b.symbol, c.root, b.date, b.open, b.high, b.low, b.close, b.volume, b.open_interest, b.source\n             FROM contract_bars b LEFT JOIN contracts c ON c.symbol = b.symbol ORDER BY c.root, c.year, c.month, b.symbol, b.date","params":[]}`,
  String.raw`{"dataset":"macro_series","sql":"SELECT series_id, date, value, source FROM macro_series ORDER BY series_id, date","params":[]}`,
  String.raw`{"dataset":"cot_reports","sql":"SELECT * FROM cot_reports ORDER BY market, report_date","params":[]}`,
  String.raw`{"dataset":"pf_transactions","sql":"SELECT * FROM \"pf_transactions\" ORDER BY \"trade_date\"","params":[]}`,
  String.raw`{"dataset":"pf_nav_snapshots","sql":"SELECT * FROM \"pf_nav_snapshots\" ORDER BY \"date\"","params":[]}`,
  String.raw`{"dataset":"pf_physical_items","sql":"SELECT * FROM \"pf_physical_items\" ORDER BY \"created_at\"","params":[]}`,
  String.raw`{"dataset":"pf_fund_units","sql":"SELECT * FROM \"pf_fund_units\" ORDER BY \"date\"","params":[]}`,
  String.raw`{"dataset":"cot_positions","sql":"SELECT * FROM \"cot_positions\" ORDER BY \"report_date\"","params":[]}`,
  String.raw`{"dataset":"ai_reports","sql":"SELECT * FROM \"ai_reports\" ORDER BY \"as_of\"","params":[]}`,
  String.raw`{"dataset":"ml_predictions","sql":"SELECT * FROM \"ml_predictions\" ORDER BY \"date\"","params":[]}`,
  String.raw`{"dataset":"ml_runs","sql":"SELECT * FROM \"ml_runs\"","params":[]}`,
].join('\n')

/** Before part B: the column each generic table is filtered and sorted on. */
const BEFORE_DATE_COLUMNS = [
  String.raw`pf_transactions: trade_date`,
  String.raw`pf_nav_snapshots: date`,
  String.raw`pf_physical_items: created_at`,
  String.raw`pf_fund_units: date`,
  String.raw`cot_positions: report_date`,
  String.raw`ai_reports: as_of`,
  String.raw`ml_predictions: date`,
  String.raw`ml_runs: none`,
].join('\n')

describe('export: queries of the datasets that existed before Stage 7 part B are byte-identical', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('with every filter set', () => {
    const queries = [...MARKET_BEFORE, ...GENERIC_BEFORE].map((d) => JSON.stringify(buildExportQuery(d, { symbol: 'GC', source: 'yahoo', from: '2026-09-01', to: '2026-09-30' })))
    expect(queries.join('\n')).toBe(BEFORE_FILTERED)
  })

  it('without filters', () => {
    const queries = [...MARKET_BEFORE, ...GENERIC_BEFORE].map((d) => JSON.stringify(buildExportQuery(d, {})))
    expect(queries.join('\n')).toBe(BEFORE_UNFILTERED)
  })

  it('keeps the date column of every generic table', () => {
    expect(GENERIC_BEFORE.map((t) => `${t}: ${dateColumn(tableColumns(t)) ?? 'none'}`).join('\n')).toBe(BEFORE_DATE_COLUMNS)
  })
})

describe('RFC 4180 CSV', () => {
  it('quotes only when needed and doubles embedded quotes', () => {
    expect(csvField('plain')).toBe('plain')
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('line1\nline2')).toBe('"line1\nline2"')
    expect(csvField('cr\rhere')).toBe('"cr\rhere"')
    expect(csvField(' spaced ')).toBe(' spaced ')
  })
  it('renders null/undefined/NaN as empty fields and numbers verbatim', () => {
    expect(csvRow([null, undefined, Number.NaN, 0, -1.5, 4210.25])).toBe(',,,0,-1.5,4210.25\r\n')
  })
  it('serializes objects as quoted JSON', () => {
    expect(csvField({ a: 1, b: 'x' })).toBe('"{""a"":1,""b"":""x""}"')
  })
  it('builds a document with a header row and CRLF record separators', () => {
    expect(toCsv(['name', 'note'], [{ name: 'GC', note: 'gold, 100oz' }, { name: 'SI', note: null }])).toBe('name,note\r\nGC,"gold, 100oz"\r\nSI,\r\n')
  })
})

/** Minimal Response stand-in that captures headers and the streamed body. */
function captureResponse() {
  const chunks: string[] = []
  const headers: Record<string, string> = {}
  const w = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(String(chunk))
      cb()
    },
  }) as Writable & Partial<Response>
  let statusCode = 0
  Object.assign(w, {
    status(code: number) {
      statusCode = code
      return w
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v
    },
  })
  const done = new Promise<void>((r) => w.on('finish', () => r()))
  return { res: w as unknown as Response, body: () => chunks.join(''), headers, status: () => statusCode, done }
}

describe('export whitelist and queries', () => {
  beforeEach(() => {
    const db = useTestDb()
    upsertDailyBars([
      { symbol: 'GC=F', date: '2026-09-28', close: 4200.5, source: 'yahoo' },
      { symbol: 'GC=F', date: '2026-09-29', close: 4210, source: 'yahoo' },
      { symbol: 'GLD', date: '2026-09-29', close: 390.1, source: 'yahoo' },
    ])
    upsertContracts([{ symbol: 'GCZ26', root: 'GC', year: 2026, month: 12, lastTrade: '2026-12-29', firstNotice: '2026-11-30' }])
    upsertContractBars([{ symbol: 'GCZ26', date: '2026-09-29', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, openInterest: 5, source: 'databento' }])
    // Replace the migrated ai_reports with a minimal fixture table to test verbatim export + CSV escaping.
    db.exec(`DROP TABLE ai_reports`)
    db.exec(`CREATE TABLE ai_reports (id INTEGER PRIMARY KEY, created_at TEXT, body TEXT)`)
    db.prepare('INSERT INTO ai_reports (created_at, body) VALUES (?, ?), (?, ?)').run('2026-09-29 10:00:00', 'Gold, "firm"\nstill', '2026-09-30 23:59:00', 'late')
  })

  it('rejects datasets outside the whitelist', () => {
    expect(() => buildExportQuery('sqlite_master', {})).toThrow(ExportNotFoundError)
    expect(() => buildExportQuery('settings', {})).toThrow(ExportNotFoundError)
    expect(() => buildExportQuery('prices_daily; DROP TABLE x', {})).toThrow(ExportNotFoundError)
  })

  it('returns a clean not-found for whitelisted tables that do not exist yet', () => {
    getDb().exec('DROP TABLE pf_fund_units')
    expect(() => buildExportQuery('pf_fund_units', {})).toThrow(/does not exist yet/)
  })

  it('filters prices_daily by symbol, source and inclusive date range with bound parameters', () => {
    const q = buildExportQuery('prices_daily', { symbol: 'GC=F', source: 'yahoo', from: '2026-09-29', to: '2026-09-29' })
    expect(q.sql).not.toContain('GC=F')
    expect(q.params.slice(0, 2)).toEqual(['GC=F', 'yahoo'])
  })

  it('treats a root symbol as a root filter for contract_bars', () => {
    expect(buildExportQuery('contract_bars', { symbol: 'GC' }).sql).toContain('c.root = ?')
    expect(buildExportQuery('contract_bars', { symbol: 'GCZ26' }).sql).toContain('b.symbol = ?')
  })

  it('streams CSV with a download filename', async () => {
    const cap = captureResponse()
    const n = await streamExport(cap.res, buildExportQuery('prices_daily', { symbol: 'GC=F' }), 'csv', exportFilename('prices_daily', { symbol: 'GC=F' }, 'csv'))
    await cap.done
    expect(n).toBe(2)
    expect(cap.headers['content-disposition']).toBe('attachment; filename="prices_daily_GC-F.csv"')
    expect(cap.body()).toBe(
      'symbol,date,open,high,low,close,volume,open_interest,source\r\nGC=F,2026-09-28,,,,4200.5,,,yahoo\r\nGC=F,2026-09-29,,,,4210,,,yahoo\r\n',
    )
  })

  it('exports a generic table verbatim with CSV escaping and timestamp-inclusive date filters', async () => {
    const cap = captureResponse()
    await streamExport(cap.res, buildExportQuery('ai_reports', { to: '2026-09-30' }), 'csv', 'x.csv')
    await cap.done
    expect(cap.body()).toBe('id,created_at,body\r\n1,2026-09-29 10:00:00,"Gold, ""firm""\nstill"\r\n2,2026-09-30 23:59:00,late\r\n')
  })

  it('streams valid JSON arrays (including empty)', async () => {
    const cap = captureResponse()
    await streamExport(cap.res, buildExportQuery('contract_bars', { symbol: 'GC' }), 'json', 'x.json')
    await cap.done
    expect(JSON.parse(cap.body())).toEqual([
      { symbol: 'GCZ26', root: 'GC', date: '2026-09-29', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, open_interest: 5, source: 'databento' },
    ])
    const empty = captureResponse()
    await streamExport(empty.res, buildExportQuery('prices_daily', { symbol: 'NOPE' }), 'json', 'x.json')
    await empty.done
    expect(JSON.parse(empty.body())).toEqual([])
  })
})

// ── Stage 7 part B: the procurement data tables ───────────────────────────────────────────────

const CORN = 'WASDE:Corn:United States:Ending Stocks'
const RELEASES_HEADER = 'source,report,series_key,effective_date,pub_timestamp,vintage,value,unit,meta\r\n'
const RELEASES_SELECT = 'SELECT source, report, series_key, effective_date, pub_timestamp, vintage, value, unit, meta FROM proc_releases'
const RELEASES_ORDER = ' ORDER BY source, series_key, effective_date, vintage'
// One line per stored row, in export order.
const NASS_LINE = 'nass,NASS Quick Stats,NASS:CORN_STOCKS,2026-06-01,2026-06-30T17:00:00Z,2026-06-30,4990000000,BU,{}\r\n'
const PSD_LINE = 'psd,PSD,PSD:0440000:RP:Imports,2026-07-01,2026-09-11T17:00:00Z,2026-09,1500,(1000 MT),{}\r\n'
const CORN_674_LINE = `wasde,WASDE,${CORN},2026-09-01,2026-08-12T17:00:00Z,674,2117,Million Bushels,"{""marketYear"":""2026/27""}"\r\n`
const CORN_675_LINE = `wasde,WASDE,${CORN},2026-09-01,2026-09-11T17:00:00Z,675,2110,Million Bushels,"{""marketYear"":""2026/27""}"\r\n`
const WHEAT_LINE = 'wasde,WASDE,WASDE:Wheat:World:Ending Stocks,2026-06-01,2026-09-11T17:00:00Z,675,264.1,Million Metric Tons,"{""marketYear"":""2026/27""}"\r\n'

const GAIN_TEXT = 'Corn imports 2,765 kt\n"Feed wheat" steady'

function seedProcurementData(): void {
  const wasde = { source: 'wasde' as const, report: 'WASDE', meta: { marketYear: '2026/27' } }
  upsertReleases([
    { ...wasde, seriesKey: CORN, effectiveDate: '2026-09-01', pubTimestamp: '2026-08-12T17:00:00Z', vintage: '674', value: 2117, unit: 'Million Bushels' },
    { ...wasde, seriesKey: CORN, effectiveDate: '2026-09-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '675', value: 2110, unit: 'Million Bushels' },
    { ...wasde, seriesKey: 'WASDE:Wheat:World:Ending Stocks', effectiveDate: '2026-06-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '675', value: 264.1, unit: 'Million Metric Tons' },
    { source: 'psd', report: 'PSD', seriesKey: 'PSD:0440000:RP:Imports', effectiveDate: '2026-07-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '2026-09', value: 1500, unit: '(1000 MT)', meta: {} },
    { source: 'nass', report: 'NASS Quick Stats', seriesKey: 'NASS:CORN_STOCKS', effectiveDate: '2026-06-01', pubTimestamp: '2026-06-30T17:00:00Z', vintage: '2026-06-30', value: 4990000000, unit: 'BU', meta: {} },
  ])
  upsertDocument({ source: 'gain', docKey: 'gain:RP2026-0031', title: 'Grain and Feed Update', url: 'https://example.test/gain.pdf', publishedAt: '2026-09-05', sha256: 'a'.repeat(64), pages: 12, text: GAIN_TEXT, excerpt: 'Corn imports 2,765 kt', fetchedAt: '2026-09-30T22:37:00Z' })
  upsertDocument({ source: 'sra', docKey: 'sra:undated', title: 'Millsite prices', url: 'https://example.test/sra.pdf', publishedAt: null, sha256: 'b'.repeat(64), pages: null, text: 'Composite price', excerpt: 'Composite price', fetchedAt: '2026-09-30T22:37:30Z' })
  ensureCalendar()
}

async function exported(dataset: string, filters: ExportFilters, format: 'csv' | 'json' = 'csv'): Promise<string> {
  const cap = captureResponse()
  await streamExport(cap.res, buildExportQuery(dataset, filters), format, `x.${format}`)
  await cap.done
  return cap.body()
}

describe('export: the procurement data tables', () => {
  beforeEach(() => {
    useTestDb()
    seedProcurementData()
  })

  it('whitelists the three data tables and the five stores of the procurement jobs; a table is exported because it is listed, never because of its prefix', () => {
    for (const t of ['proc_releases', 'proc_documents', 'proc_release_calendar']) expect(isExportDataset(t), t).toBe(true)
    // Stage 10 lists the jobs' stores (proc_marks among them): exported verbatim, filtered on the date column they have.
    for (const t of ['proc_forecast_live', 'proc_forecast_scores', 'proc_recommendations', 'proc_strategy_backtests', 'proc_marks']) expect(isExportDataset(t), t).toBe(true)
    const range = { from: '2026-11-01', to: '2026-11-30' }
    expect(buildExportQuery('proc_marks', range)).toEqual({ dataset: 'proc_marks', sql: 'SELECT * FROM "proc_marks" WHERE "as_of" >= ? AND "as_of" <= ? ORDER BY "as_of"', params: ['2026-11-01', '2026-11-30~'] })
    expect(buildExportQuery('proc_recommendations', range).sql).toBe('SELECT * FROM "proc_recommendations" WHERE "as_of" >= ? AND "as_of" <= ? ORDER BY "as_of"')
    expect(buildExportQuery('proc_forecast_live', range).sql).toBe('SELECT * FROM "proc_forecast_live" WHERE "created_at" >= ? AND "created_at" <= ? ORDER BY "created_at"')
    // No date column: the whole table, whatever the range.
    for (const t of ['proc_forecast_scores', 'proc_strategy_backtests']) expect(buildExportQuery(t, range), t).toEqual({ dataset: t, sql: `SELECT * FROM "${t}"`, params: [] })
    // These tables exist and are not listed (proc_marks was one of them before Stage 10).
    for (const t of ['proc_marks_group', 'proc_window_checks', 'proc_price_snapshots', 'secrets']) {
      expect(tableColumns(t).length, t).toBeGreaterThan(0)
      expect(() => buildExportQuery(t, {}), t).toThrow(ExportNotFoundError)
    }
  })

  it('filters proc_releases by series key, source and publication date with bound parameters', () => {
    expect(buildExportQuery('proc_releases', { symbol: CORN, source: 'wasde', from: '2026-09-01', to: '2026-09-11' })).toEqual({
      dataset: 'proc_releases',
      sql: `${RELEASES_SELECT} WHERE series_key = ? AND source = ? AND pub_timestamp >= ? AND pub_timestamp <= ?${RELEASES_ORDER}`,
      params: [CORN, 'wasde', '2026-09-01', '2026-09-11~'],
    })
    expect(buildExportQuery('proc_releases', {})).toEqual({ dataset: 'proc_releases', sql: `${RELEASES_SELECT}${RELEASES_ORDER}`, params: [] })
  })

  it('streams every vintage of proc_releases as CSV, a revision after the vintage it revises', async () => {
    expect(await exported('proc_releases', {})).toBe(RELEASES_HEADER + NASS_LINE + PSD_LINE + CORN_674_LINE + CORN_675_LINE + WHEAT_LINE)
    expect(await exported('proc_releases', { symbol: CORN })).toBe(RELEASES_HEADER + CORN_674_LINE + CORN_675_LINE)
    expect(await exported('proc_releases', { source: 'nass' })).toBe(RELEASES_HEADER + NASS_LINE)
    expect(await exported('proc_releases', { symbol: CORN, source: 'psd' })).toBe(RELEASES_HEADER)
  })

  it('reads from / to as publication days: a bare day holds the release stamped 17:00Z on it', async () => {
    const sameDay = RELEASES_HEADER + PSD_LINE + CORN_675_LINE + WHEAT_LINE
    expect(await exported('proc_releases', { from: '2026-09-11', to: '2026-09-11' })).toBe(sameDay)
    expect(await exported('proc_releases', { from: '2026-09-11' })).toBe(sameDay)
    expect(await exported('proc_releases', { from: '2026-09-12' })).toBe(RELEASES_HEADER)
    expect(await exported('proc_releases', { to: '2026-09-10' })).toBe(RELEASES_HEADER + NASS_LINE + CORN_674_LINE)
    // The corn rows describe the marketing year that starts on 2026-09-01: the filter is not on that date.
    expect(await exported('proc_releases', { symbol: CORN, to: '2026-08-31' })).toBe(RELEASES_HEADER + CORN_674_LINE)
  })

  it('orders proc_releases by its primary key: a page is a slice of the index, nothing is sorted', () => {
    // streamExport pages with LIMIT / OFFSET, so the order must be total (the whole key) and cheap
    // to resume deep into a store of several hundred thousand vintage rows.
    const plan = (filters: ExportFilters): string => {
      const q = buildExportQuery('proc_releases', filters)
      return (getDb().prepare(`EXPLAIN QUERY PLAN ${q.sql} LIMIT ? OFFSET ?`).all(...q.params, 5000, 0) as { detail: string }[]).map((r) => r.detail).join(' / ')
    }
    for (const filters of [{}, { source: 'wasde' }, { from: '2026-09-01', to: '2026-09-30' }]) {
      expect(plan(filters), JSON.stringify(filters)).toMatch(/USING (COVERING )?INDEX sqlite_autoindex_proc_releases_1/)
      expect(plan(filters), JSON.stringify(filters)).not.toMatch(/TEMP B-TREE/)
    }
  })

  it('streams proc_releases as JSON with the stored columns (meta is the stored JSON text)', async () => {
    expect(JSON.parse(await exported('proc_releases', { source: 'wasde', to: '2026-08-31' }, 'json'))).toEqual([
      { source: 'wasde', report: 'WASDE', series_key: CORN, effective_date: '2026-09-01', pub_timestamp: '2026-08-12T17:00:00Z', vintage: '674', value: 2117, unit: 'Million Bushels', meta: '{"marketYear":"2026/27"}' },
    ])
  })

  it('names the download after the filters', () => {
    expect(exportFilename('proc_releases', { symbol: CORN, source: 'wasde', from: '2026-09-01' }, 'csv')).toBe('proc_releases_WASDE-Corn-United-States-Ending-Stocks_wasde_2026-09-01.csv')
  })

  it('exports proc_documents verbatim on published_at, the extracted text included', async () => {
    expect(dateColumn(tableColumns('proc_documents'))).toBe('published_at')
    const header = 'source,doc_key,title,url,published_at,sha256,pages,text,excerpt,fetched_at\r\n'
    const gain = `gain,gain:RP2026-0031,Grain and Feed Update,https://example.test/gain.pdf,2026-09-05,${'a'.repeat(64)},12,"Corn imports 2,765 kt\n""Feed wheat"" steady","Corn imports 2,765 kt",2026-09-30T22:37:00Z\r\n`
    const sra = `sra,sra:undated,Millsite prices,https://example.test/sra.pdf,,${'b'.repeat(64)},,Composite price,Composite price,2026-09-30T22:37:30Z\r\n`
    expect(await exported('proc_documents', {})).toBe(header + sra + gain)
    // A document without a publication date has no place in a date range.
    expect(await exported('proc_documents', { from: '2026-09-01', to: '2026-09-30' })).toBe(header + gain)
    expect(await exported('proc_documents', { from: '2026-09-06' })).toBe(header)
  })

  it('exports proc_release_calendar on release_at, a bare day inclusive of its releases', async () => {
    expect(dateColumn(tableColumns('proc_release_calendar'))).toBe('release_at')
    type Row = { source: string; report: string; release_at: string; label: string; tentative: number; note: string | null }
    const key = (r: Row) => `${r.release_at}|${r.source}|${r.report}`
    const sorted = (rows: Row[]) => [...rows].sort((a, b) => key(a).localeCompare(key(b)))
    const stored = RELEASE_CALENDAR_ROWS.map((r) => ({ source: r.source, report: r.report, release_at: r.releaseAt, label: r.label, tentative: r.tentative ? 1 : 0, note: r.note }))

    const all = JSON.parse(await exported('proc_release_calendar', {}, 'json')) as Row[]
    expect(sorted(all)).toEqual(sorted(stored))
    expect(all.map((r) => r.release_at)).toEqual(stored.map((r) => r.release_at).sort())

    // WASDE-677 and Crop Production, both stamped 2026-11-10T17:00:00Z.
    const day = JSON.parse(await exported('proc_release_calendar', { from: '2026-11-10', to: '2026-11-10' }, 'json')) as Row[]
    expect(sorted(day)).toEqual(sorted(stored.filter((r) => r.release_at.startsWith('2026-11-10'))))
    expect(day.map((r) => r.label).sort()).toEqual(['Crop Production (November 2026)', 'WASDE-677'])
  })
})

describe('export over HTTP: the URL the Download page builds', () => {
  let server: Server
  let base = ''

  beforeAll(async () => {
    const app = express()
    app.use('/api/marketdata', router)
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/marketdata`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  beforeEach(() => {
    useTestDb()
    seedProcurementData()
  })

  it('serves proc_releases for a URL-encoded series key, a source and a publication day', async () => {
    const query = new URLSearchParams({ dataset: 'proc_releases', symbol: CORN, source: 'wasde', from: '2026-09-01', format: 'csv' })
    const res = await fetch(`${base}/export?${query.toString()}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="proc_releases_WASDE-Corn-United-States-Ending-Stocks_wasde_2026-09-01.csv"')
    expect(await res.text()).toBe(RELEASES_HEADER + CORN_675_LINE)
  })

  it('serves the generic procurement tables and still refuses a table outside the whitelist', async () => {
    const documents = await fetch(`${base}/export?dataset=proc_documents&format=json`)
    expect(documents.status).toBe(200)
    expect(((await documents.json()) as { doc_key: string; text: string }[]).map((d) => [d.doc_key, d.text])).toEqual([
      ['sra:undated', 'Composite price'],
      ['gain:RP2026-0031', GAIN_TEXT],
    ])
    const calendar = await fetch(`${base}/export?dataset=proc_release_calendar&from=2026-11-10&to=2026-11-10&format=json`)
    expect(((await calendar.json()) as unknown[]).length).toBe(2)
    // The daily marks are listed since Stage 10: served (none stored here); the group marks are not listed.
    const marks = await fetch(`${base}/export?dataset=proc_marks&format=json`)
    expect(marks.status).toBe(200)
    expect(await marks.json()).toEqual([])
    const refused = await fetch(`${base}/export?dataset=proc_marks_group`)
    expect(refused.status).toBe(404)
    expect(await refused.json()).toEqual({ error: 'not_found', message: "Unknown dataset 'proc_marks_group'" })
  })

  it('lists the new datasets in GET /freshness', async () => {
    const res = await fetch(`${base}/freshness`)
    const rows = ((await res.json()) as { rows: { dataset: string; source: string; rows: number }[] }).rows
    const of = (dataset: string) => rows.filter((r) => r.dataset === dataset).map((r) => [r.source, r.rows])
    expect(of('proc_releases')).toEqual([
      ['nass', 1],
      ['psd', 1],
      ['wasde', 3],
    ])
    expect(of('proc_documents')).toEqual([['—', 2]])
    expect(of('proc_release_calendar')).toEqual([['—', RELEASE_CALENDAR_ROWS.length]])
  })
})
