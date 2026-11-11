import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { runMigrations } from '../../db/migrate.js'
import { FORECAST_METHOD_IDS, PERSONAS, PROC_COMMODITY_IDS, type ForecastMethodId } from '../../../shared/procurement.js'
import {
  FORECAST_TARGETS,
  FVA_STEPS,
  HORIZON_BUCKET_IDS,
  horizonBucketOf,
  type ForecastParams,
  type ForecastPoint,
  type ForecastRun,
  type ForecastScore,
  type ForecastTest,
  type ForecastWindow,
  type FvaStep,
  type InputManifest,
  type LiveScore,
} from '../../../shared/procurement/forecast.js'
import {
  ForecastRepoError,
  POINT_CHUNK_ROWS,
  RUN_KIND_BY_RESULT,
  completeRun,
  createRun,
  failRun,
  gateByBucket,
  gateByHorizon,
  getRun,
  insertFva,
  insertLive,
  insertLiveScore,
  insertPoints,
  insertScores,
  insertTests,
  latestLiveOrigin,
  latestRun,
  listRuns,
  markInterruptedRuns,
  promotedByHorizon,
  readActuals,
  readFva,
  readLive,
  readLiveScores,
  readPoints,
  readScores,
  readTests,
  storeResult,
  unscoredLive,
  upsertActual,
  validationByBucket,
  validationByHorizon,
  type CreateRunInput,
  type LiveForecastInput,
  type StoreResultInput,
} from './repo.js'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations', import.meta.url))

/** A literal list that must name every member of the union U (checked at compile time). */
const allOf =
  <U extends string>() =>
  <const L extends readonly U[]>(list: L & ([U] extends [L[number]] ? unknown : never)): L =>
    list
const WINDOWS = allOf<ForecastWindow>()(['expanding', 'fixed', 'live'])
const RUN_KINDS = allOf<ForecastRun['kind']>()(['backtest', 'live', 'score', 'lp', 'cfar'])
const RUN_STATUSES = allOf<ForecastRun['status']>()(['running', 'succeeded', 'failed'])
const TAGS = allOf<ForecastRun['tag']>()(['live', 'DEMO'])
const TEST_NAMES = allOf<ForecastTest['test']>()(['dm_hln', 'gw', 'pt'])
const LOSSES = allOf<ForecastTest['loss']>()(['se', 'ae', 'pinball'])
const FVA_METRICS = allOf<FvaStep['metric']>()(['mae', 'wape'])

const PARAMS: ForecastParams = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures', 'ets', 'ensemble'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const MANIFEST: InputManifest = { targetSource: 'contract_settles', firstOrigin: '2018-05-31', originCount: { 1: 100 }, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
const ENV: ForecastRun['env'] = { interpreter: 'C:/Python313/python.exe', mode: 'lite', versions: { statsmodels: '0.14.6', xgboost: '3.1.3', statsforecast: null } }
const newRun = (kind: ForecastRun['kind'] = 'backtest', over: Partial<CreateRunInput> = {}): number =>
  createRun({ kind, commodity: 'corn', target: 'price_usd', params: PARAMS, manifest: MANIFEST, env: ENV, startedAt: '2026-11-11T10:00:00Z', ...over })
const done = (runId: number): void => void completeRun(runId, { dataThrough: '2026-10-31', summary: null, finishedAt: '2026-11-11T10:30:00Z' })

const quantiles = (p: number) => ({ '0.05': p - 30, '0.1': p - 20, '0.25': p - 10, '0.5': p, '0.75': p + 10, '0.9': p + 20, '0.95': p + 30 })

/** 'YYYY-MM-DD' of the last day of the month `index` months after January 2016. */
function monthEnd(index: number): string {
  const y = 2016 + Math.floor(index / 12)
  const m = (index % 12) + 1
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

function targetMonth(origin: string, h: number): string {
  const index = Number(origin.slice(0, 4)) * 12 + Number(origin.slice(5, 7)) - 1 + h
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`
}

const point = (over: Partial<ForecastPoint> = {}): ForecastPoint => {
  const origin = over.origin ?? '2026-10-31'
  const horizon = over.horizon ?? 1
  return { method: 'ets', origin, horizon, targetMonth: targetMonth(origin, horizon), point: 200, quantiles: quantiles(200), window: 'expanding', clean: true, ...over }
}

const live = (method: ForecastMethodId, origin: string, horizon: number, p: number): LiveForecastInput => ({
  method,
  origin,
  horizon,
  targetMonth: targetMonth(origin, horizon),
  point: p,
  quantiles: quantiles(p),
  modelVersion: `${method}@0.14.6#p7`,
  inputHash: 'sha256:inputs-2026-10',
  createdAt: '2026-11-11T10:05:00Z',
})

const repoError = (fn: () => unknown): ForecastRepoError => {
  try {
    fn()
  } catch (err) {
    if (err instanceof ForecastRepoError) return err
    throw err
  }
  throw new Error('expected a ForecastRepoError')
}

let db: Database.Database
beforeEach(() => {
  db = useTestDb()
})

/** insertLive() inside a transaction, as it requires (storeResult() is the production path). */
const vintages = (runId: number, rows: readonly LiveForecastInput[]) => db.transaction(() => insertLive(runId, rows))()

// ---------------------------------------------------------------------------
// Migration 086
// ---------------------------------------------------------------------------

const RAW = {
  runs: `INSERT INTO proc_forecast_runs (kind, commodity, target, status, params, manifest, env, started_at, finished_at, error, tag)
         VALUES (@kind, @commodity, @target, @status, '{}', '{}', '{}', @started_at, @finished_at, @error, @tag)`,
  points: `INSERT INTO proc_forecast_points (run_id, commodity, target, method, window, origin, horizon, target_month, point, quantiles, clean)
           VALUES (@run_id, @commodity, @target, @method, @window, @origin, @horizon, @target_month, 1, '{}', 1)`,
  scores: `INSERT INTO proc_forecast_scores (run_id, commodity, target, method, window, horizon, bucket, metric, value, n, benchmark, regime)
           VALUES (@run_id, @commodity, @target, @method, @window, @horizon, @bucket, @metric, 1, 30, @benchmark, @regime)`,
  tests: `INSERT INTO proc_forecast_tests (run_id, commodity, target, method_a, method_b, horizon, test, p_value, n, loss)
          VALUES (@run_id, @commodity, @target, @method_a, @method_b, @horizon, @test, 0.5, 30, @loss)`,
  live: `INSERT INTO proc_forecast_live (run_id, commodity, target, method, origin, horizon, target_month, point, quantiles, model_version, input_hash)
         VALUES (@run_id, @commodity, @target, @method, @origin, @horizon, @target_month, @point, '{}', 'ets@0.14.6#p7', 'sha256:in')`,
  actuals: `INSERT INTO proc_forecast_actuals (commodity, target, target_month, actual, source) VALUES (@commodity, @target, @target_month, 1, 'contract_bars:ZCZ26')`,
  overrides: `INSERT INTO proc_forecast_overrides (commodity, target, origin, horizon, target_month, base_method, base_point, override_point, reason_code, persona, tag)
              VALUES (@commodity, @target, @origin, @horizon, @target_month, @base_method, 1, 2, 'other', @persona, @tag)`,
  fva: `INSERT INTO proc_forecast_fva (run_id, commodity, target, bucket, step, metric, value, n) VALUES (@run_id, @commodity, @target, @bucket, @step, @metric, 1, 30)`,
} as const
type RawTable = keyof typeof RAW

function baseRow(table: RawTable, runId: number): Record<string, unknown> {
  const line = { commodity: 'corn', target: 'price_usd' }
  const at = { origin: '2026-10-31', horizon: 1, target_month: '2026-11-01' }
  switch (table) {
    case 'runs':
      return { ...line, kind: 'backtest', status: 'running', started_at: '2026-11-11T00:00:00Z', finished_at: null, error: null, tag: 'live' }
    case 'points':
      return { ...line, ...at, run_id: runId, method: 'ets', window: 'expanding' }
    case 'scores':
      return { ...line, run_id: runId, method: 'ets', window: 'expanding', horizon: null, bucket: 'h1-3', metric: 'rmse', benchmark: null, regime: null }
    case 'tests':
      return { ...line, run_id: runId, method_a: 'ets', method_b: 'futures', horizon: 1, test: 'dm_hln', loss: 'se' }
    case 'live':
      return { ...line, ...at, run_id: runId, method: 'ets', point: 200 }
    case 'actuals':
      return { ...line, target_month: '2026-10-01' }
    case 'overrides':
      return { ...line, ...at, base_method: 'ets', persona: 'desk', tag: 'live' }
    case 'fva':
      return { ...line, run_id: runId, bucket: 'h1-3', step: 'naive', metric: 'mae' }
  }
}

const ROLLBACK = new Error('rollback')

/** Insert one raw row inside a transaction that is always rolled back: null when SQLite accepted it, else its message. */
function attempt(table: RawTable, row: Record<string, unknown>): string | null {
  try {
    db.transaction(() => {
      db.prepare(RAW[table]).run(row)
      throw ROLLBACK
    })()
  } catch (err) {
    return err === ROLLBACK ? null : (err as Error).message
  }
  return null
}

const rawRun = (): number => Number(db.prepare(RAW.runs).run(baseRow('runs', 0)).lastInsertRowid)

