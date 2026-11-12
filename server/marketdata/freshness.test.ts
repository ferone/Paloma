import { beforeEach, describe, expect, it } from 'vitest'
import { GENERIC_EXPORT_TABLES, MARKET_EXPORT_DATASETS, type FreshnessRow } from '../../shared/marketdata.js'
import { RELEASE_SOURCES } from '../../shared/procurement/releases.js'
import { PROC_SERIES } from '../../shared/procurement/series.js'
import { getDb, useTestDb } from '../db/client.js'
import { startJob, upsertDailyBars } from '../db/repo.js'
import { upsertContractBars, upsertContracts, upsertCot, upsertMacro } from '../db/shared-repo.js'
import { RELEASE_CALENDAR_ROWS, ensureCalendar, upsertDocument, upsertReleases } from '../procurement/data/repo.js'
import { ensureProcurement } from '../procurement/repo.js'
import { DATASETS, freshness } from './freshness.js'
import { upsertYahooContractBars } from './repo.js'
import { cleanYahooBars, listedContractMonths, rangeFor, yahooHistorySymbols } from './yahoo.js'

// ── Byte-identity of the rows that existed before Stage 7 part B ─────────────────────────────
// The three literals below are the output of the implementation BEFORE the procurement data
// layer was wired into the Data Center (commit 2547b33), captured by running these very tests
// against it. They are compared as JSON text, so a changed value, a changed key order, a row
// that moved or a row that appeared all fail. Never edit a literal to make a test pass: a
// difference means an existing Data Center row changed for the same database.

const FUND_TABLES = ['pf_transactions', 'pf_nav_snapshots', 'pf_physical_items', 'pf_fund_units', 'cot_positions', 'ai_reports', 'ml_predictions', 'ml_runs']
const FROZEN_DATASETS = new Set(['prices_daily', 'contracts', 'contract_bars', 'cot_reports', ...FUND_TABLES])
/** macro_series rows of the sources the macro domain alone wrote before part B (and the empty-table row). */
const FROZEN_MACRO_SOURCES = new Set(['fred', 'derived', 'yahoo', '—'])

const frozenRows = (rows: FreshnessRow[]): FreshnessRow[] => rows.filter((r) => FROZEN_DATASETS.has(r.dataset) || (r.dataset === 'macro_series' && FROZEN_MACRO_SOURCES.has(r.source)))
const jsonLines = (rows: FreshnessRow[]): string => rows.map((r) => JSON.stringify(r)).join('\n')

const NO_POSITIONS = { openInterest: null, prodLong: null, prodShort: null, swapLong: null, swapShort: null, mmLong: null, mmShort: null, otherLong: null, otherShort: null, nonrepLong: null, nonrepShort: null }

/**
 * What an install stored before part B: market tables, the macro domain's series, the fund's and
 * the research tables, and the job runs of the daily schedule. Every stamp is fixed: job_runs is
 * written directly because startJob() stamps the wall clock.
 */
