// Repositories of the Commodity Procurement module: the ONLY place that reads or writes the
// proc_* tables of migrations 080–084 (the 085 data tables — proc_releases, proc_release_calendar,
// proc_documents — are owned by data/repo.ts; ensureProcurement() calls its ensureCalendar()).
// Row ↔ type mappers parse the JSON columns and translate
// snake_case ↔ camelCase; every function uses getDb(). Decisions a reader must know:
// - The audit log is a hash chain: row_hash = sha256((prev_hash ?? '') + '|' + canonical JSON of
//   the row's fields). The before/after/context columns store the SAME canonical JSON that was
//   hashed (sorted keys, undefined → null), so verifyChain() can re-read and recompute every row;
//   a plain JSON.stringify would drop undefined keys and break a legitimate row. verifyChain()
//   parses strictly (a non-JSON column is a broken row); listAudit() falls back to the raw text.
// - Upserts conflict on the natural key the migration declares (requirements, inventory, budgets,
//   marks, fx forwards) and on `id` elsewhere; an id that collides with a different natural key is
//   a caller bug and throws.
// - Tags. A DEMO write never replaces a live row: the sourced reference tables (tariffs, freight
//   routes, landed params, fx forwards, policy events) and proc_requirements refuse it with a
//   ProcInvariantError (the DO UPDATE is skipped, so the live row is untouched); a live write over a
//   DEMO row promotes it. On the other natural-key tables (budgets, inventory, marks, marks_group,
//   price snapshots) and the id-keyed book the LAST WRITER owns the row and its tag, so the demo
//   seed and the mark job must never write a DEMO row on a key live data holds.
// - A SQLite constraint failure (CHECK, UNIQUE, FOREIGN KEY, NOT NULL, trigger) in a write is
//   rethrown as a ProcInvariantError carrying the SQLite code, never a raw SqliteError.
// - ensure* functions are idempotent; ensureProcurement() runs them once per CONNECTION (db
//   identity, not a boolean), so a useTestDb() swap re-seeds. Reads of spec-derived and reference
//   tables and every write that references them call it, so a fresh database answers without a
//   boot hook. The "done" flag is set only outside a transaction, so a caller that writes many rows
//   inside one transaction should call ensureProcurement() once before opening it (inside it the
//   cheap INSERT OR IGNOREs re-run on every write).
// - Governed writes (approvals, transitions) are audited by governance.ts inside its own
//   transaction; the status setters, policy appends and coefficient patches here audit themselves.
//   updated_at is owned by the repo: every update stamps it (the caller's value is kept on insert).
import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import type { z } from 'zod'
import { getDb } from '../db/client.js'
import {
  BUSINESS_UNITS,
  DEFAULT_COEFFICIENTS,
  DEFAULT_POLICY,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  isPersona,
  policyInputSchema,
  type Actor,
  type Alert,
  type AlertKind,
  type Advice,
  type Approval,
  type ApprovalSubject,
  type AuditVerifyResponse,
  type BudgetRow,
  type BusinessUnit,
  type BusinessUnitId,
  type CfarResult,
  type Coefficient,
  type Contract,
  type ContractStatus,
  type CoverageLadder,
  type Decision,
  type DecisionOutcome,
  type Derivation,
  type ExposureView,
  type Fixation,
  type FreightRoute,
  type Hedge,
  type HedgeCloseReason,
  type HedgeStatus,
  type HorizonBand,
  type Inventory,
  type LandedCostResult,
  type LandedParams,
  type PriceBasis,
  type PriceSnapshot,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcPolicy,
  type ProcPolicyVersion,
  type ProcState,
  type RequirementLine,
  type RequirementSource,
  type ScalePrior,
  type Supplier,
  type TariffRate,
  type coefficientPatchSchema,
} from '../../shared/procurement.js'
import type { AssetId } from '../../shared/universe.js'
import { ensureCalendar } from './data/repo.js'
import { FREIGHT_ROUTES, FX_FORWARDS, LANDED_PARAMS, POLICY_EVENTS, TARIFF_ROWS, type FxForwardRow, type PolicyEvent, type PolicyEventKind } from './reference-data.js'

export type ProcTag = 'live' | 'DEMO'

/** A row the caller named does not exist (routers answer 404). */
export class ProcNotFoundError extends Error {}
/**
 * A book or tag invariant would break (a fixation beyond the contract quantity, a DEMO write on a
 * live row, live rows referencing the DEMO rows being cleared), or SQLite rejected a write: `code`
 * is then the SQLite constraint code (SQLITE_CONSTRAINT_CHECK, _UNIQUE, _FOREIGNKEY, _NOTNULL,
 * _TRIGGER …) so a router can answer 400 for a CHECK and 409 otherwise.
 */
export class ProcInvariantError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message)
  }
}

const NOW_SQL = `strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
const nowIso = (): string => new Date().toISOString()
const json = (x: unknown): string | null => (x == null ? null : JSON.stringify(x))
const parse = <T>(s: string | null | undefined, fallback: T): T => (s == null ? fallback : (JSON.parse(s) as T))
const flag = (b: boolean | null | undefined): number | null => (b == null ? null : b ? 1 : 0)
const isActor = (x: string): x is Actor => x === 'admin' || x === 'system' || isPersona(x)

/** Run a write; a SQLite constraint failure becomes a ProcInvariantError that keeps the message and the code. */
function guarded<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof Database.SqliteError && err.code.startsWith('SQLITE_CONSTRAINT')) throw new ProcInvariantError(err.message, err.code)
    throw err
  }
}

/** Appended to a DO UPDATE: the existing live row is left untouched (changes = 0) when the incoming row is DEMO. */
const noDowngrade = (table: string): string => `WHERE NOT (${table}.tag = 'live' AND excluded.tag = 'DEMO')`

/** The upsert wrote nothing because the DO UPDATE was skipped by `noDowngrade`. */
function assertWritten(changes: number, table: string, key: string): void {
  if (changes === 0) throw new ProcInvariantError(`${table} ${key} is a live row; a DEMO write may not replace it`)
}

/**
 * WHERE builder with positional placeholders (the house style of portfolio/repo.ts, named).
 * `oneOf` follows SQL: an omitted list is no filter, an EMPTY list matches no row (`IN ()`).
 */
class Filter {
  readonly args: unknown[] = []
  private readonly clauses: string[] = []
  add(clause: string, ...values: unknown[]): this {
    this.clauses.push(clause)
    this.args.push(...values)
    return this
  }
  oneOf(column: string, values: readonly string[] | undefined): this {
    if (values) {
      this.clauses.push(`${column} IN (${values.map(() => '?').join(', ')})`)
      this.args.push(...values)
    }
    return this
  }
  get sql(): string {
    return this.clauses.length ? `WHERE ${this.clauses.join(' AND ')}` : ''
  }
}

/** Run `fn` inside one SQLite transaction (nested calls become savepoints); a throw rolls back. */
export function withTransaction<T>(fn: () => T): T {
  return getDb().transaction(fn)()
}

// ---------------------------------------------------------------------------
// Ensure (idempotent seeds of the spec-derived and sourced reference rows)
// ---------------------------------------------------------------------------

/** Fill the descriptive columns of proc_commodities from the shared spec (the ids are seeded by migration 080). */
export function ensureCommodities(): void {
  const stmt = getDb().prepare(
    `INSERT INTO proc_commodities (id, sort, label, asset, price_basis, hs_code, hedgeable, sub_line_of)
     VALUES (@id, @sort, @label, @asset, @priceBasis, @hsCode, @hedgeable, @subLineOf)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, asset = excluded.asset, price_basis = excluded.price_basis,
       hs_code = excluded.hs_code, hedgeable = excluded.hedgeable, sub_line_of = excluded.sub_line_of`,
  )
  withTransaction(() =>
    PROC_COMMODITY_IDS.forEach((id, i) => {
      const s = PROC_COMMODITIES[id]
      stmt.run({ id, sort: i + 1, label: s.label, asset: s.asset, priceBasis: s.priceBasis, hsCode: s.hsCode, hedgeable: s.hedgeable ? 1 : 0, subLineOf: s.subLineOf ?? null })
    }),
  )
}

/** Upsert the business units of the shared spec into proc_entities. */
export function ensureEntities(): void {
  const stmt = getDb().prepare(
    `INSERT INTO proc_entities (id, name, short, segment, vat_creditable, buys, notes)
     VALUES (@id, @name, @short, @segment, @vatCreditable, @buys, @notes)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, short = excluded.short, segment = excluded.segment,
       vat_creditable = excluded.vat_creditable, buys = excluded.buys, notes = excluded.notes`,
  )
  withTransaction(() => BUSINESS_UNITS.forEach((b) => stmt.run({ id: b.id, name: b.label, short: b.short, segment: b.segment, vatCreditable: b.vatCreditable ? 1 : 0, buys: JSON.stringify(b.buys), notes: b.note })))
}

/** Insert the default coefficients that are missing; an edited value is never overwritten. */
export function ensureCoefficients(): void {
  const stmt = getDb().prepare(
    `INSERT OR IGNORE INTO proc_coefficients (id, label, value, unit, low, high, profile, tier, ask_smc, ask_smc_question, source, source_url, as_of, applies_to)
     VALUES (@id, @label, @value, @unit, @low, @high, @profile, @tier, @askSmc, @askSmcQuestion, @source, @sourceUrl, @asOf, @appliesTo)`,
  )
  withTransaction(() => DEFAULT_COEFFICIENTS.forEach((c) => stmt.run(coefficientParams(c))))
}

/** Seed version 1 from DEFAULT_POLICY when the store is empty; returns the current (highest) version. */
export function ensurePolicy(): ProcPolicyVersion {
  const current = readPolicy('ORDER BY version DESC LIMIT 1')
  if (current) return current
  getDb().prepare(`INSERT INTO proc_policy_versions (version, policy, note, set_by) VALUES (1, ?, ?, 'system')`).run(JSON.stringify(DEFAULT_POLICY), 'default policy (proposal)')
  return readPolicy('ORDER BY version DESC LIMIT 1')!
}

/** INSERT OR IGNORE every sourced row of reference-data.ts with tag 'live'. */
export function ensureReferenceData(): void {
  const db = getDb()
  const tariffs = db.prepare(`INSERT OR IGNORE INTO proc_tariff_rates ${TARIFF_INSERT}`)
  const routes = db.prepare(`INSERT OR IGNORE INTO proc_freight_routes ${ROUTE_INSERT}`)
  const params = db.prepare(`INSERT OR IGNORE INTO proc_landed_params ${PARAMS_INSERT}`)
  const fx = db.prepare(`INSERT OR IGNORE INTO proc_fx_forwards ${FX_INSERT}`)
  const events = db.prepare(`INSERT OR IGNORE INTO proc_policy_events ${EVENT_INSERT}`)
  withTransaction(() => {
    for (const t of TARIFF_ROWS) tariffs.run(tariffParams(t, 'live'))
    for (const r of FREIGHT_ROUTES) routes.run(routeParams(r, 'live'))
    for (const p of LANDED_PARAMS) params.run(landedParamsParams(p, 'live'))
    for (const f of FX_FORWARDS) fx.run(fxParams(f, 'live'))
    for (const e of POLICY_EVENTS) events.run(eventParams(e, 'live'))
  })
}

let ensuredDb: unknown = null

/**
 * Run every ensure function once per connection (a useTestDb() swap re-seeds). The "done" flag is
 * only set outside a transaction: a first call inside a caller's transaction that later rolls back
 * would otherwise leave the flag set and the reference tables empty.
 */
export function ensureProcurement(): void {
  const db = getDb()
  if (ensuredDb === db) return
  ensureCommodities()
  ensureEntities()
  ensureCoefficients()
  ensurePolicy()
  ensureReferenceData()
  ensureCalendar()
  if (!db.inTransaction) ensuredDb = db
}

// ---------------------------------------------------------------------------
// Commodities and entities
// ---------------------------------------------------------------------------

/** A proc_commodities row: the frozen id plus the descriptive columns filled from the shared spec. */
export interface CommodityRow {
  id: ProcCommodityId
  sort: number
  label: string | null
  asset: AssetId | null
  priceBasis: PriceBasis | null
  hsCode: string | null
  hedgeable: boolean
  subLineOf: ProcCommodityId | null
}

export function listCommodities(): CommodityRow[] {
  ensureProcurement()
  const rows = getDb().prepare(`SELECT id, sort, label, asset, price_basis AS priceBasis, hs_code AS hsCode, hedgeable, sub_line_of AS subLineOf FROM proc_commodities ORDER BY sort`).all() as (Omit<CommodityRow, 'hedgeable'> & { hedgeable: number })[]
  return rows.map((r) => ({ ...r, hedgeable: r.hedgeable === 1 }))
}

export function listEntities(): BusinessUnit[] {
  ensureProcurement()
  const rows = getDb().prepare(`SELECT id, name AS label, short, segment, vat_creditable AS vatCreditable, buys, notes AS note FROM proc_entities ORDER BY rowid`).all() as (Omit<BusinessUnit, 'vatCreditable' | 'buys'> & { vatCreditable: number; buys: string })[]
  return rows.map((r) => ({ ...r, vatCreditable: r.vatCreditable === 1, buys: parse<ProcCommodityId[]>(r.buys, []) }))
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

const REQ_COLS = `id, entity_id AS entityId, commodity, month, scenario, source, p10, p50, p90, derivation, model_id AS modelId, as_of AS asOf, tag`
type ReqRow = Omit<RequirementLine, 'derivation'> & { derivation: string | null }
const toRequirement = (r: ReqRow): RequirementLine => ({ ...r, derivation: parse<Derivation | null>(r.derivation, null) })

export interface RequirementFilter {
  commodity?: ProcCommodityId
  entityId?: BusinessUnitId
  scenario?: string
  /** Month bounds (YYYY-MM, inclusive); an ISO date is truncated to its month. */
  from?: string
  to?: string
  source?: RequirementSource
  tag?: ProcTag
}

export function listRequirements(f: RequirementFilter = {}): RequirementLine[] {
  const w = new Filter()
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  if (f.scenario) w.add('scenario = ?', f.scenario)
  if (f.from) w.add('month >= ?', f.from.slice(0, 7))
  if (f.to) w.add('month <= ?', f.to.slice(0, 7))
  if (f.source) w.add('source = ?', f.source)
  if (f.tag) w.add('tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${REQ_COLS} FROM proc_requirements ${w.sql} ORDER BY commodity, entity_id, month, source`).all(...w.args) as ReqRow[]).map(toRequirement)
}

