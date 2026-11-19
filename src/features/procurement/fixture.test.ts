import { describe, expect, it } from 'vitest'
import { isAssetId } from '@shared/universe'
import {
  ALERT_KINDS,
  APPROVAL_SUBJECTS,
  BUCKET_KEYS,
  BUSINESS_UNIT_IDS,
  CONTRACT_STATUSES,
  COVERAGE_BREACHES,
  COVERAGE_STATUSES,
  CURRENCIES,
  DEFAULT_HORIZON_BAND,
  DEFAULT_POLICY,
  FORECAST_METHODS,
  FORECAST_METHOD_IDS,
  HEDGE_INSTRUMENTS,
  HEDGE_ROOTS,
  HEDGE_ROOT_SPECS,
  HEDGE_STATUSES,
  INCOTERMS,
  MIN_SCORED_ORIGINS,
  ORIGINS,
  PERSONAS,
  PERSONA_LABEL,
  POLICY_INSTRUMENTS,
  PRICE_TYPES,
  PROC_ACTIONS,
  PROC_COMMODITY_IDS,
  PROC_STATES,
  QUOTA_BUCKETS,
  QUOTA_LINES,
  TARIFF_REGIMES,
  WATERFALL_KEYS,
  lotTonnes,
  monthsAhead,
  requiredTier,
  type AlertSeverity,
  type ApprovalLadder,
  type ConfidenceTier,
  type Derivation,
  type FigureState,
  type ForecastMethodId,
  type Hedge,
  type HedgeRoot,
  type PriceBasis,
  type ProcAuditEntry,
  type ProcCommodityId,
  type ProcMeta,
  type RequirementSource,
  type SourceConfidence,
  type Supplier,
} from '@shared/procurement'
import { cellStatus, effectiveCorridor } from '@shared/procurement/coverage'
import { waterfallTotal } from '@shared/procurement/landedCost'
import { FORECAST_TARGETS, FVA_STEPS, HORIZON_BUCKET_IDS, validationStatus, type HorizonBucket, type MethodFamilyLabel, type ValidationStatus } from '@shared/procurement/forecast'
import type { SeriesFrequency } from '@shared/procurement/series'
import { STRUCTURE_LABEL } from '@shared/procurement/hedgeStructure'
import { RECOMMENDATION_ACTION_LABEL, SIGNAL_WEIGHTS, STRATEGY_INSTRUMENT_LABEL, STRATEGY_LABEL, type CarryVerdict, type ClipRule, type EvidenceKind, type EvidenceStance } from '@shared/procurement/strategy'
import { FX_MODES, PLAN_LAYER_KINDS, PLAN_STEPS, type BookView, type CommitteeReportView, type FxTile, type OutlookView, type PpvComponent, type ProcOverview, type RequirementsView, type SkillCell, type StrategyView, type SubstitutionView } from '@shared/procurement-views'
import fixture from './__fixtures__/smc-demo.json'

// JSON modules widen literals ("modeled" → string, false → boolean, [a, b] → number[]), so a
// direct `const ov: ProcOverview = fixture[...]` cannot compile. Wire<T> widens the view type the
// same way: every required field must still be present with a compatible shape (a missing or
// mistyped field fails tsc), and the literal vocabularies are checked at runtime by the walk below.
type Wire<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean : T extends readonly (infer U)[] ? Wire<U>[] : T extends object ? { [K in keyof T]: Wire<T[K]> } : T

const overview: Wire<ProcOverview> = fixture['/views/overview']
const requirements: Wire<RequirementsView> = fixture['/views/requirements?asset=corn']
const outlookCorn: Wire<OutlookView> = fixture['/views/outlook?asset=corn']
const outlookBarley: Wire<OutlookView> = fixture['/views/outlook?asset=barley']
const strategy: Wire<StrategyView> = fixture['/views/strategy?asset=corn']
const book: Wire<BookView> = fixture['/views/book']
const report: Wire<CommitteeReportView> = fixture['/views/report']
const reqCorn: Wire<Derivation> = fixture['/derivations/req_corn_12m']
const fxBudget: Wire<Derivation> = fixture['/derivations/fx_budget_rate']
const freight: Wire<Derivation> = fixture['/derivations/freight_us_gulf_manila']
const meta: Wire<ProcMeta> = fixture['/meta']

const SPOT = 63.143
const BUDGET_FX = 63.65
/** Relative tolerance of a tie between two printed numbers (12 significant digits in the file). */
const closeRel = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)))

// ── Vocabularies ─────────────────────────────────────────────────────────────
// Unions the hub exports only as types get a local list here, written as Record<U, true> so tsc
// fails the moment the hub adds (missing key) or drops (excess key) a member: the walk below can
// never silently skip one.
const members = <U extends string>(r: Record<U, true>): U[] => Object.keys(r) as U[]
const ALERT_SEVERITIES = members<AlertSeverity>({ info: true, watch: true, breach: true })
const FIGURE_STATES = members<FigureState>({ modeled: true, client: true, actual: true })
const REQUIREMENT_SOURCES = members<RequirementSource>({ modeled: true, plan: true, actual: true })
const TIERS = members<ConfidenceTier>({ A: true, B: true, C: true })
const SOURCE_CONFIDENCES = members<SourceConfidence>({ high: true, medium: true, low: true })
const PRICE_BASES = members<PriceBasis>({ futures: true, contract: true, regulated: true, none: true })
const VALIDATION_STATUSES = members<ValidationStatus>({ passed: true, failed: true, untested: true })
const EVIDENCE_KINDS = members<EvidenceKind>({ seasonal: true, value: true, carry: true, forecast: true, cot: true, coverage: true, substitution: true, fx: true, freight: true, fundamental: true, ai: true })
const EVIDENCE_STANCES = members<EvidenceStance>({ supports: true, contradicts: true, neutral: true, absent: true })
const CLIP_RULES = members<ClipRule>({ min: true, max: true, p10cap: true, authority: true, liquidity: true, value_restrict: true, margin: true, release_blackout: true, hedge_ceiling: true })
const CARRY_VERDICTS = members<CarryVerdict>({ buy_deferred_paper: true, build_stock: true, neutral: true })
const METHOD_FAMILIES = members<MethodFamilyLabel>({ naive: true, futures: true, stat: true, ml: true, tsfm: true, ensemble: true, judgment: true })
const SERIES_FREQUENCIES = members<SeriesFrequency>({ daily: true, weekly: true, monthly: true, quarterly: true })
const SUPPLIER_KINDS = members<Supplier['kind']>({ trader: true, maltster: true, sugar: true, dairy: true, alcohol: true, domestic: true, other: true })
const EXECUTED_VIA = members<Hedge['executedVia']>({ SMC: true, bank: true, broker: true })
const DELTA_SOURCES = members<Hedge['deltaSource']>({ linear: true, black76: true, manual: true })
const SIDES = members<Hedge['side']>({ buy: true, sell: true })
const AUDIT_ACTIONS = members<ProcAuditEntry['action']>({ submit: true, approve: true, reject: true, escalate: true, withdraw: true, execute: true, supersede: true, create: true, update: true, override: true, revert: true, policy_update: true, seed: true, advise: true })
const PPV_COMPONENTS = members<PpvComponent>({ price: true, basis: true, freight: true, fx: true, volume: true, other: true })
const APPROVAL_LADDERS = members<ApprovalLadder>({ physical: true, derivative: true })
const BSP_SERIES = members<FxTile['bspSeries']>({ weighted_avg: true, rerb: true })
const SUB_VERDICTS = members<SubstitutionView['current']['verdict']>({ corn: true, wheat: true, indifferent: true })
const LP_STATUSES = members<SubstitutionView['lpStatus']>({ ok: true, not_run: true, unavailable: true })
const ROUTES = ['import', 'domestic'] as const
const SKILL_METRICS = ['rrmse', 'crps_skill'] as const
const SKILL_BENCHMARKS = ['futures', 'naive'] as const
const FVA_METRICS = ['mae', 'wape'] as const
const REC_CONFIDENCES = ['high', 'medium', 'low'] as const
const TERCILES = ['low', 'mid', 'high'] as const
const OVERRIDE_KINDS = ['requirement', 'coefficient'] as const
const SEGMENTS = ['beer', 'spirits', 'food'] as const
const TAGS = ['live', 'DEMO'] as const
const CEILING_BASES = ['disclosed', 'proposal'] as const
const RECOMMENDATION_ACTIONS = Object.keys(RECOMMENDATION_ACTION_LABEL)
const STRATEGY_INSTRUMENTS = Object.keys(STRATEGY_INSTRUMENT_LABEL)
const STRATEGY_IDS = Object.keys(STRATEGY_LABEL)
const SIGNAL_KEYS = Object.keys(SIGNAL_WEIGHTS)

