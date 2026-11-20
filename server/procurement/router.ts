// Domain router of the Commodity Procurement module (/api/procurement): the API surface of
// contract.md §3.4c over the Stage 5 services. server/routes/index.ts mounts it behind
// requireModule('procurement') (403 module_disabled beats 401) and the admin-PIN pre-registrations
// of the config writes (policy, budgets, budgets/from-strip, coefficients/:id, landed-params,
// tariffs, freight-routes, requirements/plan, and data/router.ts's calendar PUT / DELETE under
// /api/procurement/data/calendar); nothing here checks the PIN. The /views/* BFF is
// Stage 6's. Decisions a reader must know:
// - Errors: one wrapper (`wrap`, exported for the module's later sub-routers) maps ZodError → 400
//   invalid with the issues, GovernanceError → its status and body (invalid_persona 400,
//   persona_not_allowed / maker_checker / doa_exceeded 403, not_found 404, invalid_transition 409,
//   no_reference_price 422), ProcNotFoundError → 404, OverrideTargetError and DecisionInputError
//   → 400, ProcInvariantError → 400 on a CHECK, NOT NULL or FOREIGN KEY failure (a bad body) else
//   409 (a collision, a fixation over the quantity, a tag rule), JobBusyError → 409, anything else
//   → 500 and the console. A contract naming a supplier is checked first (404 naming it).
// - Persona: personaOf(req) (X-Persona; the desk when absent, 400 invalid_persona otherwise) is
//   read on every workflow write, on GET /persona and on the approval reads, whose allowedActions
//   and blockedReason depend on it; every persona-dependent response carries authenticated: false.
//   The PIN-gated config writes act as 'admin'. Governance sizes approvals at fx.ts's
//   governanceFx (the budget rate with the AUD cross on the same USD leg), the tick the demo seed
//   sizes with too, so a subject carries one peso figure over HTTP and in the seeded database.
// - Shapes the client already reads here, not under /views/* (shared/procurement-views.ts
//   PROC_VIEW_PATHS): GET and PUT /policy answer E's PolicyView (the budget rate its USD
//   equivalents use, both DOA ladders per persona; fxRate is null only when no USD/PHP rate is
//   stored at all — a deleted strip — never an invented one), the approval reads and transitions
//   answer E's ApprovalRow on top of the hub's Approval (line, asset, title built from the stored
//   subject, window) plus every refusal sentence under `blocked`, POST /alerts/recompute answers
//   AlertRecomputeResult (`open` a count, the rows under `rows`) and the overrides answer
//   OverrideResult (`recomputed`: the requirement rows written and coverage and CFaR, which are
//   computed on read from them; budgets are per-tonne figures an override never touches). The two
//   row mappers (policyView, approvalRow) live in views.ts since Stage 6 so the Book view reads
//   the same rows; the /views/* handlers below hand the persona and the validated as-of to it, and
//   GET /derivations/:id reads views.derivationView, which adds the budget FX rate derived from the
//   stored strip ('fx_budget_rate') to the stored requirement and coefficient derivations.
// - Query dates and numbers are validated here (isoDateSchema, monthSchema, coerced integers)
//   before a service's dateOf() could turn a malformed value into a 500; a service that validates
//   its own as-of (governance, decisions) is still handed a validated one. GET /fx?kind=forward
//   needs tenorMonths (400 otherwise); a forward or budget quote the resolver answered with the
//   spot (no strip on the date) says so in the note.
// - PUT /coefficients/:id patches the coefficient AND re-evaluates every consumption model that
//   reads it (requirements.ts recomputeDependents) in one transaction, as the override path does;
//   the rules the evaluation enforces (a positive value, a 12- or 4-entry non-negative profile with
//   a positive sum) are checked on the body first, so a bad edit is a 400, never a rolled-back 500.
// - Ids the frozen schemas do not carry: contracts CT-<yyyymmdd>-<seq> and hedges HG-<yyyymmdd>-
//   <seq> (the day's next free number), suppliers SUP-<slug(name)> (an existing id is a 409, never a
//   silent replace), inventory INV-<entity>-<commodity>-<asOf>-<slug(location)> (the repo keeps the
//   existing id on the natural key; 200 on a refresh, 201 on a new count), budgets
//   B-<fy>-v<version>-<commodity>-<month> (the id budgetsFromStrip writes; PUT /budgets takes the
//   year's next version unless one is given), landed params <commodity>:<ORIGIN|*> (the origin
//   uppercased, as the resolver looks it up), tariffs and freight routes by NATURAL KEY first — a
//   PUT matching a stored row on (commodity, regime, quotaBucket, validFrom) or (origin,
//   originLabel) edits that row under its id (a seeded `corn_mfn_in_2029` stays one row, and the
//   lowest-rate / default-route resolvers read the correction) and only a new key gets a derived id
//   (<commodity>_<regime>_<bucket>_<validFrom>, <origin>_<label> slugged). Book creates, stock
//   counts and the reference-row writes are audited here (entity = the table's noun, tag = the
//   subject's; the two release-calendar writes of data/router.ts are audited the same way) because
//   the repo's upserts are not; the status setters, policy appends, coefficient
//   patches, governance, overrides and budgetsFromStrip audit themselves.
// - GET /overview is the domain summary: the coverage strip (coverageSummaryAll), cost vs budget
//   from the latest mark of every line, the group totals from the latest group mark, the open alert
//   counts and the forecast skill (forecast/service.ts forecastSkillSummary: per price-run line the
//   origins its latest succeeded backtest scored at RELIABILITY_HORIZON, ready from
//   MIN_SCORED_ORIGINS; read from the stored runs, never Python). The hub declares no overview type and
//   shared/procurement-views.ts ProcOverview is the Stage 6 page view (GET /views/overview), so the
//   shape is declared here. demo.seeded ignores the audit log, which a demo clear keeps by design.
// - The price forecasts' surface — /forecast/* (scorecard, fan, hedgehog, FVA, live vintages, runs
//   and POST /forecast/run, which starts procurement.backtest or procurement.forecast) — is
//   forecast/router.ts, mounted after the data layer's with this file's `wrap` handed in.
// - GET /risk reruns the mark job's group simulation (jobs.ts simulateGroup) on fresh ladders and
//   writes nothing; GET /calendar serves the release calendar's default window (data/calendar.ts
//   calendarView: 7 days back to 60 ahead of now, `next` the first row after now), while the data
//   layer's own surface — /data/* (series, releases, any calendar window and its PIN-gated edits,
//   status, documents, POST /data/refresh) — is data/router.ts, mounted after the
//   ensureProcurement middleware with this file's `wrap` handed in.
// - Stage 9: the strategy engine's surface (/strategy/*: a line's latest recommendations, windows,
//   carry, value, backtest, CFaR and POST /strategy/run) is strategy/router.ts, mounted like the
//   forecast router; GET /views/strategy is views.ts strategyView; POST
//   /approvals/from-recommendation is the recommendation → decision → approval seam (views.ts
//   approvalFromRecommendation, decision 12: one transaction; its own refusals — 404, 409
//   already_linked / stale_recommendation (an older run, or a delivery month already past), 422
//   nothing_to_submit / no_reference_price (no price, a regulated line, no USD/PHP rate) — map through
//   `wrap` like a GovernanceError) answering the client's ApprovalRow with 201.
import { Router, type Request, type Response } from 'express'
import { basename } from 'node:path'
import { z } from 'zod'
import type { Provenance } from '../../shared/api.js'
import {
  CONTRACT_STATUSES,
  HEDGE_STATUSES,
  HORIZON_BUCKETS,
  ORIGINS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_ACTIONS,
  PROC_ASSETS,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  PROC_STATES,
  addMonths,
  approvalCreateSchema,
  approvalFromRecommendationSchema,
  budgetFromStripSchema,
  budgetPutSchema,
  businessUnitSchema,
  coefficientPatchSchema,
  commoditiesForAsset,
  commoditySchema,
  contractInputSchema,
  decisionInputSchema,
  doaLimitPhp,
  fixationInputSchema,
  freightRoutePutSchema,
  hedgeInputSchema,
  collarInputSchema,
  adviceSchema,
  inventoryInputSchema,
  isoDateSchema,
  landedCostQuoteSchema,
  landedParamsPutSchema,
  monthOf,
  overrideSchema,
  policyPutSchema,
  requirementPlanSchema,
  supplierInputSchema,
  tariffPutSchema,
  transitionSchema,
  type Alert,
  type AlertSeverity,
  type BudgetRow,
  type Coefficient,
  type Contract,
  type Hedge,
  type LandedCostResult,
  type Persona,
  type ProcCommodityId,
  type ProcMeta,
  type RequirementsResponse,
} from '../../shared/procurement.js'
import { FX_MODES, type AlertRecomputeResult, type FxMode, type OverrideResult } from '../../shared/procurement-views.js'
import { FORECAST_LINE_BY_ASSET } from '../../shared/procurement/forecast.js'
import type { AssetId } from '../../shared/universe.js'
import { dbPath } from '../db/client.js'
import { JobBusyError } from '../jobs/registry.js'
import './ai-blocks.js'
import { recomputeAlerts } from './alerts.js'
import { collarLegs, optionFieldsAtBooking } from './optionBook.js'
import { coverageFor, coverageSummaryAll, type CoverageSummaryRow } from './coverage.js'
import { calendarView } from './data/calendar.js'
import { createDataRouter } from './data/router.js'
import { DecisionInputError, decisionBacktest, recordDecision, scoreDecisions } from './decisions.js'
import { exposureView } from './exposure.js'
import { createForecastRouter } from './forecast/router.js'
import { forecastSkillSummary, type ForecastSkillSummary } from './forecast/service.js'
import { FX_FIX, audPhp, budgetRate, fxQuoteFor, governanceFx } from './fx.js'
import { GovernanceError, advise, personaOf, personaResponse, structureLegs, submit, transition } from './governance.js'
import { OptionActionError, derivativeActorRefusal, exerciseOption, expireOption, expiryOf } from './optionActions.js'
import { registerProcurementJobs, simulateGroup } from './jobs.js'
import { DEFAULT_ORIGINS, budgetsFromStrip, landedCostResponse, quoteLandedCost } from './landedCost.js'
import * as repo from './repo.js'
import { reportView } from './report.js'
import { OverrideTargetError, applyOverride, overrideAllowed, recomputeDependents, requirementsResponse, revertOverride, writePlan } from './requirements.js'
import { MAX_PATHS, MIN_PATHS } from './risk.js'
import { createStrategyRouter } from './strategy/router.js'
import { RecommendationSeamError, approvalFromRecommendation, approvalRow, bookView, expiryDecisions, derivationView, outlookView, overviewView, policyView, requirementsView, strategyView } from './views.js'