/**
 * Insert or, on the natural key (entity, commodity, month, scenario, source), refresh the bands,
 * derivation, model, as-of and tag; the existing row keeps its id. A DEMO row never replaces a
 * live one (ProcInvariantError, nothing of the batch is written). Returns the rows written.
 */
export function upsertRequirements(rows: RequirementLine[]): number {
  ensureProcurement()
  const stmt = getDb().prepare(
    `INSERT INTO proc_requirements (id, entity_id, commodity, month, scenario, source, p10, p50, p90, derivation, model_id, as_of, tag)
     VALUES (@id, @entityId, @commodity, @month, @scenario, @source, @p10, @p50, @p90, @derivation, @modelId, @asOf, @tag)
     ON CONFLICT(entity_id, commodity, month, scenario, source) DO UPDATE SET p10 = excluded.p10, p50 = excluded.p50, p90 = excluded.p90,
       derivation = excluded.derivation, model_id = excluded.model_id, as_of = excluded.as_of, tag = excluded.tag, updated_at = ${NOW_SQL}
     ${noDowngrade('proc_requirements')}`,
  )
  return guarded(() =>
    withTransaction(() => {
      let n = 0
      for (const r of rows) {
        const { changes } = stmt.run({
          id: r.id,
          entityId: r.entityId,
          commodity: r.commodity,
          month: r.month,
          scenario: r.scenario,
          source: r.source,
          p10: r.p10,
          p50: r.p50,
          p90: r.p90,
          derivation: json(r.derivation),
          modelId: r.modelId ?? null,
          asOf: r.asOf,
          tag: r.tag,
        })
        assertWritten(changes, 'proc_requirements', `${r.entityId}/${r.commodity}/${r.month}/${r.scenario}/${r.source}`)
        n += changes
      }
      return n
    }),
  )
}

/** Delete requirement rows by tag, source, commodity and/or entity; refuses an empty filter (never wipes the table by accident). */
export function deleteRequirements(f: { tag?: ProcTag; source?: RequirementSource; commodity?: ProcCommodityId; entityId?: BusinessUnitId }): number {
  const w = new Filter()
  if (f.tag) w.add('tag = ?', f.tag)
  if (f.source) w.add('source = ?', f.source)
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  if (!w.sql) throw new Error('deleteRequirements needs at least one filter')
  return getDb().prepare(`DELETE FROM proc_requirements ${w.sql}`).run(...w.args).changes
}

// ---------------------------------------------------------------------------
// Coefficients
// ---------------------------------------------------------------------------

const COEF_COLS = `id, label, value, unit, low, high, profile, tier, ask_smc AS askSmc, ask_smc_question AS askSmcQuestion, source, source_url AS sourceUrl, as_of AS asOf, applies_to AS appliesTo`
type CoefRow = Omit<Coefficient, 'profile' | 'askSmc' | 'appliesTo'> & { profile: string | null; askSmc: number; appliesTo: string }
const toCoefficient = (r: CoefRow): Coefficient => ({ ...r, profile: parse<number[] | null>(r.profile, null), askSmc: r.askSmc === 1, appliesTo: parse<Coefficient['appliesTo']>(r.appliesTo, []) })

function coefficientParams(c: Coefficient) {
  return {
    id: c.id,
    label: c.label,
    value: c.value,
    unit: c.unit,
    low: c.low ?? null,
    high: c.high ?? null,
    profile: json(c.profile),
    tier: c.tier,
    askSmc: c.askSmc ? 1 : 0,
    askSmcQuestion: c.askSmcQuestion ?? null,
    source: c.source ?? null,
    sourceUrl: c.sourceUrl ?? null,
    asOf: c.asOf ?? null,
    appliesTo: JSON.stringify(c.appliesTo ?? []),
  }
}

export function listCoefficients(): Coefficient[] {
  ensureProcurement()
  return (getDb().prepare(`SELECT ${COEF_COLS} FROM proc_coefficients ORDER BY rowid`).all() as CoefRow[]).map(toCoefficient)
}

export function getCoefficient(id: string): Coefficient | null {
  ensureProcurement()
  const row = getDb().prepare(`SELECT ${COEF_COLS} FROM proc_coefficients WHERE id = ?`).get(id) as CoefRow | undefined
  return row ? toCoefficient(row) : null
}

export type CoefficientPatch = z.output<typeof coefficientPatchSchema>

/** Apply an edit (undefined fields stay, null clears) and audit before/after as entity 'coefficient'. */
export function patchCoefficient(id: string, patch: CoefficientPatch, actor: Actor, reason: string | null = null): Coefficient {
  return withTransaction(() => {
    const before = getCoefficient(id)
    if (!before) throw new ProcNotFoundError(`coefficient ${id} not found`)
    const sets = ['value = @value', `updated_at = ${NOW_SQL}`]
    const params: Record<string, unknown> = { id, value: patch.value }
    const set = (column: string, key: keyof CoefficientPatch, value: unknown) => {
      if (patch[key] === undefined) return
      sets.push(`${column} = @${key}`)
      params[key] = value ?? null
    }
    set('low', 'low', patch.low)
    set('high', 'high', patch.high)
    set('profile', 'profile', json(patch.profile))
    set('tier', 'tier', patch.tier)
    set('ask_smc', 'askSmc', flag(patch.askSmc))
    set('source', 'source', patch.source)
    set('source_url', 'sourceUrl', patch.sourceUrl)
    set('as_of', 'asOf', patch.asOf)
    guarded(() => getDb().prepare(`UPDATE proc_coefficients SET ${sets.join(', ')} WHERE id = @id`).run(params))
    const after = getCoefficient(id)!
    auditProc({ entity: 'coefficient', entityId: id, action: 'update', actorPersona: actor, reason, before, after })
    return after
  })
}

// ---------------------------------------------------------------------------
// Consumption models
// ---------------------------------------------------------------------------

/** How a modeled requirement line is built: a driver × coefficients × seasonality, with its scale prior and horizon band. */
export interface ConsumptionModelSpec {
  driver: { kind: 'constant' | 'series'; annualT?: number; seriesId?: string; unit: string; seasonalityCoefficientId: string | null }
  coefficientIds: string[]
  scalePrior: ScalePrior | null
  horizonBand: HorizonBand
  lossPct: number
  note: string | null
}

export interface ConsumptionModel {
  id: string
  entityId: BusinessUnitId
  commodity: ProcCommodityId
  spec: ConsumptionModelSpec
  tag: ProcTag
  updatedAt: string
}

const MODEL_COLS = `id, entity_id AS entityId, commodity, spec, tag, updated_at AS updatedAt`
type ModelRow = Omit<ConsumptionModel, 'spec'> & { spec: string }
const toModel = (r: ModelRow): ConsumptionModel => ({ ...r, spec: parse<ConsumptionModelSpec>(r.spec, { driver: { kind: 'constant', unit: 't', seasonalityCoefficientId: null }, coefficientIds: [], scalePrior: null, horizonBand: { h1Pct: 0.05, h12Pct: 0.2, h24Pct: 0.3 }, lossPct: 0, note: null }) })

export function listConsumptionModels(f: { entityId?: BusinessUnitId; commodity?: ProcCommodityId; tag?: ProcTag } = {}): ConsumptionModel[] {
  const w = new Filter()
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.tag) w.add('tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${MODEL_COLS} FROM proc_consumption_models ${w.sql} ORDER BY entity_id, commodity, id`).all(...w.args) as ModelRow[]).map(toModel)
}

export function getConsumptionModel(id: string): ConsumptionModel | null {
  const row = getDb().prepare(`SELECT ${MODEL_COLS} FROM proc_consumption_models WHERE id = ?`).get(id) as ModelRow | undefined
  return row ? toModel(row) : null
}

export function upsertConsumptionModel(row: Omit<ConsumptionModel, 'updatedAt'>): ConsumptionModel {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_consumption_models (id, entity_id, commodity, spec, tag) VALUES (@id, @entityId, @commodity, @spec, @tag)
         ON CONFLICT(id) DO UPDATE SET entity_id = excluded.entity_id, commodity = excluded.commodity, spec = excluded.spec, tag = excluded.tag, updated_at = ${NOW_SQL}`,
      )
      .run({ id: row.id, entityId: row.entityId, commodity: row.commodity, spec: JSON.stringify(row.spec), tag: row.tag }),
  )
  return getConsumptionModel(row.id)!
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

const BUDGET_COLS = `id, fiscal_year AS fiscalYear, version, commodity, month, budget_usd_t AS budgetUsdT, budget_php_t AS budgetPhpT, fx_assumption AS fxAssumption, components, set_at AS setAt, set_by AS setBy, tag`
type BudgetRowRaw = Omit<BudgetRow, 'components'> & { components: string | null }
const toBudget = (r: BudgetRowRaw): BudgetRow => ({ ...r, components: parse<LandedCostResult | null>(r.components, null) })

export function listBudgets(f: { fiscalYear?: number; version?: number; commodity?: ProcCommodityId; tag?: ProcTag } = {}): BudgetRow[] {
  const w = new Filter()
  if (f.fiscalYear != null) w.add('fiscal_year = ?', f.fiscalYear)
  if (f.version != null) w.add('version = ?', f.version)
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.tag) w.add('tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${BUDGET_COLS} FROM proc_budgets ${w.sql} ORDER BY fiscal_year, version, commodity, month`).all(...w.args) as BudgetRowRaw[]).map(toBudget)
}

/** Highest budget version stored for the fiscal year; 0 when none. */
export function latestBudgetVersion(fiscalYear: number): number {
  const row = getDb().prepare(`SELECT MAX(version) AS v FROM proc_budgets WHERE fiscal_year = ?`).get(fiscalYear) as { v: number | null }
  return row.v ?? 0
}

/** Insert or, on (fiscal year, version, commodity, month), refresh the figures and the tag (last writer owns the row). Returns the rows written. */
export function upsertBudgets(rows: BudgetRow[]): number {
  ensureProcurement()
  const stmt = getDb().prepare(
    `INSERT INTO proc_budgets (id, fiscal_year, version, commodity, month, budget_usd_t, budget_php_t, fx_assumption, components, set_at, set_by, tag)
     VALUES (@id, @fiscalYear, @version, @commodity, @month, @budgetUsdT, @budgetPhpT, @fxAssumption, @components, @setAt, @setBy, @tag)
     ON CONFLICT(fiscal_year, version, commodity, month) DO UPDATE SET budget_usd_t = excluded.budget_usd_t, budget_php_t = excluded.budget_php_t,
       fx_assumption = excluded.fx_assumption, components = excluded.components, set_at = excluded.set_at, set_by = excluded.set_by, tag = excluded.tag`,
  )
  return guarded(() =>
    withTransaction(() =>
      rows.reduce(
        (n, r) =>
          n +
          stmt.run({
            id: r.id,
            fiscalYear: r.fiscalYear,
            version: r.version,
            commodity: r.commodity,
            month: r.month,
            budgetUsdT: r.budgetUsdT,
            budgetPhpT: r.budgetPhpT,
            fxAssumption: r.fxAssumption,
            components: json(r.components),
            setAt: r.setAt,
            setBy: r.setBy,
            tag: r.tag,
          }).changes,
        0,
      ),
    ),
  )
}

/**
 * The budget of a line for a month from the newest plan that holds it: the latest version of the
 * highest fiscal year (versions count per fiscal year, and a fiscal year may straddle the month).
 * With `asOfMax` only the rows set on or before that date (compared on the date part of set_at)
 * are seen, so a backtest or a past-dated mark never reads a budget set after its as-of.
 */
export function budgetFor(commodity: ProcCommodityId, month: string, asOfMax?: string): BudgetRow | null {
  const row = getDb()
    .prepare(`SELECT ${BUDGET_COLS} FROM proc_budgets WHERE commodity = ? AND month = ? AND (? IS NULL OR substr(set_at, 1, 10) <= ?) ORDER BY fiscal_year DESC, version DESC LIMIT 1`)
    .get(commodity, month.slice(0, 7), asOfMax ?? null, asOfMax ?? null) as BudgetRowRaw | undefined
  return row ? toBudget(row) : null
}

