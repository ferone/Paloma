// Requirements service of the Commodity Procurement module: evaluates consumption models into
// modeled requirement rows (driver × coefficients × seasonality, P10/P90 from the horizon band),
// resolves the figure of a month (actual > plan > modeled), serves derivations and applies the
// CFO override of §3.4c as plan rows or coefficient patches. Decisions a reader must know:
// - A modeled row's derivation.id IS its anchor, `req:<commodity>:<entityId>:<month>` (scenario
//   'base'): the drawer (GET /derivations/:id), POST /overrides and DELETE /overrides/:anchorId
//   all name the same thing. Coefficient derivations are served under `coef:<id>`.
// - The monthly P50 is driver.annualT × Π coefficient values × (1 − lossPct) × the month's share
//   of the seasonal profile named by the model (12 monthly weights, or 4 quarterly weights split
//   evenly over the quarter; no profile = 1/12). An entry of coefficientIds written `/<id>` DIVIDES
//   (molasses: absolute alcohol ÷ litres per tonne; flour: base ÷ extraction) — the spec type is
//   frozen and a division cannot be expressed otherwise. A constant driver beside coefficients is
//   a pure unit scale (1e6 't/Mt', tier A) so every physical estimate stays an anchored, editable
//   coefficient; a constant driver alone is the estimate (tier C). Every input must be a positive
//   finite number: a zero or negative one would persist invented rows (0 or ±Infinity).
// - P10/P90 come from the horizon band only (contract §3.4c "Requirement bands"); the scale prior
//   travels in the derivation and never widens a band. The confidence tier is the weakest input.
//   Stored as-of dates are ISO dates (a month as-of is its first day), so provenance.asOf is one.
// - A requirement override writes a 'plan' row (the resolution then uses it) and stamps the stored
//   modeled row's derivation.override, so figureState() reads 'client' while the modeled figure
//   stays visible underneath; its audit row records the plan row and stamp it replaced. A
//   coefficient override patches the coefficient and re-evaluates every model that lists it over
//   its stored rows' months with their stored as-of (an override changes an input, not the
//   vintage). Refusals before any write, in-force rules and revert semantics ("undo the latest
//   override in force"; an admin plan or edit supersedes) are on applyOverride/revertOverride.
// - repo.ts deleteRequirements has no id or month filter (it would wipe every plan month of the
//   line), so revertOverride removes the override's plan row with the one statement outside repo.ts.
import type { z } from 'zod'
import { getDb } from '../db/client.js'
import type { Provenance } from '../../shared/api.js'
import {
  BUSINESS_UNIT_IDS,
  DEFAULT_HORIZON_BAND,
  ISO_DATE_RE,
  MONTH_RE,
  PROC_COMMODITIES,
  addMonths,
  businessUnit,
  isProcCommodity,
  monthsAhead,
  requirementBand,
  horizonBandPct,
  type Actor,
  type BusinessUnitId,
  type Coefficient,
  type ConfidenceTier,
  type Derivation,
  type DerivationInput,
  type DerivationOverride,
  type Persona,
  type ProcAuditEntry,
  type ProcCommodityId,
  type RequirementLine,
  type RequirementSource,
  type RequirementsResponse,
  type ResolvedRequirement,
  type SourceRef,
  type overrideSchema,
  type requirementPlanSchema,
} from '../../shared/procurement.js'
import {
  ProcNotFoundError,
  auditProc,
  ensureProcurement,
  getCoefficient,
  listAudit,
  listCoefficients,
  listConsumptionModels,
  listRequirements,
  patchCoefficient,
  upsertRequirements,
  withTransaction,
  type ConsumptionModel,
  type ConsumptionModelSpec,
  type ProcTag,
} from './repo.js'

/**
 * An override request the service refuses before writing anything (routers: 400): a target that is
 * neither a derivation anchor nor a requirement row id, a kind that disagrees with the target, a
 * value that is not a positive number, a month that holds an actual figure, a seasonal-profile
 * coefficient, or a non-base scenario row.
 */
export class OverrideTargetError extends Error {}

export const EMPTY_REQUIREMENTS_NOTE = 'No requirements yet: run DB_PATH=data/demo.db npm run proc:seed-demo or enter plan volumes'

const SOURCE_RANK: Record<RequirementSource, number> = { modeled: 0, plan: 1, actual: 2 }
const TIER_RANK: Record<ConfidenceTier, number> = { A: 0, B: 1, C: 2 }
const AS_OF_RE = /^\d{4}-\d{2}(-\d{2})?$/
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const today = (): string => new Date().toISOString().slice(0, 10)
const nowIso = (): string => new Date().toISOString()
/** Thousands-grouped integer (no locale dependency, so formulas are byte-stable). */
const grp = (x: number): string => Math.round(x).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const num = (x: number, d = 4): string => (Number.isInteger(x) ? String(x) : String(Number(x.toFixed(d))))

/** The ISO date an as-of is stored as: a date (or the date part of a datetime) as is, a month (YYYY-MM) as its first day. */
function asOfDate(x: string): string {
  if (MONTH_RE.test(x)) return `${x}-01`
  const date = x.slice(0, 10)
  if (ISO_DATE_RE.test(date) && (x.length === 10 || x[10] === 'T')) return date
  throw new Error(`as-of must be YYYY-MM-DD or YYYY-MM (got ${x})`)
}

// ---------------------------------------------------------------------------
// Resolution: actual > plan > modeled per (commodity, entity, month)
// ---------------------------------------------------------------------------

export interface RequirementQuery {
  commodity?: ProcCommodityId
  /** A business unit, or 'all' (the default) to sum the entities per (commodity, month). */
  entityId?: BusinessUnitId | 'all'
  /** Default 'base'. */
  scenario?: string
  /** Inclusive month bounds (YYYY-MM or an ISO date, truncated to its month): the from month is never dropped. */
  from: string
  to: string
  tag?: ProcTag
}

const byCommodityMonthEntity = (a: RequirementLine, b: RequirementLine): number => a.commodity.localeCompare(b.commodity) || a.month.localeCompare(b.month) || a.entityId.localeCompare(b.entityId)

