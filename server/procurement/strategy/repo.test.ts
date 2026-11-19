import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { runMigrations } from '../../db/migrate.js'
import { PERSONAS, PROC_COMMODITY_IDS } from '../../../shared/procurement.js'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, STRATEGY_LABEL, type Recommendation, type StrategyBacktestResult } from '../../../shared/procurement/strategy.js'
import { ProcInvariantError, ProcNotFoundError, currentPolicy, deleteDemoRows, demoCounts, withTransaction } from '../repo.js'
import {
  CLIP_RULES,
  EVIDENCE_KINDS,
  EVIDENCE_STANCES,
  LP_STATUSES,
  RECOMMENDATION_ACTIONS,
  RECOMMENDATION_CONFIDENCES,
  STRATEGY_IDS,
  STRATEGY_INSTRUMENTS,
  STRATEGY_RUN_KINDS,
  STRATEGY_RUN_STATUSES,
  StrategyNotFoundError,
  StrategyRepoError,
  VALIDATION_STATUSES,
  WINDOW_CHECK_STATUSES,
  completeStrategyRun,
  createStrategyRun,
  failStrategyRun,
  findFreshWindowCheck,
  findLatestWindowCheck,
  getLpRun,
  getRecommendation,
  getStrategyRun,
  getWindowCheck,
  insertLpRun,
  insertRecommendations,
  insertStrategyBacktests,
  insertWindowCheck,
  latestLpRun,
  latestRecommendations,
  latestStrategyBacktests,
  latestStrategyRun,
  linkRecommendation,
  listStrategyRuns,
  readRecommendations,
  readStrategyBacktests,
  recommendationForApproval,
  runningStrategyRuns,
  toRecommendation,
  type CreateStrategyRunInput,
  type RecommendationInput,
  type StrategyRunKind,
  type WindowCheckInput,
} from './repo.js'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations', import.meta.url))
const AS_OF = '2026-11-12'
const TAGS = ['live', 'DEMO'] as const

let db: Database.Database
beforeEach(() => {
  db = useTestDb()
  currentPolicy() // seeds policy version 1 and the reference rows
})

const caught = (fn: () => unknown): Error => {
  try {
    fn()
  } catch (err) {
    return err as Error
  }
  throw new Error('expected a throw')
}

const newRun = (kind: StrategyRunKind = 'recommend', over: Partial<CreateStrategyRunInput> = {}): number =>
  createStrategyRun({ kind, commodity: kind === 'lp' ? null : 'corn', asOf: AS_OF, params: { lines: ['corn'], seed: 20261108 }, manifest: { mark: '2026-11-11' }, policyVersion: 1, startedAt: '2026-11-12T22:30:00Z', ...over })
const done = (runId: number) => completeStrategyRun(runId, { summary: { recommendations: 2 }, finishedAt: '2026-11-12T22:31:00Z' })

/** A layer for Mar-2027 (as-of Nov-2026: lead 4; origin 2026-10-31: h5). */
const LAYER: RecommendationInput = {
  commodity: 'corn',
  asOf: AS_OF,
  deliveryMonth: '2027-03',
  action: 'layer',
  tonnes: 12_000,
  tonnesRange: [8_000, 16_000],
  instrument: 'cfr_basis_fix_futures',
  tranches: { count: 1, cadenceDays: 7, completeBy: '2026-11-19' },
  confidence: 'medium',
  expectedSavingVsRatablePhpPerT: { mean: 420, ciLo: -110, ciHi: 950, n: 150 },
  worstCasePhpPerT: -2_600,
  validation: 'failed',
  evidence: [
    { kind: 'value', label: 'ZC 4-year inflation-adjusted percentile', value: '27th (buy below the 30th)', asOf: '2026-11-11', stance: 'supports', modeled: true, source: 'contract_bars ZCZ26, CPIAUCSL' },
    { kind: 'forecast', label: 'Forecast h5', value: 'Futures-implied (model not promoted)', asOf: null, stance: 'absent', modeled: true, source: 'proc_forecast_runs #1' },
  ],
  counterArgument: 'The curve carries $5/t to March: a buyer who waited paid less in 6 of the last 16 years.',
  agreementScore: 0.6,
  clips: [{ rule: 'authority', before: 12_000, after: 12_000, reason: 'Head of Procurement approves (PHP 238 M)' }],
  coverage: { current: 71.76, target: 85, min: 70, max: 90.91, p10Cap: 90.91 },
  policyVersion: 1,
  text: 'Layer in 12,000 t of Mar-2027 corn as a CFR basis contract, fixing the ZCH27 leg.',
  modeled: true,
  provenance: { source: 'proc_strategy_runs (2026-11-12)', asOf: AS_OF, modeled: true, note: 'value, carry and COT; seasonal and forecast gated' },
  horizon: 5,
  score: 1.5,
  lead: 4,
  requiredTier: 'head_procurement',
}

/** A wait for Sep-2027 with every nullable field null and a binding clip. */
const WAIT: RecommendationInput = {
  ...LAYER,
  deliveryMonth: '2027-09',
  action: 'wait',
  tonnes: 0,
  tonnesRange: [0, 15_000],
  instrument: 'none',
  tranches: { count: 0, cadenceDays: 0, completeBy: AS_OF },
  confidence: 'low',
  expectedSavingVsRatablePhpPerT: null,
  worstCasePhpPerT: null,
  validation: 'untested',
  evidence: [],
  clips: [{ rule: 'release_blackout', before: 15_000, after: 0, reason: 'WASDE-678 due 10-Dec 17:00Z: no new positions until the release' }],
  provenance: { source: 'proc_strategy_runs (2026-11-12)', asOf: null },
  horizon: null,
  score: -0.5,
  lead: 10,
  requiredTier: 'head_procurement',
}

/** The frozen Recommendation an input becomes once stored under an id and a run. */
function frozen(input: RecommendationInput, id: number, runId: number): Recommendation {
  const { horizon, score, lead, requiredTier, ...rest } = input
  void horizon
  void score
  void lead
  void requiredTier
  // A card without a compared structure reads its hedge block back as null (089).
  return { id, runId, hedge: null, ...rest }
}

let subjectSeq = 0
/** A submitted approval (a contract by default: the seam drafts a contract or a hedge). */
const approvalOf = (tag: 'live' | 'DEMO' = 'live', commodity = 'corn', subjectType: 'contract' | 'hedge' | 'policy_exception' = 'contract'): number =>
  Number(
    db
      .prepare(`INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version, tag) VALUES (?, ?, ?, ?, 237854958, 'submitted', 'head_procurement', 'desk', 1, ?)`)
      .run(subjectType, `CT-20261113-${String(++subjectSeq).padStart(3, '0')}`, commodity, subjectType === 'hedge' ? 'derivative' : 'physical', tag).lastInsertRowid,
  )
let decisionSeq = 0
/** A recommendation decision; the seam records it with the approval it submitted (`approvalId`), else it names none. */
const decisionOf = (tag: 'live' | 'DEMO' = 'live', commodity = 'corn', approvalId: number | null = null): string => {
  const id = `DEC-2026-11-13-${commodity}-${++decisionSeq}`
  db.prepare(`INSERT INTO proc_decisions (id, as_of, commodity, kind, target_month, action, tonnes, rationale, policy_version, approval_id, tag) VALUES (?, '2026-11-13', ?, 'recommendation', '2027-03', 'buy_physical', 12000, 'seam', 1, ?, ?)`).run(id, commodity, approvalId, tag)
  return id
}

const INSERT_ONLY = 'proc_recommendations is insert-only'
const TAKEN = 'proc_recommendations: that approval or decision already backs another recommendation'

// ---------------------------------------------------------------------------
// Migration 087
// ---------------------------------------------------------------------------

const RAW = {
  runs: `INSERT INTO proc_strategy_runs (kind, commodity, as_of, status, params, manifest, started_at, finished_at, duration_ms, error, policy_version, tag)
         VALUES (@kind, @commodity, @as_of, @status, '{}', '{}', @started_at, @finished_at, @duration_ms, @error, 1, @tag)`,
  recommendations: `INSERT INTO proc_recommendations (run_id, commodity, as_of, delivery_month, horizon, lead, action, tonnes, tonnes_range, instrument, tranches, confidence,
         validation, evidence, counter_argument, agreement_score, clips, coverage, policy_version, text, modeled, provenance, score, required_tier, tag)
         VALUES (@run_id, @commodity, @as_of, @delivery_month, @horizon, @lead, @action, @tonnes, '[0,1]', @instrument, '{}', @confidence,
         @validation, '[]', @counter_argument, @agreement_score, '[]', '{}', 1, @text, @modeled, '{}', 0, @required_tier, @tag)`,
  backtests: `INSERT INTO proc_strategy_backtests (run_id, commodity, strategy, period_from, period_to, metrics, path, modeled_components, tag)
         VALUES (@run_id, @commodity, @strategy, @period_from, @period_to, '{}', '[]', '[]', @tag)`,
  lp: `INSERT INTO proc_lp_runs (run_id, species, as_of, inputs, solution, status, tag) VALUES (@run_id, @species, @as_of, '{}', @solution, @status, @tag)`,
  checks: `INSERT INTO proc_window_checks (cache_key, commodity, window_id, model, prompt_version, status, response, error, cost_usd, tag)
         VALUES ('k', @commodity, '2027-03:layer', 'm', @prompt_version, @status, @response, @error, @cost_usd, @tag)`,
} as const
type RawTable = keyof typeof RAW