// ---------------------------------------------------------------------------
// Policy versions (append-only)
// ---------------------------------------------------------------------------

type PolicyRow = Omit<ProcPolicyVersion, 'policy'> & { policy: string }
const POLICY_COLS = `version, policy, note, set_by AS setBy, set_at AS setAt`

function readPolicy(clause: string, ...args: unknown[]): ProcPolicyVersion | null {
  const row = getDb().prepare(`SELECT ${POLICY_COLS} FROM proc_policy_versions ${clause}`).get(...args) as PolicyRow | undefined
  return row ? { ...row, policy: parse<ProcPolicy>(row.policy, DEFAULT_POLICY) } : null
}

export function currentPolicy(): ProcPolicyVersion {
  ensureProcurement()
  return ensurePolicy()
}

export function policyVersion(version: number): ProcPolicyVersion | null {
  return readPolicy('WHERE version = ?', version)
}

export function listPolicyVersions(): Omit<ProcPolicyVersion, 'policy'>[] {
  ensureProcurement()
  return getDb().prepare(`SELECT version, note, set_by AS setBy, set_at AS setAt FROM proc_policy_versions ORDER BY version`).all() as Omit<ProcPolicyVersion, 'policy'>[]
}

/**
 * Validate with policyInputSchema (throws ZodError), append the next version and audit entity
 * 'policy' / action 'policy_update' with the previous and new version numbers.
 */
export function appendPolicy(policy: ProcPolicy, setBy: Actor | string, note: string | null): ProcPolicyVersion {
  const clean = policyInputSchema.parse(policy)
  return withTransaction(() => {
    const previous = currentPolicy()
    const version = Number(getDb().prepare(`INSERT INTO proc_policy_versions (policy, note, set_by) VALUES (?, ?, ?)`).run(JSON.stringify(clean), note, setBy).lastInsertRowid)
    auditProc({
      entity: 'policy',
      entityId: String(version),
      action: 'policy_update',
      actorPersona: isActor(setBy) ? setBy : 'admin',
      actorNote: isActor(setBy) ? null : setBy,
      reason: note,
      before: previous.version,
      after: version,
    })
    return policyVersion(version)!
  })
}

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------

const SUPPLIER_COLS = `id, name, kind, country, origins, commodities, accredited, notes, source_note AS sourceNote, tag`
type SupplierRow = Omit<Supplier, 'origins' | 'commodities' | 'accredited'> & { origins: string; commodities: string; accredited: number }
const toSupplier = (r: SupplierRow): Supplier => ({ ...r, origins: parse<string[]>(r.origins, []), commodities: parse<ProcCommodityId[]>(r.commodities, []), accredited: r.accredited === 1 })

export function listSuppliers(f: { commodity?: ProcCommodityId; tag?: ProcTag } = {}): Supplier[] {
  const w = new Filter()
  if (f.tag) w.add('tag = ?', f.tag)
  const rows = (getDb().prepare(`SELECT ${SUPPLIER_COLS} FROM proc_suppliers ${w.sql} ORDER BY name`).all(...w.args) as SupplierRow[]).map(toSupplier)
  return f.commodity ? rows.filter((s) => s.commodities.includes(f.commodity!)) : rows
}

export function getSupplier(id: string): Supplier | null {
  const row = getDb().prepare(`SELECT ${SUPPLIER_COLS} FROM proc_suppliers WHERE id = ?`).get(id) as SupplierRow | undefined
  return row ? toSupplier(row) : null
}

/** Insert or replace a supplier by id (the name is unique across suppliers: a second id with the same name is a ProcInvariantError). */
export function upsertSupplier(row: Supplier): Supplier {
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_suppliers (id, name, kind, country, origins, commodities, accredited, notes, source_note, tag)
         VALUES (@id, @name, @kind, @country, @origins, @commodities, @accredited, @notes, @sourceNote, @tag)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, country = excluded.country, origins = excluded.origins,
           commodities = excluded.commodities, accredited = excluded.accredited, notes = excluded.notes, source_note = excluded.source_note, tag = excluded.tag`,
      )
      .run({
        id: row.id,
        name: row.name,
        kind: row.kind,
        country: row.country ?? null,
        origins: JSON.stringify(row.origins ?? []),
        commodities: JSON.stringify(row.commodities ?? []),
        accredited: row.accredited ? 1 : 0,
        notes: row.notes ?? null,
        sourceNote: row.sourceNote ?? null,
        tag: row.tag,
      }),
  )
  return getSupplier(row.id)!
}

// ---------------------------------------------------------------------------
// Book: contracts, fixations, hedges, inventory
// ---------------------------------------------------------------------------

const CONTRACT_COLS = `id, entity_id AS entityId, commodity, supplier_id AS supplierId, origin, load_port AS loadPort, discharge_port AS dischargePort, incoterm,
  quantity_t AS quantityT, tolerance_pct AS tolerancePct, shipment_start AS shipmentStart, shipment_end AS shipmentEnd, delivery_month AS deliveryMonth,
  price_type AS priceType, currency, fixed_price AS fixedPrice, basis, futures_root AS futuresRoot, futures_month AS futuresMonth, index_ref AS indexRef,
  fx_rate_locked AS fxRateLocked, quota_bucket AS quotaBucket, status, approval_id AS approvalId, vessel, notes, tag, created_at AS createdAt, updated_at AS updatedAt`

export interface ContractFilter {
  commodity?: ProcCommodityId
  entityId?: BusinessUnitId
  status?: ContractStatus[]
  /** Delivery-month bounds (YYYY-MM, inclusive). */
  deliveryFrom?: string
  deliveryTo?: string
  tag?: ProcTag
}

/**
 * The day's next free book id: CT-20261110-001, HG-20261110-002 … (contracts CT, hedges HG; `taken` holds
 * the ids already in the book). Shared by the router's book creates and the strategy seam's drafts.
 */
export function nextBookId(prefix: 'CT' | 'HG' | 'ST', taken: ReadonlySet<string>): string {
  const day = nowIso().slice(0, 10).replace(/-/g, '')
  for (let n = 1; ; n++) {
    const id = `${prefix}-${day}-${String(n).padStart(3, '0')}`
    if (!taken.has(id)) return id
  }
}

/** Contracts by line, entity, status list (an empty list matches none; omit it for all), delivery window and tag. */
export function listContracts(f: ContractFilter = {}): Contract[] {
  const w = new Filter()
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  w.oneOf('status', f.status)
  if (f.deliveryFrom) w.add('delivery_month >= ?', f.deliveryFrom.slice(0, 7))
  if (f.deliveryTo) w.add('delivery_month <= ?', f.deliveryTo.slice(0, 7))
  if (f.tag) w.add('tag = ?', f.tag)
  return getDb().prepare(`SELECT ${CONTRACT_COLS} FROM proc_contracts ${w.sql} ORDER BY delivery_month, id`).all(...w.args) as Contract[]
}

export function getContract(id: string): Contract | null {
  return (getDb().prepare(`SELECT ${CONTRACT_COLS} FROM proc_contracts WHERE id = ?`).get(id) as Contract | undefined) ?? null
}

function contractParams(c: Contract) {
  const at = nowIso()
  return {
    id: c.id,
    entityId: c.entityId,
    commodity: c.commodity,
    supplierId: c.supplierId ?? null,
    origin: c.origin,
    loadPort: c.loadPort ?? null,
    dischargePort: c.dischargePort ?? null,
    incoterm: c.incoterm,
    quantityT: c.quantityT,
    tolerancePct: c.tolerancePct,
    shipmentStart: c.shipmentStart,
    shipmentEnd: c.shipmentEnd,
    deliveryMonth: c.deliveryMonth,
    priceType: c.priceType,
    currency: c.currency,
    fixedPrice: c.fixedPrice ?? null,
    basis: c.basis ?? null,
    futuresRoot: c.futuresRoot ?? null,
    futuresMonth: c.futuresMonth ?? null,
    indexRef: c.indexRef ?? null,
    fxRateLocked: c.fxRateLocked ?? null,
    quotaBucket: c.quotaBucket,
    status: c.status,
    approvalId: c.approvalId ?? null,
    vessel: c.vessel ?? null,
    notes: c.notes ?? null,
    tag: c.tag,
    createdAt: c.createdAt || at,
    updatedAt: c.updatedAt || at,
  }
}

/** Insert or replace a contract by id: created_at and the caller's updated_at are kept on insert; an update stamps updated_at now (as upsertHedge does). */
export function upsertContract(row: Contract): Contract {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_contracts (id, entity_id, commodity, supplier_id, origin, load_port, discharge_port, incoterm, quantity_t, tolerance_pct, shipment_start, shipment_end,
           delivery_month, price_type, currency, fixed_price, basis, futures_root, futures_month, index_ref, fx_rate_locked, quota_bucket, status, approval_id, vessel, notes, tag, created_at, updated_at)
         VALUES (@id, @entityId, @commodity, @supplierId, @origin, @loadPort, @dischargePort, @incoterm, @quantityT, @tolerancePct, @shipmentStart, @shipmentEnd,
           @deliveryMonth, @priceType, @currency, @fixedPrice, @basis, @futuresRoot, @futuresMonth, @indexRef, @fxRateLocked, @quotaBucket, @status, @approvalId, @vessel, @notes, @tag, @createdAt, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET entity_id = excluded.entity_id, commodity = excluded.commodity, supplier_id = excluded.supplier_id, origin = excluded.origin,
           load_port = excluded.load_port, discharge_port = excluded.discharge_port, incoterm = excluded.incoterm, quantity_t = excluded.quantity_t, tolerance_pct = excluded.tolerance_pct,
           shipment_start = excluded.shipment_start, shipment_end = excluded.shipment_end, delivery_month = excluded.delivery_month, price_type = excluded.price_type, currency = excluded.currency,
           fixed_price = excluded.fixed_price, basis = excluded.basis, futures_root = excluded.futures_root, futures_month = excluded.futures_month, index_ref = excluded.index_ref,
           fx_rate_locked = excluded.fx_rate_locked, quota_bucket = excluded.quota_bucket, status = excluded.status, approval_id = excluded.approval_id, vessel = excluded.vessel,
           notes = excluded.notes, tag = excluded.tag, updated_at = ${NOW_SQL}`,
      )
      .run(contractParams(row)),
  )
  return getContract(row.id)!
}

/** Change a contract's status and audit the change (entity 'contract', before/after = the status). */
export function setContractStatus(id: string, status: ContractStatus, actor: Actor, reason: string | null = null): Contract {
  return withTransaction(() => {
    const before = getContract(id)
    if (!before) throw new ProcNotFoundError(`contract ${id} not found`)
    guarded(() => getDb().prepare(`UPDATE proc_contracts SET status = ?, updated_at = ${NOW_SQL} WHERE id = ?`).run(status, id))
    const after = getContract(id)!
    auditProc({ entity: 'contract', entityId: id, action: 'update', actorPersona: actor, reason, before: { status: before.status }, after: { status }, tag: before.tag })
    return after
  })
}

const FIXATION_COLS = `CAST(id AS TEXT) AS id, contract_id AS contractId, fixed_at AS fixedAt, tonnes, futures_price AS futuresPrice, note`

/** Fixations of one contract, of a set of contracts (an empty set matches none), or all of them, oldest first. */
export function listFixations(contractId?: string | string[]): Fixation[] {
  const w = new Filter()
  if (typeof contractId === 'string') w.add('contract_id = ?', contractId)
  else w.oneOf('contract_id', contractId)
  return getDb().prepare(`SELECT ${FIXATION_COLS} FROM proc_fixations ${w.sql} ORDER BY fixed_at, id`).all(...w.args) as Fixation[]
}

/**
 * Record a futures-leg fixation. The table assigns the id (INTEGER, returned as a string per the
 * hub's Fixation); the fixed tonnes may not exceed the contract quantity plus its tolerance.
 */