/** One row per (commodity, entity, month) in the range: the best source of the month wins (actual > plan > modeled). */
export function resolveByEntity(q: RequirementQuery): ResolvedRequirement[] {
  const rows = listRequirements({ commodity: q.commodity, entityId: q.entityId === 'all' ? undefined : q.entityId, scenario: q.scenario ?? 'base', from: q.from, to: q.to, tag: q.tag })
  const best = new Map<string, RequirementLine>()
  for (const r of rows) {
    const key = `${r.commodity}|${r.entityId}|${r.month}`
    const cur = best.get(key)
    if (!cur || SOURCE_RANK[r.source] > SOURCE_RANK[cur.source]) best.set(key, r)
  }
  return [...best.values()].sort(byCommodityMonthEntity).map((r) => ({ commodity: r.commodity, entityId: r.entityId, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90, sourceUsed: r.source, lineIds: [r.id] }))
}

/**
 * Resolved requirement per month (actual > plan > modeled per entity). With entityId 'all' or
 * omitted the entities are summed per (commodity, month) under entityId 'all' and `sourceUsed`
 * is the WEAKEST source used (the rule shared/procurement/coverage.ts applies when it combines
 * rows), so the requirements page and the coverage ladder never disagree on a chip.
 */
export function resolveRequirements(q: RequirementQuery): ResolvedRequirement[] {
  const perEntity = resolveByEntity(q)
  if (q.entityId && q.entityId !== 'all') return perEntity
  const groups = new Map<string, ResolvedRequirement>()
  for (const r of perEntity) {
    const key = `${r.commodity}|${r.month}`
    const g = groups.get(key)
    if (!g) {
      groups.set(key, { ...r, entityId: 'all', lineIds: [...r.lineIds] })
      continue
    }
    g.p10 += r.p10
    g.p50 += r.p50
    g.p90 += r.p90
    g.lineIds.push(...r.lineIds)
    if (SOURCE_RANK[r.sourceUsed] < SOURCE_RANK[g.sourceUsed]) g.sourceUsed = r.sourceUsed
  }
  return [...groups.values()]
}

/** GET /requirements: the stored rows of the range, their resolution, the coefficients any derivation reads and the provenance. */
export function requirementsResponse(q: RequirementQuery): RequirementsResponse {
  ensureProcurement()
  const rows = listRequirements({ commodity: q.commodity, entityId: q.entityId === 'all' ? undefined : q.entityId, scenario: q.scenario ?? 'base', from: q.from, to: q.to, tag: q.tag })
  const resolved = resolveRequirements(q)
  const referenced = new Set(rows.flatMap((r) => (r.derivation?.inputs ?? []).flatMap((i) => (i.coefficientId ? [i.coefficientId] : []))))
  const coefficients = listCoefficients().filter((c) => referenced.has(c.id))
  const asOf = rows.reduce<string | null>((m, r) => (m == null || r.asOf > m ? r.asOf : m), null)
  const provenance: Provenance = {
    source: 'proc_requirements',
    asOf,
    modeled: resolved.some((r) => r.sourceUsed === 'modeled'),
    note: rows.length === 0 ? EMPTY_REQUIREMENTS_NOTE : 'Resolved per month: actual > plan > modeled',
  }
  return { rows, resolved, coefficients, provenance }
}

// ---------------------------------------------------------------------------
// Consumption models → modeled rows with derivations
// ---------------------------------------------------------------------------

export interface EvaluatedMonth {
  month: string
  p10: number
  p50: number
  p90: number
  derivation: Derivation
}

export interface ModelEvaluation {
  /** Annual tonnes after coefficients and loss (the figure the national-share panel compares). */
  annualT: number
  rows: EvaluatedMonth[]
}

/** Names the derivation anchors (`req:<commodity>:<entityId>:<month>`); without it a what-if evaluation gets `req:<month>`. */
export interface DerivationAnchor {
  commodity: ProcCommodityId
  entityId: BusinessUnitId
}

interface Factor {
  coef: Coefficient
  divide: boolean
}

const coefSource = (c: Coefficient): SourceRef => ({ name: c.source ?? `Analyst estimate (${c.label})`, url: c.sourceUrl ?? null, date: c.asOf ?? null })
const coefInput = (c: Coefficient, value: number = c.value, unit: string = c.unit, label: string = c.label): DerivationInput => ({ anchorId: c.id, label, value, unit, source: coefSource(c), tier: c.tier, coefficientId: c.id })

/** A model input that would persist invented rows (0 or ±Infinity) is a configuration bug: throw naming it and the fix. */
function assertPositive(what: string, value: number, fix: string): void {
  if (!(Number.isFinite(value) && value > 0)) throw new Error(`${what} is ${value}; a consumption-model input must be a positive finite number: ${fix}`)
}

/** Monthly weights (12, summing to 1) of a seasonal profile; a quarterly profile is split evenly over its months. */
function seasonalWeights(season: Coefficient | null): number[] {
  if (!season?.profile) return Array.from({ length: 12 }, () => 1 / 12)
  const p = season.profile
  if (p.length !== 12 && p.length !== 4) throw new Error(`seasonality coefficient ${season.id} needs a positive profile of 12 monthly or 4 quarterly indices (found ${p.length})`)
  const sum = p.reduce((s, x) => s + x, 0)
  if (p.some((x) => !(Number.isFinite(x) && x >= 0)) || !(sum > 0)) throw new Error(`seasonality coefficient ${season.id} has a non-finite, negative or all-zero profile (${p.map((x) => String(x)).join(', ')}): fix it with PUT /coefficients/${season.id}`)
  return Array.from({ length: 12 }, (_, m) => (p.length === 12 ? p[m] / sum : p[Math.floor(m / 3)] / (3 * sum)))
}

function seasonText(season: Coefficient | null, monthIndex: number): string {
  if (!season?.profile) return 'flat 1/12'
  const sum = num(season.profile.reduce((s, x) => s + x, 0))
  return season.profile.length === 12 ? `${season.id}[${MONTH_NAMES[monthIndex]}] ${num(season.profile[monthIndex])} ÷ ${sum}` : `${season.id}[Q${Math.floor(monthIndex / 3) + 1}] ${num(season.profile[Math.floor(monthIndex / 3)])} ÷ (3 × ${sum})`
}