registerProcurementJobs()

export const router = Router()

// ---------------------------------------------------------------------------
// Wrapper, persona, query helpers
// ---------------------------------------------------------------------------

type Handler = (req: Request, res: Response) => unknown

/** SQLite constraint codes that mean the body was wrong (400), not that it collided with a row (409). */
const BAD_BODY_CODES = ['SQLITE_CONSTRAINT_CHECK', 'SQLITE_CONSTRAINT_NOTNULL', 'SQLITE_CONSTRAINT_FOREIGNKEY']

/** The module's error mapping (header); the later sub-routers reuse it so one error body shape holds under /api/procurement. */
export const wrap =
  (fn: Handler) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res)
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'invalid', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) })
      } else if (err instanceof GovernanceError || err instanceof RecommendationSeamError) {
        res.status(err.status).json(err.body())
      } else if (err instanceof repo.ProcNotFoundError) {
        res.status(404).json({ error: 'not_found', message: err.message })
      } else if (err instanceof OverrideTargetError || err instanceof DecisionInputError) {
        res.status(400).json({ error: 'invalid', message: err.message })
      } else if (err instanceof repo.ProcInvariantError) {
        const bad = err.code != null && BAD_BODY_CODES.includes(err.code)
        const message = err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ? `${err.message}: the body names a row that does not exist` : err.message
        res.status(bad ? 400 : 409).json({ error: bad ? 'invalid' : 'conflict', message, code: err.code })
      } else if (err instanceof JobBusyError) {
        res.status(409).json({ error: 'busy', message: err.message })
      } else {
        console.error('[procurement]', err)
        res.status(500).json({ error: 'internal', message: err instanceof Error ? err.message : 'Internal error' })
      }
    }
  }

const today = (): string => new Date().toISOString().slice(0, 10)
const nowIso = (): string => new Date().toISOString()
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
/** The query as strings (a repeated key keeps its first value) for the zod query schemas. */
const query = (req: Request): Record<string, string | undefined> => Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, str(Array.isArray(v) ? v[0] : v)]))
const idParam = (req: Request): number => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) throw new z.ZodError([{ code: 'custom', path: ['id'], message: 'Invalid id', input: req.params.id }])
  return id
}
const slug = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'x'
const stamp = (persona: Persona) => ({ persona, authenticated: false as const })
/** The newest date among dated values (date parts); null when none. */
const latestDate = (dates: readonly (string | null | undefined)[]): string | null => dates.reduce<string | null>((m, d) => (d && (!m || d.slice(0, 10) > m) ? d.slice(0, 10) : m), null)
const provenance = (source: string, asOf: string | null, extra: Partial<Provenance> = {}): Provenance => ({ source, asOf, ...extra })

const assetSchema = z.enum(PROC_ASSETS as [AssetId, ...AssetId[]])
const monthOrDateSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/, 'YYYY-MM or YYYY-MM-DD')
const intQuery = (min: number, max: number) => z.coerce.number().int().min(min).max(max)
const flagSchema = z.enum(['1', '0', 'true', 'false']).transform((v) => v === '1' || v === 'true')
const asOfQuery = z.object({ asOf: isoDateSchema.optional() })
const closeSchema = z.object({ closePrice: z.number().positive(), closeDate: isoDateSchema })