type Vocabulary = readonly string[] | ((v: string) => boolean)
/**
 * The vocabulary a string (or array of strings) under `key` at `path` must come from; null when
 * the field is free text. Path-aware (paths read `./views/book.ladders[0].cells[2].status`),
 * because `status`, `kind`, `key`, `state`, `action`, `bucket`, `origin`, `route`, `confidence`,
 * `method` and `source` carry different unions in different records.
 */
function vocabularyFor(key: string, path: string): Vocabulary | null {
  const under = (re: RegExp) => re.test(path)
  switch (key) {
    case 'persona':
    case 'requiredTier':
    case 'makerPersona':
    case 'decidedBy':
    case 'approver':
    case 'preparedBy':
    case 'breachRoutesTo':
      return PERSONAS
    case 'line':
    case 'commodity':
    case 'subLineOf':
    case 'lines':
    case 'commodities':
      return PROC_COMMODITY_IDS
    case 'from':
    case 'to':
      return under(/\.substitution\.(from|to)$/) ? PROC_COMMODITY_IDS : null
    case 'asset':
      return isAssetId
    case 'bu':
      return BUSINESS_UNIT_IDS
    case 'entityId':
      return under(/\.audit\./) ? null : BUSINESS_UNIT_IDS
    case 'id':
      return under(/^\.\/meta\.commodities\[/) ? PROC_COMMODITY_IDS : under(/^\.\/meta\.businessUnits\[/) ? BUSINESS_UNIT_IDS : under(/^\.\/meta\.personas\[/) ? PERSONAS : null
    case 'actorPersona':
      return [...PERSONAS, 'admin', 'system']
    case 'physical':
    case 'derivative':
      return under(/\.doa\.chains\./) ? PERSONAS : null
    case 'state':
      return under(/(approvals|recommendations|decisions|pending)\[\d+\]\.state$|\.(before|after|action)\.state$/) ? PROC_STATES : FIGURE_STATES
    case 'status':
      return under(/contracts\[/) ? CONTRACT_STATUSES : under(/hedges\[/) ? HEDGE_STATUSES : under(/cells\[|coverageGap\[/) ? COVERAGE_STATUSES : null
    case 'policyStatus':
      return COVERAGE_STATUSES
    case 'kind':
      return under(/alerts\[/) ? ALERT_KINDS : under(/suppliers\[/) ? SUPPLIER_KINDS : under(/evidence\[/) ? EVIDENCE_KINDS : under(/\.fx\.kind$/) ? FX_MODES : under(/overrides\[|\.context\.kind$/) ? OVERRIDE_KINDS : null
    case 'severity':
      return ALERT_SEVERITIES
    case 'instrument':
      return under(/hedges\[/) ? HEDGE_INSTRUMENTS : under(/(recommendations|decisions)\[|\.plan\.lines\[/) ? STRATEGY_INSTRUMENTS : null
    case 'allowedInstruments':
      return POLICY_INSTRUMENTS
    case 'root':
    case 'futuresRoot':
      return HEDGE_ROOTS
    case 'side':
      return SIDES
    case 'executedVia':
      return EXECUTED_VIA
    case 'deltaSource':
      return DELTA_SOURCES
    case 'incoterm':
      return INCOTERMS
    case 'priceType':
      return PRICE_TYPES
    case 'currency':
      return CURRENCIES
    case 'quotaBucket':
      return QUOTA_BUCKETS
    case 'origin':
      return under(/^\.\/views\/outlook/) ? null : ORIGINS
    case 'origins':
      return ORIGINS
    case 'route':
      return under(/alerts\[/) ? null : ROUTES
    case 'key':
      return under(/ppvBridge/) ? PPV_COMPONENTS : under(/calendar\.components\[/) ? SIGNAL_KEYS : under(/\.legs\[/) ? WATERFALL_KEYS : under(/^\.\/meta\.buckets\[/) ? BUCKET_KEYS : null
    case 'modeledLegs':
      return WATERFALL_KEYS
    case 'dutyRegime':
      return TARIFF_REGIMES
    case 'regime':
      return under(/\.tariff\./) ? TARIFF_REGIMES : null
    case 'confidence':
      return under(/^\.\/derivations\/|\.derivations\[/) ? TIERS : REC_CONFIDENCES
    case 'dutyConfidence':
      return SOURCE_CONFIDENCES
    case 'tier':
      return TIERS
    case 'action':
      return under(/\.audit\.rows\[/) ? AUDIT_ACTIONS : under(/(recommendations|decisions)\[|\.plan\.(lines|thisMonth)\./) ? RECOMMENDATION_ACTIONS : null
    case 'allowedActions':
      return PROC_ACTIONS
    case 'stance':
      return EVIDENCE_STANCES
    case 'rule':
      return under(/clips\[/) ? CLIP_RULES : null
    case 'strategy':
      return STRATEGY_IDS
    case 'validation':
    case 'oos':
      return VALIDATION_STATUSES
    case 'bucket':
      return under(/fva\[/) ? HORIZON_BUCKET_IDS : under(/cells\[|coverageGap\[|\.ladder\.(futures|contract|regulated|none)\[/) ? BUCKET_KEYS : null
    case 'step':
      return under(/\.next\.step$/) ? PLAN_STEPS : FVA_STEPS
    case 'layer':
      return under(/\.plan\./) ? PLAN_LAYER_KINDS : null
    case 'who':
      return under(/\.next\.who$/) ? PERSONAS : null
    case 'pick':
      return under(/\.hedge\.pick$/) ? Object.keys(STRUCTURE_LABEL) : null
    case 'metric':
      return under(/skill\[/) ? SKILL_METRICS : under(/fva\[/) ? FVA_METRICS : null
    case 'benchmark':
      return SKILL_BENCHMARKS
    case 'family':
      return METHOD_FAMILIES
    case 'method':
      return under(/leaderboard\[/) ? FORECAST_METHOD_IDS : null
    case 'target':
      return FORECAST_TARGETS
    case 'frequency':
      return SERIES_FREQUENCIES
    case 'verdict':
      return under(/\.carry\./) ? CARRY_VERDICTS : under(/substitution\.current/) ? SUB_VERDICTS : null
    case 'source':
      return under(/^\.\/views\/requirements.*\.cells\[\d+\]\.source$/) ? REQUIREMENT_SOURCES : null
    case 'sourceUsed':
      return REQUIREMENT_SOURCES
    case 'breaches':
      return COVERAGE_BREACHES
    case 'subjectType':
      return APPROVAL_SUBJECTS
    case 'ladder':
      return APPROVAL_LADDERS
    case 'bspSeries':
      return BSP_SERIES
    case 'fxMode':
      return FX_MODES
    case 'stocksToUseTercile':
      return TERCILES
    case 'lpStatus':
      return LP_STATUSES
    case 'segment':
      return SEGMENTS
    case 'priceBasis':
      return PRICE_BASES
    case 'tag':
      return TAGS
    case 'basis':
      return under(/\.hedgeCeilingPct\./) ? CEILING_BASES : null
    default:
      return null
  }
}

function walk(value: unknown, path: string, visit: (key: string, value: unknown, path: string) => void): void {
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, visit))
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      visit(k, v, `${path}.${k}`)
      walk(v, `${path}.${k}`, visit)
    }
  }
}

const allows = (vocab: Vocabulary, v: string) => (typeof vocab === 'function' ? vocab(v) : vocab.includes(v))
const bookLadder = (line: string) => book.ladders.find((l) => l.commodity === line)!
const allCells = book.ladders.flatMap((l) => l.cells.map((c) => ({ line: l.commodity, cell: c })))
/** The report's window: the first 12 cells of every served ladder (server/procurement/report.ts). */
const windowCells = book.ladders.flatMap((l) => l.cells.slice(0, 12))
const skillOf = (line: string, h: number): Wire<SkillCell> => outlookCorn.skill.find((g) => g.benchmark === 'futures')!.cells.find((c) => c.line === line && c.h === h)!
const gateOf = (c: Wire<SkillCell>) => validationStatus(c.value, c.dmP, c.n)
const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0)

describe('smc-demo fixture', () => {
  it('parses into the API-path payloads and stamps every view with the unauthenticated demo persona', () => {
    expect(Object.keys(fixture)).toEqual(
      ['/views/overview', '/views/requirements?asset=corn', '/views/outlook?asset=corn', '/views/outlook?asset=barley', '/views/strategy?asset=corn', '/views/book', '/views/report', '/derivations/req_corn_12m', '/derivations/fx_budget_rate', '/derivations/freight_us_gulf_manila', '/meta'].sort(),
    )
    for (const v of [overview, requirements, outlookCorn, outlookBarley, strategy, book, report]) {
      expect(v.authenticated).toBe(false)
      expect(PERSONAS).toContain(v.persona)
    }
    expect(meta.authenticated).toBe(false)
    expect(meta.commodities.map((c) => c.id).sort()).toEqual([...PROC_COMMODITY_IDS].sort())
    expect(meta.personas.map((p) => p.id)).toEqual([...PERSONAS])
    expect(book.demo).toEqual({ db: 'data/demo.db', seeded: true })
  })

  it('draws every literal field from the hub vocabulary of its record (key → path → const array), so a renamed id fails here', () => {
    const problems: string[] = []
    let checks = 0
    walk(fixture, '', (key, value, path) => {
      const vocab = vocabularyFor(key, path)
      if (!vocab) return
      if (typeof value === 'string') {
        checks++
        if (!allows(vocab, value)) problems.push(`${path} = ${value}`)
      } else if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string')) {
        for (const v of value as string[]) {
          checks++
          if (!allows(vocab, v)) problems.push(`${path} ∋ ${v}`)
        }
      }
    })
    expect(problems).toEqual([])
    // A regex that stops matching would silently skip a record: the walk must still check well over a thousand fields (1,425 today).
    expect(checks).toBeGreaterThan(1000)
    for (const [bucket, status] of Object.entries(outlookCorn.validationByBucket)) {
      expect(HORIZON_BUCKET_IDS).toContain(bucket)
      expect(VALIDATION_STATUSES).toContain(status)
    }
    // Imported quota lines state their bucket; a domestic (PH) row pays no tariff and stays 'na'.
    for (const c of book.contracts) if (QUOTA_LINES.includes(c.line as ProcCommodityId)) expect(c.quotaBucket === 'na').toBe(c.origin === 'PH')
  })

  it('keeps the corn requirement at 760 / 1,080 / 1,490 kt with its derivation anchors and scale prior', () => {
    const corn = overview.rows.find((r) => r.asset === 'corn')!
    // the horizon-shaped band summed over the window's cells (contract.md §3.4c), never the 760 kt – 1.49 Mt scale prior
    expect(corn.requirement12m).toMatchObject({ p10: 903_685, p50: 1_080_000, p90: 1_201_906, derivationId: 'req_corn_12m', state: 'modeled' })
    expect(reqCorn).toMatchObject({ value: 1_080_000, unit: 't', confidence: 'C', askSmc: true, override: null })
    expect(reqCorn.scalePrior).toMatchObject({ low: 760_000, high: 1_490_000 })
    expect(reqCorn.horizonBand).toEqual(DEFAULT_HORIZON_BAND)
    expect(reqCorn.inputs.map((i) => i.anchorId)).toEqual(expect.arrayContaining(['feed_total_mt', 'corn_share_feed', 'mill_capacity_tph', 'anh_revenue_php_bn']))
    expect(reqCorn.sources.some((s) => /GAIN RP2025-0017/.test(s.name))).toBe(true)
    expect(requirements.months).toHaveLength(12)
    expect(requirements.cells.every((c) => requirements.months.includes(c.month))).toBe(true)
    const total = requirements.cells.reduce((s, c) => s + c.p50, 0)
    expect(Math.abs(total - 1_080_000)).toBeLessThanOrEqual(12)
    for (const c of requirements.cells) expect(c.p10 <= c.p50 && c.p50 <= c.p90).toBe(true)
    expect(new Set(requirements.cells.filter((c) => c.state === 'client').map((c) => c.month))).toEqual(new Set(['2027-07']))
    expect(requirements.nationalShare[0].sharePct).toBeCloseTo((1_080_000 / 9_400_000) * 100, 6)
    expect(overview.totals.requirementT).toBe(3_160_000)
    const wheat = overview.rows.find((r) => r.asset === 'wheat')!
    expect(wheat.lines.map((l) => [l.line, l.p50T])).toEqual([
      ['milling_wheat', 620_000],
      ['feed_wheat', 400_000],
    ])
    expect(overview.rows.find((r) => r.asset === 'sugar')!.lines.find((l) => l.line === 'ethanol')).toMatchObject({ p50T: null, policyStatus: 'no_requirement', coverage: null })
  })

  it('carries one FX tick on every surface: BSP 63.143, budget 63.65 from the forward strip, 12M 64.111', () => {
    expect(overview.fx).toMatchObject({ bspRate: SPOT, bspDate: '2026-11-06', bspSeries: 'weighted_avg', budgetRate: BUDGET_FX, budgetDerivationId: 'fx_budget_rate', forward12m: 64.111 })
    expect(report.fx).toEqual(overview.fx)
    expect(fxBudget.value).toBe(BUDGET_FX)
    const strip = fxBudget.inputs.filter((i) => i.anchorId.startsWith('fx_fwd_m')).map((i) => Number(i.value))
    expect(strip).toHaveLength(12)
    expect(strip[0]).toBe(63.171)
    expect(strip[11]).toBe(64.111)
    expect(Math.round((strip.reduce((s, v) => s + v, 0) / 12) * 1000) / 1000).toBe(BUDGET_FX)
    expect(strategy.landed!.fx.usdPhp).toBe(SPOT)
    expect(strategy.landed!.budgetFxRate).toBe(BUDGET_FX)
    expect(book.policy.fxRate).toBe(BUDGET_FX)
    for (const r of strategy.recommendations) expect(r.fxRate).toBe(BUDGET_FX)
    expect(overview.regime.enso).toMatchObject({ oni: 2.46, roni: 1.97, phase: 'El Niño · very strong' })
    expect(overview.regime.flags.map((f) => f.id)).toEqual(['eo129', 'eo62', 'asf_vaccine', 'peso_record'])
  })

  it('serves the landed-cost waterfall as the engine steps: legs sum to the total within 1e-6, the freight leg is the served derivation, origins share one modeled-legs rule', () => {
    const landed = strategy.landed!
    expect(Math.abs(waterfallTotal(landed.legs) - landed.totalPhpT)).toBeLessThanOrEqual(1e-6)
    expect(landed.legs.map((l) => l.key)).toEqual(['contract_price', 'freight', 'insurance', 'fx', 'duty', 'sra_fee', 'wharfage', 'handling', 'port_dues', 'brokerage', 'vat', 'shrink', 'demurrage', 'inland', 'finance'])
    for (const l of landed.legs) expect(l.usdT).toBeCloseTo(l.phpT / landed.fx.usdPhp, 6)
    expect(landed.legs.find((l) => l.key === 'contract_price')!.usdT).toBeCloseTo(173.81 + 50, 1)
    expect(landed.legs.find((l) => l.key === 'duty')!.label).toBe('Duty 5% MFN in-quota')
    expect(landed.legs.find((l) => l.key === 'wharfage')!.phpT).toBe(18.325)
    expect(landed.legs.find((l) => l.key === 'vat')!.phpT).toBe(0)
    expect(landed.effectiveCostPhpT).toBe(landed.totalPhpT) // VAT-exempt import: COGS view = cash view
    const fr = landed.legs.find((l) => l.key === 'freight')!
    expect(fr).toMatchObject({ modeled: true, derivationId: 'freight_us_gulf_manila' })
    expect(fr.usdT).toBeCloseTo(freight.value, 6)
    expect(freight.value).toBeCloseTo(76 * 1.1 + 4, 9)
    expect(freight).toMatchObject({ unit: 'USD/t', confidence: 'C', askSmc: true, askSmcQuestion: 'Current CFR Manila freight quotes', override: null })
    expect(freight.inputs.map((i) => [i.anchorId, i.value])).toEqual([
      ['frt_gulf_japan', 76],
      ['frt_distance_factor_manila', 1.1],
      ['frt_parcel_premium', 4],
    ])
    expect(freight.inputs[0].source.name).toMatch(/US Gulf → Japan/)
    const modeled = landed.legs.filter((l) => l.modeled).map((l) => l.key)
    expect(landed.byOrigin.map((o) => o.origin)).toEqual(['US', 'BR', 'AR', 'MM', 'VN', 'PH'])
    expect(landed.byOrigin.find((o) => o.origin === 'US')).toMatchObject({ route: 'import', landedPhpT: landed.totalPhpT, effectiveCostPhpT: landed.effectiveCostPhpT, modeledLegs: modeled, missing: [] })
    expect(landed.byOrigin.find((o) => o.origin === 'PH')).toMatchObject({ route: 'domestic', fobUsdT: null, freightUsdT: null, dutyPct: null, dutyRegime: null, modeledLegs: ['millsite', 'premium', 'inland'] })
    for (const o of landed.byOrigin) {
      expect(o.unverified).toBe(o.dutyRegime === 'ATIGA')
      expect(o.effectiveCostPhpT!).toBeLessThanOrEqual(o.landedPhpT!)
    }
    const best = Math.min(...landed.byOrigin.map((o) => o.landedPhpT!))
    for (const o of landed.byOrigin) expect(o.deltaVsBestPhpT).toBeCloseTo(o.landedPhpT! - best, 6)
    const cornLine = overview.rows.find((r) => r.asset === 'corn')!.lines[0]
    expect(cornLine.landed).toMatchObject({ value: landed.totalPhpT, origin: 'US', modeledLegs: modeled })
    // The report's landed vs budget: the P50-weighted mean of (landed − budget) ÷ budget over its lines whose Overview line carries both.
    const both = overview.rows.flatMap((r) => r.lines).filter((l) => report.ladders.some((x) => x.commodity === l.line) && l.p50T != null && l.budgetPhpT != null && l.landed?.value != null)
    expect(both.map((l) => l.line)).toContain('corn')
    expect(report.sixNumbers.landedVsBudgetPct).toBeCloseTo(sum(both.map((l) => (l.p50T! * 100 * (l.landed!.value! - l.budgetPhpT!)) / l.budgetPhpT!)) / sum(both.map((l) => l.p50T!)), 9)
    expect(cornLine.budgetPhpT).toBe(landed.budgetPhpT)
  })

  it('routes the corn 60 kt / US$14.2 M purchase to the CFO and every approval to the hub tier, with subjects that exist in the book', () => {
    const apr = book.approvals.find((a) => a.id === 1)!
    expect(apr).toMatchObject({ subjectType: 'contract', line: 'corn', volumeT: 60_000, notionalUsd: 14_200_000, notionalPhp: 903_830_000, ladder: 'physical', state: 'submitted', requiredTier: 'cfo', makerPersona: 'desk', policyBreach: false })
    expect(book.contracts.find((c) => c.id === apr.subjectId)).toMatchObject({ volumeT: 60_000, status: 'submitted', approvalId: 1 })
    for (const a of book.approvals) {
      expect(a.requiredTier).toBe(requiredTier(a.notionalPhp, a.ladder as ApprovalLadder, a.policyBreach))
      if (a.subjectType === 'contract') expect(book.contracts.some((c) => c.id === a.subjectId)).toBe(true)
      if (a.subjectType === 'hedge') expect(book.hedges.some((h) => h.id === a.subjectId)).toBe(true)
      if (a.subjectType === 'supplier_award') expect(book.suppliers.find((s) => s.id === a.subjectId)!.commodities).toContain(a.line)
    }
    expect(book.approvals.find((a) => a.id === 7)).toMatchObject({ subjectId: 'S-06', line: 'malt' })
    expect(book.suppliers.find((s) => s.id === 'S-06')).toMatchObject({ kind: 'maltster', name: 'Maltster A (EU)' })
    expect(new Set(book.approvals.map((a) => a.state)).size).toBe(7)
    expect(book.approvals.find((a) => a.subjectType === 'hedge' && a.line === 'soymeal')).toMatchObject({ ladder: 'derivative', requiredTier: 'treasury', state: 'executed' })
    for (const s of book.suppliers) expect(s.contracts).toBe(book.contracts.filter((c) => c.supplierId === s.id).length)
    for (const c of book.contracts) {
      expect(c.supplier).toBe(book.suppliers.find((s) => s.id === c.supplierId)!.name)
      expect(c.fixedPct).toBeGreaterThanOrEqual(0)
      expect(c.fixedPct).toBeLessThanOrEqual(1)
      if (c.currency !== 'PHP') closeRel(c.valuePhp!, c.valueUsd! * SPOT)
    }
  })

  it('sizes hedges with lotTonnes and marks them on one basis: options carry the premium as entry, the underlying at trade in priceDetail', () => {
    for (const h of book.hedges) {
      expect(h.executedVia).toBe('SMC')
      expect(h.hedgeAccounted).toBe(false)
      expect(Math.abs(h.linkedMonths.reduce((s, m) => s + m.share, 0) - 1)).toBeLessThan(1e-9)
      expect(h.priceDetail.length).toBeGreaterThan(10)
      const spec = HEDGE_ROOT_SPECS[h.root as HedgeRoot]
      if (spec.kind === 'fx') {
        expect(h).toMatchObject({ asset: null, tonnes: null, premium: null, mtmUsd: null })
        expect(h.notionalUsd).toBeGreaterThan(0)
        continue
      }
      expect(h.asset).toBe(spec.asset)
      expect(h.tonnes).toBeCloseTo(h.lots * lotTonnes(h.root) * h.delta, 6)
      if (h.instrument.startsWith('option')) {
        expect(h.strike).not.toBeNull()
        expect(h.premium).not.toBeNull()
        expect(h.entry).toBe(h.premium)
        expect(h.deltaSource).toBe('black76')
        expect(h.delta).toBeGreaterThan(0)
        expect(h.delta).toBeLessThan(1)
        expect(h.priceDetail).toMatch(/call|put/)
        expect(h.priceDetail).toMatch(/at trade/)
      } else expect(h.premium).toBeNull()
      if (h.mark != null) {
        expect(h.mtmUsd).toBeCloseTo((h.mark - h.entry) * spec.pointValue * h.lots * (h.side === 'buy' ? 1 : -1), 6)
        expect(h.mtmPhp).toBeCloseTo(h.mtmUsd! * SPOT, 3)
      }
    }
    const call = book.hedges.find((h) => h.instrument === 'option_call')!
    expect(call).toMatchObject({ root: 'ZW', strike: 600, premium: 22.5, entry: 22.5 })
    expect(call.mark).toBeLessThan(22.5)
    expect(call.mtmUsd).toBeLessThan(0)
  })

  it('serves every ladder as the policy engine computes it: the as-of month first, corridors and statuses from the hub rules, summaries from the cells', () => {
    for (const l of book.ladders) {
      expect(l.cells[0].month).toBe('2026-11')
      l.cells.forEach((c, i) => {
        expect(c.monthsAhead).toBe(i)
        expect(monthsAhead('2026-11', c.month)).toBe(i)
        expect(c.pct.priceProtected).toBeCloseTo((100 * c.priceProtectedT) / c.r50, 6)
        expect(c.pct.inventory).toBeCloseTo((100 * c.inventoryT) / c.r50, 6)
        expect(c.pct.volumeSecured).toBeCloseTo((100 * c.volumeSecuredT) / c.r50, 6)
        expect(c.pct.basisFixed).toBeCloseTo((100 * c.basisFixedT) / c.r50, 6)
        expect(c.pct.derivative).toBeCloseTo((100 * c.derivativeT) / c.r50, 6)
        expect(c.p10CapPct).toBeCloseTo((100 * c.r10) / c.r50, 6)
        expect(c.priceProtectedT).toBeCloseTo(c.inventoryT + (c.priceProtectedT - c.inventoryT), 6)
        expect(c.volumeSecuredT).toBeGreaterThanOrEqual(c.inventoryT)
        const band = c.band ? { minPct: c.band.minPct, maxPct: c.band.maxPct } : null
        expect({ effectiveMinPct: c.effectiveMinPct, effectiveMaxPct: c.effectiveMaxPct }).toEqual(effectiveCorridor(band, c.p10CapPct))
        expect(c.status).toBe(cellStatus({ r50: c.r50, band, p10CapPct: c.p10CapPct, priceProtectedPct: c.pct.priceProtected }))
        if (c.band) {
          expect(c.effectiveMinPct!).toBeLessThanOrEqual(c.effectiveMaxPct!)
          expect(c.breaches.includes('below_min')).toBe(c.pct.priceProtected! < c.effectiveMinPct!)
          expect(c.breaches.includes('above_max')).toBe(c.pct.priceProtected! > c.effectiveMaxPct!)
          expect(c.breaches.includes('p10_cap')).toBe(c.pct.priceProtected! > c.p10CapPct!)
          const ceiling = DEFAULT_POLICY.hedgeCeilingPct[l.commodity as ProcCommodityId]
          expect(c.breaches.includes('hedge_ceiling')).toBe(ceiling != null && c.pct.derivative! > ceiling.pct)
        } else expect(c.breaches).toEqual([])
      })
      const first = (n: number) => l.cells.slice(0, n)
      expect(l.summary.next3mPriceProtectedPct).toBeCloseTo((100 * sum(first(3).map((c) => c.priceProtectedT))) / sum(first(3).map((c) => c.r50)), 6)
      expect(l.summary.next12mPriceProtectedPct).toBeCloseTo((100 * sum(first(12).map((c) => c.priceProtectedT))) / sum(first(12).map((c) => c.r50)), 6)
      expect(l.summary.next12mVolumeSecuredPct).toBeCloseTo((100 * sum(first(12).map((c) => c.volumeSecuredT))) / sum(first(12).map((c) => c.r50)), 6)
      expect(l.summary.derivativeSharePct).toBeCloseTo((100 * sum(first(12).map((c) => c.derivativeT))) / sum(first(12).map((c) => c.r50)), 6)
      expect(l.summary.breaches).toBe(l.cells.filter((c) => c.breaches.length > 0).length)
      const stock = sum(book.inventory.filter((i) => i.commodity === l.commodity).map((i) => i.tonnes))
      expect(l.summary.daysOfCover).toBeCloseTo(stock / (sum(first(3).map((c) => c.r50)) / (3 * 30.4375)), 6)
    }
    const corn = bookLadder('corn')
    expect(corn.cells.map((c) => c.month)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09'])
    expect(corn.cells[0].inventoryT).toBe(sum(book.inventory.filter((i) => i.commodity === 'corn').map((i) => i.tonnes)))
    // The ladder's requirement layer is the requirements grid summed over business units, source-resolved (plan where the client figure stands).
    for (const c of corn.cells) {
      const grid = requirements.cells.filter((g) => g.month === c.month)
      if (grid.length === 0) continue
      expect(grid.map((g) => g.bu).sort()).toEqual(['bmeg', 'magnolia'])
      expect(c.r10).toBe(sum(grid.map((g) => g.p10)))
      expect(c.r50).toBe(sum(grid.map((g) => g.p50)))
      expect(c.r90).toBe(sum(grid.map((g) => g.p90)))
      expect(c.sourceUsed).toBe(grid.every((g) => g.state === 'client') ? 'plan' : 'modeled')
    }
    expect(corn.cells.filter((c) => requirements.months.includes(c.month)).length).toBe(corn.cells.length - 1) // only the as-of month sits outside the planning grid
    expect(corn.cells.find((c) => c.month === '2027-01')).toMatchObject({ status: 'below_min', effectiveMinPct: 90, breaches: ['below_min'] })
    expect(corn.cells.find((c) => c.month === '2027-04')).toMatchObject({ status: 'below_min', contractIds: ['DEMO-CT-0005'] }) // the 60 kt is submitted, not counted
    expect(corn.cells.find((c) => c.month === '2027-07')).toMatchObject({ status: 'capped', sourceUsed: 'plan', effectiveMinPct: 25, effectiveMaxPct: 25 })
    expect(corn.cells.find((c) => c.month === '2027-02')!.hedgeIds).toEqual(['DEMO-HG-0001'])
    expect(bookLadder('malt').cells.map((c) => c.status)).toEqual(['capped', 'capped'])
    expect(overview.rows.find((r) => r.asset === 'corn')!.policyStatus).toBe('below_min')
    expect(overview.rows.find((r) => r.asset === 'barley')!.policyStatus).toBe('capped')
    for (const row of overview.rows)
      for (const line of row.lines) {
        const l = book.ladders.find((x) => x.commodity === line.line)
        if (l) expect(line.coverage).toEqual(l.summary)
        else expect(line.coverage).toBeNull()
      }
  })

  it('builds the pool view from the ladders over the months every pool line serves', () => {
    const pool = book.pool!
    expect(pool.lines).toEqual(['corn', 'feed_wheat'])
    const feed = bookLadder('feed_wheat')
    expect(pool.cells.map((p) => p.month)).toEqual(feed.cells.map((c) => c.month))
    for (const p of pool.cells) {
      expect(p.pct).toBeCloseTo((100 * p.cornEquivalentCoveredT) / p.cornEquivalentReqT, 6)
      const corn = bookLadder('corn').cells.find((c) => c.month === p.month)!
      const wheat = feed.cells.find((c) => c.month === p.month)!
      expect(p.byLine.corn).toEqual({ reqT: corn.r50, coveredT: corn.priceProtectedT })
      expect(p.byLine.feed_wheat).toEqual({ reqT: wheat.r50, coveredT: wheat.priceProtectedT })
      expect(p.cornEquivalentReqT).toBeGreaterThan(corn.r50)
    }
    expect(strategy.substitution!.pool).toEqual(pool)
  })

  it('derives the coverage gap from the corn ladder: reachable target (clipped by the cap) and raw band target', () => {
    const corn = bookLadder('corn')
    expect(strategy.coverageGap.map((g) => g.month)).toEqual(corn.cells.map((c) => c.month))
    strategy.coverageGap.forEach((g, i) => {
      const c = corn.cells[i]
      expect(g).toMatchObject({ bucket: c.bucket, r50: c.r50, r10: c.r10, status: c.status, effectiveMinPct: c.effectiveMinPct, effectiveMaxPct: c.effectiveMaxPct, p10CapPct: c.p10CapPct })
      expect(g.gapToTargetT).toBeCloseTo((Math.min(g.targetPct!, g.effectiveMaxPct!) / 100) * c.r50 - c.priceProtectedT, 6)
      expect(g.gapToBandTargetT).toBeCloseTo((g.targetPct! / 100) * c.r50 - c.priceProtectedT, 6)
      expect(g.gapToBandTargetT!).toBeGreaterThanOrEqual(g.gapToTargetT!)
    })
    const jul = strategy.coverageGap.find((g) => g.month === '2027-07')!
    expect(jul.gapToTargetT).toBeLessThan(jul.gapToBandTargetT!)
  })

  it('carries ONE Diebold–Mariano p-value per (line, target, horizon) on every surface, with bucket gates and recommendations consistent with the hub gate', () => {
    const futuresGrid = outlookCorn.skill.find((g) => g.benchmark === 'futures')!
    expect(futuresGrid.cells.map((c) => c.h)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    const everywhere: Wire<SkillCell>[] = [...futuresGrid.cells, ...report.scorecard.flatMap((r) => [r.h3, r.h6, r.h12].filter((c): c is Wire<SkillCell> => c != null))]
    const byKey = new Map<string, Wire<SkillCell>>()
    for (const c of everywhere) {
      const k = `${c.line}|${c.target}|${c.h}`
      if (byKey.has(k)) expect(c).toEqual(byKey.get(k))
      else byKey.set(k, c)
    }
    expect(report.scorecard.find((r) => r.line === 'corn')).toMatchObject({ h3: skillOf('corn', 3), h6: skillOf('corn', 6), h12: skillOf('corn', 12) })
    const h3 = skillOf('corn', 3)
    expect(report.sixNumbers.skillVsFutures.value).toBe(h3.value)
    expect(outlookCorn.leaderboard.find((r) => r.method === 'ensemble')).toMatchObject({ rrmseVsFutures: h3.value, dmP: h3.dmP, n: h3.n })
    // Bucket gate: passed when every horizon passes, failed when any fails, untested otherwise.
    const horizons: Record<HorizonBucket, number[]> = { h1: [1], 'h1-3': [1, 2, 3], 'h4-6': [4, 5, 6], 'h7-12': [7, 8, 9, 10, 11, 12], all: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }
    for (const b of HORIZON_BUCKET_IDS) {
      const gates = horizons[b].map((h) => gateOf(skillOf('corn', h)))
      const expected = gates.every((g) => g === 'passed') ? 'passed' : gates.some((g) => g === 'failed') ? 'failed' : 'untested'
      expect(outlookCorn.validationByBucket[b]).toBe(expected)
    }
    expect(outlookCorn.validationByBucket).toMatchObject({ h1: 'passed', 'h1-3': 'passed', 'h4-6': 'failed', 'h7-12': 'failed', all: 'failed' })
    expect(outlookCorn.validation).toBe(outlookCorn.validationByBucket['h1-3'])
    // Stage 9 decision 1: a recommendation's forecast cell is h = monthsAhead(month of the LIVE ORIGIN, delivery month) — the
    // origin the outlook serves — never the distance from the as-of month. The fixture's origin sits in the as-of month, so the
    // numbers coincide; the origin is read from the outlook so the two views can never disagree on it.
    const origin = outlookCorn.origin.slice(0, 7)
    const ladderModel = strategy.backtest!.results.find((r) => r.strategy === 'ladder_model')!
    // Decision 2: the line's strategy backtest validates a month without a tilt (CI lower bound > 0 and permutation p < 0.10).
    const strategyStatus = ladderModel.savingPhpPerT.ciLo > 0 && ladderModel.permutation!.pValue < 0.1 ? 'passed' : 'failed'
    for (const r of strategy.recommendations) {
      const h = monthsAhead(origin, r.deliveryMonth)
      const cell = skillOf('corn', h)
      const chip = r.evidence.find((e) => e.kind === 'forecast')!
      if (gateOf(cell) === 'passed') {
        // the tilt is allowed: the gate validates the recommendation and the chip names the cell
        expect(r.validation).toBe('passed')
        expect(chip.label).toBe(`Ensemble h${h} vs futures`)
        expect(chip.value).toContain(`rRMSE ${cell.value}, DM p ${cell.dmP}`)
        expect(chip.stance).not.toBe('absent')
      } else {
        // no tilt — never a failed recommendation: the chip says so and the strategy backtest validates
        expect(chip).toMatchObject({ label: `No forecast tilt: futures wins at h${h}`, value: 'Futures-implied (model not promoted)', stance: 'absent', modeled: false })
        expect(chip.source).toContain(`rRMSE ${cell.value}, DM p ${cell.dmP}`)
        expect(r.validation).toBe(strategyStatus)
      }
    }
    const tilt = strategy.calendar.components.find((c) => c.key === 'forecast')!
    tilt.scores.forEach((s, i) => expect(s != null).toBe(gateOf(skillOf('corn', monthsAhead(origin, strategy.calendar.months[i]))) === 'passed'))
    expect(tilt.gateReason).toMatch(/Validated at h1–h4/)
    expect(outlookCorn.skill.find((g) => g.benchmark === 'naive')!.cells.every((c) => c.dmP === null)).toBe(true) // the DM test is run against futures only
    for (const r of outlookCorn.leaderboard) expect(r.licence).toBe(FORECAST_METHODS[r.method as ForecastMethodId].licence)
    expect(outlookCorn.leaderboard.find((r) => r.method === 'chronos')!.cleanWindow).toBe(false)
  })

  it('exercises the track-record gate: corn scored on 96 origins, barley on 7 of 24 with empty fans and untested gates', () => {
    expect(outlookCorn).toMatchObject({ line: 'corn', scoredOrigins: 96, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: false, validation: 'passed' })
    expect(outlookBarley).toMatchObject({ asset: 'barley', line: 'malt', scoredOrigins: 7, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: true, validation: 'untested', fans: { usdT: null, landedPhpT: null }, leaderboard: [] })
    expect(Object.values(outlookBarley.validationByBucket).every((v) => v === 'untested')).toBe(true)
    expect(outlookBarley.scoredOrigins).toBeLessThan(MIN_SCORED_ORIGINS)
    const malt = report.scorecard.find((r) => r.line === 'malt')!
    expect(malt.h3).toMatchObject({ value: null, dmP: null, n: 7 })
    // A run without a score at the horizon reads as skillCell's empty cell (n 0), as the server serves it.
    expect(malt.h12).toEqual({ line: 'malt', target: 'price_usd', h: 12, value: null, ciLow: null, ciHigh: null, dmP: null, n: 0 })
    const fan = outlookCorn.fans.usdT!
    for (const series of [fan.history, fan.forecast.p10, fan.forecast.p25, fan.forecast.p50, fan.forecast.p75, fan.forecast.p90, fan.futuresStrip!]) expect(series).toHaveLength(fan.dates.length)
    expect(outlookCorn.regime.errorByRegime.reduce((s, r) => s + r.n, 0)).toBe(96)
    // The headline skill counts the origins of ITS cell (corn at h3), not the Outlook's count at h6.
    expect(report.sixNumbers.skillVsFutures).toEqual({ value: skillOf('corn', 3).value, scoredOrigins: skillOf('corn', 3).n, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: false })
    expect(report.sixNumbers.skillVsFutures.scoredOrigins).toBe(94)
  })

  it('ships a layer recommendation with a contradicting chip and a wait with policy clips in the frozen order, sized off the March cell', () => {
    const [layer, wait] = strategy.recommendations
    const mar = bookLadder('corn').cells.find((c) => c.month === '2027-03')!
    expect(layer).toMatchObject({ action: 'layer', line: 'corn', deliveryMonth: '2027-03', sizeT: 12_000, instrument: 'cfr_basis_fix_futures', validation: 'passed', modeled: true })
    expect(layer.coverage).toEqual({ current: mar.pct.priceProtected, target: mar.band!.targetPct, min: mar.band!.minPct, max: mar.effectiveMaxPct, p10Cap: mar.p10CapPct })
    expect(layer.evidence).toHaveLength(5)
    expect(layer.evidence.some((e) => e.stance === 'contradicts')).toBe(true)
    expect(layer.counterArgument.length).toBeGreaterThan(40)
    // the layer month is priced (an unpriced month serves null, never 0)
    expect(layer.notionalUsd).not.toBeNull()
    expect(layer.fxRate).not.toBeNull()
    expect(layer.notionalPhp).toBe(Math.round(layer.notionalUsd! * layer.fxRate!))
    expect(layer.requiredTier).toBe(requiredTier(layer.notionalPhp!, 'physical', false))
    // the wait month has no forecast tilt (h10 fails), so the strategy backtest validates it (decision 2)
    expect(wait).toMatchObject({ action: 'wait', sizeT: 0, instrument: 'none', allowedActions: [], validation: 'passed' })
    // decision 10: max → p10cap → min top-up → authority → liquidity → margin → value_restrict → release_blackout; liquidity and
    // margin are not judged (before = after), the release blackout binds
    const ORDER = ['max', 'p10cap', 'min', 'authority', 'liquidity', 'margin', 'value_restrict', 'release_blackout']
    expect(wait.clips.map((c) => c.rule)).toEqual(['liquidity', 'margin', 'release_blackout'])
    expect(wait.clips.map((c) => ORDER.indexOf(c.rule))).toEqual([...wait.clips.map((c) => ORDER.indexOf(c.rule))].sort((a, b) => a - b))
    expect(wait.clips.filter((c) => c.after !== c.before).map((c) => c.rule)).toEqual(['release_blackout'])
    for (const c of wait.clips.filter((x) => x.rule === 'liquidity' || x.rule === 'margin')) expect(c.reason).toBe('not judged: no margin facility recorded')
    expect(wait.blockedReason).toBeTruthy()
    expect(strategy.calendar.components.map((c) => c.key).sort()).toEqual(Object.keys(SIGNAL_WEIGHTS).sort())
    for (const c of strategy.calendar.components) expect(c.weight).toBe(SIGNAL_WEIGHTS[c.key as keyof typeof SIGNAL_WEIGHTS])
    expect(strategy.calendar.components.find((c) => c.key === 'cot')).toMatchObject({ gated: true })
    expect(strategy.carry).toMatchObject({ verdict: 'buy_deferred_paper', modeled: true })
    // The report's decision rule: no card needs the CFO or the risk committee (the layer routes to the Head), so the
    // Overview's next action fills it, served read-only.
    expect(layer.requiredTier).toBe('head_procurement')
    expect(report.decisions.map((d) => d.id)).toEqual([101])
    expect(report.decisions[0]).toEqual({ ...layer, allowedActions: [], blockedReason: null })
    expect(overview.rows.find((r) => r.asset === 'corn')!.nextAction).toMatchObject({ recommendationId: 101 })
  })

  it('serves a decision backtest whose permutation enumerates every distinct shift, and seasonal windows under one instrument status', () => {
    const b = strategy.backtest!
    const n = monthsAhead(b.period.from, b.period.to) + 1
    const m = b.results.find((r) => r.strategy === 'ladder_model')!
    // facts §4: circular shifts k ∈ [12, n − 12] — every one of the n − 23 distinct shifts; p = (1 + #{null ≥ real}) / (1 + N)
    expect(m.permutation!.nShifts).toBe(n - 23)
    const k = m.permutation!.pValue * (1 + m.permutation!.nShifts) - 1
    expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6)
    expect(b.permutationP).toBe(m.permutation!.pValue)
    for (const r of b.results) expect([r.periodFrom, r.periodTo]).toEqual([b.period.from, b.period.to])
    // decision 3: one walk-forward status (the instrument's) behind every window of the root
    expect(new Set(strategy.seasonal!.windows.map((w) => w.oos)).size).toBe(1)
  })

  it('draws the CFaR block, the group cost-at-risk, the EaR and every pOverBudget from one Monte Carlo on the open tonnes of the served ladders', () => {
    const cfar = strategy.cfar!
    expect(cfar).toMatchObject({ nPaths: 2000, seed: 20261108, horizonMonths: bookLadder('corn').cells.length })
    const cornOpen = sum(bookLadder('corn').cells.map((c) => Math.max(0, c.r50 - c.priceProtectedT)))
    const corn = cfar.byCommodity.find((b) => b.commodity === 'corn')!
    expect(corn.openTonnes).toBeCloseTo(cornOpen, 6)
    expect(corn).toMatchObject({ expectedPhp: cfar.before.expectedPhp, cfar95Php: cfar.before.cfar95Php })
    closeRel(cfar.budgetPhp!, cornOpen * overview.rows.find((r) => r.asset === 'corn')!.lines[0].budgetPhpT!)
    for (const side of [cfar.before, cfar.after!]) {
      expect(side.p5Php).toBeLessThanOrEqual(side.p50Php)
      expect(side.p50Php).toBeLessThanOrEqual(side.p95Php)
      expect(side.expectedPhp).toBeGreaterThan(side.p5Php)
      expect(side.expectedPhp).toBeLessThan(side.p95Php)
      closeRel(side.cfar95Php, side.p95Php - side.expectedPhp)
      const p = side.pOverBudget!
      expect(p).toBeGreaterThan(0)
      expect(p).toBeLessThan(1)
      const b = cfar.budgetPhp!
      if (b < side.p5Php) expect(p).toBeGreaterThanOrEqual(0.95)
      if (b > side.p95Php) expect(p).toBeLessThanOrEqual(0.05)
      if (b < side.p50Php) expect(p).toBeGreaterThanOrEqual(0.5)
      if (b > side.p50Php) expect(p).toBeLessThanOrEqual(0.5)
    }
    // Pathwise on the same paths for this seed and book (the lock takes the price factor off 12 kt of the 24.4 kt open in March); P95 − mean is not a law of nature.
    expect(cfar.after!.cfar95Php).toBeLessThanOrEqual(cfar.before.cfar95Php)
    // Every served line with open tonnes appears once, and the per-asset overview CFaR is the sum of its lines.
    for (const b of cfar.byCommodity) expect(b.openTonnes).toBeCloseTo(sum(bookLadder(b.commodity).cells.map((c) => Math.max(0, c.r50 - c.priceProtectedT))), 6)
    expect(new Set(cfar.byCommodity.map((b) => b.commodity)).size).toBe(cfar.byCommodity.length)
    for (const row of overview.rows) closeRel(row.cfar95Php!, sum(cfar.byCommodity.filter((b) => row.lines.some((l) => l.line === b.commodity)).map((b) => b.cfar95Php)))
    // Group figures: one number on the overview, the six numbers and the exposure block; EaR likewise.
    expect(overview.totals.cfar95Php!).toBeGreaterThan(0)
    expect(report.sixNumbers.cfar95Php).toBe(overview.totals.cfar95Php)
    expect(report.exposure.cfar95Php).toBe(overview.totals.cfar95Php)
    expect(cfar.earningsAtRisk!.quarterlyMtmSwing95Php).toBe(overview.totals.earningsAtRiskPhp)
    expect(report.exposure.earningsAtRiskPhp).toBe(overview.totals.earningsAtRiskPhp)
    expect(cfar.earningsAtRisk!.derivativeNotionalUsd).toBeGreaterThan(0)
    // The exposure block over the report's window (the first 12 cells of every ladder): open tonnes floored at 0, the USD
    // exposure net of FX hedges over the cells that carry one, its gross peso value at the tile's BSP rate.
    const openT = sum(windowCells.map((c) => Math.max(0, c.r50 - c.priceProtectedT)))
    expect(report.exposure.openT).toBeCloseTo(openT, 6)
    const usd = windowCells.filter((c) => c.openUsdExposure != null)
    expect(usd.length).toBeLessThan(windowCells.length) // the peso-priced lines carry no USD exposure
    expect(report.exposure.fxOpenUsd!).toBeCloseTo(sum(usd.map((c) => c.openUsdExposure! - c.fxHedgedUsd)), 3)
    closeRel(report.exposure.openPhp, sum(usd.map((c) => c.openUsdExposure!)) * report.fx.bspRate!)
    const p = report.exposure.pOverBudget!
    expect(p).toBeGreaterThan(0)
    expect(p).toBeLessThan(1)
    const atRisk = overview.alerts.filter((a) => a.kind === 'budget_at_risk')
    expect(atRisk.length).toBe(p > DEFAULT_POLICY.hardRules.budgetAtRiskMax ? 1 : 0)
    expect(report.methodology.some((m) => m.includes('2,000 correlated lognormal paths') && m.includes('20261108'))).toBe(true)
    // The risk sentence quotes the served CFaR block's own paths, seed and horizon, never another figure.
    expect(report.methodology.find((m) => m.startsWith('Cost at risk:'))).toContain(`simulates ${cfar.nPaths.toLocaleString('en-US')} correlated lognormal paths (seed ${cfar.seed}) over ${cfar.horizonMonths} months`)
  })

  it('ties the committee report and the overview to the served ladders: six numbers, exposure, coverage alerts', () => {
    expect(report.sixNumbers.requirement12mT.value).toBe(overview.totals.requirementT)
    expect(report.sixNumbers.priceProtectedPct).toBeCloseTo((100 * sum(windowCells.map((c) => c.priceProtectedT))) / sum(windowCells.map((c) => c.r50)), 6)
    expect(report.sixNumbers.ppvYtdPhp).toBe(overview.totals.ppvYtdPhp)
    // One ladder per line with a requirement in the window, in cockpit order (the overview's lines: malt last), its first 12 cells
    // (every cell the book serves here) with the book's summary.
    const cockpit = overview.rows.flatMap((r) => r.lines.map((l) => l.line))
    expect(report.ladders.map((l) => l.commodity)).toEqual(cockpit.filter((line) => book.ladders.find((x) => x.commodity === line)?.cells.some((c) => c.r50 > 0)))
    expect(report.ladders.map((l) => l.commodity).at(-1)).toBe('malt')
    for (const l of report.ladders) {
      // The book's summary with its breach count over the cells served (the server's rule; equal here, every cell being served).
      const b = bookLadder(l.commodity)
      expect(l.summary).toEqual({ ...b.summary, breaches: b.cells.slice(0, 12).filter((c) => c.breaches.length > 0).length })
      expect(l.summary.breaches).toBe(l.cells.filter((c) => c.breaches.length > 0).length)
      expect(l.cells).toEqual(b.cells.slice(0, 12))
      expect(l.cells.length).toBeGreaterThan(0)
    }
    // One alert per served breach cell (severity breach) or capped cell (watch), none for a month the book does not serve.
    const coverageKinds = ['coverage_below_min', 'coverage_above_max', 'coverage_capped', 'p10_cap_breach', 'hedge_ceiling']
    const alerts = overview.alerts.filter((a) => coverageKinds.includes(a.kind))
    for (const a of alerts) {
      const cell = allCells.find(({ line, cell }) => line === a.commodity && cell.month === a.month)
      expect(cell, `${a.kind} ${a.commodity} ${a.month} has no served cell`).toBeDefined()
      const c = cell!.cell
      if (a.severity === 'breach') expect(c.breaches.length).toBeGreaterThan(0)
      else expect(c).toMatchObject({ status: 'capped', breaches: [] })
      expect(a.route.startsWith('/procurement/')).toBe(true)
    }
    for (const { line, cell } of allCells) {
      const own = alerts.filter((a) => a.commodity === line && a.month === cell.month)
      if (cell.breaches.length > 0) expect(own.some((a) => a.severity === 'breach')).toBe(true)
      else if (cell.status === 'capped') expect(own.map((a) => a.kind)).toEqual(['coverage_capped'])
      else expect(own).toEqual([])
    }
    expect(alerts.find((a) => a.commodity === 'corn' && a.month === '2027-04')!.text).toMatch(/DEMO-APR-0001/)
    expect(overview.alerts.map((a) => a.id)).toEqual(overview.alerts.map((_, i) => i + 1))
    expect(overview.totals.spendPhp).toBeGreaterThan(0)
  })

  it('shares one YTD purchase-price-variance base between the overview rows and the report bridge, and marks the open book separately', () => {
    const bridge = report.ppvBridge
    // This fixture's hand-written matrix prices the PPV, so its bridge is populated; the empty state (no legs, a 0 total while the
    // PPV YTD is null) is server/procurement/report.test.ts's (the server rule) and CommitteeReportPage.test.tsx's (the page).
    expect(report.sixNumbers.ppvYtdPhp).not.toBeNull()
    expect(Math.abs(bridge.legs.reduce((s, l) => s + l.phpT, 0) - bridge.totalPhp)).toBeLessThan(1e-6)
    expect(bridge.totalPhp).toBe(overview.totals.ppvYtdPhp)
    expect(sum(overview.rows.map((r) => r.ppvYtdPhp ?? 0))).toBe(overview.totals.ppvYtdPhp)
    expect(bridge.legs.map((l) => l.key)).toEqual(['price', 'basis', 'freight', 'fx', 'volume'])
    expect(bridge.legs.find((l) => l.key === 'price')!.phpT).toBeLessThan(0) // favourable: cost below budget
    expect(bridge.legs.find((l) => l.key === 'fx')!.phpT).toBeGreaterThan(0) // adverse: the peso weakened
    for (const m of book.mtm) {
      closeRel(m.physicalVariancePhp, m.physicalCurrentPhp - m.physicalBudgetPhp)
      closeRel(m.netPhp, m.physicalVariancePhp + m.hedgeRealisedPhp + m.hedgeMtmPhp)
      closeRel(sum(Object.values(m.varianceSplit!)), m.physicalVariancePhp)
      // Adverse-positive on every figure: the hedge MTM is the register's P&L with the sign flipped.
      closeRel(m.hedgeMtmPhp, -sum(book.hedges.filter((h) => h.line === m.line && h.mtmPhp != null).map((h) => h.mtmPhp!)))
      expect(book.ladders.some((l) => l.commodity === m.line)).toBe(true)
      // The open book is marked at the SAME landed cost the Overview line shows.
      const line = overview.rows.flatMap((r) => r.lines).find((x) => x.line === m.line)!
      if (line.landed?.value != null && line.budgetPhpT != null && m.physicalBudgetPhp !== 0) closeRel(m.physicalCurrentPhp / m.physicalBudgetPhp, line.landed.value / line.budgetPhpT)
    }
  })

  it('serves the committee report on the server’s definitions: period, preparer, group derivation, scorecard by price run, sources of its figures, a methodology that claims no forecast pass', () => {
    // The latest WASDE public at the 2026-11-06 as-of is WASDE-676; the preparer is the asserted persona.
    expect(report).toMatchObject({ period: 'November 2026 · WASDE-676 cycle', preparedBy: report.persona, asOf: overview.asOf })
    expect(report.sixNumbers.requirement12mT).toEqual({ value: overview.totals.requirementT, state: 'modeled', derivationId: 'sum:group:2026-11:2027-10' })
    // One scorecard row per report line, in its order, through the line's price run: feed wheat reads milling wheat's; sugar and
    // molasses have no run in this fixture.
    expect(report.scorecard.map((r) => r.line)).toEqual(report.ladders.map((l) => l.commodity))
    const row = (line: string) => report.scorecard.find((r) => r.line === line)!
    expect(row('feed_wheat')).toEqual({ ...row('milling_wheat'), line: 'feed_wheat' })
    expect(row('feed_wheat').h3!.line).toBe('milling_wheat')
    for (const line of ['sugar', 'molasses']) expect(row(line)).toMatchObject({ h3: null, h6: null, h12: null })
    // Read-only cards: no action, no refusal sentence.
    for (const d of report.decisions) expect(d).toMatchObject({ allowedActions: [], blockedReason: null })
    // The derivations of the figures on the report this fixture serves (the group sum its requirement opens, the corn line's, the
    // budget rate), and their sources plus the spot and the WASDE cycle, once each.
    expect(report.derivations.map((d) => d.id)).toEqual(['sum:group:2026-11:2027-10', 'req_corn_12m', 'fx_budget_rate'])
    // Every derivation id a figure of the report names is one the report serves.
    expect(report.derivations.map((d) => d.id)).toContain(report.sixNumbers.requirement12mT.derivationId)
    if (report.fx.budgetDerivationId) expect(report.derivations.map((d) => d.id)).toContain(report.fx.budgetDerivationId)
    const group = report.derivations.find((d) => d.id === report.sixNumbers.requirement12mT.derivationId)!
    expect(group).toMatchObject({ label: 'All procurement lines · 12-month requirement (Nov-2026 – Oct-2027)', value: overview.totals.requirementT, unit: 't', override: null })
    expect(sum(group.inputs.map((i) => Number(i.value)))).toBe(group.value)
    expect(group.inputs.map((i) => i.anchorId)).toEqual(report.ladders.map((l) => `req_${l.commodity}_12m`))
    expect(group.formula).toMatch(/; no requirement rows for Ethanol \(bought-in, Ginebra\)$/)
    expect(report.derivations.find((d) => d.id === 'req_corn_12m')).toEqual(reqCorn)
    expect(report.derivations.find((d) => d.id === 'fx_budget_rate')).toEqual(fxBudget)
    const keys = report.sources.map((s) => `${s.name}|${s.url}|${s.date}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const d of report.derivations) for (const s of d.sources) expect(report.sources).toContainEqual(s)
    expect(report.sources.map((s) => s.name)).toContain('USDA WASDE-676')
    expect(report.methodology).toHaveLength(7)
    expect(report.methodology.join(' ')).not.toMatch(/\bpass(es|ed)\b/)
    expect(report.methodology.find((m) => m.startsWith('Forecasts:'))).toMatch(/elsewhere the futures strip stands\.$/)
    // The risk sentence describes this fixture's own Monte Carlo (every month centred on its landed cost, the budget its comparison base).
    expect(report.methodology.find((m) => m.startsWith('Cost at risk:'))).toContain("centred on each month's landed cost (corn's off the futures strip, a modeled one for the other lines), the budget only the comparison base;")
    // Governance reads the policy's breach route and says what the decision shown is: no card needs the CFO or the risk
    // committee here, so the block holds the Overview's next action.
    const governance = report.methodology.find((m) => m.startsWith('Governance:'))!
    expect(book.policy.policy.doa.breachRoutesTo).toBe(DEFAULT_POLICY.doa.breachRoutesTo)
    expect(governance).toContain(`a policy breach goes to the ${PERSONA_LABEL[DEFAULT_POLICY.doa.breachRoutesTo]} whatever its size;`)
    expect(report.decisions.map((d) => d.requiredTier)).toEqual(['head_procurement'])
    expect(governance).toContain("; no strategy card in the window needs the CFO or the Risk Committee, so the decision shown is the Overview's next action, and the report is read-only")
    expect(governance).not.toContain('the decisions shown are the cards that need')
    expect(report.provenance.note!.split(' · ')).toContain("Decisions: 0 cards needing the CFO or the Risk Committee (the earliest delivery month per line in the window, ranked by notional), plus 1 of the Overview's next actions; no other card qualifies")
    expect(report.provenance.note!.split(' · ')[0]).toBe('Demo book: a fictional book, never a statement about the client positions')
  })

  it('chains the audit rows by hash and serves the hub policy with peso limits and their USD equivalents', () => {
    const rows = book.audit.rows
    expect(rows.length).toBeGreaterThanOrEqual(5)
    expect(rows[0].prevHash).toBeNull()
    for (let i = 1; i < rows.length; i++) expect(rows[i].prevHash).toBe(rows[i - 1].rowHash)
    for (const r of rows) expect(r.rowHash).toMatch(/^[0-9a-f]{64}$/)
    expect(book.audit.verify).toMatchObject({ ok: true, rows: rows.length, brokenAt: null, head: rows[rows.length - 1].rowHash })
    expect(book.policy.policy).toEqual(DEFAULT_POLICY)
    for (const l of book.policy.limits) {
      if (l.limitPhp == null) expect(l.limitUsd).toBeNull()
      else closeRel(l.limitUsd!, l.limitPhp / BUDGET_FX)
    }
    expect(book.policy.limits.find((l) => l.ladder === 'physical' && l.persona === 'head_procurement')).toMatchObject({ limitPhp: 320_000_000 })
    expect(book.policy.limits.find((l) => l.ladder === 'derivative' && l.persona === 'treasury')).toMatchObject({ limitPhp: 320_000_000 })
    expect(book.policy.limits.find((l) => l.ladder === 'physical' && l.persona === 'risk_committee')).toMatchObject({ limitPhp: null, limitUsd: null })
    expect(book.policy.policy.hedgeCeilingPct.corn).toMatchObject({ pct: 25, basis: 'proposal' })
    expect(book.policy.policy.hedgeCeilingPct.soymeal).toMatchObject({ pct: 20, basis: 'disclosed' })
  })
})