/**
 * Evaluate a consumption model over `months` as of `asOf`: P50 = driver × Π coefficients ×
 * (1 − loss) × seasonal weight, P10/P90 from the hub's requirementBand on the months-ahead
 * distance and the model's horizon band; one Derivation per month with every input anchored
 * (anchorId = coefficient id, or the driver's series id / 'driver'), the weakest input tier
 * (a constant driver beside coefficients is a unit scale, tier A; alone it is the estimate,
 * tier C; a series driver is B), askSmc when any coefficient asks the client, the model's scale
 * prior and horizon band. A driver without `annualT`, a zero/negative/non-finite driver,
 * coefficient or loss share, a coefficient missing from `coefficients`, a malformed profile,
 * month or as-of is a configuration bug and throws naming the fix (the throw rolls back a
 * caller's transaction, so a broken input is never persisted).
 */
export function evaluateConsumptionModel(spec: ConsumptionModelSpec, coefficients: Coefficient[], months: string[], asOf: string, anchor?: DerivationAnchor): ModelEvaluation {
  if (!AS_OF_RE.test(asOf)) throw new Error(`asOf must be YYYY-MM-DD or YYYY-MM (got ${asOf})`)
  const byId = new Map(coefficients.map((c) => [c.id, c]))
  const coef = (id: string): Coefficient => {
    const c = byId.get(id)
    if (!c) throw new Error(`consumption model lists coefficient ${id}, which is not in the coefficient set`)
    return c
  }
  const driverT = spec.driver.annualT
  const driverName = spec.driver.kind === 'series' ? `series ${spec.driver.seriesId ?? '(unnamed)'}` : 'constant driver'
  if (driverT == null) throw new Error(`${driverName} has no annual value: set driver.annualT (a series driver keeps its last annualised value there)`)
  assertPositive(`${driverName} annualT`, driverT, 'set driver.annualT to the annual volume (or the unit scale) in driver.unit')
  const factors: Factor[] = spec.coefficientIds.map((id) => ({ coef: coef(id.startsWith('/') ? id.slice(1) : id), divide: id.startsWith('/') }))
  for (const f of factors) assertPositive(`coefficient ${f.coef.id}`, f.coef.value, `fix it with PUT /coefficients/${f.coef.id} or revert its override`)
  const loss = spec.lossPct ?? 0
  if (!(loss >= 0 && loss < 1)) throw new Error(`lossPct must be a share in [0, 1) (got ${loss})`)
  const annualT = factors.reduce((p, f) => (f.divide ? p / f.coef.value : p * f.coef.value), driverT) * (1 - loss)
  const annualFormula = [`${grp(driverT)} ${spec.driver.unit}`, ...factors.map((f) => `${f.divide ? '÷' : '×'} ${f.coef.id} ${num(f.coef.value)}`), ...(loss !== 0 ? [`× (1 − loss ${num(loss)})`] : [])].join(' ') + ` = ${grp(annualT)} t/yr`
  assertPositive('the annual volume of the model', annualT, annualFormula)
  const season = spec.driver.seasonalityCoefficientId ? coef(spec.driver.seasonalityCoefficientId) : null
  const weights = seasonalWeights(season)
  const band = spec.horizonBand ?? DEFAULT_HORIZON_BAND

  const scale = spec.driver.kind === 'constant' && factors.length > 0
  const driverInput: DerivationInput = {
    anchorId: spec.driver.seriesId ?? 'driver',
    label: spec.driver.kind === 'series' ? `Driver series ${spec.driver.seriesId ?? ''}`.trim() : scale ? 'Driver (unit scale)' : 'Driver (annual base)',
    value: driverT,
    unit: spec.driver.unit,
    source: { name: spec.note ?? (spec.driver.kind === 'series' ? 'Driver series, last annualised value' : scale ? 'Consumption model driver (unit scale)' : 'Consumption model driver (analyst input)'), url: null, date: asOfDate(asOf) },
    tier: spec.driver.kind === 'series' ? 'B' : scale ? 'A' : 'C',
  }
  const factorInputs = factors.map((f) => coefInput(f.coef, f.coef.value, f.coef.unit, f.divide ? `÷ ${f.coef.label}` : f.coef.label))
  const askers = [...factors.map((f) => f.coef), ...(season ? [season] : [])].filter((c) => c.askSmc)
  const sources = uniqueSources([driverInput.source, ...factorInputs.map((i) => i.source), ...(season ? [coefSource(season)] : [])])

  const rows = months.map((month): EvaluatedMonth => {
    if (!MONTH_RE.test(month)) throw new Error(`month must be YYYY-MM (got ${month})`)
    const m = Number(month.slice(5, 7)) - 1
    const h = monthsAhead(asOf, month)
    const { p10, p50, p90 } = requirementBand(annualT * weights[m], h, band)
    const inputs = [driverInput, ...factorInputs]
    if (season) inputs.push(coefInput(season, season.profile!.length === 12 ? season.profile![m] : season.profile![Math.floor(m / 3)], 'index', `${season.label} (${MONTH_NAMES[m]})`))
    const derivation: Derivation = {
      id: anchor ? `req:${anchor.commodity}:${anchor.entityId}:${month}` : `req:${month}`,
      label: anchor ? `${PROC_COMMODITIES[anchor.commodity].label} · ${businessUnit(anchor.entityId).short} · ${month}` : `Modeled requirement · ${month}`,
      value: p50,
      unit: 't',
      low: p10,
      high: p90,
      formula: `${annualFormula}; ${month}: share ${num(weights[m])} (${seasonText(season, m)}) → ${grp(p50)} t; P10/P90 ±${num(100 * horizonBandPct(h, band), 1)} % (h = ${h}, horizon band)`,
      inputs,
      sources,
      confidence: inputs.reduce<ConfidenceTier>((w, i) => (TIER_RANK[i.tier] > TIER_RANK[w] ? i.tier : w), 'A'),
      askSmc: askers.length > 0,
      askSmcQuestion: askers.length ? askers.map((c) => c.askSmcQuestion ?? c.label).join(' · ') : null,
      override: null,
      scalePrior: spec.scalePrior ?? null,
      horizonBand: band,
    }
    return { month, p10, p50, p90, derivation }
  })
  return { annualT, rows }
}