/** GET /requirements over an asset's lines: one response per line merged (rows, resolution, the coefficients read, one note per distinct note). */
function mergeRequirements(parts: RequirementsResponse[]): RequirementsResponse {
  if (parts.length === 1) return parts[0]
  const coefficients = new Map<string, Coefficient>()
  for (const p of parts) for (const c of p.coefficients) coefficients.set(c.id, c)
  const notes = [...new Set(parts.flatMap((p) => (p.provenance.note ? [p.provenance.note] : [])))]
  return {
    rows: parts.flatMap((p) => p.rows),
    resolved: parts.flatMap((p) => p.resolved),
    coefficients: [...coefficients.values()],
    provenance: provenance(parts[0].provenance.source, latestDate(parts.map((p) => p.provenance.asOf)), { modeled: parts.some((p) => p.provenance.modeled), ...(notes.length ? { note: notes.join(' · ') } : {}) }),
  }
}

// A fresh database answers without a boot hook: the spec-derived and reference rows are ensured
// once per connection before any handler runs (repo.ensureProcurement is idempotent).
router.use((_req, res, next) => {
  try {
    repo.ensureProcurement()
    next()
  } catch (err) {
    console.error('[procurement]', err)
    res.status(500).json({ error: 'internal', message: err instanceof Error ? err.message : 'Internal error' })
  }
})

// The data layer's surface (Stage 7, data/router.ts): behind the same module gate and middleware.
router.use('/data', createDataRouter(wrap))
// The price forecasts' surface (Stage 8, forecast/router.ts): the same gate, middleware and wrapper.
router.use('/forecast', createForecastRouter(wrap))
// The strategy engine's surface (Stage 9, strategy/router.ts): the same gate, middleware and wrapper.
router.use('/strategy', createStrategyRouter(wrap))

// ---------------------------------------------------------------------------
// Meta, persona
// ---------------------------------------------------------------------------

router.get(
  '/meta',
  wrap((_req, res) => {
    const policy = repo.currentPolicy()
    const counts = repo.demoCounts()
    const seeded = Object.entries(counts).some(([table, n]) => table !== 'proc_audit_log' && n > 0)
    const meta: ProcMeta = {
      commodities: PROC_COMMODITY_IDS.map((id) => PROC_COMMODITIES[id]),
      businessUnits: repo.listEntities(),
      buckets: HORIZON_BUCKETS,
      personas: PERSONAS.map((id) => ({ id, label: PERSONA_LABEL[id], physicalLimitPhp: doaLimitPhp(policy.policy.doa, 'physical', id), derivativeLimitPhp: doaLimitPhp(policy.policy.doa, 'derivative', id) })),
      policyVersion: policy.version,
      authenticated: false,
      demo: { seeded, db: basename(dbPath()) },
      provenance: provenance('shared/procurement.ts · proc_entities · proc_policy_versions', policy.setAt.slice(0, 10), { note: `${policy.policy.doa.note} Personas are asserted by the X-Persona header, never authenticated.` }),
    }
    res.json(meta)
  }),
)

router.get('/persona', wrap((req, res) => res.json(personaResponse(personaOf(req), repo.currentPolicy().policy))))

// ---------------------------------------------------------------------------
// Requirements, derivations, overrides, coefficients, consumption models
// ---------------------------------------------------------------------------

const requirementsQuery = z.object({
  asset: assetSchema.optional(),
  commodity: commoditySchema.optional(),
  entityId: businessUnitSchema.or(z.literal('all')).optional(),
  scenario: z.string().min(1).max(40).optional(),
  from: monthOrDateSchema.optional(),
  to: monthOrDateSchema.optional(),
})

router.get(
  '/requirements',
  wrap((req, res) => {
    const q = requirementsQuery.parse(query(req))
    const from = q.from ?? monthOf(today())
    const to = q.to ?? addMonths(from, 24)
    const base = { entityId: q.entityId, scenario: q.scenario, from, to }
    const lines = q.commodity ? [q.commodity] : q.asset ? commoditiesForAsset(q.asset) : null
    res.json(lines ? mergeRequirements(lines.map((commodity) => requirementsResponse({ ...base, commodity }))) : requirementsResponse(base))
  }),
)

router.put('/requirements/plan', wrap((req, res) => res.json(writePlan(requirementPlanSchema.parse(req.body), 'admin'))))

router.get(
  '/derivations/:id',
  wrap((req, res) => {
    const { asOf } = asOfQuery.parse(query(req))
    const d = derivationView(String(req.params.id), asOf)
    if (!d) return res.status(404).json({ error: 'not_found', message: `derivation ${String(req.params.id)} not found` })
    res.json(d)
  }),
)

// ---------------------------------------------------------------------------
// Page views (the BFF, views.ts): the persona from the header, the as-of validated here
// ---------------------------------------------------------------------------

router.get('/views/overview', wrap((req, res) => res.json(overviewView({ asOf: asOfQuery.parse(query(req)).asOf, persona: personaOf(req) }))))

router.get(
  '/views/requirements',
  wrap((req, res) => {
    const q = z.object({ asset: assetSchema, asOf: isoDateSchema.optional() }).parse(query(req))
    res.json(requirementsView(q.asset, { asOf: q.asOf, persona: personaOf(req) }))
  }),
)

router.get('/views/book', wrap((req, res) => res.json(bookView({ asOf: asOfQuery.parse(query(req)).asOf, persona: personaOf(req) }))))

// The Price outlook (Stage 8): one procurement asset's price line. Every procurement asset names a line today
// (shared/procurement/forecast.ts FORECAST_LINE_BY_ASSET); one added without a line answers 404, not the view's throw.
router.get(
  '/views/outlook',
  wrap((req, res) => {
    const q = z.object({ asset: assetSchema, asOf: isoDateSchema.optional() }).parse(query(req))
    if (FORECAST_LINE_BY_ASSET[q.asset] == null) return res.status(404).json({ error: 'not_found', message: `${q.asset} has no procurement price line to forecast` })
    res.json(outlookView(q.asset, { asOf: q.asOf, persona: personaOf(req) }))
  }),
)

// The Strategy page (Stage 9): the asset's latest strategy runs, the landed tab at `origin` (an origin of the
// asset's first line; its budget origin when omitted) and `fx` (FX_MODES, spot by default). `asOf` is read only
// when no run is stored (the view is otherwise as of the line's latest run).
const strategyQuery = z
  .object({ asset: assetSchema, origin: z.enum(ORIGINS).optional(), fx: z.enum(FX_MODES as [FxMode, ...FxMode[]]).default('spot'), asOf: isoDateSchema.optional() })
  .superRefine((q, ctx) => {
    const line = commoditiesForAsset(q.asset)[0]
    if (q.origin != null && line != null && !DEFAULT_ORIGINS[line].includes(q.origin)) ctx.addIssue({ code: 'custom', path: ['origin'], message: `${q.origin} is not an origin of ${line} (${DEFAULT_ORIGINS[line].join(', ') || 'none'})` })
  })

router.get(
  '/views/strategy',
  wrap((req, res) => {
    const q = strategyQuery.parse(query(req))
    res.json(strategyView(q.asset, q.origin ?? null, q.fx, { asOf: q.asOf, persona: personaOf(req) }))
  }),
)

// The committee report (Stage 11): every block as of `asOf` (today, UTC, when omitted) for the asserted persona, read-only (report.ts).
router.get('/views/report', wrap((req, res) => res.json(reportView({ asOf: asOfQuery.parse(query(req)).asOf, persona: personaOf(req) }))))