export function addFixation(row: Omit<Fixation, 'id'> & { tag?: ProcTag }): Fixation {
  return withTransaction(() => {
    const contract = getContract(row.contractId)
    if (!contract) throw new ProcNotFoundError(`contract ${row.contractId} not found`)
    const fixed = listFixations(row.contractId).reduce((s, f) => s + f.tonnes, 0)
    const cap = contract.quantityT * (1 + contract.tolerancePct)
    if (fixed + row.tonnes > cap + 1e-9) throw new ProcInvariantError(`fixations of ${row.contractId} would reach ${fixed + row.tonnes} t, above the contract's ${cap} t (quantity plus tolerance)`)
    const id = guarded(
      () =>
        getDb()
          .prepare(`INSERT INTO proc_fixations (contract_id, fixed_at, tonnes, futures_price, note, tag) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(row.contractId, row.fixedAt, row.tonnes, row.futuresPrice, row.note ?? null, row.tag ?? contract.tag).lastInsertRowid,
    )
    return getDb().prepare(`SELECT ${FIXATION_COLS} FROM proc_fixations WHERE id = ?`).get(id) as Fixation
  })
}

const HEDGE_COLS = `id, entity_id AS entityId, commodity, instrument, root, contract_month AS contractMonth, side, lots, notional_usd AS notionalUsd, price, strike, premium, delta,
  delta_source AS deltaSource, trade_date AS tradeDate, counterparty, linked_months AS linkedMonths, status, close_price AS closePrice, close_date AS closeDate, approval_id AS approvalId,
  executed_via AS executedVia, hedge_accounted AS hedgeAccounted, doc_threshold_met AS docThresholdMet, ndf_no_preterminate AS ndfNoPreterminate, notes, tag,
  structure_id AS structureId, structure_kind AS structureKind, option_expiry AS optionExpiry, quote_source AS quoteSource, quote_at AS quoteAt, implied_vol AS impliedVol,
  parent_hedge_id AS parentHedgeId, close_reason AS closeReason`
type HedgeRow = Omit<Hedge, 'linkedMonths' | 'hedgeAccounted' | 'docThresholdMet' | 'ndfNoPreterminate'> & { linkedMonths: string; hedgeAccounted: number; docThresholdMet: number | null; ndfNoPreterminate: number }
const toHedge = (r: HedgeRow): Hedge => ({
  ...r,
  linkedMonths: parse<Hedge['linkedMonths']>(r.linkedMonths, []),
  hedgeAccounted: r.hedgeAccounted === 1,
  docThresholdMet: r.docThresholdMet == null ? null : r.docThresholdMet === 1,
  ndfNoPreterminate: r.ndfNoPreterminate === 1,
})

/** Hedges by line, status list (an empty list matches none; omit it for all) and tag. */
export function listHedges(f: { commodity?: ProcCommodityId; status?: HedgeStatus[]; tag?: ProcTag } = {}): Hedge[] {
  const w = new Filter()
  if (f.commodity) w.add('commodity = ?', f.commodity)
  w.oneOf('status', f.status)
  if (f.tag) w.add('tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${HEDGE_COLS} FROM proc_hedges ${w.sql} ORDER BY trade_date, id`).all(...w.args) as HedgeRow[]).map(toHedge)
}

export function getHedge(id: string): Hedge | null {
  const row = getDb().prepare(`SELECT ${HEDGE_COLS} FROM proc_hedges WHERE id = ?`).get(id) as HedgeRow | undefined
  return row ? toHedge(row) : null
}

export function upsertHedge(row: Hedge): Hedge {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_hedges (id, entity_id, commodity, instrument, root, contract_month, side, lots, notional_usd, price, strike, premium, delta, delta_source, trade_date, counterparty,
           linked_months, status, close_price, close_date, approval_id, executed_via, hedge_accounted, doc_threshold_met, ndf_no_preterminate, notes, tag,
           structure_id, structure_kind, option_expiry, quote_source, quote_at, implied_vol, parent_hedge_id, close_reason)
         VALUES (@id, @entityId, @commodity, @instrument, @root, @contractMonth, @side, @lots, @notionalUsd, @price, @strike, @premium, @delta, @deltaSource, @tradeDate, @counterparty,
           @linkedMonths, @status, @closePrice, @closeDate, @approvalId, @executedVia, @hedgeAccounted, @docThresholdMet, @ndfNoPreterminate, @notes, @tag,
           @structureId, @structureKind, @optionExpiry, @quoteSource, @quoteAt, @impliedVol, @parentHedgeId, @closeReason)
         ON CONFLICT(id) DO UPDATE SET entity_id = excluded.entity_id, commodity = excluded.commodity, instrument = excluded.instrument, root = excluded.root, contract_month = excluded.contract_month,
           side = excluded.side, lots = excluded.lots, notional_usd = excluded.notional_usd, price = excluded.price, strike = excluded.strike, premium = excluded.premium, delta = excluded.delta,
           delta_source = excluded.delta_source, trade_date = excluded.trade_date, counterparty = excluded.counterparty, linked_months = excluded.linked_months, status = excluded.status,
           close_price = excluded.close_price, close_date = excluded.close_date, approval_id = excluded.approval_id, executed_via = excluded.executed_via, hedge_accounted = excluded.hedge_accounted,
           doc_threshold_met = excluded.doc_threshold_met, ndf_no_preterminate = excluded.ndf_no_preterminate, notes = excluded.notes, tag = excluded.tag,
           structure_id = excluded.structure_id, structure_kind = excluded.structure_kind, option_expiry = excluded.option_expiry, quote_source = excluded.quote_source,
           quote_at = excluded.quote_at, implied_vol = excluded.implied_vol, parent_hedge_id = excluded.parent_hedge_id, close_reason = excluded.close_reason, updated_at = ${NOW_SQL}`,
      )
      .run({
        id: row.id,
        entityId: row.entityId ?? null,
        commodity: row.commodity,
        instrument: row.instrument,
        root: row.root,
        contractMonth: row.contractMonth,
        side: row.side,
        lots: row.lots,
        notionalUsd: row.notionalUsd ?? null,
        price: row.price,
        strike: row.strike ?? null,
        premium: row.premium ?? null,
        delta: row.delta,
        deltaSource: row.deltaSource,
        tradeDate: row.tradeDate,
        counterparty: row.counterparty ?? null,
        linkedMonths: JSON.stringify(row.linkedMonths ?? []),
        status: row.status,
        closePrice: row.closePrice ?? null,
        closeDate: row.closeDate ?? null,
        approvalId: row.approvalId ?? null,
        executedVia: row.executedVia,
        hedgeAccounted: row.hedgeAccounted ? 1 : 0,
        docThresholdMet: flag(row.docThresholdMet),
        ndfNoPreterminate: row.ndfNoPreterminate ? 1 : 0,
        notes: row.notes ?? null,
        tag: row.tag,
        structureId: row.structureId ?? null,
        structureKind: row.structureKind ?? null,
        optionExpiry: row.optionExpiry ?? null,
        quoteSource: row.quoteSource ?? null,
        quoteAt: row.quoteAt ?? null,
        impliedVol: row.impliedVol ?? null,
        parentHedgeId: row.parentHedgeId ?? null,
        closeReason: row.closeReason ?? null,
      }),
  )
  return getHedge(row.id)!
}

/** Advice on approvals, oldest first (088 proc_advice); one approval's or all. */
export function listAdvice(f: { approvalId?: number } = {}): Advice[] {
  const w = new Filter()
  if (f.approvalId != null) w.add('approval_id = ?', f.approvalId)
  return getDb()
    .prepare(`SELECT id, approval_id AS approvalId, persona, stance, note, tag, created_at AS createdAt FROM proc_advice ${w.sql} ORDER BY id`)
    .all(...w.args) as Advice[]
}

/** Record advice and mirror it in the audit log (entity 'approval', action 'advise'); the approval itself is untouched. Inside the caller's rules (governance.ts advise). */
export function insertAdvice(row: Omit<Advice, 'id' | 'createdAt'>, at?: string): Advice {
  return withTransaction(() => {
    const id = Number(
      guarded(() => getDb().prepare(`INSERT INTO proc_advice (approval_id, persona, stance, note, tag${at ? ', created_at' : ''}) VALUES (?, ?, ?, ?, ?${at ? ', ?' : ''})`).run(row.approvalId, row.persona, row.stance, row.note, row.tag, ...(at ? [at] : [])).lastInsertRowid),
    )
    auditProc({ entity: 'approval', entityId: String(row.approvalId), action: 'advise', actorPersona: row.persona, reason: row.note, before: null, after: { stance: row.stance }, context: { adviceId: id }, tag: row.tag, at })
    return listAdvice({ approvalId: row.approvalId }).find((x) => x.id === id)!
  })
}

/** Store an option's repriced delta as Black-76 (optionPricer.ts refreshOptionDeltas; market data, not audited). */
export function setHedgeDelta(id: string, delta: number): void {
  const d = Math.max(-1, Math.min(1, delta))
  guarded(() => getDb().prepare(`UPDATE proc_hedges SET delta = ?, delta_source = 'black76', updated_at = ${NOW_SQL} WHERE id = ?`).run(d, id))
}

/** Change a hedge's status (optionally recording the close price and date) and audit it (entity 'hedge'). */
export function setHedgeStatus(id: string, status: HedgeStatus, actor: Actor, patch: { closePrice?: number | null; closeDate?: string | null; closeReason?: HedgeCloseReason | null } = {}, reason: string | null = null): Hedge {
  return withTransaction(() => {
    const before = getHedge(id)
    if (!before) throw new ProcNotFoundError(`hedge ${id} not found`)
    const closePrice = patch.closePrice === undefined ? before.closePrice : patch.closePrice
    const closeDate = patch.closeDate === undefined ? before.closeDate : patch.closeDate
    // The reason a position left the book (migration 088), written with its status so the two never disagree.
    const closeReason = patch.closeReason === undefined ? (before.closeReason ?? null) : patch.closeReason
    guarded(() => getDb().prepare(`UPDATE proc_hedges SET status = ?, close_price = ?, close_date = ?, close_reason = ?, updated_at = ${NOW_SQL} WHERE id = ?`).run(status, closePrice, closeDate, closeReason, id))
    const after = getHedge(id)!
    auditProc({
      entity: 'hedge',
      entityId: id,
      action: 'update',
      actorPersona: actor,
      reason,
      before: { status: before.status, closePrice: before.closePrice, closeDate: before.closeDate, closeReason: before.closeReason ?? null },
      after: { status, closePrice, closeDate, closeReason },
      tag: before.tag,
    })
    return after
  })
}

const INVENTORY_COLS = `id, entity_id AS entityId, commodity, as_of AS asOf, location, tonnes, avg_cost_php_t AS avgCostPhpT, source, tag`

export function listInventory(f: { commodity?: ProcCommodityId; entityId?: BusinessUnitId; asOfMax?: string; tag?: ProcTag } = {}): Inventory[] {
  const w = new Filter()
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  if (f.asOfMax) w.add('as_of <= ?', f.asOfMax)
  if (f.tag) w.add('tag = ?', f.tag)
  return getDb().prepare(`SELECT ${INVENTORY_COLS} FROM proc_inventory ${w.sql} ORDER BY as_of, entity_id, commodity, location`).all(...w.args) as Inventory[]
}

/** Insert or, on (entity, commodity, as-of, location), refresh a stock count and its tag (last writer owns the row; the existing id is kept). */
export function upsertInventory(row: Inventory): Inventory {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_inventory (id, entity_id, commodity, as_of, location, tonnes, avg_cost_php_t, source, tag)
         VALUES (@id, @entityId, @commodity, @asOf, @location, @tonnes, @avgCostPhpT, @source, @tag)
         ON CONFLICT(entity_id, commodity, as_of, location) DO UPDATE SET tonnes = excluded.tonnes, avg_cost_php_t = excluded.avg_cost_php_t, source = excluded.source, tag = excluded.tag`,
      )
      .run({ id: row.id, entityId: row.entityId, commodity: row.commodity, asOf: row.asOf, location: row.location, tonnes: row.tonnes, avgCostPhpT: row.avgCostPhpT ?? null, source: row.source, tag: row.tag }),
  )
  return getDb().prepare(`SELECT ${INVENTORY_COLS} FROM proc_inventory WHERE entity_id = ? AND commodity = ? AND as_of = ? AND location = ?`).get(row.entityId, row.commodity, row.asOf, row.location) as Inventory
}

export function deleteInventory(id: string): boolean {
  return getDb().prepare(`DELETE FROM proc_inventory WHERE id = ?`).run(id).changes > 0
}

// ---------------------------------------------------------------------------
// Marks (written by procurement.mark)
// ---------------------------------------------------------------------------

export interface MarkRow {
  id: number
  asOf: string
  commodity: ProcCommodityId
  prices: PriceSnapshot
  coverage: CoverageLadder
  exposure: ExposureView['byCommodity'][number]
  risk: CfarResult['byCommodity'][number] | null
  jobRunId: number | null
  tag: ProcTag
  createdAt: string
}
export type MarkInput = Omit<MarkRow, 'id' | 'createdAt'>

export interface GroupMarkRow {
  asOf: string
  risk: CfarResult
  totals: Record<string, unknown>
  jobRunId: number | null
  tag: ProcTag
  createdAt: string
}

const MARK_COLS = `id, as_of AS asOf, commodity, prices, coverage, exposure, risk, job_run_id AS jobRunId, tag, created_at AS createdAt`
type MarkRowRaw = Omit<MarkRow, 'prices' | 'coverage' | 'exposure' | 'risk'> & { prices: string; coverage: string; exposure: string; risk: string | null }
const toMark = (r: MarkRowRaw): MarkRow => ({
  ...r,
  prices: JSON.parse(r.prices) as PriceSnapshot,
  coverage: JSON.parse(r.coverage) as CoverageLadder,
  exposure: JSON.parse(r.exposure) as MarkRow['exposure'],
  risk: parse<MarkRow['risk']>(r.risk, null),
})