function baseRow(table: RawTable, runId: number): Record<string, unknown> {
  switch (table) {
    case 'runs':
      return { kind: 'recommend', commodity: 'corn', as_of: AS_OF, status: 'running', started_at: '2026-11-12T22:30:00Z', finished_at: null, duration_ms: null, error: null, tag: 'live' }
    case 'recommendations':
      return { run_id: runId, commodity: 'corn', as_of: AS_OF, delivery_month: '2027-03', horizon: 5, lead: 4, action: 'layer', tonnes: 12_000, instrument: 'physical_fixed', confidence: 'medium', validation: 'untested', counter_argument: 'c', agreement_score: 0.5, text: 't', modeled: 1, required_tier: 'cfo', tag: 'live' }
    case 'backtests':
      return { run_id: runId, commodity: 'corn', strategy: 'ratable', period_from: '2014-05', period_to: '2026-10', tag: 'live' }
    case 'lp':
      return { run_id: null, species: 'poultry', as_of: AS_OF, solution: null, status: 'infeasible', tag: 'live' }
    case 'checks':
      return { commodity: 'corn', prompt_version: 1, status: 'succeeded', response: '{}', error: null, cost_usd: 0.03, tag: 'live' }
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

const rawRun = (over: Record<string, unknown> = {}): number => Number(db.prepare(RAW.runs).run({ ...baseRow('runs', 0), ...over }).lastInsertRowid)

describe('migration 087', () => {
  it('creates the five tables, their keys, the insert-only triggers and the foreign keys, and keeps foreign keys clean', () => {
    const names = (type: string, like: string) => (db.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND name LIKE ? ORDER BY name`).all(type, like) as { name: string }[]).map((r) => r.name)
    expect(names('table', 'proc_%').filter((t) => ['proc_strategy_runs', 'proc_recommendations', 'proc_strategy_backtests', 'proc_lp_runs', 'proc_window_checks'].includes(t))).toHaveLength(5)
    expect(names('trigger', 'proc_recommendations%')).toEqual(['proc_recommendations_insert_only', 'proc_recommendations_link_once', 'proc_recommendations_no_replace'])
    const unique = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE 'CREATE UNIQUE%' AND tbl_name IN ('proc_recommendations', 'proc_strategy_backtests') ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    expect(unique).toEqual(['idx_proc_reco_approval', 'idx_proc_reco_decision', 'idx_proc_reco_key', 'idx_proc_sbt_key'])
    expect(names('index', 'idx_proc_%').filter((n) => ['idx_proc_sr_latest', 'idx_proc_reco', 'idx_proc_lp_species', 'idx_proc_wc_fresh'].includes(n))).toHaveLength(4)

    const fks = (table: string) =>
      (db.prepare(`SELECT "from", "table", on_delete AS onDelete FROM pragma_foreign_key_list(?)`).all(table) as { from: string; table: string; onDelete: string }[]).map((f) => `${f.from}→${f.table}:${f.onDelete}`).sort()
    expect(fks('proc_strategy_runs')).toEqual(['commodity→proc_commodities:NO ACTION', 'policy_version→proc_policy_versions:NO ACTION'])
    expect(fks('proc_recommendations')).toEqual([
      'approval_id→proc_approvals:NO ACTION',
      'commodity→proc_commodities:NO ACTION',
      'decision_id→proc_decisions:NO ACTION',
      'policy_version→proc_policy_versions:NO ACTION',
      'run_id→proc_strategy_runs:CASCADE',
    ])
    expect(fks('proc_strategy_backtests')).toEqual(['commodity→proc_commodities:NO ACTION', 'run_id→proc_strategy_runs:CASCADE'])
    expect(fks('proc_lp_runs')).toEqual(['run_id→proc_strategy_runs:CASCADE'])
    expect(fks('proc_window_checks')).toEqual(['commodity→proc_commodities:NO ACTION', 'recommendation_id→proc_recommendations:SET NULL'])
    for (const t of ['proc_strategy_runs', 'proc_recommendations', 'proc_strategy_backtests', 'proc_lp_runs', 'proc_window_checks']) {
      expect((db.prepare(`SELECT dflt_value AS d FROM pragma_table_info(?) WHERE name = 'tag'`).get(t) as { d: string }).d, t).toBe("'live'")
    }
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('exports vocabularies that match the frozen label records and the unions', () => {
    expect([...RECOMMENDATION_ACTIONS]).toEqual(Object.keys(RECOMMENDATION_ACTION_LABEL))
    expect([...STRATEGY_INSTRUMENTS]).toEqual(Object.keys(STRATEGY_INSTRUMENT_LABEL))
    expect([...STRATEGY_IDS]).toEqual(Object.keys(STRATEGY_LABEL))
    expect(STRATEGY_RUN_KINDS).toEqual(['recommend', 'backtest', 'lp'])
    expect(EVIDENCE_KINDS).toHaveLength(11)
    expect(EVIDENCE_STANCES).toEqual(['supports', 'contradicts', 'neutral', 'absent'])
    expect(CLIP_RULES).toHaveLength(9)
  })

  it('pins every vocabulary CHECK to its TS list: each member is stored, a non-member is refused', () => {
    const runId = rawRun()
    const cases: { table: RawTable; column: string; members: readonly string[]; outsider: string; with?: (m: string) => Record<string, unknown> }[] = [
      { table: 'runs', column: 'kind', members: STRATEGY_RUN_KINDS, outsider: 'cfar' },
      { table: 'runs', column: 'status', members: STRATEGY_RUN_STATUSES, outsider: 'queued', with: (m) => ({ finished_at: m === 'running' ? null : '2026-11-12T22:31:00Z', error: m === 'failed' ? 'boom' : null }) },
      { table: 'runs', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'recommendations', column: 'action', members: RECOMMENDATION_ACTIONS, outsider: 'sell' },
      { table: 'recommendations', column: 'instrument', members: STRATEGY_INSTRUMENTS, outsider: 'swap' },
      { table: 'recommendations', column: 'confidence', members: RECOMMENDATION_CONFIDENCES, outsider: 'certain' },
      { table: 'recommendations', column: 'validation', members: VALIDATION_STATUSES, outsider: 'promoted' },
      { table: 'recommendations', column: 'required_tier', members: PERSONAS, outsider: 'ceo' },
      { table: 'recommendations', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'backtests', column: 'strategy', members: STRATEGY_IDS, outsider: 'momentum' },
      { table: 'backtests', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'lp', column: 'status', members: LP_STATUSES, outsider: 'unbounded', with: (m) => ({ solution: m === 'optimal' ? '{"corn":0.6}' : null }) },
      { table: 'lp', column: 'tag', members: TAGS, outsider: 'demo' },
      { table: 'checks', column: 'status', members: WINDOW_CHECK_STATUSES, outsider: 'pending', with: (m) => ({ response: m === 'succeeded' ? '{}' : null, error: m === 'failed' ? 'timeout' : null }) },
      { table: 'checks', column: 'tag', members: TAGS, outsider: 'demo' },
    ]
    for (const c of cases) {
      for (const m of c.members) expect(attempt(c.table, { ...baseRow(c.table, runId), [c.column]: m, ...c.with?.(m) }), `${c.table}.${c.column} = ${m}`).toBeNull()
      expect(attempt(c.table, { ...baseRow(c.table, runId), [c.column]: c.outsider }), `${c.table}.${c.column} = ${c.outsider}`).toMatch(/CHECK constraint failed/)
    }
    // Every commodity column references the requirement lines.
    for (const table of ['runs', 'recommendations', 'backtests', 'checks'] as RawTable[]) {
      for (const line of PROC_COMMODITY_IDS) expect(attempt(table, { ...baseRow(table, runId), commodity: line }), `${table} ${line}`).toBeNull()
      expect(attempt(table, { ...baseRow(table, runId), commodity: 'barley' }), table).toMatch(/FOREIGN KEY/)
    }
    // Left open on purpose: the LP species.
    expect(attempt('lp', { ...baseRow('lp', runId), species: 'layers' })).toBeNull()
    expect(attempt('lp', { ...baseRow('lp', runId), species: '' })).toMatch(/CHECK/)
  })

  it('refuses malformed dates, months, leads, horizons, ranges and inconsistent runs, checks and solves', () => {
    const runId = rawRun()
    const run = (o: Record<string, unknown>) => attempt('runs', { ...baseRow('runs', runId), ...o })
    for (const asOf of ['2026-02-30', '2026-13-01', '2026-11-12T00:00:00Z', '2026-11']) expect(run({ as_of: asOf }), asOf).toMatch(/CHECK/)
    for (const s of ['2026-11-12T22:30:00.123Z', '2026-11-12 22:30:00', '2026-11-12']) expect(run({ started_at: s }), s).toMatch(/CHECK/)
    expect(run({ status: 'succeeded' })).toMatch(/CHECK/)
    expect(run({ finished_at: '2026-11-12T22:31:00Z' })).toMatch(/CHECK/)
    expect(run({ status: 'failed', finished_at: '2026-11-12T22:31:00Z' })).toMatch(/CHECK/)
    expect(run({ commodity: null })).toMatch(/CHECK/)
    expect(run({ kind: 'backtest', commodity: null })).toMatch(/CHECK/)
    expect(run({ kind: 'lp', commodity: null })).toBeNull()
    for (const d of [1.5, -1]) expect(run({ status: 'succeeded', finished_at: '2026-11-12T22:31:00Z', duration_ms: d }), `duration ${d}`).toMatch(/CHECK/)
    expect(run({ status: 'succeeded', finished_at: '2026-11-12T22:31:00Z', duration_ms: 60_000 })).toBeNull()

    const rec = (o: Record<string, unknown>) => attempt('recommendations', { ...baseRow('recommendations', runId), ...o })
    for (const m of ['2027-3', '2027-13', '2027-00', '2027-03-01', '27-03']) expect(rec({ delivery_month: m }), m).toMatch(/CHECK/)
    expect(rec({ lead: 3 })).toMatch(/CHECK/) // Nov-2026 → Mar-2027 is 4 months
    expect(rec({ delivery_month: '2026-11', lead: 0 })).toBeNull()
    expect(rec({ delivery_month: '2027-11', lead: 12 })).toBeNull()
    expect(rec({ delivery_month: '2026-10', lead: -1 })).toMatch(/CHECK/) // a month before the as-of month
    expect(rec({ as_of: '2026-11-31' })).toMatch(/CHECK/)
    expect(rec({ horizon: 1.5 })).toMatch(/CHECK/)
    for (const h of [null, 0, 15, -1]) expect(rec({ horizon: h }), `horizon ${String(h)}`).toBeNull() // not bounded to 1..12 (decision 1)
    for (const a of [-0.01, 1.2]) expect(rec({ agreement_score: a }), `agreement ${a}`).toMatch(/CHECK/)
    expect(rec({ tonnes: -1 })).toMatch(/CHECK/)
    expect(rec({ modeled: 0 })).toMatch(/CHECK/)
    expect(rec({ counter_argument: '' })).toMatch(/CHECK/)
    expect(rec({ text: '' })).toMatch(/CHECK/)
    // A row is never born linked, half a link included: the insert guard refuses it before the CHECK that pairs the links (the backstop, pinned below).
    const approval = approvalOf()
    expect(() => db.prepare(`INSERT INTO proc_recommendations (run_id, commodity, as_of, delivery_month, lead, action, tonnes, tonnes_range, instrument, tranches, confidence, validation, evidence, counter_argument, agreement_score, clips, coverage, policy_version, text, provenance, score, required_tier, approval_id)
      VALUES (?, 'corn', '2026-11-12', '2027-03', 4, 'layer', 1, '[0,1]', 'none', '{}', 'low', 'untested', '[]', 'c', 0, '[]', '{}', 1, 't', '{}', 0, 'cfo', ?)`).run(runId, approval)).toThrow(INSERT_ONLY)

    const bt = (o: Record<string, unknown>) => attempt('backtests', { ...baseRow('backtests', runId), ...o })
    for (const m of ['2014-5', '2014-05-01', '2014-13']) expect(bt({ period_from: m }), m).toMatch(/CHECK/)
    expect(bt({ period_from: '2026-11', period_to: '2026-10' })).toMatch(/CHECK/)

    expect(attempt('lp', { ...baseRow('lp', runId), as_of: '2026-02-30' })).toMatch(/CHECK/)

    const check = (o: Record<string, unknown>) => attempt('checks', { ...baseRow('checks', runId), ...o })
    expect(check({ cost_usd: -0.01 })).toMatch(/CHECK/)
    expect(check({ prompt_version: 0 })).toMatch(/CHECK/)
    // Rules between columns of the LP and window-check rows live in the repository (their writers come later): the database accepts these.
    expect(attempt('lp', { ...baseRow('lp', runId), status: 'optimal', solution: null })).toBeNull()
    expect(check({ response: null })).toBeNull()
    expect(check({ status: 'failed', response: null, error: null })).toBeNull()
  })

  it('makes recommendations insert-only: the seam link passes once, every other update aborts, inserts and deletes still work', () => {
    const runId = newRun()
    const [a, b] = insertRecommendations(runId, [LAYER, WAIT])
    const approval = approvalOf()
    const decision = decisionOf()
    const update = (sql: string, ...args: unknown[]) => caught(() => db.prepare(sql).run(...args)).message
    const rowOf = (id: number) => db.prepare(`SELECT * FROM proc_recommendations WHERE id = ?`).get(id) as Record<string, unknown>
    const original = rowOf(a.id)

    // Every other column, changed together with an otherwise valid link, aborts (the list comes from the table, so a column added later is covered).
    const columns = (db.prepare(`SELECT name FROM pragma_table_info('proc_recommendations')`).all() as { name: string }[]).map((c) => c.name)
    expect(columns).toHaveLength(32) // 087's 31 + 089's hedge
    for (const c of columns.filter((x) => x !== 'approval_id' && x !== 'decision_id')) {
      const v = original[c]
      const changed = v === null ? 1 : typeof v === 'number' ? v + 1000 : `${String(v)}x`
      expect(update(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ?, "${c}" = ? WHERE id = ?`, approval, decision, changed, a.id), c).toBe(INSERT_ONLY)
    }
    expect(rowOf(a.id)).toEqual(original)
    // Half a link, a no-op and a plain edit abort.
    expect(update(`UPDATE proc_recommendations SET approval_id = ? WHERE id = ?`, approval, a.id)).toBe(INSERT_ONLY)
    expect(update(`UPDATE proc_recommendations SET decision_id = ? WHERE id = ?`, decision, a.id)).toBe(INSERT_ONLY)
    expect(update(`UPDATE proc_recommendations SET text = text WHERE id = ?`, a.id)).toBe(INSERT_ONLY)
    expect(update(`UPDATE proc_recommendations SET tonnes = 1 WHERE id = ?`, b.id)).toBe(INSERT_ONLY)
    // An upsert is refused (the insert guard sees the stored key; its DO UPDATE alone also meets the update trigger: pinned in the REPLACE test).
    const copy = columns.filter((x) => x !== 'id').join(', ')
    expect(update(`INSERT INTO proc_recommendations (${copy}) SELECT ${copy} FROM proc_recommendations WHERE id = ? ON CONFLICT (run_id, commodity, delivery_month) DO UPDATE SET text = 'rewritten'`, a.id)).toBe(INSERT_ONLY)
    // A link must name stored rows.
    expect(update(`UPDATE proc_recommendations SET approval_id = 999, decision_id = ? WHERE id = ?`, decision, a.id)).toMatch(/FOREIGN KEY/)
    expect(update(`UPDATE proc_recommendations SET approval_id = ?, decision_id = 'DEC-none' WHERE id = ?`, approval, a.id)).toMatch(/FOREIGN KEY/)

    // The seam's update passes, once.
    expect(db.prepare(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`).run(approval, decision, a.id).changes).toBe(1)
    expect(getRecommendation(a.id)).toMatchObject({ approvalId: approval, decisionId: decision, text: LAYER.text })
    expect(update(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approvalOf(), decisionOf(), a.id)).toBe(INSERT_ONLY)
    expect(update(`UPDATE proc_recommendations SET approval_id = NULL, decision_id = NULL WHERE id = ?`, a.id)).toBe(INSERT_ONLY)
    // One recommendation per approval and per decision (the link-once trigger, ahead of the UNIQUE indexes).
    expect(update(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approval, decisionOf(), b.id)).toBe(TAKEN)
    expect(update(`UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approvalOf(), decision, b.id)).toBe(TAKEN)
    // The approval a recommendation holds cannot be deleted under it.
    expect(update(`DELETE FROM proc_approvals WHERE id = ?`, approval)).toMatch(/FOREIGN KEY/)

    // INSERT keeps working; deletes go through the run's cascade.
    expect(insertRecommendations(runId, [{ ...LAYER, deliveryMonth: '2027-04', lead: 5, horizon: 6 }])).toHaveLength(1)
    const other = newRun()
    const [c] = insertRecommendations(other, [LAYER])
    db.prepare(`DELETE FROM proc_strategy_runs WHERE id = ?`).run(other)
    expect(getRecommendation(c.id)).toBeNull()
    expect(readRecommendations(runId)).toHaveLength(3)
  })

  it('closes the REPLACE family: no UPDATE OR REPLACE, INSERT OR REPLACE, REPLACE or insert born linked moves a row or a link', () => {
    const runId = newRun()
    const [a, b] = insertRecommendations(runId, [LAYER, WAIT])
    const approval = approvalOf()
    const decision = decisionOf('live', 'corn', approval)
    linkRecommendation(a.id, { approvalId: approval, decisionId: decision })
    const message = (sql: string, ...args: unknown[]) => caught(() => db.prepare(sql).run(...args)).message
    const snapshot = () => db.prepare(`SELECT * FROM proc_recommendations ORDER BY id`).all()
    const before = snapshot()
    // The statements copy a stored row (FROM proc_recommendations WHERE id = ?) with some values replaced, never its id or its links.
    const body = (db.prepare(`SELECT name FROM pragma_table_info('proc_recommendations')`).all() as { name: string }[]).map((c) => c.name).filter((c) => !['id', 'approval_id', 'decision_id'].includes(c))
    const cols = body.join(', ')
    const values = (over: Record<string, string> = {}) => body.map((c) => over[c] ?? c).join(', ')

    // UPDATE OR REPLACE onto an approval or a decision another recommendation holds: its REPLACE would delete that linked row.
    expect(message(`UPDATE OR REPLACE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approval, decisionOf('live', 'corn', approval), b.id)).toBe(TAKEN)
    expect(message(`UPDATE OR REPLACE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approvalOf(), decision, b.id)).toBe(TAKEN)
    // UPDATE OR REPLACE moving a row onto another's key.
    expect(message(`UPDATE OR REPLACE proc_recommendations SET delivery_month = ?, lead = ? WHERE id = ?`, a.deliveryMonth, a.lead, b.id)).toBe(INSERT_ONLY)
    // INSERT OR REPLACE over an unlinked row's key and over a linked row's: its REPLACE would rewrite the row or wipe the link.
    for (const victim of [b.id, a.id]) {
      expect(message(`INSERT OR REPLACE INTO proc_recommendations (${cols}) SELECT ${values({ text: `'rewritten'` })} FROM proc_recommendations WHERE id = ?`, victim), `over ${victim}`).toBe(INSERT_ONLY)
    }
    // REPLACE naming a stored id under another key.
    expect(message(`REPLACE INTO proc_recommendations (id, ${cols}) SELECT id, ${values({ delivery_month: `'2027-10'`, lead: '11', text: `'replaced by id'` })} FROM proc_recommendations WHERE id = ?`, b.id)).toBe(INSERT_ONLY)
    // A plain INSERT born linked, under a fresh key (Aug-2027: lead 9): a link comes only from the seam's update.
    const fresh = values({ delivery_month: `'2027-08'`, lead: '9' })
    const nextApproval = approvalOf()
    const nextDecision = decisionOf('live', 'corn', nextApproval)
    expect(message(`INSERT INTO proc_recommendations (${cols}, approval_id, decision_id) SELECT ${fresh}, ?, ? FROM proc_recommendations WHERE id = ?`, nextApproval, nextDecision, b.id)).toBe(INSERT_ONLY)
    // A stored id is positive: the insert guard's id rule relies on it (NEW.id is -1 while AUTOINCREMENT picks the id).
    for (const id of [0, -1]) expect(message(`INSERT INTO proc_recommendations (id, ${cols}) SELECT ?, ${fresh} FROM proc_recommendations WHERE id = ?`, id, b.id), `id ${id}`).toMatch(/CHECK constraint failed: id > 0/)
    // Nothing moved: the same rows under the same ids, the link where it was.
    expect(snapshot()).toEqual(before)
    expect(recommendationForApproval(approval)?.id).toBe(a.id)

    // Behind each guard, its backstop: the trigger is dropped inside a transaction that is always rolled back.
    const withoutTrigger = (trigger: string, sql: string, ...args: unknown[]): string | null => {
      try {
        db.transaction(() => {
          db.exec(`DROP TRIGGER ${trigger}`)
          db.prepare(sql).run(...args)
          throw ROLLBACK
        })()
      } catch (err) {
        return err === ROLLBACK ? null : (err as Error).message
      }
      return null
    }
    expect(withoutTrigger('proc_recommendations_link_once', `UPDATE proc_recommendations SET approval_id = ?, decision_id = ? WHERE id = ?`, approval, nextDecision, b.id)).toMatch(/UNIQUE constraint failed: proc_recommendations\.approval_id/)
    expect(withoutTrigger('proc_recommendations_no_replace', `INSERT INTO proc_recommendations (${cols}, approval_id) SELECT ${fresh}, ? FROM proc_recommendations WHERE id = ?`, nextApproval, b.id)).toMatch(/CHECK constraint failed/)
    expect(withoutTrigger('proc_recommendations_no_replace', `INSERT INTO proc_recommendations (${cols}) SELECT ${cols} FROM proc_recommendations WHERE id = ? ON CONFLICT (run_id, commodity, delivery_month) DO UPDATE SET text = 'rewritten'`, b.id)).toBe(INSERT_ONLY)
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'proc_recommendations%'`).all()).toHaveLength(3)
    expect(snapshot()).toEqual(before)

    // A fresh insert and the seam's link still pass.
    const [c] = insertRecommendations(runId, [{ ...LAYER, deliveryMonth: '2027-08', lead: 9, horizon: 10 }])
    expect(linkRecommendation(c.id, { approvalId: nextApproval, decisionId: nextDecision })).toMatchObject({ id: c.id, approvalId: nextApproval, decisionId: nextDecision })
  })

  it('upgrade path: a database migrated through 086, with approvals and decisions in it, takes 087 alone and links a recommendation to them', () => {
    const old = new Database(':memory:')
    old.pragma('foreign_keys = ON')
    const later = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql') && f >= '087')
      .sort()
    expect(later[0]).toBe('087_procurement_strategy.sql')
    old.exec(`CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`)
    for (const f of later) old.prepare('INSERT INTO _migrations (name) VALUES (?)').run(f)
    const first = runMigrations(old)
    expect(first.at(-1)).toBe('086_procurement_forecast.sql')
    old.exec(`
      INSERT INTO proc_policy_versions (version, policy, note, set_by) VALUES (1, '{}', 'default policy (proposal)', 'system');
      INSERT INTO proc_entities (id, name, short, segment) VALUES ('bmeg', 'B-MEG', 'B-MEG', 'food');
      INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version, tag)
        VALUES ('contract', 'DEMO-CT-0011', 'corn', 'physical', 903830000, 'submitted', 'cfo', 'desk', 1, 'DEMO');
      INSERT INTO proc_decisions (id, as_of, commodity, kind, target_month, action, tonnes, rationale, policy_version, approval_id, tag)
        VALUES ('DEC-2026-11-10-corn-1', '2026-11-10', 'corn', 'recommendation', '2027-03', 'buy_physical', 12000, 'demo', 1, 1, 'DEMO');
      INSERT INTO proc_forecast_runs (kind, commodity, target, status, params, manifest, env, started_at, tag)
        VALUES ('backtest', 'corn', 'price_usd', 'running', '{}', '{}', '{}', '2026-11-11T00:00:00Z', 'DEMO');`)
    const tables = () => (old.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name)
    const countOf = (t: string) => (old.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n
    const before = new Map(tables().map((t) => [t, countOf(t)]))
    const approvalsBefore = old.prepare('SELECT * FROM proc_approvals').all()

    old.prepare('DELETE FROM _migrations WHERE name = ?').run('087_procurement_strategy.sql')
    expect(runMigrations(old)).toEqual(['087_procurement_strategy.sql'])
    for (const [t, n] of before) expect(countOf(t), t).toBe(n)
    expect(old.prepare('SELECT * FROM proc_approvals').all()).toEqual(approvalsBefore)
    const added = tables().filter((t) => !before.has(t))
    expect(added).toEqual(['proc_lp_runs', 'proc_recommendations', 'proc_strategy_backtests', 'proc_strategy_runs', 'proc_window_checks'])
    for (const t of added) expect(countOf(t), t).toBe(0)
    expect(old.pragma('foreign_key_check')).toEqual([])
    expect(old.pragma('integrity_check', { simple: true })).toBe('ok')

    // The later migrations (088, 089 …) were only marked applied above: run them, so the schema compares with a fresh database's.
    old.prepare(`DELETE FROM _migrations WHERE name >= '088'`).run()
    runMigrations(old)

    // The schema is the one a fresh database gets.
    const schema = (d: Database.Database) => d.prepare(`SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'proc_strategy%' OR name LIKE 'proc_reco%' OR name LIKE 'proc_lp%' OR name LIKE 'proc_window%' OR name LIKE 'idx_proc_sr%' OR name LIKE 'idx_proc_reco%' OR name LIKE 'idx_proc_sbt%' OR name LIKE 'idx_proc_lp%' OR name LIKE 'idx_proc_wc%' ORDER BY name`).all()
    expect(schema(old)).toEqual(schema(db))

    // A recommendation stored after the upgrade links to the approval and the decision stored before it.
    old.exec(`
      INSERT INTO proc_strategy_runs (kind, commodity, as_of, status, params, manifest, started_at, policy_version, tag) VALUES ('recommend', 'corn', '2026-11-12', 'running', '{}', '{}', '2026-11-12T22:30:00Z', 1, 'DEMO');
      INSERT INTO proc_recommendations (run_id, commodity, as_of, delivery_month, horizon, lead, action, tonnes, tonnes_range, instrument, tranches, confidence, validation, evidence,
        counter_argument, agreement_score, clips, coverage, policy_version, text, provenance, score, required_tier, tag)
        VALUES (1, 'corn', '2026-11-12', '2027-03', 5, 4, 'layer', 12000, '[8000,16000]', 'cfr_basis_fix_futures', '{}', 'medium', 'failed', '[]', 'c', 0.6, '[]', '{}', 1, 't', '{}', 1.5, 'cfo', 'DEMO');`)
    expect(old.prepare(`UPDATE proc_recommendations SET approval_id = 1, decision_id = 'DEC-2026-11-10-corn-1' WHERE id = 1`).run().changes).toBe(1)
    expect(() => old.prepare(`UPDATE proc_recommendations SET tonnes = 1 WHERE id = 1`).run()).toThrow('proc_recommendations is insert-only')
    expect(old.pragma('foreign_key_check')).toEqual([])
    expect(runMigrations(old)).toEqual([])
    old.close()
  })
})

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

describe('strategy runs', () => {
  it('opens a run running, completes it once and never completes or extends a finished run', () => {
    const id = newRun('recommend', { startedAt: '2026-11-12T22:30:00.400Z', jobRunId: 41, tag: 'DEMO' })
    expect(getStrategyRun(id)).toEqual({
      id,
      kind: 'recommend',
      commodity: 'corn',
      asOf: AS_OF,
      status: 'running',
      params: { lines: ['corn'], seed: 20261108 },
      manifest: { mark: '2026-11-11' },
      summary: null,
      error: null,
      startedAt: '2026-11-12T22:30:01Z',
      finishedAt: null,
      durationMs: null,
      jobRunId: 41,
      policyVersion: 1,
      tag: 'DEMO',
    })
    const finished = completeStrategyRun(id, { summary: { recommendations: 12 }, manifest: { mark: '2026-11-11', backtestRunId: 3 }, durationMs: 1234.6, finishedAt: '2026-11-12T22:31:00Z' })
    expect(finished).toMatchObject({ status: 'succeeded', finishedAt: '2026-11-12T22:31:00Z', durationMs: 1235, summary: { recommendations: 12 }, manifest: { mark: '2026-11-11', backtestRunId: 3 }, params: { lines: ['corn'], seed: 20261108 }, error: null })
    expect(caught(() => completeStrategyRun(id, { summary: null })).message).toMatch(/is succeeded, not running/)
    expect(caught(() => insertRecommendations(id, [LAYER])).message).toMatch(/rows are added only while a run is running/)
    expect(failStrategyRun(id, 'late failure')).toBe(false)
    expect(getStrategyRun(id)?.status).toBe('succeeded')

    const other = newRun()
    expect(completeStrategyRun(other, { summary: null, finishedAt: '2026-11-12T22:35:00Z' })).toMatchObject({ durationMs: 300_000, summary: null })
    const third = newRun()
    expect(caught(() => completeStrategyRun(third, { summary: null, finishedAt: '2026-11-12T22:00:00Z' })).message).toMatch(/before startedAt/)
    expect(caught(() => completeStrategyRun(third, { summary: [1] as never })).message).toMatch(/summary: expected a plain object/)
    expect(caught(() => completeStrategyRun(third, { summary: { x: Number.NaN } })).message).toMatch(/summary\.x: expected a finite number/)
    expect(getStrategyRun(third)?.status).toBe('running')
    const missing = caught(() => completeStrategyRun(9999, { summary: null }))
    expect(missing).toBeInstanceOf(StrategyNotFoundError)
    expect(missing).toBeInstanceOf(ProcNotFoundError)
    expect(getStrategyRun(9999)).toBeNull()
  })

  it('validates what it is given to open a run', () => {
    const err = (over: Partial<CreateStrategyRunInput>, kind: StrategyRunKind = 'recommend') => caught(() => newRun(kind, over))
    expect(err({ kind: 'cfar' as never }).message).toMatch(/kind/)
    expect(err({ commodity: null }).message).toMatch(/only an LP run may be group-level/)
    expect(err({ commodity: null }, 'backtest').message).toMatch(/only an LP run may be group-level/)
    expect(err({ commodity: 'barley' as never }).message).toMatch(/commodity/)
    expect(err({ asOf: '2026-11-31' }).message).toMatch(/asOf/)
    expect(err({ params: [] as never }).message).toMatch(/params: expected a plain object/)
    expect(err({ manifest: { inf: Number.POSITIVE_INFINITY } }).message).toMatch(/manifest\.inf/)
    expect(err({ params: { at: new Date() } }).message).toMatch(/not JSON data/)
    expect(err({ policyVersion: 99 }).message).toMatch(/policy version 99 does not exist/)
    expect(err({ jobRunId: 0 }).message).toMatch(/jobRunId/)
    expect(err({ tag: 'demo' as never }).message).toMatch(/tag/)
    expect(err({ startedAt: '2026-11-12' }).message).toMatch(/instant/)
    const e = err({ kind: 'train' as never })
    expect(e).toBeInstanceOf(StrategyRepoError)
    expect(e).toBeInstanceOf(ProcInvariantError)
    expect((e as StrategyRepoError).code).toBeNull()
    expect(listStrategyRuns()).toEqual([])
    expect(newRun('lp')).toBeGreaterThan(0)
  })

  it('fails a run with its reason, and lists the running runs a boot sweep needs (group-level LP runs included)', () => {
    const a = newRun('recommend', { jobRunId: 7 })
    expect(failStrategyRun(a, 'x'.repeat(2500), '2026-11-12T22:31:00Z')).toBe(true)
    expect(getStrategyRun(a)).toMatchObject({ status: 'failed', finishedAt: '2026-11-12T22:31:00Z', durationMs: 60_000 })
    expect(getStrategyRun(a)?.error).toHaveLength(2000)
    expect(failStrategyRun(a, 'again')).toBe(false)
    const b = newRun('backtest')
    expect(failStrategyRun(b, '   ', '2026-11-12T22:00:00Z')).toBe(true)
    expect(getStrategyRun(b)).toMatchObject({ error: 'failed without a message', finishedAt: '2026-11-12T22:30:00Z', durationMs: 0 })
    expect(caught(() => failStrategyRun(4242, 'nope'))).toBeInstanceOf(StrategyNotFoundError)

    const c = newRun('recommend', { jobRunId: 8 })
    const d = newRun('lp', { startedAt: '2026-11-12T23:00:00Z' })
    const e = newRun('backtest', { commodity: 'soymeal' })
    done(e)
    expect(runningStrategyRuns().map((r) => [r.id, r.kind, r.commodity, r.jobRunId])).toEqual([
      [c, 'recommend', 'corn', 8],
      [d, 'lp', null, null],
    ])
    expect(listStrategyRuns({ status: 'running' }).map((r) => r.id)).toEqual([d, c])
    expect(listStrategyRuns({ commodity: null }).map((r) => r.id)).toEqual([d])
    expect(listStrategyRuns({ commodity: 'soymeal' }).map((r) => r.id)).toEqual([e])
    expect(listStrategyRuns({ kind: 'recommend', limit: 1 }).map((r) => r.id)).toEqual([c])
    expect(listStrategyRuns({ status: 'failed' }).map((r) => r.id)).toEqual([b, a])
    expect(caught(() => listStrategyRuns({ status: 'queued' as never })).message).toMatch(/status/)
    expect(caught(() => listStrategyRuns({ limit: 0 })).message).toMatch(/limit/)
  })

  it('latestStrategyRun reads the latest succeeded run of a kind and line: the newest as-of, then the newest id', () => {
    const r1 = newRun()
    done(r1)
    const backfill = newRun('recommend', { asOf: '2026-11-01' }) // computed later, for an earlier as-of
    done(backfill)
    expect(latestStrategyRun('recommend', 'corn')?.id).toBe(r1)
    const r2 = newRun()
    done(r2)
    expect(latestStrategyRun('recommend', 'corn')?.id).toBe(r2)
    const failed = newRun('recommend', { asOf: '2026-11-13' })
    failStrategyRun(failed, 'boom')
    const running = newRun('recommend', { asOf: '2026-11-13' })
    expect(latestStrategyRun('recommend', 'corn')?.id).toBe(r2)
    expect(latestStrategyRun('recommend', 'corn', { status: 'any' })?.id).toBe(running)
    expect(latestStrategyRun('recommend', 'corn', { status: 'failed' })?.id).toBe(failed)
    const demo = newRun('recommend', { tag: 'DEMO' })
    done(demo)
    expect(latestStrategyRun('recommend', 'corn')?.id).toBe(demo)
    expect(latestStrategyRun('recommend', 'corn', { tag: 'live' })?.id).toBe(r2)
    expect(latestStrategyRun('backtest', 'corn')).toBeNull()
    expect(latestStrategyRun('recommend', 'soymeal')).toBeNull()
    const lp = newRun('lp')
    done(lp)
    expect(latestStrategyRun('lp', null)?.id).toBe(lp)
  })
})

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------

describe('recommendations', () => {
  it('round-trips the frozen Recommendation exactly, with the run tag, the four columns and no link', () => {
    const runId = newRun('recommend', { tag: 'DEMO' })
    const extra = { ...LAYER, evidence: [{ ...LAYER.evidence[0], weight: 1 } as never, LAYER.evidence[1]], coverage: { ...LAYER.coverage, note: 'x' } as never, unknownKey: 1 } as RecommendationInput
    const stored = insertRecommendations(runId, [extra, WAIT])
    expect(stored.map((s) => s.deliveryMonth)).toEqual(['2027-03', '2027-09'])
    const [layer, wait] = stored
    expect(toRecommendation(layer)).toEqual(frozen(LAYER, layer.id, runId))
    expect(toRecommendation(wait)).toEqual(frozen(WAIT, wait.id, runId))
    expect(Object.keys(toRecommendation(layer)).sort()).toEqual(Object.keys(frozen(LAYER, 0, 0)).sort())
    expect(layer).toMatchObject({ horizon: 5, score: 1.5, lead: 4, requiredTier: 'head_procurement', approvalId: null, decisionId: null, tag: 'DEMO' })
    expect(wait).toMatchObject({ horizon: null, score: -0.5, lead: 10, expectedSavingVsRatablePhpPerT: null, worstCasePhpPerT: null })
    expect(wait.provenance).toEqual({ source: 'proc_strategy_runs (2026-11-12)', asOf: null })
    expect(layer.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    expect(getRecommendation(layer.id)).toEqual(layer)
    expect(readRecommendations(runId)).toEqual([layer, wait])
    expect(readRecommendations(runId, { deliveryMonth: '2027-09' })).toEqual([wait])
    expect(getRecommendation(424242)).toBeNull()
    // A horizon beyond h12 (a stale origin) is stored as it is.
    expect(insertRecommendations(runId, [{ ...LAYER, deliveryMonth: '2027-10', lead: 11, horizon: 14 }])[0].horizon).toBe(14)
  })

  it('refuses rows that do not belong to the run or break the frozen shape, storing none of the batch', () => {
    const runId = newRun()
    db.prepare(`INSERT INTO proc_policy_versions (policy, note, set_by) VALUES ('{}', 'v2', 'admin')`).run()
    const err = (recs: unknown[], id = runId) => caught(() => insertRecommendations(id, recs as RecommendationInput[])).message
    const bad = (over: Record<string, unknown>) => err([LAYER, { ...WAIT, ...over }])
    expect(bad({ commodity: 'soymeal' })).toMatch(/recs\[1\]\.commodity is soymeal; run \d+ is a corn run/)
    expect(bad({ asOf: '2026-11-11' })).toMatch(/recs\[1\]\.asOf is 2026-11-11; run \d+ computes as of 2026-11-12/)
    expect(bad({ policyVersion: 2 })).toMatch(/recs\[1\]\.policyVersion is 2; run \d+ reads policy version 1/)
    expect(bad({ deliveryMonth: '2027-03', lead: 4 })).toMatch(/repeats the delivery month 2027-03 of recs\[0\]/)
    expect(bad({ lead: 9 })).toMatch(/recs\[1\]\.lead: 2027-09 is 10 month\(s\) from the as-of month of 2026-11-12, got 9/)
    expect(bad({ deliveryMonth: '2027-9' })).toMatch(/deliveryMonth: expected a month YYYY-MM/)
    expect(bad({ action: 'sell' })).toMatch(/recs\[1\]\.action: expected one of buy_now \| layer \| wait \| restrict/)
    expect(bad({ instrument: 'swap' })).toMatch(/instrument/)
    expect(bad({ confidence: 'certain' })).toMatch(/confidence/)
    expect(bad({ validation: 'promoted' })).toMatch(/validation/)
    expect(bad({ requiredTier: 'ceo' })).toMatch(/requiredTier/)
    expect(bad({ tonnes: Number.NaN })).toMatch(/tonnes: expected a finite number/)
    expect(bad({ tonnes: -5 })).toMatch(/tonnes: expected ≥ 0/)
    expect(bad({ score: Number.POSITIVE_INFINITY })).toMatch(/score/)
    expect(bad({ horizon: 1.5 })).toMatch(/horizon: expected an integer/)
    expect(bad({ tonnesRange: [16_000, 8_000] })).toMatch(/tonnesRange: lo 16000 is above hi 8000/)
    expect(bad({ tonnesRange: [1] })).toMatch(/tonnesRange: expected \[lo, hi\]/)
    expect(bad({ agreementScore: 1.5 })).toMatch(/agreementScore: expected a share 0\.\.1/)
    expect(bad({ counterArgument: ' ' })).toMatch(/counterArgument: expected a non-empty string/)
    expect(bad({ text: '' })).toMatch(/text/)
    expect(bad({ modeled: false })).toMatch(/modeled: a recommendation is modeled/)
    expect(bad({ tranches: { count: 1.5, cadenceDays: 7, completeBy: '2026-11-19' } })).toMatch(/tranches\.count/)
    expect(bad({ tranches: { count: 1, cadenceDays: 7, completeBy: '2026-13-01' } })).toMatch(/tranches\.completeBy/)
    expect(bad({ coverage: { ...LAYER.coverage, p10Cap: Number.NaN } })).toMatch(/coverage\.p10Cap/)
    expect(bad({ expectedSavingVsRatablePhpPerT: { mean: 1, ciLo: 5, ciHi: 2, n: 10 } })).toMatch(/ciLo 5 is above ciHi 2/)
    expect(bad({ expectedSavingVsRatablePhpPerT: { mean: Number.NaN, ciLo: 1, ciHi: 2, n: 10 } })).toMatch(/expectedSavingVsRatablePhpPerT\.mean/)
    expect(bad({ worstCasePhpPerT: Number.NaN })).toMatch(/worstCasePhpPerT/)
    expect(bad({ evidence: [{ ...LAYER.evidence[0], kind: 'rumour' }] })).toMatch(/recs\[1\]\.evidence\[0\]\.kind/)
    expect(bad({ evidence: [{ ...LAYER.evidence[0], stance: 'maybe' }] })).toMatch(/evidence\[0\]\.stance/)
    expect(bad({ evidence: [{ ...LAYER.evidence[0], modeled: 'yes' }] })).toMatch(/evidence\[0\]\.modeled: expected a boolean/)
    expect(bad({ evidence: [{ ...LAYER.evidence[0], value: '' }] })).toMatch(/evidence\[0\]\.value/)
    expect(bad({ clips: [{ rule: 'whim', before: 1, after: 0, reason: 'r' }] })).toMatch(/clips\[0\]\.rule/)
    expect(bad({ clips: [{ rule: 'max', before: 1, after: -1, reason: 'r' }] })).toMatch(/clips\[0\]\.after/)
    expect(bad({ provenance: { source: 'x', asOf: null, modeled: 'no' } })).toMatch(/provenance\.modeled/)
    expect(bad({ evidence: 'none' })).toMatch(/evidence: expected an array/)
    expect(err('nope' as never)).toMatch(/recs: expected an array/)
    expect(readRecommendations(runId)).toEqual([])

    expect(err([LAYER], newRun('backtest'))).toMatch(/is a backtest run; these rows belong to a recommend run/)
    expect(caught(() => insertRecommendations(31337, [LAYER]))).toBeInstanceOf(StrategyNotFoundError)
    expect(insertRecommendations(runId, [])).toEqual([])
  })

  it('latestRecommendations returns the latest succeeded recommend run of the line with ITS rows, never an older run’s', () => {
    expect(latestRecommendations('corn')).toBeNull()
    const r1 = newRun()
    insertRecommendations(r1, [LAYER, WAIT])
    expect(latestRecommendations('corn')).toBeNull() // still running
    done(r1)
    const latest = latestRecommendations('corn')
    expect(latest?.run.id).toBe(r1)
    expect(latest?.recommendations.map((r) => r.deliveryMonth)).toEqual(['2027-03', '2027-09'])
    const failed = newRun()
    insertRecommendations(failed, [LAYER])
    failStrategyRun(failed, 'boom')
    expect(latestRecommendations('corn')?.run.id).toBe(r1)
    const empty = newRun()
    done(empty)
    expect(latestRecommendations('corn')).toEqual({ run: expect.objectContaining({ id: empty }), recommendations: [] })
    const wheat = newRun('recommend', { commodity: 'milling_wheat' })
    insertRecommendations(wheat, [{ ...LAYER, commodity: 'milling_wheat' }])
    done(wheat)
    expect(latestRecommendations('milling_wheat')?.recommendations).toHaveLength(1)
    expect(latestRecommendations('feed_wheat')).toBeNull()
    expect(latestRecommendations('corn', { tag: 'DEMO' })).toBeNull()
  })

  it('links a recommendation once to an approval and a decision of its line (the seam), and keeps it reachable by id', () => {
    const runId = newRun()
    const [layer, wait] = insertRecommendations(runId, [LAYER, WAIT])
    done(runId)
    const approval = approvalOf()
    const decision = decisionOf('live', 'corn', approval)
    const linked = linkRecommendation(layer.id, { approvalId: approval, decisionId: decision })
    expect(linked).toEqual({ ...layer, approvalId: approval, decisionId: decision })
    expect(recommendationForApproval(approval)).toEqual(linked)
    expect(recommendationForApproval(approvalOf())).toBeNull()

    const again = caught(() => linkRecommendation(layer.id, { approvalId: approvalOf(), decisionId: decisionOf() })) as StrategyRepoError
    expect(again).toBeInstanceOf(StrategyRepoError)
    expect(again.code).toBe('already_linked')
    expect(again.message).toMatch(new RegExp(`recommendation ${layer.id} already holds approval ${approval} and decision ${decision}`))
    expect(caught(() => linkRecommendation(99_999, { approvalId: approval, decisionId: decision }))).toBeInstanceOf(StrategyNotFoundError)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: 777, decisionId: decisionOf() })).message).toMatch(/approval 777 does not exist/)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: approvalOf(), decisionId: 'DEC-none' })).message).toMatch(/decision DEC-none does not exist/)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: approvalOf('live', 'soymeal'), decisionId: decisionOf() })).message).toMatch(/is a soymeal approval; recommendation \d+ is corn/)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: approvalOf(), decisionId: decisionOf('live', 'soymeal') })).message).toMatch(/is a soymeal decision/)
    // The link is permanent, so it must be the seam's: a contract or hedge approval and the decision recorded with it.
    const exception = approvalOf('live', 'corn', 'policy_exception')
    const subject = caught(() => linkRecommendation(wait.id, { approvalId: exception, decisionId: decisionOf('live', 'corn', exception) })) as StrategyRepoError
    expect(subject).toBeInstanceOf(StrategyRepoError)
    expect(subject.code).toBeNull()
    expect(subject.message).toMatch(new RegExp(`approval ${exception} is a policy_exception approval; the seam submits a contract or a hedge`))
    const open = approvalOf()
    const unnamed = caught(() => linkRecommendation(wait.id, { approvalId: open, decisionId: decisionOf() })) as StrategyRepoError
    expect(unnamed.code).toBeNull()
    expect(unnamed.message).toMatch(new RegExp(`decision DEC-\\S+ names no approval; the seam records the decision with the approval it links \\(${open}\\)`))
    const elsewhere = approvalOf()
    expect(caught(() => linkRecommendation(wait.id, { approvalId: open, decisionId: decisionOf('live', 'corn', elsewhere) })).message).toMatch(new RegExp(`decision DEC-\\S+ names approval ${elsewhere}; the seam records`))
    // The approval or the decision already backs another recommendation: 087's link-once trigger.
    const taken = caught(() => linkRecommendation(wait.id, { approvalId: approval, decisionId: decisionOf('live', 'corn', approval) })) as StrategyRepoError
    expect(taken).toBeInstanceOf(StrategyRepoError)
    expect(taken.code).toBe('SQLITE_CONSTRAINT_TRIGGER')
    expect(taken.message).toBe(TAKEN)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: 0, decisionId: 'x' })).message).toMatch(/approvalId/)
    expect(caught(() => linkRecommendation(wait.id, { approvalId: approvalOf(), decisionId: '' })).message).toMatch(/decisionId/)
    expect(getRecommendation(wait.id)).toMatchObject({ approvalId: null, decisionId: null })

    // Inside the seam's own transaction, a later throw undoes the link with the rest.
    const second = approvalOf()
    expect(() =>
      withTransaction(() => {
        linkRecommendation(wait.id, { approvalId: second, decisionId: decisionOf('live', 'corn', second) })
        throw new Error('governance refused')
      }),
    ).toThrow('governance refused')
    expect(getRecommendation(wait.id)?.approvalId).toBeNull()

    // A hedge approval (the seam's call option) links as a contract one does.
    const hedge = approvalOf('live', 'corn', 'hedge')
    const hedgeDecision = decisionOf('live', 'corn', hedge)
    expect(linkRecommendation(wait.id, { approvalId: hedge, decisionId: hedgeDecision })).toEqual({ ...wait, approvalId: hedge, decisionId: hedgeDecision })

    // A newer run does not hide a linked recommendation: it stays reachable by id.
    const newer = newRun()
    done(newer)
    expect(latestRecommendations('corn')?.recommendations).toEqual([])
    expect(getRecommendation(layer.id)).toEqual(linked)
  })
})

// ---------------------------------------------------------------------------
// Decision backtest rows
// ---------------------------------------------------------------------------

const result = (strategy: StrategyBacktestResult['strategy'], over: Partial<StrategyBacktestResult> = {}): StrategyBacktestResult => ({
  commodity: 'corn',
  strategy,
  periodFrom: '2014-05',
  periodTo: '2026-10',
  achievedPhpPerT: 19_220,
  ratablePhpPerT: 19_640,
  savingPhpPerT: { mean: 420, ciLo: -110, ciHi: 950 },
  pBeatRatable: 0.71,
  worst12m: -2_600,
  cfar95: 2_310,
  turnover: 1.4,
  permutation: strategy === 'ladder_model' ? { pValue: 0.031, nullMean: -12.5, null95: 380, nShifts: 127 } : null,
  regimes: [
    { name: 'US-Drought-2012', months: 0, savingExRegime: null },
    { name: 'Black-Sea-2022', months: 12, savingExRegime: 390 },
  ],
  modeledComponents: ['freight proxy route', 'Gulf basis', 'spot FX for the forward'],
  path: [
    { month: '2026-09', achieved: 19_640, ratable: 19_640, coverage: 0.55 },
    { month: '2026-10', achieved: 19_680, ratable: 19_675, coverage: 0.6 },
  ],
  ...over,
})

describe('decision backtest rows', () => {
  it('round-trip StrategyBacktestResult exactly, in STRATEGY_IDS order, and the latest succeeded backtest run of a line reads them', () => {
    expect(latestStrategyBacktests('corn')).toBeNull()
    const runId = newRun('backtest')
    const rows = [...STRATEGY_IDS].reverse().map((s) => result(s))
    expect(insertStrategyBacktests(runId, rows)).toBe(STRATEGY_IDS.length)
    expect(readStrategyBacktests(runId)).toEqual(STRATEGY_IDS.map((s) => result(s)))
    expect(readStrategyBacktests(runId, { strategy: 'ladder_model' })).toEqual([result('ladder_model')])
    expect(latestStrategyBacktests('corn')).toBeNull() // still running
    done(runId)
    expect(latestStrategyBacktests('corn')).toEqual({ run: expect.objectContaining({ id: runId, kind: 'backtest', status: 'succeeded' }), results: STRATEGY_IDS.map((s) => result(s)), latestAttempt: null })
    // Extra keys are not stored: the row reads back as the frozen type.
    const later = newRun('backtest')
    insertStrategyBacktests(later, [{ ...result('ratable'), extra: 1, savingPhpPerT: { mean: 0, ciLo: 0, ciHi: 0, n: 5 } } as never])
    done(later)
    expect(latestStrategyBacktests('corn')?.results).toEqual([result('ratable', { savingPhpPerT: { mean: 0, ciLo: 0, ciHi: 0 } })])
    expect(latestStrategyBacktests('soymeal')).toBeNull()
  })

  it('5b B3: the latest backtest WITH results — a newer zero-row run never hides it, and is returned beside it as latestAttempt with its reason', () => {
    const complete = (runId: number, summary: Record<string, unknown>) => completeStrategyRun(runId, { summary, finishedAt: '2026-11-12T22:31:00Z' })
    // Only zero-row runs: the latest of them, with its reason; no attempt beside it (it IS the attempt).
    const empty1 = newRun('backtest', { asOf: '2026-11-10' })
    complete(empty1, { reason: 'No decision backtest: no ZC contract bars' })
    const empty2 = newRun('backtest', { asOf: '2026-11-11' })
    complete(empty2, { reason: 'No decision backtest: no demand path' })
    expect(latestStrategyBacktests('corn')).toEqual({ run: expect.objectContaining({ id: empty2 }), results: [], latestAttempt: null })
    // A run with rows: it is the result, whatever its age against the zero-row runs before it.
    const good = newRun('backtest', { asOf: '2026-11-11' })
    insertStrategyBacktests(good, [result('ratable'), result('ladder_model')])
    complete(good, { reason: null })
    expect(latestStrategyBacktests('corn')).toEqual({ run: expect.objectContaining({ id: good }), results: [result('ratable'), result('ladder_model')], latestAttempt: null })
    // A newer succeeded run that stored no rows: the rows stay; the newer run is the attempt, its reason beside.
    const lost = newRun('backtest', { asOf: '2026-11-12' })
    complete(lost, { reason: 'No decision backtest: the landed path of corn holds no decision month' })
    const read = latestStrategyBacktests('corn')!
    expect(read.run.id).toBe(good)
    expect(read.results).toEqual([result('ratable'), result('ladder_model')])
    expect(read.latestAttempt).toEqual({ run: expect.objectContaining({ id: lost, asOf: '2026-11-12', status: 'succeeded' }), reason: 'No decision backtest: the landed path of corn holds no decision month' })
    // Newer follows the as-of first: a zero-row run computed later for an EARLIER as-of is not a newer attempt.
    const backdated = newRun('backtest', { asOf: '2026-11-01' })
    complete(backdated, { reason: 'backdated' })
    expect(latestStrategyBacktests('corn')!.latestAttempt!.run.id).toBe(lost)
    // A failed or still running newer run never counts, as a result or as an attempt.
    const failedRun = newRun('backtest', { asOf: '2026-11-13' })
    failStrategyRun(failedRun, 'boom')
    newRun('backtest', { asOf: '2026-11-14' })
    expect(latestStrategyBacktests('corn')).toMatchObject({ run: { id: good }, latestAttempt: { run: { id: lost } } })
    // A zero-row run that gives no reason is said explicitly.
    const silent = newRun('backtest', { asOf: '2026-11-15' })
    complete(silent, {})
    expect(latestStrategyBacktests('corn')!.latestAttempt).toEqual({ run: expect.objectContaining({ id: silent }), reason: `strategy backtest #${silent} (as of 2026-11-15) succeeded without results and states no reason` })
    // A newer run with rows supersedes both: no attempt beside it.
    const fresh = newRun('backtest', { asOf: '2026-11-16' })
    insertStrategyBacktests(fresh, [result('ladder_time')])
    complete(fresh, {})
    expect(latestStrategyBacktests('corn')).toEqual({ run: expect.objectContaining({ id: fresh }), results: [result('ladder_time')], latestAttempt: null })
    // The tag filter holds for both reads; another line is untouched.
    expect(latestStrategyBacktests('corn', { tag: 'DEMO' })).toBeNull()
    const demo = newRun('backtest', { asOf: '2026-11-20', tag: 'DEMO' })
    complete(demo, { reason: 'demo: no rows' })
    expect(latestStrategyBacktests('corn', { tag: 'DEMO' })).toMatchObject({ run: { id: demo }, results: [], latestAttempt: null })
    expect(latestStrategyBacktests('corn', { tag: 'live' })).toMatchObject({ run: { id: fresh }, latestAttempt: null })
    // Untagged, the DEMO zero-row run is the line's newest: the attempt beside the live rows.
    expect(latestStrategyBacktests('corn')).toMatchObject({ run: { id: fresh }, latestAttempt: { run: { id: demo }, reason: 'demo: no rows' } })
    expect(latestStrategyBacktests('soymeal')).toBeNull()
  })

  it('refuses rows that do not belong to the run or break the frozen shape, storing none of the batch', () => {
    const runId = newRun('backtest', { tag: 'DEMO' })
    const err = (rows: unknown[], id = runId) => caught(() => insertStrategyBacktests(id, rows as StrategyBacktestResult[])).message
    const bad = (over: Record<string, unknown>) => err([result('ratable'), { ...result('ladder_model'), ...over }])
    expect(bad({ strategy: 'ratable' })).toMatch(/repeats the strategy ratable of results\[0\]/)
    expect(bad({ commodity: 'soymeal' })).toMatch(/results\[1\]\.commodity is soymeal; run \d+ is a corn run/)
    expect(bad({ strategy: 'momentum' })).toMatch(/strategy/)
    expect(bad({ periodFrom: '2026-11' })).toMatch(/periodFrom 2026-11 is after periodTo 2026-10/)
    expect(bad({ periodTo: '2026-10-31' })).toMatch(/periodTo: expected a month/)
    expect(bad({ achievedPhpPerT: Number.NaN })).toMatch(/achievedPhpPerT/)
    expect(bad({ savingPhpPerT: { mean: 1, ciLo: 3, ciHi: 2 } })).toMatch(/ciLo 3 is above ciHi 2/)
    expect(bad({ pBeatRatable: 1.2 })).toMatch(/pBeatRatable: expected a probability/)
    expect(bad({ permutation: { pValue: 0.03, nullMean: 1, null95: 2, nShifts: 12.5 } })).toMatch(/permutation\.nShifts/)
    expect(bad({ turnover: -1 })).toMatch(/turnover/)
    expect(bad({ regimes: [{ name: '', months: 1, savingExRegime: null }] })).toMatch(/regimes\[0\]\.name/)
    expect(bad({ path: [{ month: '2026-10', achieved: 1, ratable: Number.NaN, coverage: 0.5 }] })).toMatch(/path\[0\]\.ratable/)
    expect(bad({ modeledComponents: [''] })).toMatch(/modeledComponents\[0\]/)
    expect(readStrategyBacktests(runId)).toEqual([])
    expect(err([result('ratable')], newRun())).toMatch(/is a recommend run; these rows belong to a backtest run/)
    expect(insertStrategyBacktests(runId, [result('ratable')])).toBe(1)
    expect((db.prepare(`SELECT tag FROM proc_strategy_backtests WHERE run_id = ?`).get(runId) as { tag: string }).tag).toBe('DEMO')
  })
})