/** The override gate (header): the personas requirements.ts names; the others are refused as persona_not_allowed with the sentence the UI shows. */
function overridePersona(req: Request): Persona {
  const persona = personaOf(req)
  const gate = overrideAllowed(persona)
  if (!gate.allowed) throw new GovernanceError(403, 'persona_not_allowed', gate.blockedReason ?? 'Override not allowed', { persona })
  return persona
}

/** What a page must refetch after an override or its revert (E's OverrideResult.recomputed, header): nothing when no requirement row was written. */
const recomputedAfter = (rowsWritten: number): OverrideResult['recomputed'] => (rowsWritten > 0 ? ['requirements', 'coverage', 'cfar'] : [])

router.post(
  '/overrides',
  wrap((req, res) => {
    const persona = overridePersona(req)
    const { asOf } = asOfQuery.parse(query(req))
    const out = applyOverride(overrideSchema.parse(req.body), persona, { asOf })
    res.json({ ...out, recomputed: recomputedAfter(out.affected), ...stamp(persona) })
  }),
)

router.delete(
  '/overrides/:anchorId',
  wrap((req, res) => {
    const persona = overridePersona(req)
    const anchorId = String(req.params.anchorId)
    const out = revertOverride(anchorId, persona)
    res.json({ ...out, kind: anchorId.startsWith('req:') ? 'requirement' : 'coefficient', target: anchorId, recomputed: recomputedAfter(out.reverted), ...stamp(persona) })
  }),
)

router.get(
  '/coefficients',
  wrap((_req, res) => {
    const rows = repo.listCoefficients()
    res.json({ rows, provenance: provenance('proc_coefficients', latestDate(rows.map((c) => c.asOf)), { modeled: rows.some((c) => c.tier !== 'A'), note: 'Technical coefficients of the volume model; tier A disclosed or verified, B derived, C analyst estimate' }) })
  }),
)

const validProfile = (p: readonly number[]): boolean => (p.length === 12 || p.length === 4) && p.every((x) => Number.isFinite(x) && x >= 0) && p.reduce((s, x) => s + x, 0) > 0

/** The hub's patch plus the rules the models' evaluation enforces (header): a positive value, a well-formed profile. */
const coefficientBodySchema = coefficientPatchSchema.superRefine((b, ctx) => {
  if (!(b.value > 0)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'the models multiply or divide by a coefficient: its value must be a positive number' })
  if (b.profile && !validProfile(b.profile)) ctx.addIssue({ code: 'custom', path: ['profile'], message: 'a seasonal profile is 12 monthly or 4 quarterly non-negative indices with a positive sum' })
})

router.put(
  '/coefficients/:id',
  wrap((req, res) => {
    const id = String(req.params.id)
    const patch = coefficientBodySchema.parse(req.body)
    res.json(
      repo.withTransaction(() => {
        const coefficient = repo.patchCoefficient(id, patch, 'admin')
        return { ...coefficient, recomputedRows: recomputeDependents(id) }
      }),
    )
  }),
)

router.get(
  '/consumption-models',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), entityId: businessUnitSchema.optional() }).parse(query(req))
    const rows = repo.listConsumptionModels(q)
    res.json({ rows, provenance: provenance('proc_consumption_models', latestDate(rows.map((m) => m.updatedAt)), { modeled: true, ...(rows.length ? {} : { note: 'No consumption models yet: run DB_PATH=data/demo.db npm run proc:seed-demo' }) }) })
  }),
)

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

const NO_BUDGET_NOTE = 'No budget set — build one from the futures strip (POST /budgets/from-strip) or upload rows (PUT /budgets)'

router.get(
  '/budgets',
  wrap((req, res) => {
    const q = z.object({ fiscalYear: intQuery(2000, 2100).optional(), version: intQuery(1, 10_000).optional(), commodity: commoditySchema.optional() }).parse(query(req))
    const rows = repo.listBudgets(q)
    const versions = new Map<string, { fiscalYear: number; version: number; rows: number; setAt: string; setBy: string; tag: BudgetRow['tag'] }>()
    for (const r of repo.listBudgets({ fiscalYear: q.fiscalYear })) {
      const key = `${r.fiscalYear}:${r.version}`
      const v = versions.get(key)
      if (v) {
        v.rows++
        if (r.setAt > v.setAt) v.setAt = r.setAt
      } else versions.set(key, { fiscalYear: r.fiscalYear, version: r.version, rows: 1, setAt: r.setAt, setBy: r.setBy, tag: r.tag })
    }
    res.json({
      rows,
      versions: [...versions.values()],
      provenance: provenance('proc_budgets', latestDate(rows.map((r) => r.setAt)), { modeled: rows.some((r) => r.components?.modeled === true), ...(rows.length ? {} : { note: NO_BUDGET_NOTE }) }),
    })
  }),
)

router.put(
  '/budgets',
  wrap((req, res) => {
    const body = budgetPutSchema.parse(req.body)
    const version = body.version ?? repo.latestBudgetVersion(body.fiscalYear) + 1
    const setAt = nowIso()
    const rows: BudgetRow[] = body.rows.map((r) => ({
      id: `B-${body.fiscalYear}-v${version}-${r.commodity}-${r.month}`,
      fiscalYear: body.fiscalYear,
      version,
      commodity: r.commodity,
      month: r.month,
      budgetUsdT: r.budgetUsdT,
      budgetPhpT: r.budgetPhpT,
      fxAssumption: r.fxAssumption,
      components: r.components == null ? null : (r.components as LandedCostResult),
      setAt,
      setBy: 'admin',
      tag: 'live',
    }))
    const written = repo.withTransaction(() => {
      const n = repo.upsertBudgets(rows)
      repo.auditProc({ entity: 'budget', entityId: `${body.fiscalYear}:v${version}`, action: 'update', actorPersona: 'admin', before: null, after: { fiscalYear: body.fiscalYear, version, rows: n }, context: { months: rows.map((r) => `${r.commodity}:${r.month}`), setAt } })
      return n
    })
    res.json({ fiscalYear: body.fiscalYear, version, written, rows: repo.listBudgets({ fiscalYear: body.fiscalYear, version }) })
  }),
)

router.post(
  '/budgets/from-strip',
  wrap((req, res) => {
    const body = budgetFromStripSchema.parse(req.body)
    const { asOf } = asOfQuery.parse(query(req))
    res.json(budgetsFromStrip(body.fiscalYear, { fxAssumption: body.fxAssumption, commodities: body.commodities, setBy: 'admin', asOf }))
  }),
)

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

router.get('/policy', wrap((_req, res) => res.json(policyView(repo.currentPolicy(), today()))))

router.get(
  '/policy/versions',
  wrap((_req, res) => {
    const rows = repo.listPolicyVersions()
    res.json({ rows, provenance: provenance('proc_policy_versions', latestDate(rows.map((r) => r.setAt))) })
  }),
)

router.put(
  '/policy',
  wrap((req, res) => {
    const { policy, note } = policyPutSchema.parse(req.body)
    res.json(policyView(repo.appendPolicy(policy, 'admin', note ?? null), today()))
  }),
)