/** Insert or, on (as-of, commodity), replace the day's mark and its tag (last writer owns the row). */
export function upsertMark(row: MarkInput): MarkRow {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_marks (as_of, commodity, prices, coverage, exposure, risk, job_run_id, tag) VALUES (@asOf, @commodity, @prices, @coverage, @exposure, @risk, @jobRunId, @tag)
         ON CONFLICT(as_of, commodity) DO UPDATE SET prices = excluded.prices, coverage = excluded.coverage, exposure = excluded.exposure, risk = excluded.risk, job_run_id = excluded.job_run_id, tag = excluded.tag`,
      )
      .run({ asOf: row.asOf, commodity: row.commodity, prices: JSON.stringify(row.prices), coverage: JSON.stringify(row.coverage), exposure: JSON.stringify(row.exposure), risk: json(row.risk), jobRunId: row.jobRunId ?? null, tag: row.tag }),
  )
  return toMark(getDb().prepare(`SELECT ${MARK_COLS} FROM proc_marks WHERE as_of = ? AND commodity = ?`).get(row.asOf, row.commodity) as MarkRowRaw)
}

export function listMarks(f: { commodity?: ProcCommodityId; from?: string; to?: string } = {}): MarkRow[] {
  const w = new Filter()
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.from) w.add('as_of >= ?', f.from)
  if (f.to) w.add('as_of <= ?', f.to)
  return (getDb().prepare(`SELECT ${MARK_COLS} FROM proc_marks ${w.sql} ORDER BY as_of, commodity`).all(...w.args) as MarkRowRaw[]).map(toMark)
}

export function latestMark(commodity: ProcCommodityId): MarkRow | null {
  const row = getDb().prepare(`SELECT ${MARK_COLS} FROM proc_marks WHERE commodity = ? ORDER BY as_of DESC LIMIT 1`).get(commodity) as MarkRowRaw | undefined
  return row ? toMark(row) : null
}

const GROUP_COLS = `as_of AS asOf, risk, totals, job_run_id AS jobRunId, tag, created_at AS createdAt`
type GroupRowRaw = Omit<GroupMarkRow, 'risk' | 'totals'> & { risk: string; totals: string }
const toGroupMark = (r: GroupRowRaw): GroupMarkRow => ({ ...r, risk: JSON.parse(r.risk) as CfarResult, totals: parse<Record<string, unknown>>(r.totals, {}) })

/** Insert or, on as-of, replace the group mark and its tag (last writer owns the row). */
export function upsertGroupMark(row: Omit<GroupMarkRow, 'createdAt'>): GroupMarkRow {
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_marks_group (as_of, risk, totals, job_run_id, tag) VALUES (@asOf, @risk, @totals, @jobRunId, @tag)
         ON CONFLICT(as_of) DO UPDATE SET risk = excluded.risk, totals = excluded.totals, job_run_id = excluded.job_run_id, tag = excluded.tag`,
      )
      .run({ asOf: row.asOf, risk: JSON.stringify(row.risk), totals: JSON.stringify(row.totals ?? {}), jobRunId: row.jobRunId ?? null, tag: row.tag }),
  )
  return toGroupMark(getDb().prepare(`SELECT ${GROUP_COLS} FROM proc_marks_group WHERE as_of = ?`).get(row.asOf) as GroupRowRaw)
}

export function latestGroupMark(): GroupMarkRow | null {
  const row = getDb().prepare(`SELECT ${GROUP_COLS} FROM proc_marks_group ORDER BY as_of DESC LIMIT 1`).get() as GroupRowRaw | undefined
  return row ? toGroupMark(row) : null
}

export function listGroupMarks(from?: string): GroupMarkRow[] {
  return (getDb().prepare(`SELECT ${GROUP_COLS} FROM proc_marks_group WHERE (? IS NULL OR as_of >= ?) ORDER BY as_of`).all(from ?? null, from ?? null) as GroupRowRaw[]).map(toGroupMark)
}

// ---------------------------------------------------------------------------
// Landed-cost reference: tariffs, freight routes, landed params, FX forwards, policy events
// ---------------------------------------------------------------------------

const TARIFF_INSERT = `(id, commodity, hs_code, regime, quota_bucket, rate_pct, valid_from, valid_to, source, source_url, confidence, note, tag)
  VALUES (@id, @commodity, @hsCode, @regime, @quotaBucket, @ratePct, @validFrom, @validTo, @source, @sourceUrl, @confidence, @note, @tag)`
const TARIFF_COLS = `id, commodity, hs_code AS hsCode, regime, quota_bucket AS quotaBucket, rate_pct AS ratePct, valid_from AS validFrom, valid_to AS validTo, source, source_url AS sourceUrl, confidence, note`
type TariffRowRaw = Omit<TariffRate, 'note'> & { note: string | null }
const toTariff = ({ note, ...r }: TariffRowRaw): TariffRate => (note == null ? r : { ...r, note })

function tariffParams(t: TariffRate, tag: ProcTag) {
  return { id: t.id, commodity: t.commodity, hsCode: t.hsCode, regime: t.regime, quotaBucket: t.quotaBucket, ratePct: t.ratePct, validFrom: t.validFrom, validTo: t.validTo ?? null, source: t.source, sourceUrl: t.sourceUrl ?? null, confidence: t.confidence, note: t.note ?? null, tag }
}

export function listTariffs(commodity?: ProcCommodityId): TariffRate[] {
  ensureProcurement()
  const w = new Filter()
  if (commodity) w.add('commodity = ?', commodity)
  return (getDb().prepare(`SELECT ${TARIFF_COLS} FROM proc_tariff_rates ${w.sql} ORDER BY commodity, regime, quota_bucket, valid_from`).all(...w.args) as TariffRowRaw[]).map(toTariff)
}

/** Insert or replace a tariff row by id; a DEMO write on a live id is refused (ProcInvariantError). */
export function upsertTariff(row: TariffRate, tag: ProcTag = 'live'): TariffRate {
  ensureProcurement()
  const { changes } = guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_tariff_rates ${TARIFF_INSERT}
         ON CONFLICT(id) DO UPDATE SET commodity = excluded.commodity, hs_code = excluded.hs_code, regime = excluded.regime, quota_bucket = excluded.quota_bucket, rate_pct = excluded.rate_pct,
           valid_from = excluded.valid_from, valid_to = excluded.valid_to, source = excluded.source, source_url = excluded.source_url, confidence = excluded.confidence, note = excluded.note, tag = excluded.tag
         ${noDowngrade('proc_tariff_rates')}`,
      )
      .run(tariffParams(row, tag)),
  )
  assertWritten(changes, 'proc_tariff_rates', row.id)
  return toTariff(getDb().prepare(`SELECT ${TARIFF_COLS} FROM proc_tariff_rates WHERE id = ?`).get(row.id) as TariffRowRaw)
}

const ROUTE_INSERT = `(id, origin, origin_label, discharge_port, proxy_series, distance_factor, parcel_premium_usd_t, bunker_beta, fixed_usd_t, low_usd_t, high_usd_t, vessel_class, as_of, confidence, note, tag)
  VALUES (@id, @origin, @originLabel, @dischargePort, @proxySeries, @distanceFactor, @parcelPremiumUsdT, @bunkerBeta, @fixedUsdT, @lowUsdT, @highUsdT, @vesselClass, @asOf, @confidence, @note, @tag)`
const ROUTE_COLS = `id, origin, origin_label AS originLabel, discharge_port AS dischargePort, proxy_series AS proxySeries, distance_factor AS distanceFactor, parcel_premium_usd_t AS parcelPremiumUsdT,
  bunker_beta AS bunkerBeta, fixed_usd_t AS fixedUsdT, low_usd_t AS lowUsdT, high_usd_t AS highUsdT, COALESCE(vessel_class, '') AS vesselClass, as_of AS asOf, confidence, note`

function routeParams(r: FreightRoute, tag: ProcTag) {
  return {
    id: r.id,
    origin: r.origin,
    originLabel: r.originLabel,
    dischargePort: r.dischargePort,
    proxySeries: r.proxySeries ?? null,
    distanceFactor: r.distanceFactor,
    parcelPremiumUsdT: r.parcelPremiumUsdT,
    bunkerBeta: r.bunkerBeta ?? null,
    fixedUsdT: r.fixedUsdT ?? null,
    lowUsdT: r.lowUsdT ?? null,
    highUsdT: r.highUsdT ?? null,
    vesselClass: r.vesselClass,
    asOf: r.asOf,
    confidence: r.confidence,
    note: r.note ?? null,
    tag,
  }
}

export function listFreightRoutes(): FreightRoute[] {
  ensureProcurement()
  return getDb().prepare(`SELECT ${ROUTE_COLS} FROM proc_freight_routes ORDER BY origin, id`).all() as FreightRoute[]
}

/** Insert or replace a freight route by id; a DEMO write on a live id is refused (ProcInvariantError). */
export function upsertFreightRoute(row: FreightRoute, tag: ProcTag = 'live'): FreightRoute {
  ensureProcurement()
  const { changes } = guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_freight_routes ${ROUTE_INSERT}
         ON CONFLICT(id) DO UPDATE SET origin = excluded.origin, origin_label = excluded.origin_label, discharge_port = excluded.discharge_port, proxy_series = excluded.proxy_series,
           distance_factor = excluded.distance_factor, parcel_premium_usd_t = excluded.parcel_premium_usd_t, bunker_beta = excluded.bunker_beta, fixed_usd_t = excluded.fixed_usd_t,
           low_usd_t = excluded.low_usd_t, high_usd_t = excluded.high_usd_t, vessel_class = excluded.vessel_class, as_of = excluded.as_of, confidence = excluded.confidence, note = excluded.note, tag = excluded.tag
         ${noDowngrade('proc_freight_routes')}`,
      )
      .run(routeParams(row, tag)),
  )
  assertWritten(changes, 'proc_freight_routes', row.id)
  return getDb().prepare(`SELECT ${ROUTE_COLS} FROM proc_freight_routes WHERE id = ?`).get(row.id) as FreightRoute
}

const PARAMS_INSERT = `(id, commodity, origin, insurance_pct, wharfage_php_t, handling_php_t, port_dues_usd_t, brokerage_php_t, sra_fee_php_t, shrink_pct, inland_php_t, finance_days, finance_rate,
    vat_exempt, vat_note, demurrage_exp_php_t, discharge_rate_t_day, demurrage_usd_day, as_of, source, modeled, tag)
  VALUES (@id, @commodity, @origin, @insurancePct, @wharfagePhpT, @handlingPhpT, @portDuesUsdT, @brokeragePhpT, @sraFeePhpT, @shrinkPct, @inlandPhpT, @financeDays, @financeRate,
    @vatExempt, @vatNote, @demurrageExpPhpT, @dischargeRateTDay, @demurrageUsdDay, @asOf, @source, @modeled, @tag)`
const PARAMS_COLS = `id, commodity, origin, insurance_pct AS insurancePct, wharfage_php_t AS wharfagePhpT, handling_php_t AS handlingPhpT, port_dues_usd_t AS portDuesUsdT, brokerage_php_t AS brokeragePhpT,
  sra_fee_php_t AS sraFeePhpT, shrink_pct AS shrinkPct, inland_php_t AS inlandPhpT, finance_days AS financeDays, finance_rate AS financeRate, vat_exempt AS vatExempt, vat_note AS vatNote,
  demurrage_exp_php_t AS demurrageExpPhpT, discharge_rate_t_day AS dischargeRateTDay, demurrage_usd_day AS demurrageUsdDay, as_of AS asOf, COALESCE(source, '') AS source, modeled`
type ParamsRowRaw = Omit<LandedParams, 'vatExempt' | 'modeled'> & { vatExempt: number; modeled: number }
const toLandedParams = (r: ParamsRowRaw): LandedParams => ({ ...r, vatExempt: r.vatExempt === 1, modeled: r.modeled === 1 })

function landedParamsParams(p: LandedParams, tag: ProcTag) {
  return {
    id: p.id,
    commodity: p.commodity,
    origin: p.origin ?? null,
    insurancePct: p.insurancePct,
    wharfagePhpT: p.wharfagePhpT,
    handlingPhpT: p.handlingPhpT ?? null,
    portDuesUsdT: p.portDuesUsdT,
    brokeragePhpT: p.brokeragePhpT,
    sraFeePhpT: p.sraFeePhpT,
    shrinkPct: p.shrinkPct,
    inlandPhpT: p.inlandPhpT,
    financeDays: p.financeDays,
    financeRate: p.financeRate,
    vatExempt: p.vatExempt ? 1 : 0,
    vatNote: p.vatNote ?? null,
    demurrageExpPhpT: p.demurrageExpPhpT,
    dischargeRateTDay: p.dischargeRateTDay ?? null,
    demurrageUsdDay: p.demurrageUsdDay ?? null,
    asOf: p.asOf,
    source: p.source,
    modeled: p.modeled ? 1 : 0,
    tag,
  }
}

export function listLandedParams(): LandedParams[] {
  ensureProcurement()
  return (getDb().prepare(`SELECT ${PARAMS_COLS} FROM proc_landed_params ORDER BY commodity, origin`).all() as ParamsRowRaw[]).map(toLandedParams)
}

/** The '<commodity>:<origin>' row, else the '<commodity>:*' row, else null (the caller reports the missing params). */
export function landedParamsFor(commodity: ProcCommodityId, origin: string): LandedParams | null {
  ensureProcurement()
  const stmt = getDb().prepare(`SELECT ${PARAMS_COLS} FROM proc_landed_params WHERE id = ?`)
  const row = (stmt.get(`${commodity}:${origin.toUpperCase()}`) ?? stmt.get(`${commodity}:*`)) as ParamsRowRaw | undefined
  return row ? toLandedParams(row) : null
}