// ---------------------------------------------------------------------------
// LP runs and window checks
// ---------------------------------------------------------------------------

describe('LP runs', () => {
  it('stores solves with or without a run (the run gives its tag and as-of) and reads the latest per species', () => {
    const lp = newRun('lp', { tag: 'DEMO' })
    const solve = insertLpRun({ runId: lp, species: 'poultry', asOf: AS_OF, inputs: { corn: 18_900, wheat: 18_500 }, solution: { corn: 0.55, wheat: 0.1 }, shadowPrices: [{ constraint: 'me', value: 0.12 }], breakevens: { wheat: 17_930 }, status: 'optimal', createdAt: '2026-11-12T22:40:00Z' })
    expect(solve).toEqual({ id: solve.id, runId: lp, species: 'poultry', asOf: AS_OF, inputs: { corn: 18_900, wheat: 18_500 }, solution: { corn: 0.55, wheat: 0.1 }, shadowPrices: [{ constraint: 'me', value: 0.12 }], breakevens: { wheat: 17_930 }, status: 'optimal', tag: 'DEMO', createdAt: '2026-11-12T22:40:00Z' })
    const standalone = insertLpRun({ runId: null, species: 'poultry', asOf: AS_OF, inputs: [], solution: null, shadowPrices: null, breakevens: null, status: 'infeasible' })
    expect(standalone).toMatchObject({ runId: null, tag: 'live', solution: null, status: 'infeasible' })
    expect(getLpRun(solve.id)).toEqual(solve)
    expect(latestLpRun('poultry')?.id).toBe(standalone.id)
    expect(latestLpRun('poultry', { status: 'optimal' })?.id).toBe(solve.id)
    expect(latestLpRun('swine')).toBeNull()

    const err = (over: Record<string, unknown>) => caught(() => insertLpRun({ runId: null, species: 'swine', asOf: AS_OF, inputs: {}, solution: null, shadowPrices: null, breakevens: null, status: 'failed', ...over })).message
    expect(err({ status: 'optimal' })).toMatch(/an optimal solve carries its solution/)
    expect(err({ status: 'unbounded' })).toMatch(/status/)
    expect(err({ inputs: null })).toMatch(/inputs/)
    expect(err({ inputs: { corn: Number.NaN } })).toMatch(/inputs\.corn: expected a finite number/)
    expect(err({ species: '' })).toMatch(/species/)
    expect(err({ runId: lp, asOf: '2026-11-11' })).toMatch(/run \d+ computes as of 2026-11-12/)
    expect(err({ runId: lp, tag: 'live' })).toMatch(/tag live differs from run \d+'s DEMO/)
    expect(err({ runId: newRun() })).toMatch(/is a recommend run; these rows belong to a lp run/)
    expect(latestLpRun('swine')).toBeNull()
  })
})

describe('window checks', () => {
  const check = (over: Partial<WindowCheckInput> = {}): WindowCheckInput => ({
    cacheKey: 'a1b2c3d4e5f60718',
    commodity: 'corn',
    windowId: '2027-03:layer',
    recommendationId: null,
    model: 'anthropic/claude-sonnet-4.6',
    fallback: false,
    promptVersion: 1,
    status: 'succeeded',
    response: { stance: 'layer', thesis: 'Value and carry agree.', supporting: [{ text: 'percentile 27th', evidence: 'value · 27th', onData: true }] },
    context: [{ name: 'WASDE', present: true, asOf: '2026-11-10' }],
    rawText: '{"stance":"layer"}',
    error: null,
    tokens: 6_400,
    costUsd: 0.041,
    unsupportedCount: 0,
    serverAsOf: '2026-11-11',
    ...over,
  })

  it('stores one row per generation and finds the fresh check model-agnostically, ignoring failed rows', () => {
    const first = insertWindowCheck(check({ createdAt: '2026-11-12T08:00:00Z' }))
    expect(first).toEqual({ id: first.id, ...check(), tag: 'live', createdAt: '2026-11-12T08:00:00Z' })
    expect(getWindowCheck(first.id)).toEqual(first)
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-03:layer', serverAsOf: '2026-11-11' })?.id).toBe(first.id)
    const failed = insertWindowCheck(check({ status: 'failed', response: null, error: 'timeout after 90 s', costUsd: 0.002 }))
    expect(failed).toMatchObject({ status: 'failed', response: null, error: 'timeout after 90 s' })
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-03:layer', serverAsOf: '2026-11-11' })?.id).toBe(first.id)
    const otherModel = insertWindowCheck(check({ model: 'anthropic/claude-haiku-4.5', fallback: true }))
    expect(otherModel.fallback).toBe(true)
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-03:layer', serverAsOf: '2026-11-11' })?.id).toBe(otherModel.id)
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-03:layer', serverAsOf: '2026-11-12' })).toBeNull()
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-04:layer', serverAsOf: '2026-11-11' })).toBeNull()
    const undated = insertWindowCheck(check({ serverAsOf: null }))
    expect(findFreshWindowCheck({ commodity: 'corn', windowId: '2027-03:layer', serverAsOf: null })?.id).toBe(undated.id)
    const newerDay = insertWindowCheck(check({ serverAsOf: '2026-11-12' }))
    insertWindowCheck(check({ serverAsOf: '2026-11-13', status: 'failed', response: null, error: 'no key' }))
    expect(findLatestWindowCheck('corn', '2027-03:layer')?.id).toBe(newerDay.id)
    expect(findLatestWindowCheck('soymeal', '2027-03:layer')).toBeNull()
  })

  it('takes the tag of the recommendation it read, refuses a recommendation of another line and malformed rows', () => {
    const runId = newRun('recommend', { tag: 'DEMO' })
    const [layer] = insertRecommendations(runId, [LAYER])
    expect(insertWindowCheck(check({ recommendationId: layer.id })).tag).toBe('DEMO')
    expect(insertWindowCheck(check({ recommendationId: layer.id, tag: 'live' })).tag).toBe('live')
    const err = (over: Partial<WindowCheckInput>) => caught(() => insertWindowCheck(check(over))).message
    expect(err({ recommendationId: layer.id, commodity: 'soymeal' })).toMatch(/recommendation \d+ is corn, not soymeal/)
    expect(err({ recommendationId: 4242 })).toMatch(/recommendation 4242 does not exist/)
    expect(err({ response: null })).toMatch(/a succeeded check carries its response/)
    expect(err({ status: 'failed', response: null, error: null })).toMatch(/a failed check says why/)
    expect(err({ response: { score: Number.NaN } })).toMatch(/response\.score: expected a finite number/)
    expect(err({ costUsd: -1 })).toMatch(/costUsd/)
    expect(err({ tokens: 1.5 })).toMatch(/tokens/)
    expect(err({ promptVersion: 0 })).toMatch(/promptVersion/)
    expect(err({ context: {} as never })).toMatch(/context: expected an array/)
    expect(err({ windowId: '' })).toMatch(/windowId/)
    expect(err({ fallback: 1 as never })).toMatch(/fallback: expected a boolean/)
    expect(err({ status: 'pending' as never })).toMatch(/status/)
  })
})

// ---------------------------------------------------------------------------
// The demo clear (server/procurement/repo.ts TAGGED_TABLES)
// ---------------------------------------------------------------------------

describe('demo clear', () => {
  it('counts and removes a DEMO strategy run with its rows and the DEMO approval and decision it links, and never a live row', () => {
    const approval = approvalOf('DEMO')
    const decision = decisionOf('DEMO', 'corn', approval)
    const demoRun = newRun('recommend', { tag: 'DEMO' })
    const [linked, other] = insertRecommendations(demoRun, [LAYER, WAIT])
    done(demoRun)
    linkRecommendation(linked.id, { approvalId: approval, decisionId: decision })
    const demoBacktest = newRun('backtest', { tag: 'DEMO' })
    insertStrategyBacktests(demoBacktest, STRATEGY_IDS.map((s) => result(s)))
    const demoLp = newRun('lp', { tag: 'DEMO' })
    insertLpRun({ runId: demoLp, species: 'poultry', asOf: AS_OF, inputs: {}, solution: null, shadowPrices: null, breakevens: null, status: 'infeasible' })
    const demoCheck = insertWindowCheck({ cacheKey: 'k1', commodity: 'corn', windowId: '2027-03:layer', recommendationId: linked.id, model: 'm', fallback: false, promptVersion: 1, status: 'succeeded', response: {}, context: [], rawText: null, error: null, tokens: null, costUsd: 0.04, unsupportedCount: 0, serverAsOf: '2026-11-11' })
    const liveCheck = insertWindowCheck({ cacheKey: 'k2', commodity: 'corn', windowId: '2027-09:wait', recommendationId: other.id, model: 'm', fallback: false, promptVersion: 1, status: 'succeeded', response: {}, context: [], rawText: null, error: null, tokens: null, costUsd: 0.04, unsupportedCount: 0, serverAsOf: '2026-11-11', tag: 'live' })
    const liveRun = newRun()
    const [liveRec] = insertRecommendations(liveRun, [LAYER])
    done(liveRun)

    expect(demoCounts()).toMatchObject({ proc_strategy_runs: 3, proc_recommendations: 2, proc_strategy_backtests: STRATEGY_IDS.length, proc_lp_runs: 1, proc_approvals: 1, proc_decisions: 1 })
    // The window checks are a spend ledger (the monthly AI cap sums them): never counted as demo rows, never cleared.
    expect(demoCounts()).not.toHaveProperty('proc_window_checks')
    const deleted = deleteDemoRows()
    expect(deleted).toMatchObject({ proc_recommendations: 2, proc_strategy_backtests: STRATEGY_IDS.length, proc_lp_runs: 1, proc_strategy_runs: 3, proc_decisions: 1, proc_approvals: 1 })
    expect(deleted).not.toHaveProperty('proc_window_checks')
    expect(Object.entries(demoCounts()).filter(([t, n]) => n > 0 && t !== 'proc_audit_log')).toEqual([])
    expect(getRecommendation(linked.id)).toBeNull()
    expect(getStrategyRun(demoRun)).toBeNull()
    expect(getRecommendation(liveRec.id)).not.toBeNull()
    expect(latestRecommendations('corn')?.run.id).toBe(liveRun)
    // Both billed rows stay, each without its deleted card; the DEMO one keeps its tag.
    expect(getWindowCheck(demoCheck.id)).toMatchObject({ recommendationId: null, tag: 'DEMO', costUsd: 0.04 })
    expect(getWindowCheck(liveCheck.id)).toMatchObject({ recommendationId: null, tag: 'live', costUsd: 0.04 })
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('names the live rows that would block it — a live recommendation linked to DEMO rows, a live row of a DEMO run — and deletes nothing', () => {
    const approval = approvalOf('DEMO')
    const decision = decisionOf('DEMO', 'corn', approval)
    const liveRun = newRun()
    const [rec] = insertRecommendations(liveRun, [LAYER])
    linkRecommendation(rec.id, { approvalId: approval, decisionId: decision })
    const demoRun = newRun('recommend', { tag: 'DEMO' })
    // A live child of a DEMO run cannot come through the repository (rows take their run's tag): written raw.
    db.prepare(`INSERT INTO proc_strategy_backtests (run_id, commodity, strategy, period_from, period_to, metrics, path, modeled_components, tag) VALUES (?, 'corn', 'ratable', '2014-05', '2026-10', '{}', '[]', '[]', 'live')`).run(newRun('backtest', { tag: 'DEMO' }))
    const err = caught(() => deleteDemoRows())
    expect(err).toBeInstanceOf(ProcInvariantError)
    expect(err.message).toMatch(new RegExp(`proc_recommendations linked to DEMO approvals: ${rec.id}`))
    expect(err.message).toMatch(new RegExp(`proc_recommendations linked to DEMO decisions: ${rec.id}`))
    expect(err.message).toMatch(/live rows of DEMO strategy runs: backtest \d+/)
    expect(demoCounts()).toMatchObject({ proc_approvals: 1, proc_decisions: 1, proc_strategy_runs: 2 })
    expect(getStrategyRun(demoRun)).not.toBeNull()
    expect(getRecommendation(rec.id)?.approvalId).toBe(approval)
  })
})