// ---------------------------------------------------------------------------
// Book: suppliers, contracts, fixations, hedges, inventory
// ---------------------------------------------------------------------------

router.get(
  '/suppliers',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional() }).parse(query(req))
    res.json({ rows: repo.listSuppliers(q), provenance: provenance('proc_suppliers', null) })
  }),
)

router.post(
  '/suppliers',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = supplierInputSchema.parse(req.body)
    const id = `SUP-${slug(body.name)}`
    if (repo.getSupplier(id)) return res.status(409).json({ error: 'conflict', message: `supplier ${id} already exists` })
    const row = repo.withTransaction(() => {
      const created = repo.upsertSupplier({ id, ...body, tag: 'live' })
      repo.auditProc({ entity: 'supplier', entityId: id, action: 'create', actorPersona: persona, before: null, after: created })
      return created
    })
    res.status(201).json(row)
  }),
)

router.get(
  '/contracts',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), entityId: businessUnitSchema.optional(), status: z.enum(CONTRACT_STATUSES).optional() }).parse(query(req))
    const rows = repo.listContracts({ commodity: q.commodity, entityId: q.entityId, status: q.status ? [q.status] : undefined })
    res.json({ rows, fixations: repo.listFixations(rows.map((c) => c.id)), provenance: provenance('proc_contracts · proc_fixations', latestDate(rows.map((c) => c.updatedAt))) })
  }),
)

router.get(
  '/contracts/:id',
  wrap((req, res) => {
    const id = String(req.params.id)
    const contract = repo.getContract(id)
    if (!contract) return res.status(404).json({ error: 'not_found', message: `contract ${id} not found` })
    res.json({ ...contract, fixations: repo.listFixations(id), approval: contract.approvalId == null ? null : repo.getApproval(contract.approvalId) })
  }),
)

router.post(
  '/contracts',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = contractInputSchema.parse(req.body)
    if (body.supplierId != null && !repo.getSupplier(body.supplierId)) return res.status(404).json({ error: 'not_found', message: `supplier ${body.supplierId} not found` })
    const at = nowIso()
    const row = repo.withTransaction(() => {
      const id = repo.nextBookId('CT', new Set(repo.listContracts().map((c) => c.id)))
      const draft: Contract = { id, ...body, status: 'draft', approvalId: null, tag: 'live', createdAt: at, updatedAt: at }
      const created = repo.upsertContract(draft)
      repo.auditProc({ entity: 'contract', entityId: id, action: 'create', actorPersona: persona, before: null, after: created })
      return created
    })
    res.status(201).json(row)
  }),
)

router.post(
  '/contracts/:id/fixations',
  wrap((req, res) => {
    const persona = personaOf(req)
    const contractId = String(req.params.id)
    const body = fixationInputSchema.parse(req.body)
    const contract = repo.getContract(contractId)
    if (!contract) return res.status(404).json({ error: 'not_found', message: `contract ${contractId} not found` })
    const row = repo.withTransaction(() => {
      const fixation = repo.addFixation({ contractId, ...body })
      repo.auditProc({ entity: 'contract', entityId: contractId, action: 'update', actorPersona: persona, reason: body.note, before: null, after: { fixation }, context: { kind: 'fixation' }, tag: contract.tag })
      return fixation
    })
    res.status(201).json(row)
  }),
)

router.get(
  '/hedges',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), status: z.enum(HEDGE_STATUSES).optional() }).parse(query(req))
    const rows = repo.listHedges({ commodity: q.commodity, status: q.status ? [q.status] : undefined })
    res.json({ rows, provenance: provenance('proc_hedges', latestDate(rows.map((h) => h.tradeDate))) })
  }),
)

router.post(
  '/hedges',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = hedgeInputSchema.parse(req.body)
    const option = optionFieldsAtBooking(body)
    if (!option.ok) return res.status(422).json({ error: 'quote_not_priceable', message: option.reason })
    const row = repo.withTransaction(() => {
      const id = repo.nextBookId('HG', new Set(repo.listHedges().map((h) => h.id)))
      const draft: Hedge = { id, ...body, ...option.fields, status: 'draft', closePrice: null, closeDate: null, approvalId: null, hedgeAccounted: false, tag: 'live' }
      const created = repo.upsertHedge(draft)
      repo.auditProc({ entity: 'hedge', entityId: id, action: 'create', actorPersona: persona, before: null, after: created })
      return created
    })
    res.status(201).json(row)
  }),
)

router.post(
  '/hedges/collar',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = collarInputSchema.parse(req.body)
    const legs = collarLegs(body)
    if (!legs.ok) return res.status(422).json({ error: 'quote_not_priceable', message: legs.reason })
    const rows = repo.withTransaction(() => {
      const taken = new Set(repo.listHedges().map((h) => h.id))
      const structureId = repo.nextBookId('ST', new Set(repo.listHedges().flatMap((h) => (h.structureId ? [h.structureId] : []))))
      return legs.legs.map((leg) => {
        const id = repo.nextBookId('HG', taken)
        taken.add(id)
        const created = repo.upsertHedge({ ...leg, id, structureId, status: 'draft', closePrice: null, closeDate: null, approvalId: null, hedgeAccounted: false, tag: 'live' })
        repo.auditProc({ entity: 'hedge', entityId: id, action: 'create', actorPersona: persona, before: null, after: created })
        return created
      })
    })
    res.status(201).json({ structureId: rows[0].structureId, legs: rows })
  }),
)

router.post(
  '/hedges/:id/close',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = String(req.params.id)
    const body = closeSchema.parse(req.body)
    const hedge = repo.getHedge(id)
    if (!hedge) return res.status(404).json({ error: 'not_found', message: `hedge ${id} not found` })
    if (hedge.status !== 'open') return res.status(409).json({ error: 'invalid_transition', from: hedge.status, action: 'close', message: `hedge ${id} is ${hedge.status}; only an open hedge can be closed` })
    // A collar's bought call never leaves the book before its sold put: that would leave a written put naked.
    const liveSold = hedge.side === 'buy' ? structureLegs(hedge).filter((l) => l.side === 'sell' && (l.status === 'open' || l.status === 'approved')) : []
    if (liveSold.length) return res.status(409).json({ error: 'invalid_transition', from: hedge.status, action: 'close', message: `hedge ${id} is the bought leg of ${hedge.structureKind ?? 'structure'} ${hedge.structureId}: close the sold leg ${liveSold.map((l) => l.id).join(', ')} first` })
    // Options program Stage 6: closing (selling) a derivative is a trade — Treasury, the CFO or the Risk Committee, never its approver;
    // an option past its expiry is no longer for sale: the exchange settled it.
    const lastTrade = hedge.instrument === 'option_call' || hedge.instrument === 'option_put' ? expiryOf(hedge) : null
    if (lastTrade != null && today() > lastTrade) return res.status(409).json({ error: 'invalid_transition', message: `${id} expired on ${lastTrade}: settle it at the expiry settle (POST /hedges/${id}/expire)` })
    const refused = derivativeActorRefusal(hedge, persona)
    if (refused) return res.status(refused.status).json({ error: refused.code, message: refused.message })
    res.json(repo.setHedgeStatus(id, 'closed', persona, { ...body, closeReason: 'sold' }, str(req.body?.reason) ?? null))
  }),
)