/** Insert or replace a landed-params row by id; a DEMO write on a live id is refused (ProcInvariantError). */
export function upsertLandedParams(row: LandedParams, tag: ProcTag = 'live'): LandedParams {
  ensureProcurement()
  const { changes } = guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_landed_params ${PARAMS_INSERT}
         ON CONFLICT(id) DO UPDATE SET commodity = excluded.commodity, origin = excluded.origin, insurance_pct = excluded.insurance_pct, wharfage_php_t = excluded.wharfage_php_t,
           handling_php_t = excluded.handling_php_t, port_dues_usd_t = excluded.port_dues_usd_t, brokerage_php_t = excluded.brokerage_php_t, sra_fee_php_t = excluded.sra_fee_php_t,
           shrink_pct = excluded.shrink_pct, inland_php_t = excluded.inland_php_t, finance_days = excluded.finance_days, finance_rate = excluded.finance_rate, vat_exempt = excluded.vat_exempt,
           vat_note = excluded.vat_note, demurrage_exp_php_t = excluded.demurrage_exp_php_t, discharge_rate_t_day = excluded.discharge_rate_t_day, demurrage_usd_day = excluded.demurrage_usd_day,
           as_of = excluded.as_of, source = excluded.source, modeled = excluded.modeled, tag = excluded.tag
         ${noDowngrade('proc_landed_params')}`,
      )
      .run(landedParamsParams(row, tag)),
  )
  assertWritten(changes, 'proc_landed_params', row.id)
  return toLandedParams(getDb().prepare(`SELECT ${PARAMS_COLS} FROM proc_landed_params WHERE id = ?`).get(row.id) as ParamsRowRaw)
}

const FX_INSERT = `(as_of, pair, tenor_months, mid, bid, ask, source, indicative, tag) VALUES (@asOf, @pair, @tenorMonths, @mid, @bid, @ask, @source, @indicative, @tag)`
const FX_COLS = `as_of AS asOf, pair, tenor_months AS tenorMonths, mid, bid, ask, source, indicative`
type FxRowRaw = Omit<FxForwardRow, 'indicative'> & { indicative: number }
const toFx = (r: FxRowRaw): FxForwardRow => ({ ...r, indicative: r.indicative === 1 })

function fxParams(f: FxForwardRow, tag: ProcTag) {
  return { asOf: f.asOf, pair: f.pair, tenorMonths: f.tenorMonths, mid: f.mid, bid: f.bid ?? null, ask: f.ask ?? null, source: f.source, indicative: f.indicative ? 1 : 0, tag }
}

/** Every tenor of the latest strip dated on or before `asOfMax` (the latest strip at all when omitted); [] when none. */
export function listFxForwards(asOfMax?: string, pair = 'USDPHP'): FxForwardRow[] {
  ensureProcurement()
  return (
    getDb()
      .prepare(`SELECT ${FX_COLS} FROM proc_fx_forwards WHERE pair = ? AND as_of = (SELECT MAX(as_of) FROM proc_fx_forwards WHERE pair = ? AND (? IS NULL OR as_of <= ?)) ORDER BY tenor_months`)
      .all(pair, pair, asOfMax ?? null, asOfMax ?? null) as FxRowRaw[]
  ).map(toFx)
}

/** Insert or, on (as-of, pair, tenor), replace forward points; a DEMO write on a live point is refused and nothing of the batch is written. Returns the rows written. */
export function upsertFxForwards(rows: FxForwardRow[], tag: ProcTag = 'live'): number {
  ensureProcurement()
  const stmt = getDb().prepare(
    `INSERT INTO proc_fx_forwards ${FX_INSERT}
     ON CONFLICT(as_of, pair, tenor_months) DO UPDATE SET mid = excluded.mid, bid = excluded.bid, ask = excluded.ask, source = excluded.source, indicative = excluded.indicative, tag = excluded.tag
     ${noDowngrade('proc_fx_forwards')}`,
  )
  return guarded(() =>
    withTransaction(() => {
      let n = 0
      for (const r of rows) {
        const { changes } = stmt.run(fxParams(r, tag))
        assertWritten(changes, 'proc_fx_forwards', `${r.asOf}/${r.pair}/${r.tenorMonths}M`)
        n += changes
      }
      return n
    }),
  )
}

const EVENT_INSERT = `(id, kind, commodity, title, effective_from, effective_to, value, source, source_url, confidence, alert_days_before, tag)
  VALUES (@id, @kind, @commodity, @title, @effectiveFrom, @effectiveTo, @value, @source, @sourceUrl, @confidence, @alertDaysBefore, @tag)`
const EVENT_COLS = `id, kind, commodity, title, effective_from AS effectiveFrom, effective_to AS effectiveTo, value, source, source_url AS sourceUrl, confidence, alert_days_before AS alertDaysBefore`
type EventRowRaw = Omit<PolicyEvent, 'value'> & { value: string }
const toEvent = (r: EventRowRaw): PolicyEvent => ({ ...r, value: parse<Record<string, unknown>>(r.value, {}) })

function eventParams(e: PolicyEvent, tag: ProcTag) {
  return {
    id: e.id,
    kind: e.kind,
    commodity: e.commodity ?? null,
    title: e.title,
    effectiveFrom: e.effectiveFrom,
    effectiveTo: e.effectiveTo ?? null,
    value: JSON.stringify(e.value ?? {}),
    source: e.source,
    sourceUrl: e.sourceUrl ?? null,
    confidence: e.confidence,
    alertDaysBefore: e.alertDaysBefore,
    tag,
  }
}

/** Policy events, optionally by kind, commodity (a null-commodity event applies to every line) and a date they are in force on. */
export function listPolicyEvents(f: { kind?: PolicyEventKind; commodity?: ProcCommodityId; activeOn?: string } = {}): PolicyEvent[] {
  ensureProcurement()
  const w = new Filter()
  if (f.kind) w.add('kind = ?', f.kind)
  if (f.commodity) w.add('(commodity = ? OR commodity IS NULL)', f.commodity)
  if (f.activeOn) w.add('effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)', f.activeOn, f.activeOn)
  return (getDb().prepare(`SELECT ${EVENT_COLS} FROM proc_policy_events ${w.sql} ORDER BY effective_from, id`).all(...w.args) as EventRowRaw[]).map(toEvent)
}

/** Insert or replace a policy event by id; a DEMO write on a live id is refused (ProcInvariantError). */
export function upsertPolicyEvent(row: PolicyEvent, tag: ProcTag = 'live'): PolicyEvent {
  ensureProcurement()
  const { changes } = guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_policy_events ${EVENT_INSERT}
         ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, commodity = excluded.commodity, title = excluded.title, effective_from = excluded.effective_from, effective_to = excluded.effective_to,
           value = excluded.value, source = excluded.source, source_url = excluded.source_url, confidence = excluded.confidence, alert_days_before = excluded.alert_days_before, tag = excluded.tag
         ${noDowngrade('proc_policy_events')}`,
      )
      .run(eventParams(row, tag)),
  )
  assertWritten(changes, 'proc_policy_events', row.id)
  return toEvent(getDb().prepare(`SELECT ${EVENT_COLS} FROM proc_policy_events WHERE id = ?`).get(row.id) as EventRowRaw)
}

// ---------------------------------------------------------------------------
// Price snapshots (dated observed prices; the price reader's last, labelled fallback)
// ---------------------------------------------------------------------------

export interface PriceSnapshotRow {
  asOf: string
  symbol: string
  price: number
  source: string
  note: string | null
  tag: ProcTag
}

/** Insert or, on (as-of, symbol), replace an observed price and its tag (last writer owns the row). Returns the rows written. */
export function upsertPriceSnapshots(rows: { asOf: string; symbol: string; price: number; source: string; note?: string | null; tag?: ProcTag }[]): number {
  const stmt = getDb().prepare(
    `INSERT INTO proc_price_snapshots (as_of, symbol, price, source, note, tag) VALUES (@asOf, @symbol, @price, @source, @note, @tag)
     ON CONFLICT(as_of, symbol) DO UPDATE SET price = excluded.price, source = excluded.source, note = excluded.note, tag = excluded.tag`,
  )
  return guarded(() => withTransaction(() => rows.reduce((n, r) => n + stmt.run({ asOf: r.asOf, symbol: r.symbol, price: r.price, source: r.source, note: r.note ?? null, tag: r.tag ?? 'live' }).changes, 0)))
}

/** Snapshot rows by exact as-of, symbol and/or tag (the demo seed checks the keys it is about to write against the live rows); ordered by as-of, symbol. */
export function listPriceSnapshots(f: { asOf?: string; symbol?: string; tag?: ProcTag } = {}): PriceSnapshotRow[] {
  const w = new Filter()
  if (f.asOf) w.add('as_of = ?', f.asOf)
  if (f.symbol) w.add('symbol = ?', f.symbol)
  if (f.tag) w.add('tag = ?', f.tag)
  return getDb().prepare(`SELECT as_of AS asOf, symbol, price, source, note, tag FROM proc_price_snapshots ${w.sql} ORDER BY as_of, symbol`).all(...w.args) as PriceSnapshotRow[]
}

/** The latest snapshot of a symbol dated on or before `asOfMax` (the latest at all when omitted). */
export function latestSnapshot(symbol: string, asOfMax?: string): { asOf: string; price: number; source: string; note: string | null } | null {
  const row = getDb()
    .prepare(`SELECT as_of AS asOf, price, source, note FROM proc_price_snapshots WHERE symbol = ? AND (? IS NULL OR as_of <= ?) ORDER BY as_of DESC LIMIT 1`)
    .get(symbol, asOfMax ?? null, asOfMax ?? null) as { asOf: string; price: number; source: string; note: string | null } | undefined
  return row ?? null
}

/** The newest snapshot date on or before `asOfMax` over the symbols matching a SQLite GLOB (a root's contract months); null when none. */
export function newestSnapshotDate(symbolGlob: string, asOfMax: string): string | null {
  return (getDb().prepare(`SELECT MAX(as_of) AS asOf FROM proc_price_snapshots WHERE symbol GLOB ? AND as_of <= ?`).get(symbolGlob, asOfMax) as { asOf: string | null }).asOf
}

// ---------------------------------------------------------------------------
// Audit log (hash chain)
// ---------------------------------------------------------------------------

/** The fields that are hashed, in the order the chain was specified (the key order itself is irrelevant: canonicalJson sorts). */
export interface AuditPayload {
  entity: string
  entityId: string
  action: ProcAuditEntry['action']
  actorPersona: Actor
  actorNote: string | null
  reason: string | null
  before: unknown
  after: unknown
  context: unknown
  at: string
}

export interface AuditInput {
  entity: string
  entityId: string
  action: ProcAuditEntry['action']
  actorPersona: Actor
  actorNote?: string | null
  reason?: string | null
  before?: unknown
  after?: unknown
  context?: unknown
  tag?: ProcTag
  /** Defaults to now; the demo seed passes a fixed instant so its chain is reproducible. */
  at?: string
}

function canon(x: unknown): unknown {
  if (x === undefined || x === null || typeof x === 'function' || typeof x === 'symbol') return null
  if (x instanceof Date) return x.toISOString()
  if (typeof x !== 'object') return x
  if (Array.isArray(x)) return x.map(canon)
  const src = x as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(src).sort()) out[k] = canon(src[k])
  return out
}

/** Deterministic JSON: object keys sorted recursively, arrays in order, undefined (and functions, symbols) serialised as null, no whitespace. */
export function canonicalJson(x: unknown): string {
  return JSON.stringify(canon(x))
}

/** sha256 hex of `(prevHash ?? '') + '|' + canonicalJson(payload)`: the chain link of one audit row. */
export function hashRow(prevHash: string | null, payload: AuditPayload): string {
  return createHash('sha256')
    .update(`${prevHash ?? ''}|${canonicalJson(payload)}`)
    .digest('hex')
}

const AUDIT_COLS = `id, entity, entity_id AS entityId, action, actor_persona AS actorPersona, actor_note AS actorNote, reason, before, after, context, at, prev_hash AS prevHash, row_hash AS rowHash`
type AuditRowRaw = Omit<ProcAuditEntry, 'before' | 'after' | 'context'> & { before: string | null; after: string | null; context: string | null }
/** A stored payload column: canonical JSON, or (a tampered row) text that is not JSON, returned as is so the log stays readable. */
function parseLoose(s: string | null): unknown {
  try {
    return parse<unknown>(s, null)
  } catch {
    return s
  }
}
const toAudit = (r: AuditRowRaw): ProcAuditEntry => ({ ...r, before: parseLoose(r.before), after: parseLoose(r.after), context: parseLoose(r.context) })
/** The strict reading verifyChain() recomputes from: a non-JSON column throws, which marks the row broken. */
const toAuditStrict = (r: AuditRowRaw): ProcAuditEntry => ({ ...r, before: parse<unknown>(r.before, null), after: parse<unknown>(r.after, null), context: parse<unknown>(r.context, null) })
const payloadOf = (e: ProcAuditEntry): AuditPayload => ({ entity: e.entity, entityId: e.entityId, action: e.action, actorPersona: e.actorPersona, actorNote: e.actorNote, reason: e.reason, before: e.before, after: e.after, context: e.context, at: e.at })