function seedFundData(): void {
  const db = getDb()
  upsertDailyBars([
    { symbol: 'GC=F', date: '2026-09-29', close: 4200.5, source: 'yahoo' },
    { symbol: 'GLD', date: '2026-09-30', close: 390.1, source: 'yahoo' },
    { symbol: 'GC.c.0', date: '2026-09-18', close: 4188, source: 'databento' },
    { symbol: 'PBARLUSDM', date: '2026-08-01', close: 231.4, source: 'fred' },
  ])
  upsertContracts([
    { symbol: 'GCZ26', root: 'GC', year: 2026, month: 12, lastTrade: '2026-12-29', firstNotice: '2026-11-30' },
    { symbol: 'SIH27', root: 'SI', year: 2027, month: 3, lastTrade: '2027-03-29', firstNotice: null },
  ])
  upsertContractBars([
    { symbol: 'GCZ26', date: '2026-09-28', open: 4190, high: 4215, low: 4185, close: 4201, volume: 1200, openInterest: 300000, source: 'databento' },
    { symbol: 'GCZ26', date: '2026-09-29', open: 4201, high: 4220, low: 4195, close: 4212, volume: 1100, openInterest: 301000, source: 'databento' },
    { symbol: 'SIH27', date: '2026-09-30', open: null, high: null, low: null, close: 51.2, volume: 40, openInterest: null, source: 'yahoo' },
  ])
  upsertMacro([
    // The macro domain's own labels.
    { seriesId: 'DFII10', date: '2026-09-22', value: 2.08, source: 'fred' },
    { seriesId: 'DFII10', date: '2026-09-29', value: 2.1, source: 'fred' },
    { seriesId: 'GSR', date: '2026-09-30', value: 88.4, source: 'derived' },
    { seriesId: 'RATIO_GOLD_COPPER', date: '2026-09-20', value: 1.21, source: 'yahoo' },
  ])
  upsertCot([
    { ...NO_POSITIONS, market: 'GOLD', reportDate: '2026-09-15', publishedAt: '2026-09-18T19:30:00Z' },
    { ...NO_POSITIONS, market: 'GOLD', reportDate: '2026-09-22', publishedAt: '2026-09-25T19:30:00Z' },
    { ...NO_POSITIONS, market: 'SILVER', reportDate: '2026-09-22', publishedAt: '2026-09-25T19:30:00Z' },
  ])
  db.exec(`
    INSERT INTO pf_accounts (id, name, custody, created_at) VALUES (1, 'Prime broker', 'broker', '2026-01-02 09:00:00');
    INSERT INTO pf_instruments (id, name, kind, metal, price_symbol) VALUES ('GLD', 'SPDR Gold Shares', 'etf', 'gold', 'GLD');
    INSERT INTO pf_transactions (id, trade_date, account_id, instrument_id, type, quantity, price, created_at, updated_at) VALUES
      (1, '2026-09-01', 1, 'GLD', 'buy', 100, 380.5, '2026-09-01 14:00:00', '2026-09-01 14:00:00'),
      (2, '2026-09-24', 1, 'GLD', 'sell', 40, 392.25, '2026-09-24 15:30:00', '2026-09-24 15:30:00');
    INSERT INTO pf_nav_snapshots (date, nav, units, nav_per_unit, cash, gross_exposure, by_sleeve, by_metal, computed_at) VALUES
      ('2026-09-01', 1000000, 10000, 100, 50000, 950000, '{}', '{}', '2026-09-01 22:50:00'),
      ('2026-09-30', 1012500, 10000, 101.25, 60000, 952500, '{}', '{}', '2026-09-30 22:50:05');
    INSERT INTO pf_physical_items (id, metal, form, description, weight, weight_unit, purity, fine_oz, created_at, updated_at) VALUES
      (1, 'gold', 'bar', '400 oz good delivery bar', 400, 'oz', 0.9999, 399.96, '2026-08-15 10:00:00', '2026-08-15 10:00:00');
    INSERT INTO pf_fund_units (id, date, txn_id, type, amount, units, nav_per_unit, units_outstanding) VALUES
      (1, '2026-09-01', 1, 'subscription', 1000000, 10000, 100, 10000);
    INSERT INTO cot_positions (market, report, report_date, published_at, open_interest, category, long, short) VALUES
      ('GOLD', 'disagg', '2026-09-15', '2026-09-18T19:30:00Z', 500000, 'mm', 200000, 50000),
      ('BTC', 'tff', '2026-09-22', '2026-09-25T19:30:00Z', 30000, 'lev_money', 9000, 12000);
    INSERT INTO ai_reports (id, kind, metal, model, prompt_hash, request, created_at, as_of, status) VALUES
      (1, 'macro_brief', 'gold', 'test/model', 'h1', '{}', '2026-09-28T08:00:00Z', '2026-09-26', 'succeeded'),
      (2, 'ask', 'gold', 'test/model', 'h2', '{}', '2026-09-30T08:00:00Z', NULL, 'succeeded');
    INSERT INTO ml_runs (id, metal, started_at, finished_at, status, data_through, trained_at) VALUES
      (1, 'gold', '2026-09-20T01:00:00Z', '2026-09-20T01:07:00Z', 'succeeded', '2026-09-18', '2026-09-20T01:07:00Z');
    INSERT INTO ml_predictions (id, run_id, metal, instrument_id, date, horizon_days, p_up, expected_move, validation_status, created_at) VALUES
      (1, 1, 'gold', 'GC.out', '2026-09-29', 21, 0.56, 0.012, 'passed', '2026-09-30T22:46:00Z');
    INSERT INTO job_runs (name, state, started_at, finished_at, message) VALUES
      ('marketdata.yahoo', 'succeeded', '2026-09-30 22:30:00', '2026-09-30 22:31:10', 'ok'),
      ('marketdata.yahoo', 'failed', '2026-10-01 01:00:00', '2026-10-01 01:00:05', 'boom'),
      ('marketdata.databento.incremental', 'succeeded', '2026-09-30 22:31:10', '2026-09-30 22:33:00', 'ok'),
      ('macro.cot', 'succeeded', '2026-09-25 21:00:00', '2026-09-25 21:00:30', 'ok'),
      ('macro.fred', 'succeeded', '2026-09-28 22:00:00', '2026-09-28 22:00:40', 'ok'),
      ('macro.refresh', 'succeeded', '2026-09-30 22:33:00', '2026-09-30 22:35:00', 'ok'),
      ('quant.recompute', 'succeeded', '2026-09-30 22:38:00', '2026-09-30 22:39:00', 'ok'),
      ('ml.infer', 'succeeded', '2026-09-30 22:39:00', '2026-09-30 22:40:00', 'ok'),
      ('ai.report', 'succeeded', '2026-09-29 09:00:00', '2026-09-29 09:01:00', 'ok'),
      ('portfolio.nav', 'succeeded', '2026-09-30 22:40:00', '2026-09-30 22:40:05', 'ok'),
      ('portfolio.nav', 'running', '2026-10-01 00:00:00', NULL, NULL);
  `)
}

/**
 * What part B adds to that database: the adapters' series in macro_series (fred and derived are
 * the macro domain's labels too), release vintages, documents, the calendar, and the two
 * procurement jobs — the data refresh newer than every macro job, the mark newer still.
 */