// Options program Stage 6: exercise a bought option early, or settle an option or a collar at its expiry as the exchange
// does (optionActions.ts). The body may give the settle ({ settle: { quote, date } }); otherwise the stored one is read.
const optionActionSchema = z.object({ settle: z.object({ quote: z.number().positive(), date: isoDateSchema }).nullish(), reason: z.string().max(500).nullish() })
for (const [path, act] of [
  ['exercise', exerciseOption],
  ['expire', expireOption],
] as const) {
  router.post(
    `/hedges/:id/${path}`,
    wrap((req, res) => {
      const body = optionActionSchema.parse(req.body ?? {})
      try {
        res.json(act(String(req.params.id), personaOf(req), { today: today(), settle: body.settle ?? null, reason: body.reason ?? null }))
      } catch (err) {
        if (err instanceof OptionActionError) return res.status(err.status).json({ error: err.code, message: err.message })
        throw err
      }
    }),
  )
}

router.get(
  '/inventory',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), entityId: businessUnitSchema.optional(), asOf: isoDateSchema.optional() }).parse(query(req))
    const rows = repo.listInventory({ commodity: q.commodity, entityId: q.entityId, asOfMax: q.asOf })
    res.json({ rows, provenance: provenance('proc_inventory', latestDate(rows.map((r) => r.asOf))) })
  }),
)

router.post(
  '/inventory',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = inventoryInputSchema.parse(req.body)
    const { stored, before } = repo.withTransaction(() => {
      const before = repo.listInventory({ commodity: body.commodity, entityId: body.entityId }).find((r) => r.asOf === body.asOf && r.location === body.location) ?? null
      const stored = repo.upsertInventory({ id: `INV-${body.entityId}-${body.commodity}-${body.asOf}-${slug(body.location)}`, ...body, tag: 'live' })
      repo.auditProc({ entity: 'inventory', entityId: stored.id, action: before ? 'update' : 'create', actorPersona: persona, before, after: stored, tag: stored.tag })
      return { stored, before }
    })
    res.status(before ? 200 : 201).json(stored)
  }),
)

router.delete(
  '/inventory/:id',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = String(req.params.id)
    const before = repo.listInventory().find((r) => r.id === id)
    if (!before) return res.status(404).json({ error: 'not_found', message: `inventory ${id} not found` })
    repo.withTransaction(() => {
      repo.deleteInventory(id)
      repo.auditProc({ entity: 'inventory', entityId: id, action: 'update', actorPersona: persona, before, after: null, context: { deleted: true }, tag: before.tag })
    })
    res.status(204).end()
  }),
)

// ---------------------------------------------------------------------------
// Coverage, landed cost and its reference rows, FX, exposure, risk, marks
// ---------------------------------------------------------------------------

router.get(
  '/coverage',
  wrap((req, res) => {
    const q = z.object({ asset: assetSchema.optional(), commodity: commoditySchema.optional(), entityId: businessUnitSchema.optional(), scenario: z.string().min(1).max(40).optional(), asOf: isoDateSchema.optional(), horizonMonths: intQuery(0, 24).optional() }).parse(query(req))
    res.json(coverageFor(q))
  }),
)

const landedQuery = landedCostQuoteSchema.omit({ overrides: true })
router.get('/landed-cost', wrap((req, res) => res.json(landedCostResponse(landedQuery.parse(query(req))))))
router.post('/landed-cost/quote', wrap((req, res) => res.json(quoteLandedCost(landedCostQuoteSchema.parse(req.body)))))

router.get(
  '/landed-params',
  wrap((_req, res) => {
    const rows = repo.listLandedParams()
    res.json({ rows, provenance: provenance('proc_landed_params', latestDate(rows.map((r) => r.asOf)), { modeled: rows.some((r) => r.modeled) }) })
  }),
)

router.put(
  '/landed-params',
  wrap((req, res) => {
    const body = landedParamsPutSchema.parse(req.body)
    const origin = body.origin?.toUpperCase() ?? null
    const id = `${body.commodity}:${origin ?? '*'}`
    const row = repo.withTransaction(() => {
      const before = repo.listLandedParams().find((r) => r.id === id) ?? null
      const stored = repo.upsertLandedParams({ id, ...body, origin, asOf: today() })
      repo.auditProc({ entity: 'landed_params', entityId: id, action: before ? 'update' : 'create', actorPersona: 'admin', before, after: stored })
      return stored
    })
    res.json(row)
  }),
)

router.get(
  '/tariffs',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional() }).parse(query(req))
    const rows = repo.listTariffs(q.commodity)
    res.json({ rows, provenance: provenance('proc_tariff_rates', latestDate(rows.map((r) => r.validFrom)), { note: 'Rows flagged low confidence are unverified; confirm with a broker before relying on them' }) })
  }),
)

router.put(
  '/tariffs',
  wrap((req, res) => {
    const body = tariffPutSchema.parse(req.body)
    const row = repo.withTransaction(() => {
      const before = repo.listTariffs(body.commodity).find((r) => r.regime === body.regime && r.quotaBucket === body.quotaBucket && r.validFrom === body.validFrom) ?? null
      const id = before?.id ?? `${body.commodity}_${body.regime.toLowerCase()}_${body.quotaBucket}_${body.validFrom.replace(/-/g, '')}`
      const stored = repo.upsertTariff({ id, ...body })
      repo.auditProc({ entity: 'tariff', entityId: id, action: before ? 'update' : 'create', actorPersona: 'admin', before, after: stored })
      return stored
    })
    res.json(row)
  }),
)

router.get(
  '/freight-routes',
  wrap((_req, res) => {
    const rows = repo.listFreightRoutes()
    res.json({ rows, provenance: provenance('proc_freight_routes', latestDate(rows.map((r) => r.asOf)), { modeled: true, note: 'Proxy route × distance factor + parcel premium, or a fixed estimate, until a CFR Manila quote replaces it' }) })
  }),
)

const labelKey = (label: string): string => label.trim().toLowerCase()

router.put(
  '/freight-routes',
  wrap((req, res) => {
    const body = freightRoutePutSchema.parse(req.body)
    const origin = body.origin.toUpperCase()
    const row = repo.withTransaction(() => {
      const before = repo.listFreightRoutes().find((r) => r.origin.toUpperCase() === origin && labelKey(r.originLabel) === labelKey(body.originLabel)) ?? null
      const id = before?.id ?? slug(`${origin} ${body.originLabel}`).replace(/-/g, '_')
      const stored = repo.upsertFreightRoute({ id, ...body, origin, asOf: today() })
      repo.auditProc({ entity: 'freight_route', entityId: id, action: before ? 'update' : 'create', actorPersona: 'admin', before, after: stored })
      return stored
    })
    res.json(row)
  }),
)