describe('migration 086', () => {
  it('creates the nine tables with their keys, the three live triggers, and keeps foreign keys clean', () => {
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'proc_forecast_%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(tables).toEqual([
      'proc_forecast_actuals',
      'proc_forecast_fva',
      'proc_forecast_live',
      'proc_forecast_live_scores',
      'proc_forecast_overrides',
      'proc_forecast_points',
      'proc_forecast_runs',
      'proc_forecast_scores',
      'proc_forecast_tests',
    ])
    const triggers = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'proc_forecast_live' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(triggers).toEqual(['proc_forecast_live_first_vintage', 'proc_forecast_live_no_delete', 'proc_forecast_live_no_update'])
    const unique = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_proc_fp_key', 'idx_proc_fs_key', 'idx_proc_ft_key', 'idx_proc_ffva_key') AND sql LIKE 'CREATE UNIQUE%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(unique).toEqual(['idx_proc_ffva_key', 'idx_proc_fp_key', 'idx_proc_fs_key', 'idx_proc_ft_key'])

    const fks = (table: string) => db.prepare(`SELECT "from", "table", on_delete AS onDelete FROM pragma_foreign_key_list(?) ORDER BY "from"`).all(table) as { from: string; table: string; onDelete: string }[]
    for (const t of tables) {
      if (t === 'proc_forecast_live_scores') continue
      expect(fks(t).find((f) => f.from === 'commodity'), t).toMatchObject({ table: 'proc_commodities' })
    }
    for (const t of ['proc_forecast_points', 'proc_forecast_scores', 'proc_forecast_tests', 'proc_forecast_fva']) expect(fks(t).find((f) => f.from === 'run_id'), t).toMatchObject({ table: 'proc_forecast_runs', onDelete: 'CASCADE' })
    expect(fks('proc_forecast_live').find((f) => f.from === 'run_id')).toMatchObject({ table: 'proc_forecast_runs', onDelete: 'NO ACTION' })
    expect(fks('proc_forecast_live_scores')).toEqual([{ from: 'live_id', table: 'proc_forecast_live', onDelete: 'NO ACTION' }])
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('pins every vocabulary CHECK to its TS constant: each member is stored, a non-member is refused', () => {
    const runId = rawRun()
    const lineTables: RawTable[] = ['runs', 'points', 'scores', 'tests', 'live', 'actuals', 'overrides', 'fva']
    const cases: { table: RawTable; column: string; members: readonly string[]; outsider: string; with?: (m: string) => Record<string, unknown> }[] = [
      ...lineTables.map((table) => ({ table, column: 'target', members: FORECAST_TARGETS, outsider: 'price_eur' })),
      { table: 'runs', column: 'kind', members: RUN_KINDS, outsider: 'train' },
      { table: 'runs', column: 'status', members: RUN_STATUSES, outsider: 'queued', with: (m) => ({ finished_at: m === 'running' ? null : '2026-11-11T00:05:00Z', error: m === 'failed' ? 'boom' : null }) },
      { table: 'runs', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'points', column: 'method', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'points', column: 'window', members: WINDOWS, outsider: 'rolling' },
      { table: 'scores', column: 'method', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'scores', column: 'window', members: WINDOWS, outsider: 'rolling' },
      { table: 'scores', column: 'bucket', members: HORIZON_BUCKET_IDS, outsider: 'h13' },
      { table: 'scores', column: 'benchmark', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'tests', column: 'method_a', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'tests', column: 'method_b', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'tests', column: 'test', members: TEST_NAMES, outsider: 'ks' },
      { table: 'tests', column: 'loss', members: LOSSES, outsider: 'mse' },
      { table: 'live', column: 'method', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'overrides', column: 'base_method', members: FORECAST_METHOD_IDS, outsider: 'prophet' },
      { table: 'overrides', column: 'persona', members: PERSONAS, outsider: 'ceo' },
      { table: 'overrides', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'fva', column: 'bucket', members: HORIZON_BUCKET_IDS, outsider: 'h13' },
      { table: 'fva', column: 'step', members: FVA_STEPS, outsider: 'gut_feel' },
      { table: 'fva', column: 'metric', members: FVA_METRICS, outsider: 'rmse' },
    ]
    for (const c of cases) {
      for (const m of c.members) expect(attempt(c.table, { ...baseRow(c.table, runId), [c.column]: m, ...c.with?.(m) }), `${c.table}.${c.column} = ${m}`).toBeNull()
      expect(attempt(c.table, { ...baseRow(c.table, runId), [c.column]: c.outsider }), `${c.table}.${c.column} = ${c.outsider}`).toMatch(/CHECK constraint failed/)
    }
    // Every commodity column references the requirement lines.
    for (const table of lineTables) {
      for (const line of PROC_COMMODITY_IDS) expect(attempt(table, { ...baseRow(table, runId), commodity: line }), `${table} ${line}`).toBeNull()
      expect(attempt(table, { ...baseRow(table, runId), commodity: 'barley' }), table).toMatch(/FOREIGN KEY/)
    }
    // Left open on purpose: the metric id (FORECAST_METRICS grows), the regime and a test's loss may be NULL.
    expect(attempt('scores', { ...baseRow('scores', runId), metric: 'crps_skill', regime: 'strong_el_nino' })).toBeNull()
    expect(attempt('scores', { ...baseRow('scores', runId), metric: '' })).toMatch(/CHECK/)
    expect(attempt('tests', { ...baseRow('tests', runId), test: 'pt', loss: null })).toBeNull()
  })

  it('refuses malformed dates, misaligned target months, bad horizons, sub-second instants and inconsistent runs', () => {
    const runId = rawRun()
    const pt = (o: Record<string, unknown>) => attempt('points', { ...baseRow('points', runId), ...o })
    expect(pt({ origin: '2028-02-29', target_month: '2028-03-01' })).toBeNull()
    expect(pt({ origin: '2026-10-30' })).toMatch(/CHECK/)
    expect(pt({ origin: '2026-02-29', target_month: '2026-03-01' })).toMatch(/CHECK/)
    expect(pt({ origin: '2026-02-30', target_month: '2026-03-01' })).toMatch(/CHECK/)
    expect(pt({ origin: '2026-13-31', target_month: '2027-02-01' })).toMatch(/CHECK/)
    expect(pt({ origin: '2026-10-31T00:00:00Z' })).toMatch(/CHECK/)
    expect(pt({ target_month: '2026-12-01' })).toMatch(/CHECK/)
    expect(pt({ horizon: 12, target_month: '2027-10-01' })).toBeNull()
    for (const horizon of [0, 13, 1.5]) expect(pt({ horizon }), `horizon ${horizon}`).toMatch(/CHECK/)
    expect(attempt('live', { ...baseRow('live', runId), target_month: '2026-12-01' })).toMatch(/CHECK/)
    expect(attempt('overrides', { ...baseRow('overrides', runId), horizon: 2 })).toMatch(/CHECK/)
    for (const month of ['2026-10-15', '2026-13-01', '2026-10']) expect(attempt('actuals', { ...baseRow('actuals', runId), target_month: month }), month).toMatch(/CHECK/)

    const run = (o: Record<string, unknown>) => attempt('runs', { ...baseRow('runs', runId), ...o })
    for (const stamp of ['2026-11-11T10:00:00.123Z', '2026-11-11 10:00:00', '2026-11-11']) expect(run({ started_at: stamp }), stamp).toMatch(/CHECK/)
    expect(run({ status: 'succeeded' })).toMatch(/CHECK/)
    expect(run({ finished_at: '2026-11-11T00:05:00Z' })).toMatch(/CHECK/)
    expect(run({ status: 'failed', finished_at: '2026-11-11T00:05:00Z' })).toMatch(/CHECK/)
    expect(run({ commodity: null })).toMatch(/CHECK/)
    expect(run({ kind: 'cfar', commodity: null, target: null })).toBeNull()
    expect(db.prepare(`SELECT 1 FROM proc_forecast_runs WHERE data_through IS NULL`).get()).toBeDefined()
    expect(() => db.prepare(`UPDATE proc_forecast_runs SET data_through = '2026-02-30' WHERE id = ?`).run(runId)).toThrow(/CHECK/)

    const scoreAttempt = (o: Record<string, unknown>) => attempt('scores', { ...baseRow('scores', runId), ...o })
    expect(scoreAttempt({ horizon: 4, bucket: 'h4-6' })).toBeNull()
    expect(scoreAttempt({ horizon: 4, bucket: 'h1-3' })).toMatch(/CHECK/)
    expect(scoreAttempt({ horizon: null, bucket: 'h4-6' })).toBeNull()
  })

  it('keeps one row per stored key, NULL horizons and losses included', () => {
    const runId = rawRun()
    const twice = (table: RawTable, row: Record<string, unknown>) => {
      db.prepare(RAW[table]).run(row)
      return () => db.prepare(RAW[table]).run(row)
    }
    expect(twice('points', baseRow('points', runId))).toThrow(/UNIQUE/)
    expect(twice('scores', baseRow('scores', runId))).toThrow(/UNIQUE/)
    expect(twice('scores', { ...baseRow('scores', runId), bucket: 'all', regime: 'la_nina' })).toThrow(/UNIQUE/)
    expect(twice('tests', { ...baseRow('tests', runId), test: 'pt', loss: null })).toThrow(/UNIQUE/)
    expect(twice('fva', baseRow('fva', runId))).toThrow(/UNIQUE/)
    // The same point in the other window, and the same score at another horizon, are different keys.
    expect(attempt('points', { ...baseRow('points', runId), window: 'fixed' })).toBeNull()
    expect(attempt('scores', { ...baseRow('scores', runId), horizon: 2, bucket: 'h1-3' })).toBeNull()
  })

  it('keeps live vintages append-only: UPDATE and DELETE abort, and every way of inserting a stored key keeps the first vintage', () => {
    const runId = rawRun()
    const row = baseRow('live', runId)
    db.prepare(RAW.live).run(row)
    const stored = () => db.prepare(`SELECT id, point FROM proc_forecast_live`).all()
    expect(stored()).toEqual([{ id: 1, point: 200 }])
    expect(() => db.prepare(`UPDATE proc_forecast_live SET point = 1 WHERE id = 1`).run()).toThrow(/proc_forecast_live is append-only/)
    expect(() => db.prepare(`DELETE FROM proc_forecast_live WHERE id = 1`).run()).toThrow(/proc_forecast_live is append-only/)
    const values = `VALUES (@run_id, @commodity, @target, @method, @origin, @horizon, @target_month, @point, '{}', 'ets@x', 'sha256:other')`
    const cols = `(run_id, commodity, target, method, origin, horizon, target_month, point, quantiles, model_version, input_hash)`
    for (const verb of ['INSERT', 'INSERT OR IGNORE', 'INSERT OR REPLACE', 'REPLACE']) {
      expect(db.prepare(`${verb} INTO proc_forecast_live ${cols} ${values}`).run({ ...row, point: 999 }).changes, verb).toBe(0)
    }
    expect(db.prepare(`INSERT INTO proc_forecast_live ${cols} ${values} ON CONFLICT (commodity, target, method, origin, horizon) DO UPDATE SET point = excluded.point`).run({ ...row, point: 999 }).changes).toBe(0)
    db.pragma('recursive_triggers = ON')
    expect(db.prepare(`REPLACE INTO proc_forecast_live ${cols} ${values}`).run({ ...row, point: 999 }).changes).toBe(0)
    expect(stored()).toEqual([{ id: 1, point: 200 }])
    // A new key is still a new vintage.
    expect(db.prepare(`INSERT INTO proc_forecast_live ${cols} ${values}`).run({ ...row, horizon: 2, target_month: '2026-12-01' }).changes).toBe(1)
  })

  it('keeps a vintage by its id too: an insert that names a stored id aborts whatever the verb, and a score stays on its vintage', () => {
    const runId = rawRun()
    db.prepare(RAW.live).run(baseRow('live', runId))
    db.prepare(RAW.live).run({ ...baseRow('live', runId), horizon: 2, target_month: '2026-12-01', point: 201 })
    db.prepare(`INSERT INTO proc_forecast_live_scores (live_id, actual, error, abs_err) VALUES (1, 210, 10, 10)`).run()
    const snapshot = () => ({
      live: db.prepare(`SELECT id, method, origin, horizon, point FROM proc_forecast_live ORDER BY id`).all(),
      scores: db.prepare(`SELECT live_id AS liveId, actual FROM proc_forecast_live_scores`).all(),
    })
    const before = snapshot()
    expect(before).toEqual({
      live: [
        { id: 1, method: 'ets', origin: '2026-10-31', horizon: 1, point: 200 },
        { id: 2, method: 'ets', origin: '2026-10-31', horizon: 2, point: 201 },
      ],
      scores: [{ liveId: 1, actual: 210 }],
    })
    const cols = `(id, run_id, commodity, target, method, origin, horizon, target_month, point, quantiles, model_version, input_hash)`
    const values = `VALUES (@id, @run_id, @commodity, @target, @method, @origin, @horizon, @target_month, @point, '{}', 'evil@x', 'sha256:evil')`
    // Id 1 under a key nobody holds, under its own key, and under vintage 2's key.
    const rows: Record<string, unknown>[] = [
      { ...baseRow('live', runId), id: 1, method: 'theta', horizon: 5, target_month: '2027-03-01', point: 999 },
      { ...baseRow('live', runId), id: 1, point: 999 },
      { ...baseRow('live', runId), id: 1, horizon: 2, target_month: '2026-12-01', point: 999 },
    ]
    const statements = [
      ...['INSERT', 'INSERT OR IGNORE', 'INSERT OR REPLACE', 'REPLACE'].map((verb) => `${verb} INTO proc_forecast_live ${cols} ${values}`),
      `INSERT INTO proc_forecast_live ${cols} ${values} ON CONFLICT (id) DO UPDATE SET point = excluded.point`,
      `INSERT INTO proc_forecast_live ${cols} ${values} ON CONFLICT (id) DO NOTHING`,
    ]
    for (const recursive of ['OFF', 'ON']) {
      db.pragma(`recursive_triggers = ${recursive}`)
      for (const sql of statements) rows.forEach((row, i) => expect(() => db.prepare(sql).run(row), `${recursive}: ${sql} (row ${i})`).toThrow(/proc_forecast_live is append-only/))
    }
    expect(snapshot()).toEqual(before)
    expect(readLive().map((v) => [v.id, v.method, v.horizon, v.point, v.actual])).toEqual([
      [1, 'ets', 1, 200, 210],
      [2, 'ets', 2, 201, null],
    ])
    // An id is never zero or negative: the id rule relies on it (NEW.id is -1 while AUTOINCREMENT picks the id).
    for (const id of [0, -1]) expect(() => db.prepare(`INSERT INTO proc_forecast_live ${cols} ${values}`).run({ ...rows[0], id }), `id ${id}`).toThrow(/CHECK constraint failed: id > 0/)
    // An id nobody holds, or none, is an append like any other.
    expect(db.prepare(`INSERT INTO proc_forecast_live ${cols} ${values}`).run({ ...rows[0], id: 50 }).changes).toBe(1)
    expect(db.prepare(`INSERT INTO proc_forecast_live ${cols} ${values}`).run({ ...rows[0], id: null, horizon: 6, target_month: '2027-04-01' }).changes).toBe(1)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM proc_forecast_live`).get()).toEqual({ n: 4 })
  })

  it('needs the first-vintage trigger: without it, INSERT OR REPLACE silently rewrites a vintage', () => {
    const runId = rawRun()
    const row = baseRow('live', runId)
    db.prepare(RAW.live).run(row)
    db.exec('DROP TRIGGER proc_forecast_live_first_vintage')
    db.prepare(RAW.live.replace('INSERT INTO', 'INSERT OR REPLACE INTO')).run({ ...row, point: 999 })
    expect(db.prepare(`SELECT id, point FROM proc_forecast_live`).all()).toEqual([{ id: 2, point: 999 }])
  })

  it('needs the id rule: with the key rule alone, REPLACE by id rewrites a vintage under another key and its score re-attaches', () => {
    const runId = rawRun()
    db.prepare(RAW.live).run(baseRow('live', runId))
    db.prepare(`INSERT INTO proc_forecast_live_scores (live_id, actual, error, abs_err) VALUES (1, 210, 10, 10)`).run()
    db.exec(`DROP TRIGGER proc_forecast_live_first_vintage;
      CREATE TRIGGER key_rule_only BEFORE INSERT ON proc_forecast_live
        WHEN EXISTS (SELECT 1 FROM proc_forecast_live l
                     WHERE l.commodity = NEW.commodity AND l.target = NEW.target AND l.method = NEW.method AND l.origin = NEW.origin AND l.horizon = NEW.horizon)
        BEGIN SELECT RAISE(IGNORE); END;`)
    const changes = db
      .prepare(
        `INSERT OR REPLACE INTO proc_forecast_live (id, run_id, commodity, target, method, origin, horizon, target_month, point, quantiles, model_version, input_hash)
         VALUES (1, ?, 'corn', 'price_usd', 'theta', '2026-10-31', 2, '2026-12-01', 999, '{}', 'evil@x', 'sha256:evil')`,
      )
      .run(runId).changes
    expect(changes).toBe(1)
    expect(readLive().map((v) => [v.id, v.method, v.horizon, v.point, v.actual])).toEqual([[1, 'theta', 2, 999, 210]])
  })

  it("cascades a run's backtest rows on delete and refuses to delete a run that holds live vintages", () => {
    const backtest = newRun('backtest')
    insertPoints(backtest, [point(), point({ window: 'fixed' })])
    insertScores(backtest, [{ method: 'ets', window: 'expanding', horizon: 1, bucket: 'h1-3', metric: 'rmse', value: 5, ciLo: null, ciHi: null, n: 30, benchmark: null, regime: null }])
    insertTests(backtest, [{ methodA: 'ets', methodB: 'futures', horizon: 1, test: 'dm_hln', statistic: 1, pValue: 0.3, n: 30, loss: 'se' }])
    insertFva(backtest, [{ bucket: 'h1-3', step: 'naive', metric: 'mae', value: 10, deltaVsPrev: null, n: 30 }])
    const liveRun = newRun('live')
    vintages(liveRun, [live('ets', '2026-10-31', 1, 200)])
    const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
    db.prepare(`DELETE FROM proc_forecast_runs WHERE id = ?`).run(backtest)
    for (const t of ['proc_forecast_points', 'proc_forecast_scores', 'proc_forecast_tests', 'proc_forecast_fva']) expect(n(t), t).toBe(0)
    expect(() => db.prepare(`DELETE FROM proc_forecast_runs WHERE id = ?`).run(liveRun)).toThrow(/FOREIGN KEY/)
    expect(n('proc_forecast_live')).toBe(1)
    expect(getRun(liveRun)).not.toBeNull()
  })

  it('upgrade path: a database migrated through 085, with rows in it, takes 086 alone and loses nothing', () => {
    const old = new Database(':memory:')
    old.pragma('foreign_keys = ON')
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql') && f >= '086')
      .sort()
    expect(later[0]).toBe('086_procurement_forecast.sql')
    old.exec(`CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`)
    for (const f of later) old.prepare('INSERT INTO _migrations (name) VALUES (?)').run(f)
    const first = runMigrations(old)
    expect(first.at(-1)).toBe('085_procurement_data.sql')
    expect(first.filter((f) => f >= '086')).toEqual([])
    old.exec(`
      INSERT INTO settings (key, value) VALUES ('procurement.fx.budgetRate', '{"rate":58.5}');
      INSERT INTO job_runs (name, state) VALUES ('procurement.data.refresh', 'succeeded');
      INSERT INTO proc_entities (id, name, short, segment) VALUES ('bmeg', 'B-MEG', 'B-MEG', 'food');
      INSERT INTO macro_series (series_id, date, value, source) VALUES ('ENSO_ONI', '2026-09-01', 1.9, 'noaa');
      INSERT INTO proc_releases (source, report, series_key, effective_date, pub_timestamp, vintage, value)
        VALUES ('wasde', 'WASDE', 'WASDE:Corn:United States:Ending Stocks', '2026-09-01', '2026-11-10T17:00:00Z', '677', 2100);`)
    const tables = () => (old.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    const countOf = (t: string) => (old.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n
    const before = new Map(tables().map((t) => [t, countOf(t)]))
    const dumpBefore = old.prepare(`SELECT * FROM proc_releases`).all()

    old.prepare('DELETE FROM _migrations WHERE name = ?').run('086_procurement_forecast.sql')
    expect(runMigrations(old)).toEqual(['086_procurement_forecast.sql'])
    for (const [t, n] of before) expect(countOf(t), t).toBe(n)
    expect(old.prepare(`SELECT * FROM proc_releases`).all()).toEqual(dumpBefore)
    const added = tables().filter((t) => !before.has(t))
    expect(added).toHaveLength(9)
    for (const t of added) {
      expect(t.startsWith('proc_forecast_'), t).toBe(true)
      expect(countOf(t), t).toBe(0)
    }
    expect(old.pragma('foreign_key_check')).toEqual([])
    expect(old.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(runMigrations(old)).toEqual([])
    old.close()
  })
})

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

describe('runs', () => {
  it('opens a run running, completes it once, and never completes or extends a finished run', () => {
    const id = newRun('backtest', { startedAt: '2026-11-11T10:00:00.400Z', jobRunId: 41 })
    expect(getRun(id)).toEqual({
      id,
      kind: 'backtest',
      commodity: 'corn',
      target: 'price_usd',
      status: 'running',
      params: PARAMS,
      manifest: MANIFEST,
      env: ENV,
      startedAt: '2026-11-11T10:00:01Z',
      finishedAt: null,
      durationSec: null,
      dataThrough: null,
      summary: null,
      error: null,
      jobRunId: 41,
      tag: 'live',
      resultPath: null,
    })
    const echoed = { ...MANIFEST, origins: ['2018-05-31'], gaps: [], notes: ['echoed by the pipeline'] }
    const summary = { methods: PARAMS.methods, origins: 100, warnings: ['lgbm: 2 origins filled with no-change'], bestByBucket: { 'h1-3': 'futures' as const } }
    const finished = completeRun(id, { dataThrough: '2026-10-31', summary, resultPath: 'data/procurement/test/corn/backtest_price_usd.json', manifest: echoed, finishedAt: '2026-11-11T10:05:01Z' })
    expect(finished).toMatchObject({ status: 'succeeded', finishedAt: '2026-11-11T10:05:01Z', durationSec: 300, dataThrough: '2026-10-31', summary, manifest: echoed, params: PARAMS, error: null })
    expect(finished.resultPath).toBe('data/procurement/test/corn/backtest_price_usd.json')

    expect(repoError(() => completeRun(id, { dataThrough: null, summary: null })).message).toMatch(/is succeeded, not running/)
    expect(repoError(() => insertPoints(id, [point()])).message).toMatch(/rows are added only while a run is running/)
    expect(failRun(id, 'late failure')).toBe(false)
    expect(getRun(id)?.status).toBe('succeeded')

    expect(repoError(() => completeRun(9999, { dataThrough: null, summary: null })).message).toMatch(/run 9999 does not exist/)
    expect(getRun(9999)).toBeNull()
    const other = newRun()
    expect(repoError(() => completeRun(other, { dataThrough: '2026-02-30', summary: null })).message).toMatch(/dataThrough/)
    expect(repoError(() => completeRun(other, { dataThrough: null, summary: null, finishedAt: '2026-11-11T09:00:00Z' })).message).toMatch(/before startedAt/)
    expect(getRun(other)?.status).toBe('running')
  })

  it('validates what it is given to open a run', () => {
    expect(repoError(() => newRun('backtest', { commodity: 'barley' as never })).message).toMatch(/commodity/)
    expect(repoError(() => newRun('train' as never)).message).toMatch(/kind/)
    expect(repoError(() => newRun('backtest', { jobRunId: 0 })).message).toMatch(/jobRunId/)
    expect(repoError(() => newRun('backtest', { startedAt: '2026-11-11' })).message).toMatch(/instant/)
    expect(repoError(() => newRun('backtest', { tag: 'demo' as never })).message).toMatch(/tag/)
    expect(repoError(() => newRun('backtest', { params: null as never })).message).toMatch(/params/)
    expect(listRuns()).toEqual([])
  })

  it('fails a run with its reason and marks interrupted runs at boot', () => {
    const a = newRun()
    expect(failRun(a, 'x'.repeat(2500), '2026-11-11T10:01:00Z')).toBe(true)
    expect(getRun(a)).toMatchObject({ status: 'failed', finishedAt: '2026-11-11T10:01:00Z', durationSec: 60 })
    expect(getRun(a)?.error).toHaveLength(2000)
    expect(failRun(a, 'again')).toBe(false)
    expect(repoError(() => failRun(4242, 'nope')).message).toMatch(/does not exist/)

    const b = newRun('backtest', { startedAt: '2026-11-10T22:30:00Z' })
    const c = newRun('live', { startedAt: '2026-11-11T12:00:00Z' })
    expect(markInterruptedRuns({ startedBefore: '2026-11-11T00:00:00Z' })).toBe(1)
    expect(getRun(b)).toMatchObject({ status: 'failed', durationSec: null })
    expect(getRun(b)?.error).toMatch(/Interrupted/)
    expect(getRun(c)?.status).toBe('running')
    expect(markInterruptedRuns()).toBe(1)
    expect(getRun(c)?.status).toBe('failed')
    expect(markInterruptedRuns()).toBe(0)
  })

  it('latestRun returns the latest succeeded run by default and the latest attempt on request; listRuns filters', () => {
    const r1 = newRun('backtest')
    done(r1)
    const r2 = newRun('backtest')
    failRun(r2, 'boom')
    const r3 = newRun('backtest')
    const r4 = newRun('live')
    done(r4)
    const r5 = newRun('backtest', { commodity: 'milling_wheat' })
    done(r5)
    const r6 = newRun('backtest', { tag: 'DEMO' })
    done(r6)
    expect(latestRun('backtest', 'corn', 'price_usd')?.id).toBe(r6)
    expect(latestRun('backtest', 'corn', 'price_usd', { tag: 'live' })?.id).toBe(r1)
    expect(latestRun('backtest', 'corn', 'price_usd', { status: 'any', tag: 'live' })?.id).toBe(r3)
    expect(latestRun('backtest', 'corn', 'price_usd', { status: 'failed' })?.id).toBe(r2)
    expect(latestRun('live', 'corn', 'price_usd')?.id).toBe(r4)
    expect(latestRun('backtest', 'milling_wheat', 'price_usd')?.id).toBe(r5)
    expect(latestRun('backtest', 'soymeal', 'price_usd')).toBeNull()
    expect(latestRun('backtest', 'corn', 'price_php')).toBeNull()

    expect(listRuns({ commodity: 'corn', tag: 'live' }).map((r) => r.id)).toEqual([r4, r3, r2, r1])
    expect(listRuns({ kind: 'backtest', status: 'succeeded' }).map((r) => r.id)).toEqual([r6, r5, r1])
    expect(listRuns({ tag: 'DEMO' }).map((r) => r.id)).toEqual([r6])
    expect(listRuns({ limit: 2 }).map((r) => r.id)).toEqual([r6, r5])
    // A group-level run (Stage 9's kinds, no commodity) is not a line run: invisible here.
    const group = Number(db.prepare(RAW.runs).run({ ...baseRow('runs', 0), kind: 'cfar', commodity: null, target: null }).lastInsertRowid)
    expect(getRun(group)).toBeNull()
    expect(listRuns().map((r) => r.id)).not.toContain(group)
    expect(repoError(() => listRuns({ limit: 0 })).message).toMatch(/limit/)
  })
})

// ---------------------------------------------------------------------------
// Backtest rows
// ---------------------------------------------------------------------------

const ORIGINS = Array.from({ length: 30 }, (_, i) => monthEnd(i))

/** 1,440 points (ensemble and ets, both windows, 30 origins, h 1..12) in readPoints order. */
function manyPoints(): ForecastPoint[] {
  const out: ForecastPoint[] = []
  let k = 0
  for (const method of ['ensemble', 'ets'] as const)
    for (const window of ['expanding', 'fixed'] as const)
      for (const origin of ORIGINS)
        for (let h = 1; h <= 12; h++) {
          const p = 150 + (k++ % 400) * 0.25
          out.push({ method, origin, horizon: h, targetMonth: targetMonth(origin, h), point: p, quantiles: quantiles(p), window, clean: true })
        }
  return out
}

const score = (over: Partial<ForecastScore>): ForecastScore => {
  const horizon = over.horizon === undefined ? 1 : over.horizon
  return { method: 'ets', window: 'expanding', horizon, bucket: horizon == null ? 'all' : horizonBucketOf(horizon)!, metric: 'rmse', value: 10, ciLo: null, ciHi: null, n: 30, benchmark: null, regime: null, ...over }
}

describe('backtest rows', () => {
  it('stores and reads back points, scores, tests and FVA exactly; points go in chunks inside one transaction', () => {
    const id = newRun()
    const points = manyPoints()
    expect(points.length).toBeGreaterThan(2 * POINT_CHUNK_ROWS)
    expect(points.length % POINT_CHUNK_ROWS).not.toBe(0)
    points[7] = { ...points[7], point: null, quantiles: {} }
    expect(insertPoints(id, points)).toBe(1440)
    expect(readPoints(id)).toEqual(points)
    expect(readPoints(id, { method: 'ets', window: 'fixed', horizon: 3 })).toHaveLength(30)
    expect(readPoints(id, { method: ['ets', 'ensemble'], origin: ORIGINS[4] })).toHaveLength(48)
    expect(readPoints(id, { method: [] })).toEqual([])
    expect(readPoints(id + 1)).toEqual([])

    const scores = [
      score({ horizon: 1, metric: 'rrmse_futures', value: 0.97, ciLo: 0.9, ciHi: 1.05, benchmark: 'futures' }),
      score({ horizon: 12, metric: 'crps', value: 7.25 }),
      score({ horizon: null, bucket: 'h1-3', metric: 'dm_p_futures', value: 0.2, n: 98 }),
      score({ horizon: null, bucket: 'h1', metric: 'mase', value: null, n: 2 }),
      score({ horizon: null, bucket: 'all', metric: 'mae', value: 12.5, n: 40, regime: 'el_nino' }),
      score({ method: 'futures', window: 'fixed', horizon: 6, metric: 'gw_p_futures', value: 0.5 }),
    ]
    expect(insertScores(id, scores)).toBe(6)
    const stored = readScores(id)
    expect(stored).toHaveLength(6)
    expect(stored).toEqual(expect.arrayContaining(scores))
    expect(readScores(id, { horizon: null }).map((s) => s.bucket).sort()).toEqual(['all', 'h1', 'h1-3'])
    expect(readScores(id, { horizon: null, regime: null }).map((s) => s.metric).sort()).toEqual(['dm_p_futures', 'mase'])
    expect(readScores(id, { regime: 'el_nino' })).toEqual([scores[4]])
    expect(readScores(id, { metric: ['crps', 'gw_p_futures'] }).map((s) => s.metric)).toEqual(['crps', 'gw_p_futures'])
    expect(readScores(id, { method: 'futures', window: 'fixed', horizon: 6 })).toEqual([scores[5]])

    const tests: ForecastTest[] = [
      { methodA: 'ets', methodB: 'futures', horizon: 1, test: 'dm_hln', statistic: -1.25, pValue: 0.21, n: 100, loss: 'se' },
      { methodA: 'ets', methodB: 'naive', horizon: 1, test: 'pt', statistic: 2.5, pValue: 0.01, n: 100, loss: 'se' },
      { methodA: 'ets', methodB: 'futures', horizon: 12, test: 'gw', statistic: null, pValue: null, n: 3, loss: 'se' },
    ]
    expect(insertTests(id, tests)).toBe(3)
    expect(readTests(id)).toEqual([tests[0], tests[2], tests[1]])
    expect(readTests(id, { test: 'pt' })).toEqual([tests[1]])
    expect(readTests(id, { methodB: 'futures', horizon: 12 })).toEqual([tests[2]])

    const fva: FvaStep[] = (['h7-12', 'h1-3'] as const).flatMap((bucket) =>
      (['ensemble', 'ml', 'stat', 'futures', 'naive'] as const).map((step, i) => ({ bucket, step, metric: 'mae' as const, value: 20 - i, deltaVsPrev: step === 'naive' ? null : -1, n: 90 })),
    )
    expect(insertFva(id, fva)).toBe(10)
    expect(readFva(id).map((f) => `${f.bucket}:${f.step}`)).toEqual([
      'h1-3:naive',
      'h1-3:futures',
      'h1-3:stat',
      'h1-3:ml',
      'h1-3:ensemble',
      'h7-12:naive',
      'h7-12:futures',
      'h7-12:stat',
      'h7-12:ml',
      'h7-12:ensemble',
    ])
    expect(readFva(id, { bucket: 'h1-3' })).toEqual(expect.arrayContaining(fva.filter((f) => f.bucket === 'h1-3')))
    expect(insertPoints(id, [])).toBe(0)
  })

  it('validates every row before writing: a bad row anywhere stores nothing', () => {
    const id = newRun()
    const points = manyPoints()
    const last = points.length - 1
    const bad = (i: number, over: Partial<ForecastPoint>) => points.map((p, j) => (j === i ? { ...p, ...over } : p))
    expect(repoError(() => insertPoints(id, bad(last, { point: Number.NaN }))).message).toMatch(new RegExp(`points\\[${last}\\]\\.point: expected a finite number, got NaN`))
    expect(repoError(() => insertPoints(id, bad(3, { quantiles: { ...quantiles(1), '0.5': Number.POSITIVE_INFINITY } }))).message).toMatch(/points\[3\]\.quantiles\['0\.5'\]/)
    expect(repoError(() => insertPoints(id, bad(3, { quantiles: { '0.15': 1 } as never }))).message).toMatch(/'0\.15' is not a quantile/)
    expect(repoError(() => insertPoints(id, bad(5, { targetMonth: '2016-03-01' }))).message).toMatch(/points\[5\]\.targetMonth: the target month of origin 2016-01-31 at horizon 6 is 2016-07-01/)
    expect(repoError(() => insertPoints(id, bad(0, { origin: '2016-01-30' }))).message).toMatch(/last calendar day/)
    expect(repoError(() => insertPoints(id, bad(0, { method: 'prophet' as never }))).message).toMatch(/points\[0\]\.method/)
    expect(repoError(() => insertPoints(id, bad(0, { horizon: 13 }))).message).toMatch(/horizon 1\.\.12/)
    expect(repoError(() => insertPoints(id, bad(0, { clean: 1 as never }))).message).toMatch(/clean/)
    // A duplicate key passes the row checks and fails in SQLite, late in the call: still nothing stored.
    const dup = repoError(() => insertPoints(id, [...points, points[0]]))
    expect(dup.code).toBe('SQLITE_CONSTRAINT_UNIQUE')
    expect(readPoints(id)).toEqual([])

    expect(repoError(() => insertScores(id, [score({}), score({ value: Number.POSITIVE_INFINITY })])).message).toMatch(/scores\[1\]\.value/)
    expect(repoError(() => insertScores(id, [score({ ciLo: Number.NaN })])).message).toMatch(/ciLo/)
    expect(repoError(() => insertScores(id, [score({ metric: 'crps_skill' as never })])).message).toMatch(/scores\[0\]\.metric/)
    expect(repoError(() => insertScores(id, [score({ horizon: 4, bucket: 'h1-3' })])).message).toMatch(/bucket 'h4-6'/)
    expect(repoError(() => insertScores(id, [score({ n: -1 })])).message).toMatch(/\.n/)
    expect(repoError(() => insertScores(id, [score({ n: 1.5 })])).message).toMatch(/\.n/)
    expect(repoError(() => insertScores(id, [score({ benchmark: 'prophet' as never })])).message).toMatch(/benchmark/)
    expect(readScores(id)).toEqual([])
    expect(repoError(() => insertTests(id, [{ methodA: 'ets', methodB: 'naive', horizon: 1, test: 'pt', statistic: 1, pValue: Number.NaN, n: 3, loss: 'se' }])).message).toMatch(/pValue/)
    expect(repoError(() => insertTests(id, [{ methodA: 'ets', methodB: 'naive', horizon: 1, test: 'pt', statistic: 1, pValue: 0.5, n: 3, loss: null as never }])).message).toMatch(/loss/)
    expect(repoError(() => insertFva(id, [{ bucket: 'h1-3', step: 'override', metric: 'rmse' as never, value: 1, deltaVsPrev: null, n: 3 }])).message).toMatch(/metric/)
    expect(readTests(id)).toEqual([])
    expect(readFva(id)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Live vintages, actuals and scores
// ---------------------------------------------------------------------------

const H12 = Array.from({ length: 12 }, (_, i) => i + 1)

describe('live vintages', () => {
  it('keeps the first vintage of (commodity, target, method, origin, horizon) when an origin is re-run', () => {
    const first = newRun('live')
    expect(vintages(first, [...H12.map((h) => live('ets', '2026-10-31', h, 200 + h)), ...H12.map((h) => live('ensemble', '2026-10-31', h, 210 + h))])).toEqual({ inserted: 24, ignored: 0 })
    done(first)
    const rerun = newRun('live', { startedAt: '2026-11-12T10:00:00Z' })
    expect(vintages(rerun, H12.map((h) => live('ets', '2026-10-31', h, 999)))).toEqual({ inserted: 0, ignored: 12 })
    expect(vintages(rerun, [live('theta', '2026-10-31', 1, 205), live('theta', '2026-10-31', 1, 206)])).toEqual({ inserted: 1, ignored: 1 })
    const ets = readLive({ commodity: 'corn', target: 'price_usd', method: 'ets', origin: '2026-10-31' })
    expect(ets.map((v) => v.point)).toEqual(H12.map((h) => 200 + h))
    expect(new Set(ets.map((v) => v.runId))).toEqual(new Set([first]))
    expect(ets[0]).toMatchObject({ horizon: 1, targetMonth: '2026-11-01', quantiles: quantiles(201), modelVersion: 'ets@0.14.6#p7', inputHash: 'sha256:inputs-2026-10', createdAt: '2026-11-11T10:05:00Z', actual: null, scoredAt: null, error: null })
    expect(readLive({ method: 'theta' })).toMatchObject([{ runId: rerun, point: 205 }])
    expect(readLive({ runId: first })).toHaveLength(24)
    expect(readLive({ commodity: 'soymeal' })).toEqual([])
    expect(latestLiveOrigin('corn', 'price_usd')).toBe('2026-10-31')
    expect(latestLiveOrigin('corn', 'demand')).toBeNull()

    expect(repoError(() => vintages(newRun('backtest'), [live('ets', '2026-11-30', 1, 1)])).message).toMatch(/live vintages belong to a 'live' run/)
    expect(repoError(() => vintages(first, [live('ets', '2026-11-30', 1, 1)])).message).toMatch(/is succeeded/)
    expect(repoError(() => vintages(rerun, [live('ets', '2026-11-30', 1, 1), { ...live('ets', '2026-11-30', 2, 1), modelVersion: '' }])).message).toMatch(/rows\[1\]\.modelVersion/)
    expect(repoError(() => vintages(rerun, [{ ...live('ets', '2026-11-30', 2, 1), targetMonth: '2026-12-01' }])).message).toMatch(/is 2027-01-01, got 2026-12-01/)
    expect(latestLiveOrigin('corn', 'price_usd')).toBe('2026-10-31')
    expect(vintages(rerun, [live('ets', '2026-11-30', 1, 1)])).toEqual({ inserted: 1, ignored: 0 })
    expect(latestLiveOrigin('corn', 'price_usd')).toBe('2026-11-30')
  })

  it('appends only inside a transaction, never a vintage without a point, and skips nothing but a stored key', () => {
    const run = newRun('live')
    // Outside a transaction: refused before anything is written (a run that later fails must leave no vintage).
    expect(repoError(() => insertLive(run, [live('ets', '2026-10-31', 1, 200)])).message).toMatch(/inside the transaction that completes their run \(storeResult\(\) does\)/)
    expect(readLive()).toEqual([])
    // A vintage without a point could never be scored, and it could never be removed.
    expect(repoError(() => vintages(run, [live('ets', '2026-10-31', 1, 200), { ...live('lgbm', '2026-10-31', 1, 1), point: null as never }])).message).toMatch(/rows\[1\]\.point: expected a finite number, got null/)
    expect(repoError(() => vintages(run, [{ ...live('lgbm', '2026-10-31', 1, 1), point: Number.NaN }])).message).toMatch(/rows\[0\]\.point: expected a finite number, got NaN/)
    // An instant that rounds past the year 9999 is refused, not dropped by the created_at CHECK.
    expect(repoError(() => vintages(run, [{ ...live('ets', '2026-10-31', 1, 200), createdAt: '9999-12-31T23:59:59.5Z' }])).message).toMatch(/rows\[0\]\.createdAt: .* outside the years 0000–9999/)
    expect(readLive()).toEqual([])

    expect(vintages(run, [live('ets', '2026-10-31', 1, 200)])).toEqual({ inserted: 1, ignored: 0 })
    // Any constraint failure other than a stored key throws and stores nothing (OR IGNORE would have
    // skipped it and reported the row as ignored). Here another unique key refuses lgbm's h1 vintage.
    db.exec(`CREATE UNIQUE INDEX test_one_target_month ON proc_forecast_live (target_month) WHERE method IN ('ets', 'lgbm')`)
    const refused = repoError(() => vintages(run, [live('theta', '2026-10-31', 1, 205), live('lgbm', '2026-10-31', 1, 210)]))
    expect(refused.code).toBe('SQLITE_CONSTRAINT_UNIQUE')
    expect(readLive().map((v) => v.method)).toEqual(['ets'])
    db.exec('DROP INDEX test_one_target_month')
    expect(vintages(run, [live('ets', '2026-10-31', 1, 999), live('theta', '2026-10-31', 1, 205), live('lgbm', '2026-10-31', 1, 210)])).toEqual({ inserted: 2, ignored: 1 })
  })

  it('scores a vintage once its month has an actual, and again when the actual is revised', () => {
    const run = newRun('live')
    vintages(run, [live('ets', '2026-09-30', 1, 175), live('ets', '2026-09-30', 2, 178), live('ensemble', '2026-09-30', 1, 176)])
    done(run)
    expect(unscoredLive()).toEqual([])

    expect(upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 180.5, source: 'contract_bars:ZCZ26', asOf: '2026-11-03T22:30:00Z' })).toBe('inserted')
    expect(upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 180.5, source: 'contract_bars:ZCZ26', asOf: '2026-11-04T22:30:00Z' })).toBe('unchanged')
    expect(readActuals('corn', 'price_usd')).toEqual([{ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 180.5, source: 'contract_bars:ZCZ26', asOf: '2026-11-03T22:30:00Z' }])
    const due = unscoredLive({ commodity: 'corn' })
    expect(due.map((v) => [v.method, v.horizon, v.actual, v.scoredAt])).toEqual([
      ['ensemble', 1, 180.5, null],
      ['ets', 1, 180.5, null],
    ])
    expect(unscoredLive({ commodity: 'soymeal' })).toEqual([])

    const etsId = due[1].id
    const scoreOf = (actual: number): LiveScore => ({ liveId: etsId, actual, error: actual - 175, absErr: Math.abs(actual - 175), pctErr: (actual - 175) / actual, pinball: { '0.05': 1.2, '0.5': 2.75, '0.95': 0.3 }, crps: 1.9, in80: true, in90: true, pit: 0.62 })
    expect(insertLiveScore(scoreOf(180.5), '2026-11-04T23:00:00Z')).toBe('inserted')
    expect(unscoredLive().map((v) => v.method)).toEqual(['ensemble'])
    expect(readLive({ method: 'ets', horizon: 1 })[0]).toMatchObject({ actual: 180.5, scoredAt: '2026-11-04T23:00:00Z', error: 5.5 })

    // A revised actual makes the vintage due again; until it is re-scored the vintage shows the score's own actual.
    expect(upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 181, source: 'contract_bars:ZCZ26', asOf: '2026-11-05T22:30:00Z' })).toBe('updated')
    const again = unscoredLive().find((v) => v.id === etsId)
    expect(again).toMatchObject({ actual: 181, scoredAt: '2026-11-04T23:00:00Z', error: 5.5 })
    expect(readLive({ method: 'ets', horizon: 1 })[0]).toMatchObject({ actual: 180.5, error: 5.5 })
    expect(insertLiveScore(scoreOf(181), '2026-11-05T23:00:00Z')).toBe('updated')
    expect(unscoredLive().map((v) => v.method)).toEqual(['ensemble'])
    expect(readLiveScores({ commodity: 'corn', origin: '2026-09-30' })).toEqual([{ ...scoreOf(181), scoredAt: '2026-11-05T23:00:00Z' }])
    expect(readLive({ method: 'ets', horizon: 2 })[0]).toMatchObject({ actual: null, scoredAt: null })

    expect(repoError(() => insertLiveScore({ ...scoreOf(181), liveId: 777 })).code).toBe('SQLITE_CONSTRAINT_FOREIGNKEY')
    expect(repoError(() => insertLiveScore({ ...scoreOf(181), crps: Number.NaN })).message).toMatch(/crps/)
    expect(repoError(() => insertLiveScore({ ...scoreOf(181), absErr: -1 })).message).toMatch(/absErr/)
    expect(repoError(() => insertLiveScore({ ...scoreOf(181), pinball: { '0.99': 1 } as never })).message).toMatch(/'0\.99' is not a quantile/)
    expect(repoError(() => insertLiveScore({ ...scoreOf(181), in80: 1 as never })).message).toMatch(/in80/)
    expect(repoError(() => upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10', value: 1, source: 's' })).message).toMatch(/YYYY-MM-01/)
    expect(repoError(() => upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-11-01', value: Number.NaN, source: 's' })).message).toMatch(/value/)
    expect(repoError(() => upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-11-01', value: 1, source: '' })).message).toMatch(/source/)
    expect(readActuals('corn', 'price_usd', { from: '2026-11-01' })).toEqual([])
    expect(readActuals('corn', 'price_usd', { to: '2026-10-01' })).toHaveLength(1)
  })

  it('takes a scored actual one bit off the stored actual as the stored value, so the vintage is not due again', () => {
    const run = newRun('live')
    vintages(run, [live('ets', '2026-09-30', 1, 175)])
    upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 180.5, source: 'contract_bars:ZCZ26' })
    const [due] = unscoredLive()
    const drifted = 180.5 + 180.5 * Number.EPSILON
    expect(drifted).not.toBe(180.5)
    const scored = (actual: number): LiveScore => ({ liveId: due.id, actual, error: actual - 175, absErr: actual - 175, pctErr: null, pinball: {}, crps: null, in80: null, in90: null, pit: null })
    insertLiveScore(scored(drifted))
    expect(readLiveScores()[0].actual).toBe(180.5)
    expect(unscoredLive()).toEqual([])
    // A genuinely different actual is kept as given, and the vintage stays due until it is scored on the stored one.
    insertLiveScore(scored(180.6))
    expect(readLiveScores()[0].actual).toBe(180.6)
    expect(unscoredLive().map((v) => v.id)).toEqual([due.id])
  })
})

// ---------------------------------------------------------------------------
// storeResult: a pipeline RESULT stored under its run
// ---------------------------------------------------------------------------

const ECHO_MANIFEST = { ...MANIFEST, commodity: 'corn', target: 'price_usd', unit: 'USD/t', root: 'ZC', origins: ['2018-05-31'], gaps: [], notes: ['echoed by the pipeline'] }

/** A RESULT JSON as ml/procurement/run.py writes it (facts §4), for corn price_usd unless overridden. */
function resultJson(kind: 'backtest' | 'forecast' | 'score', over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind,
    commodity: 'corn',
    target: 'price_usd',
    params: { ...PARAMS, maxOrigins: 3 },
    env: { ...ENV, versions: { ...ENV.versions, python: '3.13.2' } },
    dataThrough: '2026-10-30',
    manifest: ECHO_MANIFEST,
    points: [],
    scores: [],
    tests: [],
    fva: [],
    runtimeSec: 12.5,
    warnings: [],
    ...over,
  }
}

const STORE: StoreResultInput = { resultPath: 'data/procurement/test/corn/result.json', summary: null, finishedAt: '2026-11-11T10:30:00Z' }
const LIVE_STORE: StoreResultInput = { ...STORE, live: { modelVersion: (m) => `${m}@lite#p7`, inputHash: 'sha256:inputs-2026-10', createdAt: '2026-11-11T10:05:00Z' } }

/** The live points of a forecast RESULT: each method at h = 1..12 from one origin. */
const livePoints = (origin: string, methods: readonly ForecastMethodId[], base = 200): ForecastPoint[] =>
  methods.flatMap((method, k) =>
    H12.map((h) => ({ method, origin, horizon: h, targetMonth: targetMonth(origin, h), point: base + 10 * k + h, quantiles: quantiles(base + 10 * k + h), window: 'live' as const, clean: true })),
  )

/** Rows a run holds, per table. */
const heldBy = (runId: number) =>
  Object.fromEntries(
    ['proc_forecast_points', 'proc_forecast_scores', 'proc_forecast_tests', 'proc_forecast_fva', 'proc_forecast_live'].map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE run_id = ?`).get(runId) as { n: number }).n]),
  )
const NOTHING_HELD = { proc_forecast_points: 0, proc_forecast_scores: 0, proc_forecast_tests: 0, proc_forecast_fva: 0, proc_forecast_live: 0 }

describe('storeResult', () => {
  it('pins the kind of run that stores each RESULT kind', () => {
    expect(RUN_KIND_BY_RESULT).toEqual({ backtest: 'backtest', forecast: 'live', score: 'score' })
  })

  it('stores a backtest RESULT and completes its run with the echoed params, manifest and env, in one call', () => {
    const id = newRun('backtest')
    const points = manyPoints().slice(0, 40)
    const scores = [
      ...evidence('ets', 1, 0.9, 0.05, 30),
      score({ horizon: null, bucket: 'h1-3', metric: 'rrmse_futures', value: 0.92, n: 90, benchmark: 'futures' }),
      score({ horizon: null, bucket: 'h1-3', metric: 'dm_p_futures', value: 0.04, n: 30, benchmark: 'futures' }),
    ]
    const tests: ForecastTest[] = [{ methodA: 'ets', methodB: 'futures', horizon: 1, test: 'dm_hln', statistic: -2.1, pValue: 0.05, n: 30, loss: 'se' }]
    const fva: FvaStep[] = [
      { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 14, deltaVsPrev: null, n: 90 },
      { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 12, deltaVsPrev: -2, n: 90 },
    ]
    const warnings = ['lgbm: 2 origins filled with the no-change forecast']
    const json = JSON.parse(JSON.stringify(resultJson('backtest', { points, scores, tests, fva, warnings }))) as unknown
    const out = storeResult(id, json, {
      ...STORE,
      // Called inside the transaction once the rows are stored, so it can read the stored gate.
      summary: (runId) => ({ methods: PARAMS.methods, origins: 30, warnings, bestByBucket: Object.fromEntries(gateByBucket(runId).map((g) => [g.bucket, g.promoted])) }),
    })
    expect(out).toMatchObject({ points: 40, scores: 4, tests: 1, fva: 2, live: { inserted: 0, ignored: 0 }, liveScores: { inserted: 0, updated: 0 } })
    expect(out.run).toMatchObject({ id, status: 'succeeded', dataThrough: '2026-10-30', resultPath: STORE.resultPath, finishedAt: '2026-11-11T10:30:00Z', durationSec: 1800, manifest: ECHO_MANIFEST, params: { ...PARAMS, maxOrigins: 3 } })
    expect(out.run.env.versions).toMatchObject({ python: '3.13.2' })
    expect(out.run.summary?.bestByBucket).toMatchObject({ 'h1-3': 'ets', 'h4-6': 'futures' })
    expect(getRun(id)).toEqual(out.run)
    expect(readPoints(id)).toEqual(points)
    expect(readTests(id)).toEqual(tests)
    expect(readFva(id)).toEqual(fva)
  })

  it('stores a forecast RESULT as live vintages with their provenance; a re-run of the origin keeps the first vintages', () => {
    const first = newRun('live')
    expect(storeResult(first, resultJson('forecast', { points: livePoints('2026-10-31', ['futures', 'ets']) }), LIVE_STORE)).toMatchObject({ points: 0, live: { inserted: 24, ignored: 0 }, run: { status: 'succeeded' } })
    const ets = readLive({ method: 'ets', origin: '2026-10-31' })
    expect(ets).toHaveLength(12)
    expect(ets[0]).toMatchObject({ runId: first, horizon: 1, point: 211, quantiles: quantiles(211), modelVersion: 'ets@lite#p7', inputHash: 'sha256:inputs-2026-10', createdAt: '2026-11-11T10:05:00Z' })
    const rerun = newRun('live', { startedAt: '2026-11-12T10:00:00Z' })
    const again = storeResult(rerun, resultJson('forecast', { points: livePoints('2026-10-31', ['futures', 'ets'], 900) }), { ...LIVE_STORE, finishedAt: '2026-11-12T10:01:00Z' })
    expect(again).toMatchObject({ live: { inserted: 0, ignored: 24 }, run: { status: 'succeeded' } })
    expect(readLive({ origin: '2026-10-31' }).every((v) => v.runId === first)).toBe(true)
    // No points (fewer than 96 months of history): the run completes without a vintage and needs no provenance.
    const sugar = newRun('live', { commodity: 'sugar' })
    const empty = resultJson('forecast', { commodity: 'sugar', manifest: { ...ECHO_MANIFEST, commodity: 'sugar' }, warnings: ['needs 96 months of history; 95 available'] })
    expect(storeResult(sugar, empty, STORE)).toMatchObject({ live: { inserted: 0, ignored: 0 }, run: { status: 'succeeded', commodity: 'sugar' } })
  })

  it('stores a score RESULT (its window-live scores and the live scores, 0 / 1 flags read as booleans); a later score run re-scores', () => {
    const liveRun = newRun('live')
    storeResult(liveRun, resultJson('forecast', { points: livePoints('2026-09-30', ['ets']) }), LIVE_STORE)
    upsertActual({ commodity: 'corn', target: 'price_usd', month: '2026-10-01', value: 180.5, source: 'contract_bars:ZCZ26' })
    const [due] = unscoredLive()
    expect(due).toMatchObject({ method: 'ets', horizon: 1, point: 201, actual: 180.5 })
    const raw = { liveId: due.id, actual: 180.5, error: -20.5, absErr: 20.5, pctErr: -20.5 / 180.5, pinball: { '0.5': 10.25 }, crps: 9.5, in80: 0, in90: 1, pit: 0.04 }
    const scoreRow = score({ window: 'live', horizon: 1, metric: 'mae', value: 20.5, n: 1 })
    const first = newRun('score')
    expect(storeResult(first, resultJson('score', { scores: [scoreRow], liveScores: [raw] }), STORE)).toMatchObject({ scores: 1, liveScores: { inserted: 1, updated: 0 }, run: { status: 'succeeded' } })
    expect(readLiveScores()).toEqual([{ ...raw, in80: false, in90: true, scoredAt: expect.any(String) }])
    expect(readScores(first)).toEqual([scoreRow])
    expect(unscoredLive()).toEqual([])
    const second = newRun('score', { startedAt: '2026-11-11T10:10:00Z' })
    expect(storeResult(second, resultJson('score', { liveScores: [{ ...raw, crps: 9.25 }] }), STORE).liveScores).toEqual({ inserted: 0, updated: 1 })
    expect(readLiveScores()[0].crps).toBe(9.25)
  })

  it('refuses a RESULT that does not fit its run or the contract: nothing stored, the run failed with the reason', () => {
    const someScore = { liveId: 1, actual: 1, error: 0, absErr: 0, pctErr: 0, pinball: {}, crps: null, in80: null, in90: null, pit: null }
    const cases: { kind: ForecastRun['kind']; over?: Partial<CreateRunInput>; json: unknown; input?: StoreResultInput; reason: RegExp }[] = [
      { kind: 'backtest', json: resultJson('backtest', { points: [point({ targetMonth: '2026-12-01' })] }), reason: /the RESULT does not match the contract — points\.0\.targetMonth: targetMonth is the origin's month \+ horizon \(2026-11-01\), got 2026-12-01/ },
      { kind: 'backtest', json: 'not a RESULT', reason: /the RESULT does not match the contract — \(root\): / },
      { kind: 'backtest', json: resultJson('forecast', { points: livePoints('2026-10-31', ['ets']) }), input: LIVE_STORE, reason: /a forecast RESULT is stored by a 'live' run; run \d+ is a 'backtest' run/ },
      { kind: 'live', json: resultJson('backtest'), reason: /a backtest RESULT is stored by a 'backtest' run; run \d+ is a 'live' run/ },
      { kind: 'score', json: resultJson('forecast'), reason: /a forecast RESULT is stored by a 'live' run; run \d+ is a 'score' run/ },
      { kind: 'backtest', over: { commodity: 'soymeal' }, json: resultJson('backtest'), reason: /the RESULT is for corn price_usd; run \d+ is for soymeal price_usd/ },
      { kind: 'backtest', over: { target: 'price_php' }, json: resultJson('backtest'), reason: /the RESULT is for corn price_usd; run \d+ is for corn price_php/ },
      { kind: 'live', json: resultJson('forecast', { points: livePoints('2026-10-31', ['ets']) }), reason: /a forecast RESULT needs input\.live/ },
      { kind: 'live', json: resultJson('forecast', { points: [{ ...livePoints('2026-10-31', ['ets'])[0], point: null }] }), input: LIVE_STORE, reason: /points\[0\]\.point is null; a live vintage carries a point/ },
      { kind: 'live', json: resultJson('forecast', { points: livePoints('2026-10-31', ['ets']) }), input: { ...LIVE_STORE, live: { ...LIVE_STORE.live!, modelVersion: () => '' } }, reason: /rows\[0\]\.modelVersion/ },
      { kind: 'backtest', json: resultJson('backtest', { liveScores: [someScore] }), reason: /a backtest RESULT carries no liveScores/ },
      // Late: the points are written, then the completion refuses an empty resultPath; the rollback takes the points too.
      { kind: 'backtest', json: resultJson('backtest', { points: [point()] }), input: { ...STORE, resultPath: '' }, reason: /resultPath: expected a non-empty string/ },
    ]
    for (const c of cases) {
      const id = newRun(c.kind, c.over)
      const err = repoError(() => storeResult(id, c.json, c.input ?? STORE))
      expect(err.message, String(c.reason)).toMatch(c.reason)
      expect(getRun(id), String(c.reason)).toMatchObject({ status: 'failed', error: err.message })
      expect(heldBy(id), String(c.reason)).toEqual(NOTHING_HELD)
    }
    expect(readLive()).toEqual([])
    // An empty liveScores list on a backtest RESULT is not a score.
    expect(storeResult(newRun('backtest'), resultJson('backtest', { liveScores: [] }), STORE).run.status).toBe('succeeded')

    // A live score is keyed by its vintage id alone: a corn score RESULT may not score a soymeal vintage, nor a vintage that does not exist.
    const soy = newRun('live', { commodity: 'soymeal' })
    storeResult(soy, resultJson('forecast', { commodity: 'soymeal', manifest: { ...ECHO_MANIFEST, commodity: 'soymeal' }, points: livePoints('2026-09-30', ['ets']) }), LIVE_STORE)
    const [soyVintage] = readLive({ commodity: 'soymeal', horizon: 1 })
    const strays: [number, RegExp][] = [
      [soyVintage.id, /liveScores\[0\] scores vintage \d+ of soymeal price_usd; run \d+ is for corn price_usd/],
      [9999, /liveScores\[0\]: no live vintage 9999/],
    ]
    for (const [liveId, reason] of strays) {
      const scoreRun = newRun('score')
      expect(repoError(() => storeResult(scoreRun, resultJson('score', { liveScores: [{ ...someScore, liveId }] }), STORE)).message).toMatch(reason)
      expect(getRun(scoreRun)?.status).toBe('failed')
    }
    expect(readLiveScores()).toEqual([])
  })

  it('refuses to run inside a transaction without touching the run, and leaves an unknown or finished run as it is', () => {
    const id = newRun('backtest')
    expect(repoError(() => db.transaction(() => storeResult(id, resultJson('backtest'), STORE))()).message).toMatch(/call it outside any transaction/)
    expect(getRun(id)?.status).toBe('running')
    expect(repoError(() => storeResult(4242, resultJson('backtest'), STORE)).message).toMatch(/run 4242 does not exist/)
    expect(listRuns().map((r) => r.id)).toEqual([id])
    done(id)
    expect(repoError(() => storeResult(id, resultJson('backtest'), STORE)).message).toMatch(/is succeeded; rows are added only while a run is running/)
    expect(getRun(id)).toMatchObject({ status: 'succeeded', error: null })
  })

  it('leaves no vintage when a live run fails before it completes, so a re-run of the origin stores its own', () => {
    const json = resultJson('forecast', { points: livePoints('2026-10-31', ['futures', 'ets']), scores: [score({ window: 'live', horizon: 1, metric: 'mae', value: 1, n: 1 })] })
    // A late SQL failure, after the vintages were written in the same transaction.
    db.exec(`CREATE TRIGGER test_late_failure BEFORE INSERT ON proc_forecast_scores BEGIN SELECT RAISE(ABORT, 'late failure'); END`)
    const failed = newRun('live')
    const err = repoError(() => storeResult(failed, json, LIVE_STORE))
    expect(err.code).toBe('SQLITE_CONSTRAINT_TRIGGER')
    expect(err.message).toBe('late failure')
    expect(getRun(failed)).toMatchObject({ status: 'failed', error: 'late failure' })
    expect(readLive()).toEqual([])
    expect(latestLiveOrigin('corn', 'price_usd')).toBeNull()
    db.exec('DROP TRIGGER test_late_failure')
    // A late refusal in JS (the completion's finishedAt precedes the start): the same.
    const early = newRun('live', { startedAt: '2026-11-12T00:00:00Z' })
    expect(repoError(() => storeResult(early, json, LIVE_STORE)).message).toMatch(/before startedAt/)
    expect(getRun(early)?.status).toBe('failed')
    expect(readLive()).toEqual([])
    // The re-run of the origin stores its own vintages, and the fan reads them by origin.
    const rerun = newRun('live', { startedAt: '2026-11-11T10:20:00Z' })
    expect(storeResult(rerun, json, LIVE_STORE)).toMatchObject({ live: { inserted: 24, ignored: 0 }, run: { status: 'succeeded' } })
    expect(latestRun('live', 'corn', 'price_usd')?.id).toBe(rerun)
    expect(new Set(readLive({ commodity: 'corn', target: 'price_usd', origin: latestLiveOrigin('corn', 'price_usd')! }).map((v) => v.runId))).toEqual(new Set([rerun]))
  })
})

// ---------------------------------------------------------------------------
// The promotion gate
// ---------------------------------------------------------------------------

/** The two stored rows the gate reads for one method at one horizon (dmN: the DM row's n when it differs; dmP undefined: no DM row). */
function evidence(method: ForecastMethodId, horizon: number, rrmse: number | null, dmP: number | null | undefined, n: number, opts: { window?: ForecastWindow; dmN?: number } = {}): ForecastScore[] {
  const rows = [score({ method, horizon, window: opts.window ?? 'expanding', metric: 'rrmse_futures', value: rrmse, n, benchmark: 'futures' })]
  if (dmP !== undefined) rows.push(score({ method, horizon, window: opts.window ?? 'expanding', metric: 'dm_p_futures', value: dmP, n: opts.dmN ?? n, benchmark: 'futures' }))
  return rows
}

describe('promotion gate', () => {
  it('passes a method only with rRMSE < 1, DM p < 0.10 and ≥ 24 scored origins; promotes the best passed method, else futures', () => {
    const id = newRun()
    insertScores(id, [
      ...evidence('ets', 1, 0.99, 0.09, 24), // passes on every edge
      ...evidence('ets', 2, 0.99, 0.09, 23), // one origin short
      ...evidence('ets', 3, 1.0, 0.01, 30), // no better than futures
      ...evidence('ets', 4, 0.9, 0.1, 30), // not significant at 10 %
      ...evidence('naive', 5, 0.5, 0.01, 50), // a benchmark that would pass is never a candidate
      ...evidence('futures', 5, 1, null, 50),
      ...evidence('ets', 6, 1.2, 0.5, 50), // fails on the expanding window ...
      ...evidence('ets', 6, 0.5, 0.01, 50, { window: 'fixed' }), // ... and passes on the fixed one, which the gate does not read
      ...evidence('theta', 7, 0.95, 0.3, 40), // lowest rRMSE, fails DM ...
      ...evidence('lgbm', 7, 0.97, 0.05, 40), // ... while the runner-up passes
      ...evidence('arimax', 8, 0.93, 0.02, 40),
      ...evidence('ensemble', 8, 0.91, 0.04, 40),
      ...evidence('ets', 9, 0.8, undefined, 40), // no DM row
      ...evidence('ets', 10, null, 0.01, 40), // rRMSE not computed: not a candidate
      ...evidence('ets', 11, 0.8, 0.01, 30, { dmN: 23 }), // the DM row rests on 23 origins
      ...evidence('theta', 12, 0.9, 0.05, 30),
      ...evidence('ets', 12, 0.9, 0.05, 30), // a tie goes to the registry order
      score({ method: 'ets', horizon: null, bucket: 'all', metric: 'rrmse_futures', value: 0.5, n: 99, regime: 'el_nino', benchmark: 'futures' }),
    ])
    expect(validationByHorizon(id)).toEqual({ 1: 'passed', 2: 'untested', 3: 'failed', 4: 'failed', 5: 'untested', 6: 'failed', 7: 'failed', 8: 'passed', 9: 'untested', 10: 'untested', 11: 'untested', 12: 'passed' })
    expect(promotedByHorizon(id)).toEqual({ 1: 'ets', 2: 'futures', 3: 'futures', 4: 'futures', 5: 'futures', 6: 'futures', 7: 'lgbm', 8: 'ensemble', 9: 'futures', 10: 'futures', 11: 'futures', 12: 'ets' })

    const gates = gateByHorizon(id)
    expect(gates.map((g) => g.horizon)).toEqual(H12)
    // The documented disagreement: validation follows the lowest rRMSE (theta, failed), the fan the best PASSED method (lgbm).
    expect(gates[6]).toMatchObject({ status: 'failed', best: { method: 'theta', rrmse: 0.95, dmP: 0.3, n: 40, status: 'failed' }, promoted: 'lgbm' })
    expect(gates[6].candidates.map((c) => c.method)).toEqual(['theta', 'lgbm'])
    expect(gates[4]).toEqual({ horizon: 5, status: 'untested', best: null, promoted: 'futures', candidates: [] })
    expect(gates[8].best).toEqual({ method: 'ets', rrmse: 0.8, dmP: null, n: 40, status: 'untested' })
    expect(gates[10].best).toMatchObject({ n: 23, status: 'untested' })
    expect(gates[11].candidates.map((c) => c.method)).toEqual(['ets', 'theta'])
    expect(validationByHorizon(id, 'fixed')[6]).toBe('passed')
    expect(promotedByHorizon(id, 'fixed')[6]).toBe('ets')

    expect(Object.values(validationByHorizon(id + 99))).toEqual(H12.map(() => 'untested'))
    expect(Object.values(promotedByHorizon(id + 99))).toEqual(H12.map(() => 'futures'))
  })

  it('gates each bucket from its bucket rows, never from horizon, regime or fixed-window rows (validationByBucket)', () => {
    const id = newRun()
    /** The rRMSE and DM rows of one method on a bucket row (horizon null); dmN when the DM row counts other origins. */
    const bucketEvidence = (method: ForecastMethodId, bucket: (typeof HORIZON_BUCKET_IDS)[number], rrmse: number, dmP: number, n: number, dmN = n, over: Partial<ForecastScore> = {}): ForecastScore[] => [
      score({ method, horizon: null, bucket, metric: 'rrmse_futures', value: rrmse, n, benchmark: 'futures', ...over }),
      score({ method, horizon: null, bucket, metric: 'dm_p_futures', value: dmP, n: dmN, benchmark: 'futures', ...over }),
    ]
    insertScores(id, [
      ...bucketEvidence('ets', 'h1', 1.04, 0.4, 100),
      // Pooled over (origin, horizon) pairs the rRMSE row counts 294; the DM row counts the 98 origins scored at every horizon.
      ...bucketEvidence('ets', 'h1-3', 0.95, 0.05, 294, 98),
      ...bucketEvidence('ets', 'h4-6', 0.95, 0.05, 60, 20),
      ...bucketEvidence('naive', 'h7-12', 0.5, 0.01, 90),
      ...bucketEvidence('ets', 'all', 0.5, 0.01, 99, 99, { regime: 'el_nino' }),
      ...bucketEvidence('ets', 'all', 0.5, 0.01, 99, 99, { window: 'fixed' }),
      ...evidence('ets', 1, 0.5, 0.01, 99),
    ])
    expect(validationByBucket(id)).toEqual({ h1: 'failed', 'h1-3': 'passed', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' })
    expect(gateByBucket(id).find((g) => g.bucket === 'h1-3')?.best).toEqual({ method: 'ets', rrmse: 0.95, dmP: 0.05, n: 98, status: 'passed' })
    expect(gateByBucket(id).find((g) => g.bucket === 'h7-12')).toMatchObject({ status: 'untested', best: null, promoted: 'futures' })
    expect(validationByBucket(id, 'fixed').all).toBe('passed')
  })
})