function uniqueSources(sources: SourceRef[]): SourceRef[] {
  const seen = new Map<string, SourceRef>()
  for (const s of sources) seen.set(`${s.name}|${s.url ?? ''}|${s.date ?? ''}`, s)
  return [...seen.values()]
}

/** The modeled RequirementLine rows of a stored model (ids `MOD-<entity>-<commodity>-<month>-<scenario>`, anchors set, as-of stored as an ISO date: a month as-of is its first day). */
export function modeledRowsFor(model: Pick<ConsumptionModel, 'id' | 'entityId' | 'commodity' | 'spec'>, coefficients: Coefficient[], months: string[], asOf: string, o: { scenario?: string; tag?: ProcTag } = {}): RequirementLine[] {
  const scenario = o.scenario ?? 'base'
  const { rows } = evaluateConsumptionModel(model.spec, coefficients, months, asOf, { commodity: model.commodity, entityId: model.entityId })
  const stored = asOfDate(asOf)
  return rows.map((r) => ({
    id: `MOD-${model.entityId}-${model.commodity}-${r.month}-${scenario}`,
    entityId: model.entityId,
    commodity: model.commodity,
    month: r.month,
    scenario,
    source: 'modeled',
    p10: r.p10,
    p50: r.p50,
    p90: r.p90,
    derivation: r.derivation,
    modelId: model.id,
    asOf: stored,
    tag: o.tag ?? 'live',
  }))
}

/**
 * Re-evaluate a stored model over its existing modeled rows — their months, scenario, tag and
 * stored as-of (the vintage is kept) — carrying each row's derivation.override forward, and
 * upsert them. Returns the rows written (0 when the model has no rows yet).
 */