const fxQuery = z
  .object({ asOf: isoDateSchema.optional(), kind: z.enum(['spot', 'forward', 'budget']).default('spot'), tenorMonths: intQuery(1, 60).optional() })
  .superRefine((q, ctx) => {
    if (q.kind === 'forward' && q.tenorMonths == null) ctx.addIssue({ code: 'custom', path: ['tenorMonths'], message: 'a forward quote needs tenorMonths (1–60)' })
  })

router.get(
  '/fx',
  wrap((req, res) => {
    const q = fxQuery.parse(query(req))
    const asOf = q.asOf ?? today()
    const quote = fxQuoteFor(q.kind, asOf, q.tenorMonths)
    const budget = budgetRate(asOf)
    const note = !quote ? `no USD/PHP rate stored on or before ${asOf} — ${FX_FIX}` : quote.kind !== q.kind ? quote.source : null
    res.json({
      asOf,
      kind: q.kind,
      tenorMonths: q.tenorMonths ?? null,
      quote,
      aud: audPhp(asOf),
      forwards: repo.listFxForwards(asOf),
      budgetRate: budget,
      provenance: provenance(quote?.source ?? 'no USD/PHP rate', quote?.asOf ?? null, { modeled: quote?.kind === 'budget', ...(note ? { note } : {}) }),
    })
  }),
)

router.get(
  '/exposure',
  wrap((req, res) => {
    const q = z.object({ asOf: isoDateSchema.optional(), commodity: commoditySchema.optional(), entityId: businessUnitSchema.optional() }).parse(query(req))
    res.json(exposureView(q.asOf ?? today(), { commodity: q.commodity, entityId: q.entityId }))
  }),
)

router.get(
  '/risk',
  wrap((req, res) => {
    const q = z.object({ asOf: isoDateSchema.optional(), seed: intQuery(0, 4_294_967_295).optional(), paths: intQuery(MIN_PATHS, MAX_PATHS).optional() }).parse(query(req))
    const asOf = q.asOf ?? today()
    const coverage = coverageFor({ asOf })
    const exposure = exposureView(asOf, { coverage })
    const g = simulateGroup(coverage, exposure, asOf, repo.currentPolicy().policy, q.paths, q.seed)
    res.json({
      asOf,
      risk: g.risk,
      note: g.note,
      fx: g.fx,
      lines: g.inputs.lines.map((l) => l.commodity),
      budgetPhp: g.inputs.budgetPhp,
      budgetMissing: g.inputs.budgetMissing,
      provenance: provenance(`risk.ts simulateCost · coverageFor · exposureView · ${g.fx?.source ?? 'no USD/PHP rate'}`, g.fx?.asOf ?? null, { modeled: true, ...(g.note ? { note: g.note } : {}) }),
    })
  }),
)

router.get(
  '/marks',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), from: isoDateSchema.optional(), to: isoDateSchema.optional() }).parse(query(req))
    const rows = repo.listMarks(q)
    const group = repo.listGroupMarks(q.from).filter((g) => q.to == null || g.asOf <= q.to)
    res.json({ rows, group, provenance: provenance('proc_marks · proc_marks_group', latestDate([...rows.map((r) => r.asOf), ...group.map((g) => g.asOf)]), { modeled: true, ...(rows.length ? {} : { note: 'No marks yet: run procurement.mark (Data Center → Jobs)' }) }) })
  }),
)

router.get(
  '/marks/latest',
  wrap((_req, res) => {
    const rows = PROC_COMMODITY_IDS.map((c) => repo.latestMark(c)).filter((m): m is repo.MarkRow => m != null)
    const group = repo.latestGroupMark()
    res.json({ rows, group, provenance: provenance('proc_marks · proc_marks_group', latestDate([...rows.map((r) => r.asOf), group?.asOf]), { modeled: true, ...(rows.length ? {} : { note: 'No marks yet: run procurement.mark (Data Center → Jobs)' }) }) })
  }),
)

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

router.get(
  '/decisions',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), from: isoDateSchema.optional(), to: isoDateSchema.optional(), kind: z.enum(['recommendation', 'override', 'committee']).optional() }).parse(query(req))
    const rows = repo.listDecisions(q)
    res.json({ rows, provenance: provenance('proc_decisions · proc_decision_outcomes', latestDate(rows.map((d) => d.asOf)), { ...(rows.length ? {} : { note: 'No decisions recorded yet: the track record starts on the first recorded recommendation — nothing is backdated' }) }) })
  }),
)

router.post(
  '/decisions',
  wrap((req, res) => {
    const persona = personaOf(req)
    const { asOf } = asOfQuery.parse(query(req))
    res.status(201).json(recordDecision(decisionInputSchema.parse(req.body), persona, { asOf }))
  }),
)

router.post(
  '/decisions/score',
  wrap((req, res) => {
    const asOf = asOfQuery.parse(query(req)).asOf ?? today()
    res.json({ asOf, ...scoreDecisions(asOf) })
  }),
)

router.get(
  '/decisions/backtest',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.or(z.literal('all')).optional(), from: isoDateSchema.optional(), to: isoDateSchema.optional(), asOf: isoDateSchema.optional() }).parse(query(req))
    res.json(decisionBacktest(q))
  }),
)

// ---------------------------------------------------------------------------
// Approvals (governance), audit
// ---------------------------------------------------------------------------

router.get(
  '/approvals',
  wrap((req, res) => {
    const persona = personaOf(req)
    const q = z.object({ state: z.enum(PROC_STATES).optional(), commodity: commoditySchema.optional() }).parse(query(req))
    const asOf = today()
    const fx = governanceFx(asOf)
    const rows = repo.listApprovals(q).map((a) => approvalRow(a, persona, fx))
    // The expiry decisions due now ride with the queue (the Overview's "Waiting on you"); persona-free: each names who decides.
    const expiries = q.state == null ? expiryDecisions().filter((e) => q.commodity == null || e.line === q.commodity) : []
    res.json({ asOf, rows, expiries, ...stamp(persona), provenance: provenance('proc_approvals · proc_policy_versions', latestDate(rows.map((a) => a.updatedAt))) })
  }),
)

router.get(
  '/approvals/:id',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = idParam(req)
    const a = repo.getApproval(id)
    if (!a) return res.status(404).json({ error: 'not_found', message: `approval ${id} not found` })
    const subject = a.subjectType === 'contract' ? repo.getContract(a.subjectId) : a.subjectType === 'hedge' ? repo.getHedge(a.subjectId) : null
    res.json({ ...approvalRow(a, persona, governanceFx(today())), subject, audit: repo.listAudit({ entity: 'approval', entityId: String(id) }), ...stamp(persona) })
  }),
)

router.post(
  '/approvals',
  wrap((req, res) => {
    const persona = personaOf(req)
    const { asOf } = asOfQuery.parse(query(req))
    const fx = governanceFx(asOf ?? today())
    const a = submit(approvalCreateSchema.parse(req.body), persona, fx, { asOf })
    res.status(201).json({ ...approvalRow(a, persona, fx), ...stamp(persona) })
  }),
)