/**
 * Append one audit row chained to the previous one. Call it inside the caller's transaction so
 * the row lands with the mutation it describes (better-sqlite3 is synchronous, so the previous
 * hash read here is the row that precedes this one).
 */
export function auditProc(entry: AuditInput): ProcAuditEntry {
  const db = getDb()
  const last = db.prepare(`SELECT row_hash AS rowHash FROM proc_audit_log ORDER BY id DESC LIMIT 1`).get() as { rowHash: string } | undefined
  const prevHash = last?.rowHash ?? null
  const payload: AuditPayload = {
    entity: entry.entity,
    entityId: entry.entityId,
    action: entry.action,
    actorPersona: entry.actorPersona,
    actorNote: entry.actorNote ?? null,
    reason: entry.reason ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    context: entry.context ?? null,
    at: entry.at ?? nowIso(),
  }
  const stored = (x: unknown) => (x == null ? null : canonicalJson(x))
  const id = db
    .prepare(
      `INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, actor_note, reason, before, after, context, at, prev_hash, row_hash, tag)
       VALUES (@entity, @entityId, @action, @actorPersona, @actorNote, @reason, @before, @after, @context, @at, @prevHash, @rowHash, @tag)`,
    )
    .run({ ...payload, before: stored(payload.before), after: stored(payload.after), context: stored(payload.context), prevHash, rowHash: hashRow(prevHash, payload), tag: entry.tag ?? 'live' }).lastInsertRowid
  return toAudit(db.prepare(`SELECT ${AUDIT_COLS} FROM proc_audit_log WHERE id = ?`).get(id) as AuditRowRaw)
}

/** Audit rows, newest first. */
export function listAudit(f: { entity?: string; entityId?: string; limit?: number } = {}): ProcAuditEntry[] {
  const w = new Filter()
  if (f.entity) w.add('entity = ?', f.entity)
  if (f.entityId) w.add('entity_id = ?', f.entityId)
  return (getDb().prepare(`SELECT ${AUDIT_COLS} FROM proc_audit_log ${w.sql} ORDER BY id DESC LIMIT ?`).all(...w.args, f.limit ?? 200) as AuditRowRaw[]).map(toAudit)
}

/** Recompute the chain from the first row: `brokenAt` is the first id whose hash or previous link does not match, or whose payload columns are not JSON. */
export function verifyChain(): AuditVerifyResponse {
  const rows = getDb().prepare(`SELECT ${AUDIT_COLS} FROM proc_audit_log ORDER BY id`).all() as AuditRowRaw[]
  let prev: string | null = null
  let brokenAt: number | null = null
  for (const r of rows) {
    if (!rowVerifies(r, prev)) {
      brokenAt = r.id
      break
    }
    prev = r.rowHash
  }
  return { ok: brokenAt == null, rows: rows.length, brokenAt, head: rows.length ? rows[rows.length - 1].rowHash : null }
}