export function recomputeModeledRows(model: ConsumptionModel, coefficients: Coefficient[]): number {
  const existing = listRequirements({ entityId: model.entityId, commodity: model.commodity, source: 'modeled' }).filter((r) => r.modelId === model.id)
  const groups = new Map<string, RequirementLine[]>()
  for (const r of existing) {
    const key = `${r.scenario}|${r.asOf}|${r.tag}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  let written = 0
  for (const rows of groups.values()) {
    const { scenario, asOf, tag } = rows[0]
    const overrides = new Map(rows.map((r) => [r.month, r.derivation?.override ?? null]))
    const fresh = modeledRowsFor(model, coefficients, rows.map((r) => r.month).sort(), asOf, { scenario, tag })
    written += upsertRequirements(fresh.map((r) => ({ ...r, derivation: { ...r.derivation!, override: overrides.get(r.month) ?? null } })))
  }
  return written
}

const stripDivisor = (id: string): string => (id.startsWith('/') ? id.slice(1) : id)

/** Models whose product or seasonality reads the coefficient. */
function modelsUsing(coefficientId: string): ConsumptionModel[] {
  return listConsumptionModels().filter((m) => m.spec.coefficientIds.some((id) => stripDivisor(id) === coefficientId) || m.spec.driver.seasonalityCoefficientId === coefficientId)
}

/** Re-evaluate every model that lists the coefficient (after its patch or override); returns the modeled rows written. PUT /coefficients/:id calls it beside patchCoefficient in one transaction, so an admin edit moves the modeled figures as an override does. */
export function recomputeDependents(coefficientId: string): number {
  const coefficients = listCoefficients()
  return modelsUsing(coefficientId).reduce((n, m) => n + recomputeModeledRows(m, coefficients), 0)
}

// ---------------------------------------------------------------------------
// Derivations
// ---------------------------------------------------------------------------

interface Anchor {
  commodity: ProcCommodityId
  entityId: BusinessUnitId
  month: string
}

/** Parse `req:<commodity>:<entityId>:<month>`; null for anything else. */
export function parseRequirementAnchor(id: string): Anchor | null {
  const parts = id.split(':')
  if (parts.length !== 4 || parts[0] !== 'req') return null
  const [, commodity, entityId, month] = parts
  if (!isProcCommodity(commodity) || !(BUSINESS_UNIT_IDS as readonly string[]).includes(entityId) || !MONTH_RE.test(month)) return null
  return { commodity, entityId: entityId as BusinessUnitId, month }
}

const anchorOf = (a: Anchor): string => `req:${a.commodity}:${a.entityId}:${a.month}`

interface KeyRows {
  modeled: RequirementLine | null
  plan: RequirementLine | null
  actual: RequirementLine | null
}

/** The modeled, plan and actual rows of one (commodity, entity, month, scenario) key. */
function rowsOf(a: Anchor, scenario = 'base'): KeyRows {
  const rows = listRequirements({ commodity: a.commodity, entityId: a.entityId, scenario, from: a.month, to: a.month })
  const of = (source: RequirementSource): RequirementLine | null => rows.find((r) => r.source === source) ?? null
  return { modeled: of('modeled'), plan: of('plan'), actual: of('actual') }
}

/** The anchor's override audit rows, newest first, minus the overrides a later revert undid (a revert row names it in context.overrideAuditId). */
function overrideTrail(anchorId: string): ProcAuditEntry[] {
  const rows = listAudit({ entity: 'override', entityId: anchorId })
  const undone = new Set(rows.flatMap((r) => (r.action === 'revert' ? [(r.context as { overrideAuditId?: number } | null)?.overrideAuditId] : [])))
  return rows.filter((r) => r.action === 'override' && !undone.has(r.id))
}

const stampOf = (entry: ProcAuditEntry, value: number): DerivationOverride => ({ value, at: entry.at, note: entry.reason, persona: entry.actorPersona as Persona })

/** The coefficient override in force: the newest un-reverted override whose value the coefficient still holds (an admin edit since then superseded it). */
function liveCoefficientOverride(c: Coefficient): { entry: ProcAuditEntry; override: DerivationOverride } | null {
  const entry = overrideTrail(c.id)[0]
  const value = (entry?.after as { value?: number } | null)?.value
  if (!entry || typeof value !== 'number' || value !== c.value) return null
  return { entry, override: stampOf(entry, value) }
}

/** A coefficient rendered as a derivation of its own (`coef:<id>`), with the override in force (computed from the audit trail when not given). */
export function coefficientDerivation(c: Coefficient, override: DerivationOverride | null = liveCoefficientOverride(c)?.override ?? null): Derivation {
  const range = c.low != null && c.high != null ? ` (range ${num(c.low)}–${num(c.high)})` : ''
  return {
    id: `coef:${c.id}`,
    label: c.label,
    value: c.value,
    unit: c.unit,
    low: c.low,
    high: c.high,
    formula: c.profile ? `Seasonal index profile (${c.profile.length === 4 ? 'quarterly' : 'monthly'}): ${c.profile.map((x) => num(x)).join(', ')}` : `${c.label} = ${num(c.value)} ${c.unit}${range}; tier ${c.tier}`,
    inputs: [coefInput(c)],
    sources: [coefSource(c)],
    confidence: c.tier,
    askSmc: c.askSmc,
    askSmcQuestion: c.askSmcQuestion,
    override,
    scalePrior: null,
    horizonBand: null,
  }
}

/**
 * GET /derivations/:id — the stored derivation of the modeled row whose derivation.id matches
 * (an anchor names the base-scenario row directly; every scenario's row carries the same
 * derivation id, so the scenario filter is what makes the lookup deterministic; any other id is
 * found by scan), or a coefficient-derived derivation for `coef:<id>`; null when nothing matches.
 */
export function derivationDetail(id: string): Derivation | null {
  ensureProcurement()
  if (id.startsWith('coef:')) {
    const c = getCoefficient(id.slice(5))
    return c ? coefficientDerivation(c) : null
  }
  const anchor = parseRequirementAnchor(id)
  const rows = anchor ? listRequirements({ commodity: anchor.commodity, entityId: anchor.entityId, scenario: 'base', from: anchor.month, to: anchor.month, source: 'modeled' }) : listRequirements({ source: 'modeled' })
  return rows.find((r) => r.derivation?.id === id)?.derivation ?? null
}

// ---------------------------------------------------------------------------
// Plan rows (PUT /requirements/plan, admin)
// ---------------------------------------------------------------------------

export type PlanBody = z.output<typeof requirementPlanSchema>

interface PlanWriteOptions {
  /** Default 'live'; the demo seed passes 'DEMO'. */
  tag?: ProcTag
  /** As-of date of the rows and origin of the horizon distance for defaulted bands (default today; a month is stored as its first day). */
  asOf?: string
  /** Audit timestamp (default now). */
  at?: string
}

interface Bands {
  id: string
  entityId: BusinessUnitId
  commodity: ProcCommodityId
  month: string
  p10: number
  p50: number
  p90: number
}

/** What an override's audit row keeps of the plan row it replaced, enough to put it back on revert. */
interface PlanSnapshot extends Bands {
  asOf: string
  tag: ProcTag
}

const planId = (e: { entityId: BusinessUnitId; commodity: ProcCommodityId; month: string }, scenario: string): string => `PLAN-${e.entityId}-${e.commodity}-${e.month}-${scenario}`
const bands = (r: RequirementLine): Bands => ({ id: r.id, entityId: r.entityId, commodity: r.commodity, month: r.month, p10: r.p10, p50: r.p50, p90: r.p90 })
const planSnapshot = (r: RequirementLine): PlanSnapshot => ({ ...bands(r), asOf: r.asOf, tag: r.tag })

/**
 * Write client plan volumes as 'plan' rows (ids `PLAN-<entity>-<commodity>-<month>-<scenario>`,
 * derivation null per the schema). A missing p10/p90 is defaulted from the hub's horizon band
 * (the matching modeled row's band, else the default) — the same rule the override uses, never
 * a flat ratio. A key whose modeled row carries an override stamp is superseded: the stamp is
 * cleared (the admin's figure is the client figure now) and the anchor is listed in the audit
 * context's `supersedes`. One transaction; audited as entity 'requirements', action 'update',
 * with the previous plan rows of the touched keys before and the new rows after.
 */
export function writePlan(body: PlanBody, actor: Actor, o: PlanWriteOptions = {}): { written: number; auditId: number } {
  ensureProcurement()
  const asOf = asOfDate(o.asOf ?? today())
  const scenario = body.scenario
  return withTransaction(() => {
    const before: Bands[] = []
    const defaulted: string[] = []
    const supersedes: string[] = []
    const unstamped: RequirementLine[] = []
    const rows = body.entries.map((e): RequirementLine => {
      const anchor = { commodity: e.commodity, entityId: e.entityId, month: e.month }
      const { modeled, plan: prev } = rowsOf(anchor, scenario)
      if (prev) before.push(bands(prev))
      if (modeled?.derivation?.override) {
        supersedes.push(anchorOf(anchor))
        unstamped.push({ ...modeled, derivation: { ...modeled.derivation, override: null } })
      }
      const def = requirementBand(e.p50, monthsAhead(asOf, e.month), modeled?.derivation?.horizonBand ?? DEFAULT_HORIZON_BAND)
      if (e.p10 == null || e.p90 == null) defaulted.push(anchorOf(anchor))
      return { id: prev?.id ?? planId(e, scenario), entityId: e.entityId, commodity: e.commodity, month: e.month, scenario, source: 'plan', p10: e.p10 ?? def.p10, p50: e.p50, p90: e.p90 ?? def.p90, derivation: null, modelId: null, asOf, tag: o.tag ?? prev?.tag ?? 'live' }
    })
    const written = upsertRequirements(rows)
    if (unstamped.length) upsertRequirements(unstamped)
    const audit = auditProc({
      entity: 'requirements',
      entityId: `plan:${scenario}`,
      action: 'update',
      actorPersona: actor,
      before,
      after: rows.map((r, i) => ({ ...bands(r), note: body.entries[i].note ?? null })),
      context: { scenario, asOf, entries: body.entries.length, bandsDefaulted: defaulted, supersedes },
      tag: o.tag ?? 'live',
      at: o.at,
    })
    return { written, auditId: audit.id }
  })
}

// ---------------------------------------------------------------------------
// CFO override (POST /overrides, DELETE /overrides/:anchorId): persona-stamped, audited, no PIN
// ---------------------------------------------------------------------------

export type OverrideBody = z.output<typeof overrideSchema>

/** Personas that may override a modeled figure; the router answers persona_not_allowed for the others (the service only records the persona it is given). */
export const OVERRIDE_PERSONAS: readonly Persona[] = ['cfo', 'head_procurement']

export function overrideAllowed(persona: Persona): { allowed: boolean; blockedReason: string | null } {
  return OVERRIDE_PERSONAS.includes(persona) ? { allowed: true, blockedReason: null } : { allowed: false, blockedReason: 'Only the CFO or the Head of Procurement may override a modeled figure' }
}

export interface OverrideOutcome {
  kind: OverrideBody['kind']
  target: string
  /** `req:<commodity>:<entityId>:<month>` or the coefficient id: what DELETE /overrides/:anchorId takes. */
  anchorId: string
  /** The figure in force before the write (the plan row's, else the modeled row's; a month with an actual figure is refused); null when the month had none. */
  before: number | null
  after: number
  /** Requirement rows written. */
  affected: number
  auditId: number
  /** The derivation after the write: the stamped modeled derivation, or the coefficient's own. */
  derivation: Derivation | null
}

export interface RevertOutcome {
  anchorId: string
  /** Rows changed (plan row removed or put back, modeled row restamped, coefficient restored plus its re-evaluated rows); 0 when no override is in force. */
  reverted: number
  auditId: number | null
  derivation: Derivation | null
}

interface OverrideOptions {
  /** As-of date for the horizon distance of the plan row's bands (default today; a month is stored as its first day). */
  asOf?: string
  /** Stamp and audit timestamp (default now). */
  at?: string
}

interface RequirementTarget extends Anchor {
  scenario: string
}

/** The value an override writes: a positive finite number (a zero or negative figure is never a requirement or a coefficient, and a divisor of 0 would persist Infinity). */
function overrideValue(body: OverrideBody): number {
  if (!(Number.isFinite(body.value) && body.value > 0)) throw new OverrideTargetError(`override value must be a positive number (got ${body.value})`)
  return body.value
}

/** An anchor (`req:…`, scenario 'base') or a requirement row id of any source (its key is overridden); a coefficient target belongs to kind 'coefficient'. */
function resolveRequirementTarget(target: string): RequirementTarget {
  const anchor = parseRequirementAnchor(target)
  if (anchor) return { ...anchor, scenario: 'base' }
  if (target.startsWith('coef:')) throw new OverrideTargetError(`override target ${target} is a coefficient: send kind 'coefficient' with the coefficient id`)
  if (target.startsWith('req:')) throw new OverrideTargetError(`override target ${target} is not a derivation anchor: expected req:<commodity>:<entityId>:<month>`)
  const row = listRequirements().find((r) => r.id === target)
  if (!row) throw new ProcNotFoundError(`override target ${target} is neither a derivation anchor nor a requirement row id`)
  if (row.scenario !== 'base') throw new OverrideTargetError(`override target ${target} is a ${row.scenario} scenario row; overrides (and their anchors) only address the base scenario`)
  return { commodity: row.commodity, entityId: row.entityId, month: row.month, scenario: row.scenario }
}

/**
 * Apply a CFO override. kind 'requirement': the target (anchor or row id) gets a 'plan' row with
 * p50 = value and p10/p90 from the horizon band, and the stored modeled row's derivation is
 * stamped with {value, at, note, persona} (figureState → 'client'); an existing plan row on the
 * key is replaced (its p50 is the `before`) and kept in the audit row so a revert can put it
 * back; a month with an actual figure is refused. kind 'coefficient': patchCoefficient(value)
 * and every model listing the coefficient is re-evaluated over its stored rows; a seasonal
 * profile coefficient is refused. A value that is not a positive number is refused for both.
 * Both are audited as entity 'override', action 'override', by the persona, in one transaction.
 */
export function applyOverride(body: OverrideBody, persona: Persona, o: OverrideOptions = {}): OverrideOutcome {
  ensureProcurement()
  const value = overrideValue(body)
  return body.kind === 'requirement' ? overrideRequirement(body, value, persona, o) : overrideCoefficient(body, value, persona, o)
}

function overrideRequirement(body: OverrideBody, value: number, persona: Persona, o: OverrideOptions): OverrideOutcome {
  const asOf = asOfDate(o.asOf ?? today())
  const at = o.at ?? nowIso()
  const target = resolveRequirementTarget(body.target)
  return withTransaction(() => {
    const anchorId = anchorOf(target)
    const { modeled, plan: prev, actual } = rowsOf(target, target.scenario)
    if (actual) throw new OverrideTargetError(`${anchorId} has an actual figure (${actual.id}); overrides address modeled or planned months`)
    const stampedBefore = modeled?.derivation?.override ?? null
    const { p10, p50, p90 } = requirementBand(value, monthsAhead(asOf, target.month), modeled?.derivation?.horizonBand ?? DEFAULT_HORIZON_BAND)
    const tag = prev?.tag ?? modeled?.tag ?? 'live'
    const plan: RequirementLine = { id: prev?.id ?? planId(target, target.scenario), entityId: target.entityId, commodity: target.commodity, month: target.month, scenario: target.scenario, source: 'plan', p10, p50, p90, derivation: null, modelId: null, asOf, tag }
    const derivation: Derivation | null = modeled?.derivation ? { ...modeled.derivation, override: { value, at, note: body.note, persona } } : null
    const affected = upsertRequirements(derivation && modeled ? [plan, { ...modeled, derivation }] : [plan])
    const before = prev?.p50 ?? modeled?.p50 ?? null
    const audit = auditProc({
      entity: 'override',
      entityId: anchorId,
      action: 'override',
      actorPersona: persona,
      reason: body.note,
      before: { p50: before, source: prev ? 'plan' : modeled ? 'modeled' : null, plan: prev ? planSnapshot(prev) : null, override: stampedBefore },
      after: { p50, p10, p90, source: 'plan' },
      context: { kind: 'requirement', target: body.target, ...target, label: derivation?.label ?? `${PROC_COMMODITIES[target.commodity].label} · ${businessUnit(target.entityId).short} · ${target.month}`, unit: 't', planRowId: plan.id, modeledRowId: modeled?.id ?? null, asOf },
      tag,
      at,
    })
    return { kind: 'requirement', target: body.target, anchorId, before, after: p50, affected, auditId: audit.id, derivation }
  })
}

const coefficientIdOf = (target: string): string => (target.startsWith('coef:') ? target.slice(5) : target)

function overrideCoefficient(body: OverrideBody, value: number, persona: Persona, o: OverrideOptions): OverrideOutcome {
  if (body.target.startsWith('req:')) throw new OverrideTargetError(`override target ${body.target} is a requirement anchor: send kind 'requirement'`)
  const id = coefficientIdOf(body.target)
  const at = o.at ?? nowIso()
  return withTransaction(() => {
    const before = getCoefficient(id)
    if (!before) throw new ProcNotFoundError(`coefficient ${id} not found`)
    if (before.profile) throw new OverrideTargetError(`coefficient ${id} is a seasonal index profile; models read the profile, not the value, so an override would change nothing: edit the profile with PUT /coefficients/${id}`)
    const after = patchCoefficient(id, { value }, persona, body.note)
    const affected = recomputeDependents(id)
    const override: DerivationOverride = { value: after.value, at, note: body.note, persona }
    const audit = auditProc({
      entity: 'override',
      entityId: id,
      action: 'override',
      actorPersona: persona,
      reason: body.note,
      before: { value: before.value },
      after: { value: after.value },
      context: { kind: 'coefficient', target: body.target, label: before.label, unit: before.unit, affectedRows: affected, models: modelsUsing(id).map((m) => m.id) },
      at,
    })
    return { kind: 'coefficient', target: body.target, anchorId: id, before: before.value, after: after.value, affected, auditId: audit.id, derivation: coefficientDerivation(after, override) }
  })
}

/** repo.ts deleteRequirements has no id or month filter, so this is the one statement outside repo.ts (header, last decision). */
function deleteRequirementRow(id: string): number {
  return getDb().prepare(`DELETE FROM proc_requirements WHERE id = ?`).run(id).changes
}

/**
 * Undo the latest override in force (override A → override B → revert lands on A). A requirement
 * anchor: the plan row and stamp its audit row recorded as replaced are put back (a manual plan
 * returns, an earlier override returns with its stamp), else the override's plan row is deleted
 * and the stamp cleared, so the resolution falls back to the modeled figure; a key an admin plan
 * superseded (writePlan clears the stamp) answers 0. A coefficient id (or `coef:<id>`): the value
 * recorded before the override in force is restored and the dependent models re-evaluated; a
 * coefficient an admin edited since (it no longer holds the override's value) answers 0. Audited
 * as entity 'override', action 'revert', naming the undone audit row. Nothing in force → 0, no
 * audit row. Blind spot: on a month without a modeled row, an admin plan entered at exactly the
 * override's figure is indistinguishable from the override.
 */
export function revertOverride(anchorId: string, persona: Persona, o: Pick<OverrideOptions, 'at'> = {}): RevertOutcome {
  ensureProcurement()
  const at = o.at ?? nowIso()
  return anchorId.startsWith('req:') ? revertRequirement(anchorId, persona, at) : revertCoefficient(coefficientIdOf(anchorId), persona, at)
}

interface LiveRequirementOverride {
  /** The audit row of the override in force (null when the stamp has no audit row, e.g. a seeded stamp). */
  entry: ProcAuditEntry | null
  stamp: DerivationOverride | null
}

/**
 * The requirement override in force on a key: the modeled row's stamp (writePlan and revert clear
 * it), matched to the audit row written with it; on a month without a modeled row, the newest
 * un-reverted override whose figure the plan row still holds.
 */
function liveRequirementOverride(anchorId: string, rows: KeyRows): LiveRequirementOverride | null {
  const trail = overrideTrail(anchorId)
  const p50Of = (e: ProcAuditEntry): number | undefined => (e.after as { p50?: number } | null)?.p50
  if (rows.modeled) {
    const stamp = rows.modeled.derivation?.override ?? null
    return stamp ? { entry: trail.find((e) => e.at === stamp.at && p50Of(e) === stamp.value) ?? null, stamp } : null
  }
  const plan = rows.plan
  const entry = plan ? trail.find((e) => p50Of(e) === plan.p50) : undefined
  return entry ? { entry, stamp: null } : null
}

/** The plan row an override replaced, rebuilt from its audit snapshot (bands required; as-of and tag from the snapshot, else from the row in place). */
function restorablePlan(snapshot: Partial<PlanSnapshot> | null | undefined, anchor: Anchor, rows: KeyRows): RequirementLine | null {
  if (!snapshot || typeof snapshot.p10 !== 'number' || typeof snapshot.p50 !== 'number' || typeof snapshot.p90 !== 'number') return null
  return {
    id: snapshot.id ?? rows.plan?.id ?? planId(anchor, 'base'),
    entityId: anchor.entityId,
    commodity: anchor.commodity,
    month: anchor.month,
    scenario: 'base',
    source: 'plan',
    p10: snapshot.p10,
    p50: snapshot.p50,
    p90: snapshot.p90,
    derivation: null,
    modelId: null,
    asOf: snapshot.asOf ?? rows.plan?.asOf ?? asOfDate(today()),
    tag: snapshot.tag ?? rows.plan?.tag ?? rows.modeled?.tag ?? 'live',
  }
}

function revertRequirement(anchorId: string, persona: Persona, at: string): RevertOutcome {
  const anchor = parseRequirementAnchor(anchorId)
  if (!anchor) throw new OverrideTargetError(`${anchorId} is not a derivation anchor: expected req:<commodity>:<entityId>:<month>`)
  return withTransaction(() => {
    const rows = rowsOf(anchor)
    const { modeled, plan } = rows
    const live = liveRequirementOverride(anchorId, rows)
    if (!live) return { anchorId, reverted: 0, auditId: null, derivation: modeled?.derivation ?? null }
    const replaced = (live.entry?.before as { plan?: Partial<PlanSnapshot> | null; override?: DerivationOverride | null } | null) ?? null
    const restored = restorablePlan(replaced?.plan, anchor, rows)
    let reverted = 0
    if (restored) reverted += upsertRequirements([restored])
    else if (plan) reverted += deleteRequirementRow(plan.id)
    let derivation = modeled?.derivation ?? null
    if (modeled && derivation) {
      derivation = { ...derivation, override: replaced?.override ?? null }
      reverted += upsertRequirements([{ ...modeled, derivation }])
    }
    const audit = auditProc({
      entity: 'override',
      entityId: anchorId,
      action: 'revert',
      actorPersona: persona,
      before: { p50: plan?.p50 ?? null, source: plan ? 'plan' : null, override: live.stamp },
      after: { p50: restored?.p50 ?? modeled?.p50 ?? null, source: restored ? 'plan' : modeled ? 'modeled' : null, override: derivation?.override ?? null },
      context: { kind: 'requirement', ...anchor, planRowId: plan?.id ?? null, modeledRowId: modeled?.id ?? null, overrideAuditId: live.entry?.id ?? null, restoredPlanRowId: restored?.id ?? null },
      tag: plan?.tag ?? modeled?.tag ?? 'live',
      at,
    })
    return { anchorId, reverted, auditId: audit.id, derivation }
  })
}

function revertCoefficient(id: string, persona: Persona, at: string): RevertOutcome {
  return withTransaction(() => {
    const current = getCoefficient(id)
    if (!current) throw new ProcNotFoundError(`coefficient ${id} not found`)
    const live = liveCoefficientOverride(current)
    const previous = (live?.entry.before as { value?: number } | null)?.value
    if (!live || typeof previous !== 'number') return { anchorId: id, reverted: 0, auditId: null, derivation: coefficientDerivation(current, live?.override ?? null) }
    const restored = patchCoefficient(id, { value: previous }, persona, 'override reverted')
    const reverted = 1 + recomputeDependents(id)
    const audit = auditProc({
      entity: 'override',
      entityId: id,
      action: 'revert',
      actorPersona: persona,
      before: { value: current.value },
      after: { value: restored.value },
      context: { kind: 'coefficient', label: current.label, unit: current.unit, affectedRows: reverted - 1, overrideAuditId: live.entry.id },
      at,
    })
    return { anchorId: id, reverted, auditId: audit.id, derivation: coefficientDerivation(restored) }
  })
}

// ---------------------------------------------------------------------------
// National share: SMC's modeled annual volume against the country's balance sheet
// ---------------------------------------------------------------------------

export interface NationalTotal {
  nationalT: number
  nationalLabel: string
  nationalSource: SourceRef
}

const PSD_URL = 'https://apps.fas.usda.gov/psdonline/'
const psd = (what: string): SourceRef => ({ name: `USDA FAS PSD Online, Philippines, ${what}, MY2026/27 (October 2026 release)`, url: PSD_URL, date: '2026-10-09', note: 'Approximate; refresh after each WASDE/PSD release' })
const WHEAT_IMPORTS: NationalTotal = { nationalT: 7_100_000, nationalLabel: 'PH wheat imports MY2026/27 ≈ 7.1 Mt (USDA PSD)', nationalSource: psd('wheat imports') }

/** National totals the modeled annual volume is compared with (null for lines without a published balance: molasses, ethanol). */
export const NATIONAL_TOTALS: Partial<Record<ProcCommodityId, NationalTotal>> = {
  corn: { nationalT: 11_100_000, nationalLabel: 'PH corn total domestic use MY2026/27 ≈ 11.1 Mt (USDA PSD)', nationalSource: psd('corn total domestic consumption') },
  feed_wheat: WHEAT_IMPORTS,
  milling_wheat: WHEAT_IMPORTS,
  soymeal: { nationalT: 3_850_000, nationalLabel: 'PH soybean meal imports MY2026/27 ≈ 3.85 Mt (USDA PSD)', nationalSource: psd('soybean meal imports') },
  malt: {
    nationalT: 110_000,
    nationalLabel: 'PH malt imports (HS 1107) ≈ 110 kt (WITS)',
    nationalSource: { name: 'World Bank WITS, Philippines imports of HS 1107 (malt), latest calendar year', url: 'https://wits.worldbank.org/', date: '2026-10-31', note: 'Approximate; the fixture scale prior uses 103.9–112.9 kt' },
  },
  sugar: { nationalT: 1_850_000, nationalLabel: 'PH centrifugal sugar production MY2026/27 ≈ 1.85 Mt (USDA PSD)', nationalSource: psd('centrifugal sugar production') },
}

export interface NationalShare extends NationalTotal {
  commodity: ProcCommodityId
  /** SMC's 12-month volume compared with the national total: Σ resolved P50 (entity 'all') from the as-of month, scaled × 12/covered when fewer than 12 months are covered. */
  smcCentralT: number
  sharePct: number
  months: { from: string; to: string; covered: number }
  /** True when smcCentralT was scaled up from fewer than 12 covered months (the seasonal profile is not corrected for). */
  annualised: boolean
  /** modeled when any month is modeled or the figure is annualised; the note says so and names the fix. */
  provenance: Provenance
}

/**
 * SMC's resolved 12-month volume of a line as a share of the national total; null without a
 * national figure or without requirement rows in the window. A window the stored months only
 * partly cover is annualised (× 12/covered) and flagged, never reported as the bare partial sum.
 */
export function nationalShare(commodity: ProcCommodityId, asOf: string = today()): NationalShare | null {
  const national = NATIONAL_TOTALS[commodity]
  if (!national) return null
  const date = asOfDate(asOf)
  const from = date.slice(0, 7)
  const to = addMonths(from, 11)
  const resolved = resolveRequirements({ commodity, entityId: 'all', from, to })
  if (resolved.length === 0) return null
  const covered = resolved.length
  const coveredT = resolved.reduce((s, r) => s + r.p50, 0)
  const annualised = covered < 12
  const smcCentralT = annualised ? (coveredT * 12) / covered : coveredT
  const modeledMonths = resolved.some((r) => r.sourceUsed === 'modeled')
  const note = annualised
    ? `Annualised from ${covered} of 12 months (${grp(coveredT)} t × 12/${covered}; seasonality not corrected): extend the requirement horizon to ${to} for an exact share`
    : `${modeledMonths ? 'Modeled' : 'Resolved'} requirement months (actual > plan > modeled) against an approximate national total`
  return {
    commodity,
    ...national,
    smcCentralT,
    sharePct: (100 * smcCentralT) / national.nationalT,
    months: { from, to, covered },
    annualised,
    provenance: { source: 'proc_requirements', asOf: date, modeled: annualised || modeledMonths, note },
  }
}