// The desk accepts a Strategy recommendation (decision 12): one transaction drafts the contract or call, submits it,
// records the decision and links the recommendation (views.ts approvalFromRecommendation). The answer is the
// client's ApprovalRow of the new approval, with the recommendation and the decision it was recorded as.
router.post(
  '/approvals/from-recommendation',
  wrap((req, res) => {
    const persona = personaOf(req)
    const body = approvalFromRecommendationSchema.parse(req.body)
    const out = approvalFromRecommendation(body, persona)
    res.status(201).json({ ...approvalRow(out.approval, persona, out.fx), recommendationId: out.recommendation.id, decisionId: out.decision.id, ...stamp(persona) })
  }),
)

router.post(
  '/approvals/:id/advice',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = idParam(req)
    const advice = advise(id, persona, adviceSchema.parse(req.body ?? {}))
    const fx = governanceFx(today())
    res.status(201).json({ advice, approval: { ...approvalRow(repo.getApproval(id)!, persona, fx), ...stamp(persona) } })
  }),
)

router.post(
  '/approvals/:id/:action',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = idParam(req)
    const { action } = z.object({ action: z.enum(PROC_ACTIONS) }).parse({ action: req.params.action })
    const fx = governanceFx(today())
    const a = transition(id, action, persona, transitionSchema.parse(req.body ?? {}), fx)
    res.json({ ...approvalRow(a, persona, fx), ...stamp(persona) })
  }),
)

router.get(
  '/audit',
  wrap((req, res) => {
    const q = z.object({ entity: z.string().min(1).max(40).optional(), entityId: z.string().min(1).max(120).optional(), limit: intQuery(1, 5000).optional() }).parse(query(req))
    const rows = repo.listAudit(q)
    res.json({ rows, provenance: provenance('proc_audit_log', latestDate(rows.map((r) => r.at)), { note: 'Hash-chained, append-only (GET /audit/verify recomputes the chain)' }) })
  }),
)

router.get('/audit/verify', wrap((_req, res) => res.json(repo.verifyChain())))

// ---------------------------------------------------------------------------
// Alerts, policy events, calendar, overview
// ---------------------------------------------------------------------------

router.get(
  '/alerts',
  wrap((req, res) => {
    const q = z.object({ open: flagSchema.optional(), commodity: commoditySchema.optional(), limit: intQuery(1, 5000).optional() }).parse(query(req))
    const rows = repo.listAlerts(q)
    res.json({ rows, provenance: provenance('proc_alerts', latestDate(rows.map((a) => a.raisedAt))) })
  }),
)

router.post(
  '/alerts/recompute',
  wrap((req, res) => {
    const asOf = asOfQuery.parse(query(req)).asOf ?? today()
    const { raised, resolved, open } = recomputeAlerts(asOf)
    const out: AlertRecomputeResult & { rows: Alert[] } = { asOf, raised, resolved, open: open.length, rows: open }
    res.json(out)
  }),
)

router.post(
  '/alerts/:id/ack',
  wrap((req, res) => {
    const persona = personaOf(req)
    const id = idParam(req)
    const a = repo.acknowledgeAlert(id, persona)
    if (!a) return res.status(404).json({ error: 'not_found', message: `alert ${id} not found` })
    res.json(a)
  }),
)

router.get(
  '/policy-events',
  wrap((req, res) => {
    const q = z.object({ commodity: commoditySchema.optional(), activeOn: isoDateSchema.optional() }).parse(query(req))
    const rows = repo.listPolicyEvents(q)
    res.json({ rows, provenance: provenance('proc_policy_events', latestDate(rows.map((e) => e.effectiveFrom))) })
  }),
)

router.get(
  '/calendar',
  wrap((_req, res) => {
    const view = calendarView(new Date())
    res.json({
      rows: view.rows,
      next: view.next,
      provenance: provenance('proc_release_calendar', view.now.slice(0, 10), {
        note: `Releases from ${view.from} to ${view.to}; a tentative row is a placeholder from the publisher's pattern and never gates a decision (any window: /data/calendar)`,
      }),
    })
  }),
)

/** GET /overview: the domain summary (header) the overview page and the AI blocks read before the Stage 6 views exist. */
export interface ProcOverviewResponse {
  asOf: string
  policyVersion: number
  coverage: CoverageSummaryRow[]
  /** Per line with a mark: the purchase-price variance against budget and its split, from the latest mark's exposure. */
  costVsBudget: { commodity: ProcCommodityId; markAsOf: string; ppvVsBudgetPhp: number | null; ppvSplit: repo.MarkRow['exposure']['ppvSplit']; hedgeMtmPhp: number | null }[]
  /** The latest group mark: cost-at-risk, budget-at-risk, earnings-at-risk and the totals the mark job stored; null before the first mark. */
  exposure: { asOf: string; expectedCostPhp: number; cfar95Php: number; budgetPhp: number | null; budgetAtRisk: number | null; earningsAtRiskPhp: number | null; totals: Record<string, unknown> } | null
  alerts: { open: number; bySeverity: Record<AlertSeverity, number> }
  /** Scorecard readiness: the most origins any price-run line's latest backtest scored at RELIABILITY_HORIZON, ready from MIN_SCORED_ORIGINS, with every line under byLine. */
  forecastSkill: ForecastSkillSummary
  demo: ProcMeta['demo']
  provenance: Provenance
}

router.get(
  '/overview',
  wrap((req, res) => {
    const asOf = asOfQuery.parse(query(req)).asOf ?? today()
    const policy = repo.currentPolicy()
    const coverage = coverageSummaryAll(asOf)
    const marks = PROC_COMMODITY_IDS.map((c) => repo.latestMark(c)).filter((m): m is repo.MarkRow => m != null)
    const group = repo.latestGroupMark()
    const open = repo.openAlerts()
    const bySeverity: Record<AlertSeverity, number> = { info: 0, watch: 0, breach: 0 }
    for (const a of open) bySeverity[a.severity]++
    const seeded = Object.entries(repo.demoCounts()).some(([table, n]) => table !== 'proc_audit_log' && n > 0)
    const out: ProcOverviewResponse = {
      asOf,
      policyVersion: policy.version,
      coverage,
      costVsBudget: marks.map((m) => ({ commodity: m.commodity, markAsOf: m.asOf, ppvVsBudgetPhp: m.exposure.ppvVsBudgetPhp, ppvSplit: m.exposure.ppvSplit, hedgeMtmPhp: m.exposure.hedgeMtmPhp })),
      exposure: group
        ? { asOf: group.asOf, expectedCostPhp: group.risk.expectedCostPhp, cfar95Php: group.risk.cfar95Php, budgetPhp: group.risk.budgetPhp, budgetAtRisk: group.risk.budgetAtRisk, earningsAtRiskPhp: group.risk.earningsAtRisk?.quarterlyMtmSwing95Php ?? null, totals: group.totals }
        : null,
      alerts: { open: open.length, bySeverity },
      forecastSkill: forecastSkillSummary(),
      demo: { seeded, db: basename(dbPath()) },
      provenance: provenance('coverageSummaryAll · proc_marks · proc_marks_group · proc_alerts', asOf, {
        modeled: true,
        note: marks.length ? `Cost vs budget and exposure from the marks of ${latestDate(marks.map((m) => m.asOf))}` : 'No marks yet: cost vs budget and exposure appear after procurement.mark runs (Data Center → Jobs)',
      }),
    }
    res.json(out)
  }),
)