function rowVerifies(r: AuditRowRaw, prev: string | null): boolean {
  if (r.prevHash !== prev) return false
  try {
    return r.rowHash === hashRow(prev, payloadOf(toAuditStrict(r)))
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Approvals (state changes are audited by governance.ts in its own transaction)
// ---------------------------------------------------------------------------

const APPROVAL_COLS = `id, subject_type AS subjectType, subject_id AS subjectId, commodity, ladder, notional_php AS notionalPhp, notional_usd AS notionalUsd, volume_t AS volumeT,
  window_start AS windowStart, window_end AS windowEnd, state, required_tier AS requiredTier, maker_persona AS makerPersona, decided_by AS decidedBy, decision_note AS decisionNote,
  policy_version AS policyVersion, policy_breach AS policyBreach, evidence, tag, created_at AS createdAt, updated_at AS updatedAt`
type ApprovalRowRaw = Omit<Approval, 'policyBreach' | 'evidence'> & { policyBreach: number; evidence: string }
const toApproval = (r: ApprovalRowRaw): Approval => ({ ...r, policyBreach: r.policyBreach === 1, evidence: parse<Record<string, unknown>>(r.evidence, {}) })

export type ApprovalInput = Omit<Approval, 'id' | 'createdAt' | 'updatedAt'> & { createdAt?: string }

export function createApproval(row: ApprovalInput): Approval {
  ensureProcurement()
  const id = guarded(
    () =>
      getDb()
        .prepare(
          `INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, notional_usd, volume_t, window_start, window_end, state, required_tier, maker_persona,
             decided_by, decision_note, policy_version, policy_breach, evidence, tag, created_at, updated_at)
           VALUES (@subjectType, @subjectId, @commodity, @ladder, @notionalPhp, @notionalUsd, @volumeT, @windowStart, @windowEnd, @state, @requiredTier, @makerPersona,
             @decidedBy, @decisionNote, @policyVersion, @policyBreach, @evidence, @tag, COALESCE(@createdAt, ${NOW_SQL}), COALESCE(@createdAt, ${NOW_SQL}))`,
        )
        .run({
          subjectType: row.subjectType,
          subjectId: row.subjectId,
          commodity: row.commodity,
          ladder: row.ladder,
          notionalPhp: row.notionalPhp,
          notionalUsd: row.notionalUsd ?? null,
          volumeT: row.volumeT ?? null,
          windowStart: row.windowStart ?? null,
          windowEnd: row.windowEnd ?? null,
          state: row.state,
          requiredTier: row.requiredTier,
          makerPersona: row.makerPersona,
          decidedBy: row.decidedBy ?? null,
          decisionNote: row.decisionNote ?? null,
          policyVersion: row.policyVersion,
          policyBreach: row.policyBreach ? 1 : 0,
          evidence: JSON.stringify(row.evidence ?? {}),
          tag: row.tag,
          createdAt: row.createdAt ?? null,
        }).lastInsertRowid,
  )
  return getApproval(Number(id))!
}

export function getApproval(id: number): Approval | null {
  const row = getDb().prepare(`SELECT ${APPROVAL_COLS} FROM proc_approvals WHERE id = ?`).get(id) as ApprovalRowRaw | undefined
  return row ? toApproval(row) : null
}

/** Approvals by state (one, or a list: an empty list matches none; omit it for all), line, subject and tag. */
export function listApprovals(f: { state?: ProcState | ProcState[]; commodity?: ProcCommodityId; subjectType?: ApprovalSubject; subjectId?: string; tag?: ProcTag } = {}): Approval[] {
  const w = new Filter()
  w.oneOf('state', f.state == null ? undefined : Array.isArray(f.state) ? f.state : [f.state])
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.subjectType) w.add('subject_type = ?', f.subjectType)
  if (f.subjectId) w.add('subject_id = ?', f.subjectId)
  if (f.tag) w.add('tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${APPROVAL_COLS} FROM proc_approvals ${w.sql} ORDER BY id`).all(...w.args) as ApprovalRowRaw[]).map(toApproval)
}

export type ApprovalPatch = Partial<Pick<Approval, 'state' | 'decidedBy' | 'decisionNote' | 'requiredTier' | 'evidence' | 'policyBreach'>>

/** Patch the decision fields: an undefined key keeps the column, null clears it (no audit here: governance.ts audits inside its own transaction). */
export function updateApproval(id: number, patch: ApprovalPatch): Approval {
  const before = getApproval(id)
  if (!before) throw new ProcNotFoundError(`approval ${id} not found`)
  const next = { ...before, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Approval
  guarded(() =>
    getDb()
      .prepare(`UPDATE proc_approvals SET state = ?, decided_by = ?, decision_note = ?, required_tier = ?, evidence = ?, policy_breach = ?, updated_at = ${NOW_SQL} WHERE id = ?`)
      .run(next.state, next.decidedBy ?? null, next.decisionNote ?? null, next.requiredTier, JSON.stringify(next.evidence ?? {}), next.policyBreach ? 1 : 0, id),
  )
  return getApproval(id)!
}

// ---------------------------------------------------------------------------
// Decisions (append-only) and their scored outcomes
// ---------------------------------------------------------------------------

const DECISION_COLS = `d.id, d.as_of AS asOf, d.commodity, d.entity_id AS entityId, d.kind, d.target_month AS targetMonth, d.action, d.tonnes, d.rationale, d.signals,
  d.reference_usd_t AS referenceUsdT, d.reference_php_t AS referencePhpT, d.benchmarks, d.forecast_run_id AS forecastRunId, d.policy_version AS policyVersion, d.approval_id AS approvalId,
  d.override_of AS overrideOf, d.reason_code AS reasonCode, d.tag, d.created_at AS createdAt,
  o.decision_id AS o_decisionId, o.realised_php_t AS o_realisedPhpT, o.realised_usd_t AS o_realisedUsdT, o.vs_ratable_php_t AS o_vsRatablePhpT, o.vs_budget_php_t AS o_vsBudgetPhpT,
  o.vs_curve_php_t AS o_vsCurvePhpT, o.scored_at AS o_scoredAt, o.method AS o_method, o.note AS o_note`
const DECISION_FROM = `FROM proc_decisions d LEFT JOIN proc_decision_outcomes o ON o.decision_id = d.id`
type DecisionRowRaw = Omit<Decision, 'signals' | 'benchmarks' | 'outcome'> & {
  signals: string
  benchmarks: string
  o_decisionId: string | null
  o_realisedPhpT: number | null
  o_realisedUsdT: number | null
  o_vsRatablePhpT: number | null
  o_vsBudgetPhpT: number | null
  o_vsCurvePhpT: number | null
  o_scoredAt: string | null
  o_method: string | null
  o_note: string | null
}

function toDecision(r: DecisionRowRaw): Decision {
  const { o_decisionId, o_realisedPhpT, o_realisedUsdT, o_vsRatablePhpT, o_vsBudgetPhpT, o_vsCurvePhpT, o_scoredAt, o_method, o_note, ...d } = r
  const outcome: DecisionOutcome | null =
    o_decisionId == null
      ? null
      : { decisionId: o_decisionId, realisedPhpT: o_realisedPhpT!, realisedUsdT: o_realisedUsdT!, vsRatablePhpT: o_vsRatablePhpT, vsBudgetPhpT: o_vsBudgetPhpT, vsCurvePhpT: o_vsCurvePhpT, scoredAt: o_scoredAt!, method: o_method!, note: o_note }
  return { ...d, signals: parse<Record<string, unknown>>(d.signals, {}), benchmarks: parse<Decision['benchmarks']>(d.benchmarks, { ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null }), outcome }
}

/** Append a decision (the row's `outcome` is ignored: outcomes arrive through upsertDecisionOutcome once the month is scored). */
export function insertDecision(row: Decision): Decision {
  ensureProcurement()
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_decisions (id, as_of, commodity, entity_id, kind, target_month, action, tonnes, rationale, signals, reference_usd_t, reference_php_t, benchmarks, forecast_run_id,
           policy_version, approval_id, override_of, reason_code, tag, created_at)
         VALUES (@id, @asOf, @commodity, @entityId, @kind, @targetMonth, @action, @tonnes, @rationale, @signals, @referenceUsdT, @referencePhpT, @benchmarks, @forecastRunId,
           @policyVersion, @approvalId, @overrideOf, @reasonCode, @tag, COALESCE(@createdAt, ${NOW_SQL}))`,
      )
      .run({
        id: row.id,
        asOf: row.asOf,
        commodity: row.commodity,
        entityId: row.entityId ?? null,
        kind: row.kind,
        targetMonth: row.targetMonth,
        action: row.action,
        tonnes: row.tonnes,
        rationale: row.rationale,
        signals: JSON.stringify(row.signals ?? {}),
        referenceUsdT: row.referenceUsdT ?? null,
        referencePhpT: row.referencePhpT ?? null,
        benchmarks: JSON.stringify(row.benchmarks ?? { ratablePhpT: null, budgetLockPhpT: null, futuresCurvePhpT: null }),
        forecastRunId: row.forecastRunId ?? null,
        policyVersion: row.policyVersion ?? null,
        approvalId: row.approvalId ?? null,
        overrideOf: row.overrideOf ?? null,
        reasonCode: row.reasonCode ?? null,
        tag: row.tag,
        createdAt: row.createdAt || null,
      }),
  )
  return getDecision(row.id)!
}

export function getDecision(id: string): Decision | null {
  const row = getDb().prepare(`SELECT ${DECISION_COLS} ${DECISION_FROM} WHERE d.id = ?`).get(id) as DecisionRowRaw | undefined
  return row ? toDecision(row) : null
}

export interface DecisionFilter {
  commodity?: ProcCommodityId
  /** As-of bounds (ISO date, inclusive). */
  from?: string
  to?: string
  kind?: Decision['kind']
  /** Only decisions whose target month is on or before this month (scoring candidates). */
  targetMonthTo?: string
  /** true: only decisions without an outcome; false: only scored ones. */
  scored?: boolean
  tag?: ProcTag
}

export function listDecisions(f: DecisionFilter = {}): Decision[] {
  const w = new Filter()
  if (f.commodity) w.add('d.commodity = ?', f.commodity)
  if (f.from) w.add('d.as_of >= ?', f.from)
  if (f.to) w.add('d.as_of <= ?', f.to)
  if (f.kind) w.add('d.kind = ?', f.kind)
  if (f.targetMonthTo) w.add('d.target_month <= ?', f.targetMonthTo.slice(0, 7))
  if (f.scored === true) w.add('o.decision_id IS NOT NULL')
  if (f.scored === false) w.add('o.decision_id IS NULL')
  if (f.tag) w.add('d.tag = ?', f.tag)
  return (getDb().prepare(`SELECT ${DECISION_COLS} ${DECISION_FROM} ${w.sql} ORDER BY d.as_of, d.id`).all(...w.args) as DecisionRowRaw[]).map(toDecision)
}

export function upsertDecisionOutcome(row: DecisionOutcome): DecisionOutcome {
  if (!getDecision(row.decisionId)) throw new ProcNotFoundError(`decision ${row.decisionId} not found`)
  guarded(() =>
    getDb()
      .prepare(
        `INSERT INTO proc_decision_outcomes (decision_id, realised_php_t, realised_usd_t, vs_ratable_php_t, vs_budget_php_t, vs_curve_php_t, scored_at, method, note)
         VALUES (@decisionId, @realisedPhpT, @realisedUsdT, @vsRatablePhpT, @vsBudgetPhpT, @vsCurvePhpT, @scoredAt, @method, @note)
         ON CONFLICT(decision_id) DO UPDATE SET realised_php_t = excluded.realised_php_t, realised_usd_t = excluded.realised_usd_t, vs_ratable_php_t = excluded.vs_ratable_php_t,
           vs_budget_php_t = excluded.vs_budget_php_t, vs_curve_php_t = excluded.vs_curve_php_t, scored_at = excluded.scored_at, method = excluded.method, note = excluded.note`,
      )
      .run({
        decisionId: row.decisionId,
        realisedPhpT: row.realisedPhpT,
        realisedUsdT: row.realisedUsdT,
        vsRatablePhpT: row.vsRatablePhpT ?? null,
        vsBudgetPhpT: row.vsBudgetPhpT ?? null,
        vsCurvePhpT: row.vsCurvePhpT ?? null,
        scoredAt: row.scoredAt,
        method: row.method,
        note: row.note ?? null,
      }),
  )
  return getDecision(row.decisionId)!.outcome!
}

// ---------------------------------------------------------------------------
// Alerts (one open row per dedupe key, enforced by the partial unique index)
// ---------------------------------------------------------------------------

const ALERT_COLS = `id, kind, severity, commodity, month, dedupe_key AS dedupeKey, message, payload, raised_at AS raisedAt, resolved_at AS resolvedAt, acknowledged_by AS acknowledgedBy, acknowledged_at AS acknowledgedAt`
type AlertRowRaw = Omit<Alert, 'payload'> & { payload: string }
const toAlert = (r: AlertRowRaw): Alert => ({ ...r, payload: parse<Record<string, unknown>>(r.payload, {}) })

function getAlert(id: number): Alert | null {
  const row = getDb().prepare(`SELECT ${ALERT_COLS} FROM proc_alerts WHERE id = ?`).get(id) as AlertRowRaw | undefined
  return row ? toAlert(row) : null
}

export function openAlerts(f: { commodity?: ProcCommodityId; kind?: AlertKind } = {}): Alert[] {
  const w = new Filter().add('resolved_at IS NULL')
  if (f.commodity) w.add('commodity = ?', f.commodity)
  if (f.kind) w.add('kind = ?', f.kind)
  return (getDb().prepare(`SELECT ${ALERT_COLS} FROM proc_alerts ${w.sql} ORDER BY raised_at DESC, id DESC`).all(...w.args) as AlertRowRaw[]).map(toAlert)
}

export function listAlerts(f: { open?: boolean; commodity?: ProcCommodityId; limit?: number } = {}): Alert[] {
  const w = new Filter()
  if (f.open === true) w.add('resolved_at IS NULL')
  if (f.open === false) w.add('resolved_at IS NOT NULL')
  if (f.commodity) w.add('commodity = ?', f.commodity)
  return (getDb().prepare(`SELECT ${ALERT_COLS} FROM proc_alerts ${w.sql} ORDER BY raised_at DESC, id DESC LIMIT ?`).all(...w.args, f.limit ?? 200) as AlertRowRaw[]).map(toAlert)
}

export type AlertInput = Omit<Alert, 'id' | 'raisedAt' | 'resolvedAt' | 'acknowledgedBy' | 'acknowledgedAt'> & { raisedAt?: string; tag?: ProcTag }

/**
 * Raise an alert. While one with the same dedupe key is open, only its message and payload are
 * refreshed to the figures given — the row keeps its id, raisedAt, tag, acknowledgement and the
 * kind, severity, commodity and month of its first raise — and that row is returned; otherwise a
 * new row is inserted.
 */
export function raiseAlert(a: AlertInput): Alert {
  ensureProcurement()
  return guarded(() =>
    withTransaction(() => {
      const open = getDb().prepare(`SELECT id FROM proc_alerts WHERE dedupe_key = ? AND resolved_at IS NULL`).get(a.dedupeKey) as { id: number } | undefined
      if (open) {
        getDb().prepare(`UPDATE proc_alerts SET message = ?, payload = ? WHERE id = ?`).run(a.message, JSON.stringify(a.payload ?? {}), open.id)
        return getAlert(open.id)!
      }
      const id = getDb()
        .prepare(`INSERT INTO proc_alerts (kind, severity, commodity, month, dedupe_key, message, payload, raised_at, tag) VALUES (@kind, @severity, @commodity, @month, @dedupeKey, @message, @payload, @raisedAt, @tag)`)
        .run({ kind: a.kind, severity: a.severity, commodity: a.commodity ?? null, month: a.month ?? null, dedupeKey: a.dedupeKey, message: a.message, payload: JSON.stringify(a.payload ?? {}), raisedAt: a.raisedAt ?? nowIso(), tag: a.tag ?? 'live' }).lastInsertRowid
      return getAlert(Number(id))!
    }),
  )
}

export function resolveAlert(id: number, at?: string): Alert | null {
  getDb().prepare(`UPDATE proc_alerts SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL`).run(at ?? nowIso(), id)
  return getAlert(id)
}

/**
 * Resolve every open alert whose dedupe key is not in the list (an empty key list resolves all of
 * them), restricted to `kinds` when given (an empty kind list touches nothing; omit it for all kinds).
 */
export function resolveAlertsNotIn(dedupeKeys: string[], kinds?: AlertKind[], at?: string): number {
  const w = new Filter().add('resolved_at IS NULL')
  w.oneOf('kind', kinds)
  if (dedupeKeys.length > 0) {
    w.add(`dedupe_key NOT IN (${dedupeKeys.map(() => '?').join(', ')})`, ...dedupeKeys)
  }
  return getDb().prepare(`UPDATE proc_alerts SET resolved_at = ? ${w.sql}`).run(at ?? nowIso(), ...w.args).changes
}

export function acknowledgeAlert(id: number, by: Actor): Alert | null {
  getDb().prepare(`UPDATE proc_alerts SET acknowledged_by = ?, acknowledged_at = ? WHERE id = ?`).run(by, nowIso(), id)
  return getAlert(id)
}

// ---------------------------------------------------------------------------
// Demo rows (tag 'DEMO')
// ---------------------------------------------------------------------------

/**
 * Every proc_ table with a tag column, children before parents (the FK-safe delete order), but one:
 * proc_window_checks is a spend ledger (the monthly AI cap sums its cost_usd), so a demo clear keeps
 * its DEMO rows and the deleted card's recommendation_id turns NULL (087: ON DELETE SET NULL). The
 * 087 strategy tables (written by strategy/repo.ts) lead: a run's recommendations, backtest and LP
 * rows before the run, and a recommendation before the decision and the approval the seam linked it
 * to (their foreign keys carry no ON DELETE action).
 */
const TAGGED_TABLES = [
  'proc_recommendations',
  'proc_strategy_backtests',
  'proc_lp_runs',
  'proc_strategy_runs',
  'proc_decisions',
  'proc_alerts',
  'proc_advice',
  'proc_approvals',
  'proc_marks',
  'proc_marks_group',
  'proc_price_snapshots',
  'proc_fixations',
  'proc_hedges',
  'proc_inventory',
  'proc_contracts',
  'proc_suppliers',
  'proc_requirements',
  'proc_consumption_models',
  'proc_budgets',
  'proc_tariff_rates',
  'proc_freight_routes',
  'proc_landed_params',
  'proc_fx_forwards',
  'proc_policy_events',
] as const

const OUTCOMES_OF_DEMO = `proc_decision_outcomes WHERE decision_id IN (SELECT id FROM proc_decisions WHERE tag = 'DEMO')`

/** Rows tagged DEMO per proc_ table (outcomes counted through their decisions; the audit log included). */
export function demoCounts(): Record<string, number> {
  const db = getDb()
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE tag = 'DEMO'`).get() as { n: number }).n
  const out: Record<string, number> = {}
  for (const t of TAGGED_TABLES) out[t] = count(t)
  out.proc_decision_outcomes = (db.prepare(`SELECT COUNT(*) AS n FROM ${OUTCOMES_OF_DEMO}`).get() as { n: number }).n
  out.proc_audit_log = count('proc_audit_log')
  return out
}

/** Live rows that reference a DEMO row through a foreign key: a clear would abort on them, so they are reported first. */
const LIVE_CHILDREN_OF_DEMO: { label: string; sql: string }[] = [
  { label: 'proc_fixations of DEMO contracts', sql: `SELECT CAST(f.id AS TEXT) AS id FROM proc_fixations f JOIN proc_contracts c ON c.id = f.contract_id WHERE f.tag = 'live' AND c.tag = 'DEMO'` },
  { label: 'proc_contracts of DEMO suppliers', sql: `SELECT c.id FROM proc_contracts c JOIN proc_suppliers s ON s.id = c.supplier_id WHERE c.tag = 'live' AND s.tag = 'DEMO'` },
  { label: 'proc_requirements on DEMO consumption models', sql: `SELECT r.id FROM proc_requirements r JOIN proc_consumption_models m ON m.id = r.model_id WHERE r.tag = 'live' AND m.tag = 'DEMO'` },
  { label: 'proc_decisions overriding DEMO decisions', sql: `SELECT d.id FROM proc_decisions d JOIN proc_decisions p ON p.id = d.override_of WHERE d.tag = 'live' AND p.tag = 'DEMO'` },
  { label: 'proc_recommendations linked to DEMO approvals', sql: `SELECT CAST(r.id AS TEXT) AS id FROM proc_recommendations r JOIN proc_approvals a ON a.id = r.approval_id WHERE r.tag = 'live' AND a.tag = 'DEMO'` },
  { label: 'proc_recommendations linked to DEMO decisions', sql: `SELECT CAST(r.id AS TEXT) AS id FROM proc_recommendations r JOIN proc_decisions d ON d.id = r.decision_id WHERE r.tag = 'live' AND d.tag = 'DEMO'` },
  // The run's cascade would delete these live rows silently (strategy/repo.ts writes a run's rows with its tag, so none exist through it).
  {
    label: 'live rows of DEMO strategy runs',
    sql: `SELECT 'recommendation ' || r.id AS id FROM proc_recommendations r JOIN proc_strategy_runs s ON s.id = r.run_id WHERE r.tag = 'live' AND s.tag = 'DEMO'
          UNION ALL SELECT 'backtest ' || b.id FROM proc_strategy_backtests b JOIN proc_strategy_runs s ON s.id = b.run_id WHERE b.tag = 'live' AND s.tag = 'DEMO'
          UNION ALL SELECT 'lp ' || l.id FROM proc_lp_runs l JOIN proc_strategy_runs s ON s.id = l.run_id WHERE l.tag = 'live' AND s.tag = 'DEMO'`,
  },
]

/**
 * Delete every DEMO row in FK-safe order and report the count per table. A live row that
 * references a DEMO row is a ProcInvariantError naming it (nothing is deleted). Audit rows are
 * append-only (the triggers forbid deletes), so they stay and are reported as `proc_audit_log_kept`.
 * The sourced reference rows are re-ensured afterwards, so a clear can never leave those tables empty.
 */
export function deleteDemoRows(): Record<string, number> {
  const db = getDb()
  return guarded(() =>
    withTransaction(() => {
      const blocking = LIVE_CHILDREN_OF_DEMO.map(({ label, sql }) => ({ label, ids: (db.prepare(sql).all() as { id: string }[]).map((r) => r.id) })).filter((b) => b.ids.length > 0)
      if (blocking.length > 0) throw new ProcInvariantError(`deleteDemoRows: live rows reference DEMO rows — ${blocking.map((b) => `${b.label}: ${b.ids.join(', ')}`).join('; ')}`)
      const out: Record<string, number> = {}
      out.proc_decision_outcomes = db.prepare(`DELETE FROM ${OUTCOMES_OF_DEMO}`).run().changes
      for (const t of TAGGED_TABLES) out[t] = db.prepare(`DELETE FROM ${t} WHERE tag = 'DEMO'`).run().changes
      out.proc_audit_log_kept = (db.prepare(`SELECT COUNT(*) AS n FROM proc_audit_log WHERE tag = 'DEMO'`).get() as { n: number }).n
      ensureCommodities()
      ensureEntities()
      ensureReferenceData()
      return out
    }),
  )
}