function seedProcurementData(): void {
  upsertMacro([
    { seriesId: 'PMAIZMTUSDM', date: '2026-08-01', value: 201.3, source: 'fred' },
    { seriesId: 'BASIS_GULF_CORN', date: '2026-08-01', value: 31.5, source: 'derived' },
    { seriesId: 'FRT_GULF_JAPAN', date: '2026-09-01', value: 76, source: 'agtransport' },
    { seriesId: 'USDPHP_BSP', date: '2026-09-30', value: 58.31, source: 'bsp' },
    { seriesId: 'USDPHP_ECB', date: '2026-09-30', value: 58.29, source: 'frankfurter' },
    { seriesId: 'PH_HOG_FARMGATE', date: '2026-08-01', value: 212.4, source: 'psa' },
    { seriesId: 'ENSO_ONI', date: '2026-07-01', value: -0.4, source: 'noaa' },
    { seriesId: 'PH_SUGAR_MILLSITE_COMPOSITE', date: '2026-09-20', value: 52000, source: 'sra' },
  ])
  getDb().exec(`
    INSERT INTO job_runs (name, state, started_at, finished_at, message) VALUES
      ('procurement.data.refresh', 'succeeded', '2026-09-30 22:35:00', '2026-09-30 22:38:00', 'procurement data: 12 ok'),
      ('procurement.mark', 'succeeded', '2026-09-30 23:10:00', '2026-09-30 23:10:20', 'marked 8 lines');
  `)
  upsertReleases([
    { source: 'wasde', report: 'WASDE', seriesKey: 'WASDE:Corn:United States:Ending Stocks', effectiveDate: '2026-09-01', pubTimestamp: '2026-08-12T17:00:00Z', vintage: '674', value: 2117, unit: 'Million Bushels', meta: { marketYear: '2026/27' } },
    { source: 'wasde', report: 'WASDE', seriesKey: 'WASDE:Corn:United States:Ending Stocks', effectiveDate: '2026-09-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '675', value: 2110, unit: 'Million Bushels', meta: { marketYear: '2026/27' } },
    { source: 'wasde', report: 'WASDE', seriesKey: 'WASDE:Wheat:World:Ending Stocks', effectiveDate: '2026-06-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '675', value: 264.1, unit: 'Million Metric Tons', meta: { marketYear: '2026/27' } },
    { source: 'psd', report: 'PSD', seriesKey: 'PSD:0440000:RP:Imports', effectiveDate: '2026-07-01', pubTimestamp: '2026-09-11T17:00:00Z', vintage: '2026-09', value: 1500, unit: '(1000 MT)', meta: { marketYear: 2026 } },
    { source: 'nass', report: 'NASS Quick Stats', seriesKey: 'NASS:CORN_STOCKS', effectiveDate: '2026-06-01', pubTimestamp: '2026-06-30T17:00:00Z', vintage: '2026-06-30', value: 4990000000, unit: 'BU', meta: {} },
  ])
  upsertDocument({ source: 'gain', docKey: 'gain:RP2026-0031', title: 'Philippines: Grain and Feed Update', url: 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Update_Manila_Philippines_RP2026-0031', publishedAt: '2026-09-05', sha256: 'a'.repeat(64), pages: 12, text: 'Corn imports 2,765 kt', excerpt: 'Corn imports 2,765 kt', fetchedAt: '2026-09-30T22:37:00Z' })
  upsertDocument({ source: 'sra', docKey: 'sra:2026-09-27', title: 'SRA millsite prices, week ending 27 September 2026', url: 'https://sra.gov.ph/', publishedAt: '2026-09-27', sha256: 'b'.repeat(64), pages: 1, text: 'Composite price 2,600.00', excerpt: 'Composite price 2,600.00', fetchedAt: '2026-09-30T22:37:30Z' })
  ensureCalendar()
}

/** One database holding both, so "before" and "after" are measured on the same rows. */
function seedFrozenDatabase(): void {
  seedFundData()
  seedProcurementData()
}

/** Before part B, on a database with every migration applied and nothing stored. */
const BEFORE_EMPTY = [
  String.raw`{"dataset":"prices_daily","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"contracts","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"contract_bars","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"macro_series","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":7}`,
  String.raw`{"dataset":"cot_reports","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":10}`,
  String.raw`{"dataset":"pf_transactions","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_nav_snapshots","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_physical_items","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_fund_units","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"cot_positions","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ai_reports","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_predictions","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_runs","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
].join('\n')

/** Before part B, after DROP TABLE cot_reports, macro_series, pf_fund_units, ml_predictions, ai_reports. */
const BEFORE_MISSING = [
  String.raw`{"dataset":"prices_daily","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"contracts","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"contract_bars","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"macro_series","source":"—","exists":false,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":7}`,
  String.raw`{"dataset":"cot_reports","source":"—","exists":false,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":10}`,
  String.raw`{"dataset":"pf_transactions","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_nav_snapshots","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_physical_items","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_fund_units","source":"—","exists":false,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"cot_positions","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ai_reports","source":"—","exists":false,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_predictions","source":"—","exists":false,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_runs","source":"—","exists":true,"rows":0,"symbols":0,"from":null,"to":null,"lastJob":null,"ageDays":null,"stale":false,"maxAgeDays":null}`,
].join('\n')

/** Before part B, on seedFrozenDatabase() as of 2026-10-01. */
const BEFORE_SEEDED = [
  String.raw`{"dataset":"prices_daily","source":"databento","exists":true,"rows":1,"symbols":1,"from":"2026-09-18","to":"2026-09-18","lastJob":{"name":"marketdata.databento.incremental","finishedAt":"2026-09-30T22:33:00Z"},"ageDays":13,"stale":true,"maxAgeDays":4}`,
  String.raw`{"dataset":"prices_daily","source":"fred","exists":true,"rows":1,"symbols":1,"from":"2026-08-01","to":"2026-08-01","lastJob":{"name":"macro.fred","finishedAt":"2026-09-28T22:00:40Z"},"ageDays":61,"stale":true,"maxAgeDays":4}`,
  String.raw`{"dataset":"prices_daily","source":"yahoo","exists":true,"rows":2,"symbols":2,"from":"2026-09-29","to":"2026-09-30","lastJob":{"name":"marketdata.yahoo","finishedAt":"2026-09-30T22:31:10Z"},"ageDays":1,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"contracts","source":"—","exists":true,"rows":2,"symbols":2,"from":"2026-12-29","to":"2027-03-29","lastJob":{"name":"marketdata.databento.incremental","finishedAt":"2026-09-30T22:33:00Z"},"ageDays":null,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"contract_bars","source":"databento","exists":true,"rows":2,"symbols":1,"from":"2026-09-28","to":"2026-09-29","lastJob":{"name":"marketdata.databento.incremental","finishedAt":"2026-09-30T22:33:00Z"},"ageDays":2,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"contract_bars","source":"yahoo","exists":true,"rows":1,"symbols":1,"from":"2026-09-30","to":"2026-09-30","lastJob":{"name":"marketdata.yahoo","finishedAt":"2026-09-30T22:31:10Z"},"ageDays":1,"stale":false,"maxAgeDays":4}`,
  String.raw`{"dataset":"macro_series","source":"derived","exists":true,"rows":2,"symbols":2,"from":"2026-08-01","to":"2026-09-30","lastJob":{"name":"macro.refresh","finishedAt":"2026-09-30T22:35:00Z"},"ageDays":1,"stale":false,"maxAgeDays":7}`,
  String.raw`{"dataset":"macro_series","source":"fred","exists":true,"rows":3,"symbols":2,"from":"2026-08-01","to":"2026-09-29","lastJob":{"name":"macro.refresh","finishedAt":"2026-09-30T22:35:00Z"},"ageDays":2,"stale":false,"maxAgeDays":7}`,
  String.raw`{"dataset":"macro_series","source":"yahoo","exists":true,"rows":1,"symbols":1,"from":"2026-09-20","to":"2026-09-20","lastJob":{"name":"macro.refresh","finishedAt":"2026-09-30T22:35:00Z"},"ageDays":11,"stale":true,"maxAgeDays":7}`,
  String.raw`{"dataset":"cot_reports","source":"—","exists":true,"rows":3,"symbols":2,"from":"2026-09-15","to":"2026-09-22","lastJob":{"name":"macro.cot","finishedAt":"2026-09-25T21:00:30Z"},"ageDays":9,"stale":false,"maxAgeDays":10}`,
  String.raw`{"dataset":"pf_transactions","source":"—","exists":true,"rows":2,"symbols":0,"from":"2026-09-01","to":"2026-09-24","lastJob":{"name":"portfolio.nav","finishedAt":"2026-09-30T22:40:05Z"},"ageDays":7,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_nav_snapshots","source":"—","exists":true,"rows":2,"symbols":0,"from":"2026-09-01","to":"2026-09-30","lastJob":{"name":"portfolio.nav","finishedAt":"2026-09-30T22:40:05Z"},"ageDays":1,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_physical_items","source":"—","exists":true,"rows":1,"symbols":0,"from":"2026-08-15 10:00:00","to":"2026-08-15 10:00:00","lastJob":{"name":"portfolio.nav","finishedAt":"2026-09-30T22:40:05Z"},"ageDays":47,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"pf_fund_units","source":"—","exists":true,"rows":1,"symbols":0,"from":"2026-09-01","to":"2026-09-01","lastJob":{"name":"portfolio.nav","finishedAt":"2026-09-30T22:40:05Z"},"ageDays":30,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"cot_positions","source":"—","exists":true,"rows":2,"symbols":0,"from":"2026-09-15","to":"2026-09-22","lastJob":{"name":"portfolio.nav","finishedAt":"2026-09-30T22:40:05Z"},"ageDays":9,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ai_reports","source":"—","exists":true,"rows":2,"symbols":0,"from":"2026-09-26","to":"2026-09-26","lastJob":{"name":"ai.report","finishedAt":"2026-09-29T09:01:00Z"},"ageDays":5,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_predictions","source":"—","exists":true,"rows":1,"symbols":0,"from":"2026-09-29","to":"2026-09-29","lastJob":{"name":"ml.infer","finishedAt":"2026-09-30T22:40:00Z"},"ageDays":2,"stale":false,"maxAgeDays":null}`,
  String.raw`{"dataset":"ml_runs","source":"—","exists":true,"rows":1,"symbols":0,"from":null,"to":null,"lastJob":{"name":"ml.infer","finishedAt":"2026-09-30T22:40:00Z"},"ageDays":null,"stale":false,"maxAgeDays":null}`,
].join('\n')

describe('freshness: rows that existed before Stage 7 part B are byte-identical', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('on an empty database (the placeholder rows)', () => {
    expect(jsonLines(frozenRows(freshness('2026-10-01').rows))).toBe(BEFORE_EMPTY)
  })

  it('when their tables do not exist', () => {
    getDb().exec('DROP TABLE cot_reports; DROP TABLE macro_series; DROP TABLE pf_fund_units; DROP TABLE ml_predictions; DROP TABLE ai_reports')
    expect(jsonLines(frozenRows(freshness('2026-10-01').rows))).toBe(BEFORE_MISSING)
  })

  it('on the seeded database, with the procurement rows and job runs stored beside them — except the one row changed on purpose', () => {
    seedFrozenDatabase()
    // The monthly FRED barley price in prices_daily is aged as a monthly series since the Stage 7
    // gate (105 days): before, a 61-day-old monthly value read stale against the 4 days of a daily
    // close. Every other byte of every other row is as it was.
    const before = String.raw`"lastJob":{"name":"macro.fred","finishedAt":"2026-09-28T22:00:40Z"},"ageDays":61,"stale":true,"maxAgeDays":4}`
    const after = String.raw`"lastJob":{"name":"macro.fred","finishedAt":"2026-09-28T22:00:40Z"},"ageDays":61,"stale":false,"maxAgeDays":105}`
    expect(BEFORE_SEEDED.split(before)).toHaveLength(2)
    expect(jsonLines(frozenRows(freshness('2026-10-01').rows))).toBe(BEFORE_SEEDED.replace(before, after))
  })

  it('and none of them moves when the procurement data and its job runs arrive', () => {
    // fred and derived are left out here only: the adapters add series under those two labels, so
    // their counts grow by design (their tolerance and last job are pinned by the literal above).
    const untouched = (rows: FreshnessRow[]) => jsonLines(rows.filter((r) => FROZEN_DATASETS.has(r.dataset) || (r.dataset === 'macro_series' && r.source === 'yahoo')))
    seedFundData()
    const before = untouched(freshness('2026-10-01').rows)
    expect(before.split('\n')).toHaveLength(16)
    seedProcurementData()
    expect(untouched(freshness('2026-10-01').rows)).toBe(before)
  })
})

// ── Stage 7 part B: the procurement data layer in the freshness view ─────────────────────────

const DAY_MS = 86_400_000
const plusDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

/** A finished job run with a FIXED stamp ('YYYY-MM-DD HH:MM:SS', the shape datetime('now') writes). */
function jobRun(name: string, state: 'succeeded' | 'failed', finishedAt: string): void {
  getDb().prepare('INSERT INTO job_runs (name, state, started_at, finished_at) VALUES (?, ?, ?, ?)').run(name, state, finishedAt, finishedAt)
}

function rowOf(dataset: string, source: string, today: string): FreshnessRow {
  const row = freshness(today).rows.find((r) => r.dataset === dataset && r.source === source)
  if (!row) throw new Error(`no freshness row for ${dataset} / ${source}`)
  return row
}

const DATA_REFRESH = { name: 'procurement.data.refresh', finishedAt: '2026-09-30T22:38:00Z' }

describe('freshness: the procurement data layer', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('keeps every dataset in exactly one list, in an order that only ever appends', () => {
    // Every typed dataset has a freshness spec, in the same order.
    expect(DATASETS.map((d) => d.table)).toEqual([...MARKET_EXPORT_DATASETS])
    // The lists START with these names: a later stage appends its tables, it never inserts or reorders.
    expect(MARKET_EXPORT_DATASETS.slice(0, 6)).toEqual(['prices_daily', 'contracts', 'contract_bars', 'macro_series', 'cot_reports', 'proc_releases'])
    expect(GENERIC_EXPORT_TABLES.slice(0, 10)).toEqual([...FUND_TABLES, 'proc_documents', 'proc_release_calendar'])
    expect(GENERIC_EXPORT_TABLES.filter((t) => (MARKET_EXPORT_DATASETS as readonly string[]).includes(t))).toEqual([])
    // A table in both lists would be reported twice; the Data Center keys its rows on dataset|source.
    seedFrozenDatabase()
    const rows = freshness('2026-10-01').rows
    const keys = rows.map((r) => `${r.dataset}|${r.source}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect([...new Set(rows.map((r) => r.dataset))]).toEqual([...MARKET_EXPORT_DATASETS, ...GENERIC_EXPORT_TABLES])
  })

  it('dates every first-class dataset by observation, except the release store', () => {
    // proc_releases alone is dated by a publication instant. The Datasets page leaves such a
    // dataset out of "Latest market data" (PUBLICATION_DATED in src/features/data/pages/DatasetsPage.tsx):
    // a stamp is not an observation, and a PSD vintage can carry one that lies ahead of today.
    // DELIBERATE PIN: a spec added here fails this test — if anything but an observation dates it,
    // it joins that list.
    expect(Object.fromEntries(DATASETS.map((d) => [d.table, d.dateCol]))).toEqual({
      prices_daily: 'date',
      contracts: 'last_trade',
      contract_bars: 'date',
      macro_series: 'date',
      cot_reports: 'report_date',
      proc_releases: 'pub_timestamp',
    })
  })

  it('finds one dataset with rows on a fresh install that opened a Procurement page: the seeded calendar', () => {
    expect(freshness('2026-11-11').rows.filter((r) => r.rows > 0)).toEqual([])
    // Every request to the Procurement API runs ensureProcurement() first, and the fund's landing
    // page calls that API while the module is on. What it seeds is reference data, nothing a
    // refresh stored: the Datasets page keeps "No market data stored yet" for exactly this answer
    // (SEEDED_REFERENCE in src/features/data/pages/DatasetsPage.tsx). DELIBERATE PIN: a listed
    // dataset seeded here one day has to join that list.
    ensureProcurement()
    expect(freshness('2026-11-11').rows.filter((r) => r.rows > 0).map((r) => [r.dataset, r.source, r.rows, r.maxAgeDays])).toEqual([['proc_release_calendar', '—', RELEASE_CALENDAR_ROWS.length, null]])
  })

  it('gives each macro_series source its own tolerance: fresh on the last day, stale the day after', () => {
    const observed = '2026-06-01'
    // `manual` stands for a label no catalog knows: it keeps the macro domain's week, like yahoo.
    // agtransport is posted in weekly batches: 14 days, the age two batches apart (see the next test).
    const tolerance: Record<string, number> = { fred: 7, derived: 7, yahoo: 7, manual: 7, bsp: 7, frankfurter: 7, agtransport: 14, sra: 30, psa: 105, noaa: 110 }
    upsertMacro(Object.keys(tolerance).map((source) => ({ seriesId: `SERIES_${source}`, date: observed, value: 1, source })))
    for (const [source, days] of Object.entries(tolerance)) {
      expect(rowOf('macro_series', source, plusDays(observed, days)), `${source} at ${days} days`).toMatchObject({ ageDays: days, stale: false, maxAgeDays: days })
      expect(rowOf('macro_series', source, plusDays(observed, days + 1)), `${source} at ${days + 1} days`).toMatchObject({ ageDays: days + 1, stale: true, maxAgeDays: days })
    }
  })

  it('keeps agtransport fresh from one weekly batch to the next, as the first live pull found it', () => {
    // 2026-11-11, the demo database right after a successful pull: the daily bunker prices and the
    // weekly indices all ended on 2026-11-04, the monthly freight rates on 2026-10-01.
    upsertMacro([
      { seriesId: 'BUNKER_VLSFO', date: '2026-11-03', value: 1, source: 'agtransport' },
      { seriesId: 'BUNKER_VLSFO', date: '2026-11-04', value: 1, source: 'agtransport' },
      { seriesId: 'BUNKER_MGO', date: '2026-11-04', value: 1, source: 'agtransport' },
      { seriesId: 'FRT_IDX_GULF_VESSEL', date: '2026-11-04', value: 1, source: 'agtransport' },
      { seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 1, source: 'agtransport' },
    ])
    const agtransport = (today: string) => rowOf('macro_series', 'agtransport', today)
    expect(agtransport('2026-11-11')).toMatchObject({ rows: 5, symbols: 4, to: '2026-11-04', ageDays: 7, stale: false, maxAgeDays: 14 })
    // The day after, on the same data: a week's tolerance read Stale here.
    expect(agtransport('2026-11-12')).toMatchObject({ ageDays: 8, stale: false })
    // Wherever that pull fell between two batches, the next one is due within 7 more days.
    expect(agtransport('2026-11-18')).toMatchObject({ ageDays: 14, stale: false })
    // A second batch missed: the source has stopped publishing, or the refresh has stopped fetching.
    expect(agtransport('2026-11-19')).toMatchObject({ ageDays: 15, stale: true, maxAgeDays: 14 })
  })

  it('names the data refresh as the last job of the adapters’ sources, and a macro job first for the two shared labels', () => {
    const procurementOnly = ['agtransport', 'bsp', 'frankfurter', 'psa', 'noaa', 'sra']
    const shared = ['fred', 'derived']
    upsertMacro([...procurementOnly, ...shared, 'yahoo'].map((source) => ({ seriesId: `SERIES_${source}`, date: '2026-09-30', value: 1, source })))
    const lastJobs = (sources: string[]) => sources.map((s) => rowOf('macro_series', s, '2026-10-01').lastJob)

    expect(lastJobs([...procurementOnly, ...shared, 'yahoo']).every((j) => j === null)).toBe(true)

    // The daily mark is a procurement job that writes none of these series; a failed refresh wrote nothing.
    jobRun('procurement.mark', 'succeeded', '2026-09-30 23:10:20')
    jobRun('procurement.data.refresh', 'failed', '2026-09-30 23:30:00')
    expect(lastJobs([...procurementOnly, ...shared, 'yahoo']).every((j) => j === null)).toBe(true)

    jobRun('procurement.data.refresh', 'succeeded', '2026-09-30 22:38:00')
    expect(lastJobs(procurementOnly)).toEqual(procurementOnly.map(() => DATA_REFRESH))
    // No macro job has succeeded yet: the procurement refresh is what wrote the fred and derived rows.
    expect(lastJobs(shared)).toEqual([DATA_REFRESH, DATA_REFRESH])
    expect(lastJobs(['yahoo'])).toEqual([null])

    // One macro success, OLDER than the procurement run: the first pattern with a succeeded run wins.
    jobRun('macro.fred', 'succeeded', '2026-09-28 22:00:40')
    const macroFred = { name: 'macro.fred', finishedAt: '2026-09-28T22:00:40Z' }
    expect(lastJobs(shared)).toEqual([macroFred, macroFred])
    expect(lastJobs(['yahoo'])).toEqual([macroFred])
    expect(lastJobs(procurementOnly)).toEqual(procurementOnly.map(() => DATA_REFRESH))
  })

  it('covers every source of the procurement series catalog', () => {
    const macroSeries = DATASETS.find((d) => d.table === 'macro_series')!
    const sources = [...new Set(PROC_SERIES.map((s) => s.source))]
    expect(sources).toEqual(expect.arrayContaining(['agtransport', 'bsp', 'derived', 'frankfurter', 'fred', 'noaa', 'psa', 'sra']))
    // A source added to the catalog without an entry in freshness.ts would silently read "macro.%, 7 days".
    for (const source of sources) expect(macroSeries.jobs(source), source).toContain('procurement.data.%')
  })

  it('reports proc_releases per source by publication stamp, each with its own tolerance', () => {
    expect(freshness('2026-10-01').rows.filter((r) => r.dataset === 'proc_releases')).toEqual([
      { dataset: 'proc_releases', source: '—', exists: true, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays: 45 },
    ])

    seedFrozenDatabase()
    const rows = freshness('2026-10-01').rows.filter((r) => r.dataset === 'proc_releases')
    // from / to are when the vintages were PUBLISHED (the corn rows describe a marketing year that
    // starts on 2026-09-01, after the first of them came out); the age reads the date part.
    expect(rows).toEqual([
      { dataset: 'proc_releases', source: 'nass', exists: true, rows: 1, symbols: 1, from: '2026-06-30T17:00:00Z', to: '2026-06-30T17:00:00Z', lastJob: DATA_REFRESH, ageDays: 93, stale: false, maxAgeDays: 120 },
      { dataset: 'proc_releases', source: 'psd', exists: true, rows: 1, symbols: 1, from: '2026-09-11T17:00:00Z', to: '2026-09-11T17:00:00Z', lastJob: DATA_REFRESH, ageDays: 20, stale: false, maxAgeDays: 45 },
      { dataset: 'proc_releases', source: 'wasde', exists: true, rows: 3, symbols: 2, from: '2026-08-12T17:00:00Z', to: '2026-09-11T17:00:00Z', lastJob: DATA_REFRESH, ageDays: 20, stale: false, maxAgeDays: 45 },
    ])
    // Every release source has a row above, so a fourth source has to be given a tolerance here.
    expect(rows.map((r) => r.source)).toEqual([...RELEASE_SOURCES].sort())

    const published = { wasde: '2026-09-11', psd: '2026-09-11', nass: '2026-06-30' }
    for (const [source, days] of Object.entries({ wasde: 45, psd: 45, nass: 120 })) {
      const at = published[source as keyof typeof published]
      expect(rowOf('proc_releases', source, plusDays(at, days)), `${source} at ${days} days`).toMatchObject({ ageDays: days, stale: false, maxAgeDays: days })
      expect(rowOf('proc_releases', source, plusDays(at, days + 1)), `${source} at ${days + 1} days`).toMatchObject({ ageDays: days + 1, stale: true, maxAgeDays: days })
    }
  })

  it('reads the age of a vintage published late in the UTC day from its date', () => {
    upsertReleases([{ source: 'nass', report: 'NASS Quick Stats', seriesKey: 'NASS:CORN_STOCKS', effectiveDate: '2026-09-01', pubTimestamp: '2026-09-30T23:59:59Z', vintage: '2026-09-30', value: 1, unit: 'BU', meta: {} }])
    expect(rowOf('proc_releases', 'nass', '2026-09-30')).toMatchObject({ to: '2026-09-30T23:59:59Z', ageDays: 0 })
    expect(rowOf('proc_releases', 'nass', '2026-10-01')).toMatchObject({ ageDays: 1 })
  })

  it('lists the documents and the calendar as generic tables of the procurement domain', () => {
    const generic = (today = '2026-10-01') => freshness(today).rows.filter((r) => r.dataset === 'proc_documents' || r.dataset === 'proc_release_calendar')
    const empty = { source: '—', exists: true, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays: null }
    expect(generic()).toEqual([
      { dataset: 'proc_documents', ...empty },
      { dataset: 'proc_release_calendar', ...empty },
    ])

    upsertDocument({ source: 'gain', docKey: 'gain:A', title: 'A', url: 'https://example.test/a', publishedAt: '2026-09-05', sha256: 'a'.repeat(64), pages: 12, text: 'a', excerpt: 'a', fetchedAt: '2026-09-30T22:37:00Z' })
    upsertDocument({ source: 'sra', docKey: 'sra:B', title: 'B', url: 'https://example.test/b', publishedAt: '2026-09-27', sha256: 'b'.repeat(64), pages: 1, text: 'b', excerpt: 'b', fetchedAt: '2026-09-30T22:37:30Z' })
    // A document whose publisher gives no date still counts; it has no place in the coverage.
    upsertDocument({ source: 'gain', docKey: 'gain:C', title: 'C', url: 'https://example.test/c', publishedAt: null, sha256: 'c'.repeat(64), pages: null, text: 'c', excerpt: 'c', fetchedAt: '2026-09-30T22:37:40Z' })
    ensureCalendar()
    const stamps = RELEASE_CALENDAR_ROWS.map((r) => r.releaseAt).sort()
    const scheduled = { rows: RELEASE_CALENDAR_ROWS.length, from: stamps[0], to: stamps[stamps.length - 1] }

    // Before part B a proc_ table fell through to the portfolio domain: its jobs must never be named.
    jobRun('portfolio.nav', 'succeeded', '2026-09-30 23:59:00')
    expect(generic().map((r) => r.lastJob)).toEqual([null, null])

    jobRun('procurement.data.refresh', 'succeeded', '2026-09-30 22:38:00')
    expect(generic()).toEqual([
      { dataset: 'proc_documents', source: '—', exists: true, rows: 3, symbols: 0, from: '2026-09-05', to: '2026-09-27', lastJob: DATA_REFRESH, ageDays: 4, stale: false, maxAgeDays: null },
      // The schedule runs into the future: its "to" is the furthest release on file, never an age.
      { dataset: 'proc_release_calendar', source: '—', exists: true, ...scheduled, symbols: 0, lastJob: DATA_REFRESH, ageDays: 0, stale: false, maxAgeDays: null },
    ])

    // Both belong to the data layer: the mark, which runs after the refresh and writes neither, is never named.
    jobRun('procurement.mark', 'succeeded', '2026-09-30 23:10:20')
    expect(generic().map((r) => r.lastJob)).toEqual([DATA_REFRESH, DATA_REFRESH])
  })

  it('lists the procurement jobs’ stores as generic tables, each named by the job that writes it, never by the domain’s latest job; the window checks have no job', () => {
    const STORES = ['proc_forecast_live', 'proc_forecast_scores', 'proc_recommendations', 'proc_strategy_backtests', 'proc_marks']
    // Appended after the data layer's two tables (Stage 10); the AI window checks are generated on demand and not exported.
    expect(GENERIC_EXPORT_TABLES.slice(10)).toEqual(STORES)
    expect(GENERIC_EXPORT_TABLES).not.toContain('proc_window_checks')
    const stores = (today = '2026-11-12') => freshness(today).rows.filter((r) => STORES.includes(r.dataset))
    // Empty: one '—' row each, no job named, no tolerance (the Data Center reads them Empty, then Reference).
    expect(stores()).toEqual(STORES.map((dataset) => ({ dataset, source: '—', exists: true, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays: null })))

    // Every procurement job has succeeded, the data refresh the newest of all, and a later forecast failed: each table
    // names its own writer's latest success (before Stage 10 the generic fallback 'procurement.%' would have named the refresh).
    jobRun('procurement.backtest', 'succeeded', '2026-11-10 09:00:00')
    jobRun('procurement.score', 'succeeded', '2026-11-11 22:40:00')
    jobRun('procurement.forecast', 'succeeded', '2026-11-11 22:41:00')
    jobRun('procurement.mark', 'succeeded', '2026-11-11 22:42:00')
    jobRun('procurement.strategy', 'succeeded', '2026-11-11 22:43:00')
    jobRun('procurement.data.refresh', 'succeeded', '2026-11-11 23:59:00')
    jobRun('procurement.forecast', 'failed', '2026-11-12 01:00:00')
    expect(Object.fromEntries(stores().map((r) => [r.dataset, r.lastJob]))).toEqual({
      proc_forecast_live: { name: 'procurement.forecast', finishedAt: '2026-11-11T22:41:00Z' },
      proc_forecast_scores: { name: 'procurement.backtest', finishedAt: '2026-11-10T09:00:00Z' },
      proc_recommendations: { name: 'procurement.strategy', finishedAt: '2026-11-11T22:43:00Z' },
      proc_strategy_backtests: { name: 'procurement.backtest', finishedAt: '2026-11-10T09:00:00Z' },
      proc_marks: { name: 'procurement.mark', finishedAt: '2026-11-11T22:42:00Z' },
    })

    // Coverage reads each table's date column (export.ts dateColumn): the marks by as-of; the score rows carry none.
    ensureProcurement()
    getDb().exec(`INSERT INTO proc_marks (as_of, commodity, prices, coverage, exposure) VALUES ('2026-11-10', 'corn', '{}', '{}', '{}'), ('2026-11-11', 'corn', '{}', '{}', '{}'), ('2026-11-11', 'soymeal', '{}', '{}', '{}')`)
    expect(stores().find((r) => r.dataset === 'proc_marks')).toEqual({ dataset: 'proc_marks', source: '—', exists: true, rows: 3, symbols: 0, from: '2026-11-10', to: '2026-11-11', lastJob: { name: 'procurement.mark', finishedAt: '2026-11-11T22:42:00Z' }, ageDays: 1, stale: false, maxAgeDays: null })
  })

  it('shows what part B changes on the seeded database: the adapters’ sources and the three new datasets', () => {
    seedFrozenDatabase()
    const rows = freshness('2026-10-01').rows
    const macro = (source: string, date: string, ageDays: number, stale: boolean, maxAgeDays: number) => ({ dataset: 'macro_series', source, exists: true, rows: 1, symbols: 1, from: date, to: date, lastJob: DATA_REFRESH, ageDays, stale, maxAgeDays })
    // Every macro_series row the byte-identity literal does not hold.
    expect(rows.filter((r) => r.dataset === 'macro_series' && !FROZEN_MACRO_SOURCES.has(r.source))).toEqual([
      // One monthly freight point alone is a month old: stale also at the 14 days of a source whose
      // newest observation comes from its weekly batches of bunker prices and vessel indices.
      macro('agtransport', '2026-09-01', 30, true, 14),
      macro('bsp', '2026-09-30', 1, false, 7),
      macro('frankfurter', '2026-09-30', 1, false, 7),
      // The slow publishers: all three were stale under the single 7-day tolerance.
      macro('noaa', '2026-07-01', 92, false, 110),
      macro('psa', '2026-08-01', 61, false, 105),
      macro('sra', '2026-09-20', 11, false, 30),
    ])
    const partB = ['proc_releases', 'proc_documents', 'proc_release_calendar']
    expect(rows.filter((r) => partB.includes(r.dataset)).map((r) => [r.dataset, r.source, r.rows, r.lastJob?.name ?? null])).toEqual([
      ['proc_releases', 'nass', 1, 'procurement.data.refresh'],
      ['proc_releases', 'psd', 1, 'procurement.data.refresh'],
      ['proc_releases', 'wasde', 3, 'procurement.data.refresh'],
      ['proc_documents', '—', 2, 'procurement.data.refresh'],
      ['proc_release_calendar', '—', RELEASE_CALENDAR_ROWS.length, 'procurement.data.refresh'],
    ])
  })
})

describe('freshness', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('reports every known dataset even when empty, and missing generic tables', () => {
    const f = freshness('2026-10-01')
    const byDataset = new Map(f.rows.map((r) => [r.dataset, r]))
    expect(byDataset.get('prices_daily')).toMatchObject({ exists: true, rows: 0, stale: false })
    expect(byDataset.get('cot_reports')).toMatchObject({ exists: true, rows: 0 })
    // Generic tables belong to other domains; exists must mirror the actual schema.
    const tables = new Set((getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name))
    for (const name of ['pf_transactions', 'ml_runs']) {
      expect(byDataset.get(name)?.exists).toBe(tables.has(name))
    }
  })

  it('groups by source with counts, coverage, staleness and the last successful job', () => {
    upsertDailyBars([
      { symbol: 'GC=F', date: '2026-09-29', close: 1, source: 'yahoo' },
      { symbol: 'GLD', date: '2026-09-30', close: 1, source: 'yahoo' },
      { symbol: 'GC.c.0', date: '2026-09-18', close: 1, source: 'databento' },
    ])
    startJob('marketdata.yahoo').succeed('ok')
    startJob('marketdata.yahoo').fail('boom')
    const nulls = { publishedAt: null, openInterest: null, prodLong: null, prodShort: null, swapLong: null, swapShort: null, mmLong: null, mmShort: null, otherLong: null, otherShort: null, nonrepLong: null, nonrepShort: null }
    upsertCot([{ ...nulls, market: 'GOLD', reportDate: '2026-09-22' }])

    const rows = freshness('2026-10-01').rows
    const yahoo = rows.find((r) => r.dataset === 'prices_daily' && r.source === 'yahoo')!
    expect(yahoo).toMatchObject({ rows: 2, symbols: 2, from: '2026-09-29', to: '2026-09-30', ageDays: 1, stale: false })
    expect(yahoo.lastJob?.name).toBe('marketdata.yahoo')
    const db = rows.find((r) => r.dataset === 'prices_daily' && r.source === 'databento')!
    expect(db).toMatchObject({ ageDays: 13, stale: true, lastJob: null })
    expect(rows.find((r) => r.dataset === 'cot_reports')).toMatchObject({ rows: 1, ageDays: 9, stale: false })
  })

  it('reports generic tables once another domain creates them', () => {
    const d = useTestDb()
    d.exec(`INSERT INTO pf_nav_snapshots (date, nav, units, nav_per_unit, cash, gross_exposure, by_sleeve, by_metal) VALUES ('2026-09-01', 1, 1, 1, 0, 0, '{}', '{}'), ('2026-09-30', 2, 1, 2, 0, 0, '{}', '{}')`)
    expect(freshness('2026-10-01').rows.find((r) => r.dataset === 'pf_nav_snapshots')).toMatchObject({ exists: true, rows: 2, from: '2026-09-01', to: '2026-09-30' })
  })
})

describe('yahoo ingestion helpers', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('covers futures fronts, ETFs, miners and macro references', () => {
    const s = yahooHistorySymbols()
    for (const x of ['GC=F', 'SI=F', 'MGC=F', 'SIL=F', 'GLD', 'SLV', 'PSLV', 'GDX', 'SILJ', 'DX-Y.NYB', '^TNX', '^VIX', 'SPY', 'TIP', '^IRX']) {
      expect(s).toContain(x)
    }
  })

  it('picks the smallest covering range', () => {
    expect(rangeFor(null, '2026-10-01')).toBe('ALL')
    expect(rangeFor('2026-09-28', '2026-10-01')).toBe('1M')
    expect(rangeFor('2026-06-01', '2026-10-01')).toBe('6M')
    expect(rangeFor('2019-01-01', '2026-10-01')).toBe('ALL')
  })

  it('drops zero/null closes and dedupes dates', () => {
    const b = { open: 1, high: 1, low: 1, volume: 0 }
    expect(
      cleanYahooBars([
        { ...b, date: '2026-09-29T04:00:00.000Z', close: 0 },
        { ...b, date: '2026-09-30T04:00:00.000Z', close: 10 },
        { ...b, date: '2026-09-30T20:00:00.000Z', close: 11 },
      ]),
    ).toEqual([{ ...b, date: '2026-09-30', close: 11 }])
  })

  it('strips float32 noise from Yahoo prices', () => {
    const [b] = cleanYahooBars([{ date: '2026-08-25', open: 4710.10009765625, high: 65.7699966430664, low: 0.5, close: 64.8010025024414, volume: 1 }])
    expect(b).toMatchObject({ open: 4710.1, high: 65.77, close: 64.801 })
  })

  it('lists active contract months only', () => {
    const l = listedContractMonths('2026-10-01', 3)
    expect(l.filter((x) => x.root === 'GC')).toEqual([
      { root: 'GC', month: 10, year: 2026 },
      { root: 'GC', month: 12, year: 2026 },
    ])
    expect(l.filter((x) => x.root === 'SI')).toEqual([{ root: 'SI', month: 12, year: 2026 }])
  })

  it('never overwrites Databento contract rows with Yahoo rows', () => {
    upsertContracts([{ symbol: 'GCZ26', root: 'GC', year: 2026, month: 12, lastTrade: null, firstNotice: null }])
    const bar = { open: null, high: null, low: null, volume: 1, openInterest: null }
    upsertContractBars([{ ...bar, symbol: 'GCZ26', date: '2026-09-29', close: 4200, source: 'databento' }])
    const n = upsertYahooContractBars([
      { ...bar, symbol: 'GCZ26', date: '2026-09-29', close: 1, source: 'yahoo' },
      { ...bar, symbol: 'GCZ26', date: '2026-09-30', close: 4210, source: 'yahoo' },
    ])
    expect(n).toBe(1)
    upsertYahooContractBars([{ ...bar, symbol: 'GCZ26', date: '2026-09-30', close: 4211, source: 'yahoo' }])
    const rows = freshness('2026-10-01').rows.filter((r) => r.dataset === 'contract_bars')
    expect(rows.map((r) => [r.source, r.rows])).toEqual([
      ['databento', 1],
      ['yahoo', 1],
    ])
  })
})
