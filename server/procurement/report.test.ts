// The committee report (Stage 11, data/scratch/stage11/facts.md decisions 1–11) on in-memory
// databases: the PURE rules (the decision pick, its order, the source dedupe); an empty database
// (every figure null or empty with its reason, nothing invented); the seeded demo book with
// hand-inserted strategy runs, stored forecast backtests and WASDE vintages, every figure tied to the
// view it must agree with (Overview totals and per-line figures, Book ladders, the Strategy card, the
// derivation drawer) rather than to a constant; the decision rule including its fill from the
// Overview's next actions; the PPV bridge priced, withheld and empty; a short track record; the gate
// worded by the method it promotes; the policy's breach route; the decision window; the peso exposure
// without a USD reference; requirement rows outside the window. The HTTP route and the module gate are
// router.test.ts's.
import { beforeAll, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { writeArtifact } from '../db/repo.js'
import { upsertMacro } from '../db/shared-repo.js'
import { ARTIFACTS, type ProcurementStrategyLite } from '../../shared/artifacts.js'
import { DEFAULT_COEFFICIENTS, PROC_COMMODITIES, monthOf, monthRange, monthsAhead, type BudgetRow, type Coefficient, type ForecastMethodId, type MetricId, type ProcCommodityId, type RequirementLine, type SourceRef } from '../../shared/procurement.js'
import type { CommitteeReportView, ProcOverview } from '../../shared/procurement-views.js'
import { HORIZONS, MIN_SCORED_ORIGINS, horizonBucketOf, type ForecastParams, type ForecastScore, type InputManifest } from '../../shared/procurement/forecast.js'
import type { ReleaseRow } from '../../shared/procurement/releases.js'
import type { StrategyBacktestResult } from '../../shared/procurement/strategy.js'
import { upsertReleases } from './data/repo.js'
import { createRun, gateByHorizon, storeResult } from './forecast/repo.js'
import { budgetsFromStrip } from './landedCost.js'
import { appendPolicy, currentPolicy, ensureProcurement, getContract, listBudgets, listGroupMarks, upsertBudgets, upsertContract, upsertRequirements } from './repo.js'
import { EMPTY_REQUIREMENTS_NOTE } from './requirements.js'
import {
  DEMO_BOOK_NOTE,
  REPORT_DECISIONS,
  byNotional,
  cockpitLines,
  dedupeSources,
  isCommitteeCard,
  monthTitle,
  pesoLimit,
  pickDecisions,
  reportView,
  sourceList,
  type DecisionCandidate,
} from './report.js'
import { seedDemo } from './seed-demo.js'
import { completeStrategyRun, createStrategyRun, insertRecommendations, insertStrategyBacktests, type RecommendationInput, type StoredRecommendation } from './strategy/repo.js'
import { bookView, derivationView, grp, overviewView, strategyView, type BookViewResponse } from './views.js'

const AS_OF = '2026-11-08'
const OPTS = { asOf: AS_OF, clock: `${AS_OF}T01:00:00Z` }
const GROUP_ID = 'sum:group:2026-11:2027-10'
const WINDOW = monthRange('2026-11', 12)
const desk = (asOf = AS_OF) => ({ asOf, persona: 'desk' as const })
const notesOf = (r: CommitteeReportView): string[] => (r.provenance.note ?? '').split(' · ')
const label = (c: ProcCommodityId): string => PROC_COMMODITIES[c].label
const governanceOf = (r: CommitteeReportView): string => r.methodology.find((m) => m.startsWith('Governance:'))!
/** The no-break space a methodology figure is held to its unit and comparator by ('≤ ₱320 M', '−82 PHP/t'). */
const NB = String.fromCharCode(0xa0)
/** A limit as the Governance sentence prints it: '≤ ₱320 M' held together. */
const lim = (s: string): string => s.replace(/ /g, NB)
const PLAN_UNIT: Partial<Record<ProcCommodityId, RequirementLine['entityId']>> = { corn: 'bmeg', milling_wheat: 'smmi', soymeal: 'bmeg', sugar: 'smb' }
/** Plan rows of a line over twelve months from `from` (the client's figures: no model behind them). */
const plan = (line: ProcCommodityId, p50: number, from = '2026-11'): RequirementLine[] =>
  monthRange(from, 12).map((month) => ({ id: `R-${line}-${month}`, entityId: PLAN_UNIT[line] ?? 'smmi', commodity: line, month, scenario: 'base', source: 'plan', p10: p50 * 0.9, p50, p90: p50 * 1.1, derivation: null, modelId: null, asOf: '2026-11-01', tag: 'live' }))

/** The FY2026 budgets off the strip, set at the test as-of (budgetFor reads "set on or before the as-of"; views.test.ts budgetsAsOf). */
function budgetsAsOf(): void {
  const built = budgetsFromStrip(2026, { setBy: 'system', asOf: AS_OF, tag: 'DEMO' })
  upsertBudgets(built.rows.map((r) => ({ ...r, setAt: `${AS_OF}T00:00:00Z` })))
}

/** A WASDE release row (one stocks-to-use point is enough for a vintage to exist). */
const wasde = (vintage: string, pubTimestamp: string): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey: 'WASDE:Corn:United States:StocksToUse',
  effectiveDate: '2026-09-01',
  pubTimestamp,
  vintage,
  value: 0.15,
  unit: 'ratio',
  meta: {},
})

// --- Forecast backtests stored the way the pipeline stores them (forecast/repo.ts storeResult) ---------

const PARAMS: ForecastParams = { horizons: 12, minTrainMonths: 96, fixedWindowMonths: 96, methods: ['naive', 'futures', 'ensemble'], refitEvery: 12, bootstrapDraws: 1000, budgetSec: 1800, seed: 7, lite: true }
const MANIFEST: InputManifest = { targetSource: 'contract_settles', firstOrigin: '2018-06-30', originCount: { 1: 99 }, series: [], releases: [], modeled: [], cleanWindowFrom: {} }
const ENV = { interpreter: 'C:/Python313/python.exe', mode: 'lite' as const, versions: { statsmodels: '0.14.6', xgboost: '3.1.3' } }
const BENCH: Partial<Record<MetricId, ForecastMethodId>> = { rrmse_futures: 'futures', dm_p_futures: 'futures' }
const sc = (method: ForecastMethodId, h: number, metric: MetricId, value: number | null, n: number, ci: [number, number] | null = null): ForecastScore => ({
  method,
  window: 'expanding',
  horizon: h,
  bucket: horizonBucketOf(h)!,
  metric,
  value,
  ciLo: ci?.[0] ?? null,
  ciHi: ci?.[1] ?? null,
  n,
  benchmark: BENCH[metric] ?? null,
  regime: null,
})

/** The ensemble's rRMSE vs futures and DM/HLN p at each horizon (with its n): the gate rows and the reliability rmse. */
function scoresOf(at: (h: number) => { rrmse: number; dmP: number; n: number }): ForecastScore[] {
  return Array.from({ length: HORIZONS }, (_, i) => i + 1).flatMap((h) => {
    const { rrmse, dmP, n } = at(h)
    return [
      sc('futures', h, 'rrmse_futures', 1, n, [1, 1]),
      sc('futures', h, 'dm_p_futures', null, n),
      sc('futures', h, 'rmse', 8, n),
      sc('ensemble', h, 'rrmse_futures', rrmse, n, [rrmse - 0.1, rrmse + 0.1]),
      sc('ensemble', h, 'dm_p_futures', dmP, n),
      sc('ensemble', h, 'rmse', 8 * rrmse, n),
    ]
  })
}

/** Store a succeeded backtest of a line's price_usd with the given scores; returns the run id. */
function storeBacktest(line: ProcCommodityId, scores: ForecastScore[], params: ForecastParams = PARAMS): number {
  const id = createRun({ kind: 'backtest', commodity: line, target: 'price_usd', params, manifest: MANIFEST, env: ENV, startedAt: '2026-11-07T09:00:00Z' })
  storeResult(
    id,
    {
      kind: 'backtest',
      commodity: line,
      target: 'price_usd',
      params,
      env: ENV,
      dataThrough: '2026-10-30',
      manifest: { ...MANIFEST, commodity: line, target: 'price_usd', unit: 'USD/t', lastMonth: '2026-10-01', gaps: [], notes: [] },
      points: [],
      scores,
      tests: [],
      fva: [],
      runtimeSec: 1,
      warnings: [],
    },
    { resultPath: `data/procurement/test/${line}/backtest_price_usd.json`, summary: null, finishedAt: '2026-11-07T09:05:00Z' },
  )
  return id
}

/** Corn fails the gate everywhere (rRMSE 1.215 at h3 over 99 origins, the demo database's figure); n falls with h. */
const CORN_FAILS = (h: number) => ({ rrmse: h === 3 ? 1.215 : 1.1, dmP: h === 3 ? 0.015 : 0.3, n: 102 - h })
const WHEAT_FAILS = (h: number) => ({ rrmse: 1.04, dmP: 0.5, n: 102 - h })

/** A theta model beside the ensemble at every horizon (rRMSE vs futures, DM/HLN p, n each): the gate weighs every non-benchmark method. */
function thetaAndEnsemble(theta: { rrmse: number; dmP: number; n: number }, ens: { rrmse: number; dmP: number; n: number }): ForecastScore[] {
  return Array.from({ length: HORIZONS }, (_, i) => i + 1).flatMap((h) => [
    sc('futures', h, 'rrmse_futures', 1, ens.n, [1, 1]),
    sc('futures', h, 'dm_p_futures', null, ens.n),
    sc('futures', h, 'rmse', 8, ens.n),
    sc('theta', h, 'rrmse_futures', theta.rrmse, theta.n, [theta.rrmse - 0.1, theta.rrmse + 0.1]),
    sc('theta', h, 'dm_p_futures', theta.dmP, theta.n),
    sc('ensemble', h, 'rrmse_futures', ens.rrmse, ens.n, [ens.rrmse - 0.1, ens.rrmse + 0.1]),
    sc('ensemble', h, 'dm_p_futures', ens.dmP, ens.n),
    sc('ensemble', h, 'rmse', 8 * ens.rrmse, ens.n),
  ])
}

// --- Strategy runs inserted by hand (strategy/repo.ts), so tier, notional and month are the test's ------

function recInput(line: ProcCommodityId, month: string, over: Partial<RecommendationInput> = {}, asOf = AS_OF): RecommendationInput {
  return {
    commodity: line,
    asOf,
    deliveryMonth: month,
    action: 'layer',
    tonnes: 10_000,
    tonnesRange: [8_000, 12_000],
    instrument: line === 'malt' ? 'physical_fixed' : 'cfr_basis_fix_futures',
    tranches: { count: 2, cadenceDays: 7, completeBy: '2026-11-22' },
    confidence: 'low',
    expectedSavingVsRatablePhpPerT: { mean: -82, ciLo: -225, ciHi: 17, n: 138 },
    worstCasePhpPerT: -486,
    validation: 'failed',
    evidence: [],
    counterArgument: 'Buying ratably has done as well over the backtest: no timing rule beats it with significance.',
    agreementScore: 0.4,
    clips: [],
    coverage: { current: 20, target: 45, min: 30, max: 70, p10Cap: 90 },
    policyVersion: 1,
    text: `Layer ${line} for ${month}`,
    modeled: true,
    provenance: { source: 'proc_strategy_runs (test)', asOf },
    horizon: null,
    score: 0.5,
    lead: monthsAhead(monthOf(asOf), month),
    requiredTier: 'cfo',
    ...over,
  }
}

/** One succeeded recommend run of a line with its cards and the sizing each was routed on (notional null = unpriced); returns the stored rows. */
function storeRun(line: ProcCommodityId, cards: { input: RecommendationInput; notionalPhp: number | null }[], runAsOf = AS_OF): StoredRecommendation[] {
  const runId = createStrategyRun({ kind: 'recommend', commodity: line, asOf: runAsOf, params: {}, manifest: {}, policyVersion: 1 })
  const stored = insertRecommendations(
    runId,
    cards.map((c) => c.input),
  )
  const sizing = cards.map((c) => ({
    month: c.input.deliveryMonth,
    ladder: 'physical' as const,
    requiredTier: c.input.requiredTier,
    priceUsdT: c.notionalPhp == null ? null : 250,
    usdPhp: c.notionalPhp == null ? null : 63.65,
    label: 'test sizing',
    notionalPhp: c.notionalPhp,
    notionalUsd: c.notionalPhp == null ? null : c.notionalPhp / 63.65,
    policyBreach: null,
  }))
  completeStrategyRun(runId, { summary: { sizing } })
  return stored
}

/** The procurement:strategy artifact with a next action per asset (the Overview's fill source). */
function nextActions(byAsset: Partial<Record<'corn' | 'wheat' | 'soymeal' | 'sugar' | 'barley', StoredRecommendation>>): void {
  const art: ProcurementStrategyLite = {
    asOf: AS_OF,
    byAsset: Object.fromEntries(
      Object.entries(byAsset).map(([asset, rec]) => [
        asset,
        { asOf: AS_OF, line: rec.commodity, nextAction: { text: rec.text, recommendationId: rec.id }, deliveryMonth: rec.deliveryMonth, tonnes: rec.tonnes, action: rec.action, confidence: rec.confidence, validation: rec.validation, cfar95Php: null },
      ]),
    ),
  }
  writeArtifact(ARTIFACTS.procurementStrategy, art)
}

/** A ladder_model decision backtest of a line (by default saving −82 PHP/t, CI −225…+17, permutation p 0.906: the demo database's corn). */
function decisionBacktest(line: ProcCommodityId, saving: StrategyBacktestResult['savingPhpPerT'] = { mean: -82.39, ciLo: -224.8, ciHi: 16.6 }): void {
  const row: StrategyBacktestResult = {
    commodity: line,
    strategy: 'ladder_model',
    periodFrom: '2015-06',
    periodTo: '2026-11',
    achievedPhpPerT: 19_180,
    ratablePhpPerT: 19_098,
    savingPhpPerT: saving,
    pBeatRatable: 0.4,
    worst12m: -1_300,
    cfar95: null,
    turnover: 1.9,
    permutation: { pValue: 0.906, nullMean: 40, null95: 410, nShifts: 126 },
    regimes: [],
    modeledComponents: ['freight'],
    path: monthRange('2015-06', 138).map((month) => ({ month, achieved: 19_000, ratable: 19_400, coverage: 0.5 })),
  }
  const id = createStrategyRun({ kind: 'backtest', commodity: line, asOf: AS_OF, params: {}, manifest: {}, policyVersion: 1 })
  insertStrategyBacktests(id, [row])
  completeStrategyRun(id, { summary: { regimeRobust: false } })
}

// ---------------------------------------------------------------------------

describe('the PURE rules', () => {
  const card = (id: number, line: ProcCommodityId, deliveryMonth: string, notionalPhp: number | null, over: Partial<DecisionCandidate> = {}): DecisionCandidate => ({ id, line, action: 'layer', sizeT: 1_000, requiredTier: 'cfo', deliveryMonth, notionalPhp, ...over })

  it('a committee card buys (buy now or layer) with tonnes and needs the CFO or the risk committee', () => {
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1))).toBe(true)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { action: 'buy_now', requiredTier: 'risk_committee' }))).toBe(true)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { requiredTier: 'head_procurement' }))).toBe(false)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { requiredTier: 'treasury' }))).toBe(false)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { action: 'wait' }))).toBe(false)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { action: 'restrict' }))).toBe(false)
    expect(isCommitteeCard(card(1, 'corn', '2027-01', 1, { sizeT: 0 }))).toBe(false)
  })

  it('orders by notional descending, an unpriced card last, then the delivery month, then the id', () => {
    const cards = [card(5, 'malt', '2027-01', null), card(4, 'corn', '2027-02', 5), card(3, 'soymeal', '2027-01', 5), card(2, 'sugar', '2027-01', 9), card(6, 'molasses', '2026-12', null), card(1, 'feed_wheat', '2027-01', 5)]
    expect([...cards].sort(byNotional).map((c) => c.id)).toEqual([2, 1, 3, 4, 6, 5])
  })

  it('takes the earliest committee card of each line, ranks them by notional, three at most, and names the cards cut', () => {
    const cards = [
      card(1, 'corn', '2026-11', 50, { requiredTier: 'head_procurement' }), // not a committee card
      card(2, 'corn', '2027-02', 2_000), // later than corn's January card: never chosen over it
      card(3, 'corn', '2027-01', 800),
      card(27, 'milling_wheat', '2027-01', 1_150),
      card(39, 'soymeal', '2027-01', 1_400),
      card(52, 'malt', '2027-02', null), // unpriced: ranks last
      card(60, 'soymeal', '2027-03', 9_999, { action: 'wait', sizeT: 0 }),
    ]
    const r = pickDecisions(cards, [])
    expect(r.chosen.map((c) => c.id)).toEqual([39, 27, 3])
    expect(r.filled).toBe(0)
    expect(r.cut.map((c) => c.id)).toEqual([52])
  })

  it('fills from the next actions in the same order when fewer than three qualify, never a card twice and never beyond three', () => {
    const cards = [card(3, 'corn', '2027-01', 800)]
    const fill = [card(3, 'corn', '2027-01', 800), card(10, 'milling_wheat', '2026-11', 200, { requiredTier: 'head_procurement' }), card(11, 'malt', '2027-02', null), card(12, 'soymeal', '2026-12', 300, { requiredTier: 'head_procurement' }), card(10, 'milling_wheat', '2026-11', 200)]
    const r = pickDecisions(cards, fill)
    expect(r.chosen.map((c) => c.id)).toEqual([3, 12, 10])
    expect(r.filled).toBe(2)
    expect(r.chosen).toHaveLength(REPORT_DECISIONS)
    expect(pickDecisions([], [card(11, 'malt', '2027-02', null)]).chosen.map((c) => c.id)).toEqual([11])
    expect(pickDecisions([], []).chosen).toEqual([])
  })

  it('the cockpit order, the month title and the source dedupe', () => {
    expect(cockpitLines()).toEqual(['corn', 'milling_wheat', 'feed_wheat', 'soymeal', 'sugar', 'molasses', 'ethanol', 'malt'])
    expect(monthTitle('2026-11')).toBe('November 2026')
    expect(monthTitle('2027-01')).toBe('January 2027')
    const a: SourceRef = { name: 'A', url: null, date: '2026-11-06' }
    expect(dedupeSources([a, { ...a }, { ...a, date: '2026-11-07' }, { name: 'A', url: 'https://x', date: '2026-11-06' }])).toHaveLength(3)
  })

  it('a DOA limit prints as the Book prints it (₱320 M, ₱1.6 B, the unit held to its number) and is never rounded: a limit the compact form cannot hold keeps every peso', () => {
    expect(pesoLimit(320_000_000)).toBe(`₱320${NB}M`)
    expect(pesoLimit(1_600_000_000)).toBe(`₱1.6${NB}B`)
    expect(pesoLimit(1_250_000_000)).toBe(`₱1.25${NB}B`)
    expect(pesoLimit(320_500_000)).toBe(`₱320.5${NB}M`)
    expect(pesoLimit(1_234_500_000)).toBe(`₱1,234.5${NB}M`)
    expect(pesoLimit(320_123_456)).toBe('₱320,123,456')
    expect(pesoLimit(999_999_999)).toBe('₱999,999,999')
    expect(pesoLimit(500_000)).toBe('₱500,000')
  })

  it('the Data sources list names sources only: a tier-C seasonal profile’s shape note is listed as its analyst estimate, the note beside it', () => {
    const shape = (c: Coefficient): SourceRef => ({ name: c.source!, url: c.sourceUrl, date: c.asOf })
    const coef = (id: string) => DEFAULT_COEFFICIENTS.find((c) => c.id === id)!
    const [feed, sugar, flour, malt] = [coef('feed_season'), coef('sugar_season'), coef('flour_season'), coef('malt_season')]
    const fallback: SourceRef = { name: `Analyst estimate (${malt.label})`, url: null, date: null } // a profile without a source text (requirements.ts coefSource)
    const listed = sourceList([shape(feed), shape(sugar), fallback, shape(flour), { name: 'FXEmpire indicative mids (indicative)', url: null, date: '2026-11-06' }], DEFAULT_COEFFICIENTS)
    expect(listed).toEqual([
      { name: 'Analyst estimate (Feed seasonality (monthly index))', url: null, date: null, note: 'Sep–Dec +10 %, Q2 dip' },
      { name: 'Analyst estimate (Sugar seasonality (monthly index))', url: null, date: null, note: 'Peaks Mar–May and Nov–Dec' },
      fallback,
      { name: 'Analyst estimate (Flour seasonality (monthly index))', url: null, date: null, note: 'Sep–Dec +5 %, Jun–Aug +3 %' },
      { name: 'FXEmpire indicative mids (indicative)', url: null, date: '2026-11-06' },
    ])
    // Listed as served: a source that carries a link, a profile with a link of its own or of a better tier, and a text
    // that a coefficient without a profile also gives as its source.
    const linked: Coefficient = { ...feed, id: 'linked_season', source: 'Mill dispatch index', sourceUrl: 'https://example.org/dispatch' }
    const verified: Coefficient = { ...feed, id: 'verified_season', tier: 'A', source: 'Client dispatch records 2023–2025' }
    const sharedText: Coefficient = { ...feed, id: 'shared_season', source: 'GAIN table 10' }
    const plain: Coefficient = { ...coef('corn_share_feed'), source: 'GAIN table 10' }
    const kept: SourceRef[] = [{ name: 'Sep–Dec +10 %, Q2 dip', url: 'https://example.org/x', date: null }, shape(linked), shape(verified), shape(sharedText)]
    expect(sourceList(kept, [feed, linked, verified, sharedText, plain])).toEqual(kept)
  })
})

describe('an empty database: every figure null or empty with its reason, nothing invented', () => {
  let r: CommitteeReportView
  let o: ProcOverview

  beforeAll(() => {
    useTestDb()
    delete process.env.MODULES
    r = reportView(desk())
    o = overviewView(desk())
  })

  it('stamps the asserted persona, never authenticated; the period is the month alone without a WASDE vintage, said', () => {
    expect(r).toMatchObject({ persona: 'desk', authenticated: false, preparedBy: 'desk', asOf: AS_OF, period: 'November 2026' })
    expect(notesOf(r)).toContain('Period: no WASDE vintage published before 2026-11-08 is stored — run npm run proc:data -- source=wasde (Data Center → Jobs → procurement.data.refresh)')
    expect(r.fx).toEqual(o.fx)
  })

  it('serves null six numbers, empty blocks and the empty PPV bridge, each reason in the note', () => {
    expect(r.sixNumbers).toEqual({
      requirement12mT: { value: 0, state: 'modeled', derivationId: null },
      priceProtectedPct: null,
      landedVsBudgetPct: null,
      ppvYtdPhp: null,
      cfar95Php: null,
      skillVsFutures: { value: null, scoredOrigins: 0, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: true },
    })
    expect(r).toMatchObject({ decisions: [], ladders: [], scorecard: [], ppvBridge: { legs: [], totalPhp: 0 } })
    // No BSP rate and no group mark: the frozen number fields carry null on the wire, never an invented 0.
    expect(r.exposure).toEqual({ openT: 0, openPhp: null, cfar95Php: null, pOverBudget: null, fxOpenUsd: null, earningsAtRiskPhp: null })
    const notes = notesOf(r)
    expect(notes).toContain(`Requirement: ${EMPTY_REQUIREMENTS_NOTE}`)
    expect(notes).toContain('Price protected: not computed — no requirement in the window Nov-2026 – Oct-2027')
    expect(notes).toContain('Landed vs budget: not computed — no line has a requirement in the window')
    expect(notes).toContain('Exposure: open USD exposure and its peso value not computed — no month of the window carries a USD reference')
    expect(notes).toContain('PPV YTD: no contract delivered in FY2026 up to 2026-11 — the PPV bridge starts with the first delivery')
    expect(notes.some((n) => /^Cost at risk: No group mark on or before 2026-11-08: cost-at-risk and spend appear after procurement\.mark runs/.test(n))).toBe(true)
    expect(notes).toContain('P(over budget): not computed — no group mark on or before 2026-11-08 (run procurement.mark (Data Center → Jobs))')
    expect(notes).toContain('Decisions: no strategy run yet — run procurement.strategy (Data Center → Jobs) or npm run proc:strategy')
    expect(notes).toContain('Skill vs futures: no line has a scored backtest — run procurement.backtest (Data Center → Jobs) or npm run proc:backtest')
    expect(notes.some((n) => n.startsWith('Exposure: open exposure in pesos not computed — the FX tile names no BSP rate'))).toBe(true)
    for (const line of cockpitLines()) expect(notes.some((n) => n.startsWith(`Ladders: ${label(line)} has no requirement in the window`)), line).toBe(true)
    expect(notes).not.toContain(DEMO_BOOK_NOTE)
    expect(r.provenance).toMatchObject({ asOf: AS_OF, modeled: true })
  })

  it('derivations and sources are the report figures only; the methodology states the rules and what is not stored', () => {
    expect(r.derivations.map((d) => d.id)).toEqual(r.fx.budgetDerivationId ? ['fx_budget_rate'] : [])
    for (const s of r.sources) expect(r.derivations.some((d) => d.sources.some((x) => x.name === s.name))).toBe(true)
    expect(r.methodology).toHaveLength(7)
    // The mark's paths are centred on the reference curve (jobs.ts referenceUsdTFor: the budget known at the mark, else the landed strip), never the futures curve.
    expect(r.methodology.find((m) => m.startsWith('Cost at risk:'))).toBe(
      "Cost at risk: no group mark on or before 2026-11-08 — run procurement.mark (Data Center → Jobs); the mark simulates the open book centred on the reference curve (each month's budget USD/t known at the mark, else the landed cost off the futures strip).",
    )
    expect(r.methodology.join(' ')).not.toContain('futures curve as the expected path')
    expect(r.methodology.find((m) => m.startsWith('Forecasts:'))).toMatch(/; no scored backtest is stored yet\.$/)
    expect(r.methodology.find((m) => m.startsWith('Timing:'))).toMatch(/^Timing: no decision backtest is stored yet — /)
    expect(r.methodology.join(' ')).not.toMatch(/passes (the promotion gate )?(for|at)/)
    // No card at all: the Governance sentence says no decision is shown, never that the shown ones need the committee.
    expect(governanceOf(r)).toContain(
      "a policy breach goes to the Risk Committee whatever its size; no decision is shown (no strategy card in the window needs the CFO or the Risk Committee and the Overview's next actions add none), and the report is read-only",
    )
  })
})

describe('the seeded demo book: every figure tied to the view it must agree with', () => {
  let r: CommitteeReportView
  let o: ProcOverview
  let book: BookViewResponse
  const ids: Record<string, number> = {}

  beforeAll(async () => {
    useTestDb()
    delete process.env.MODULES
    await seedDemo(OPTS)
    budgetsAsOf()
    upsertReleases([wasde('676', '2026-10-09T16:00:00Z'), wasde('677', '2026-11-10T17:00:00Z')])
    ids.cornBt = storeBacktest('corn', scoresOf(CORN_FAILS))
    ids.wheatBt = storeBacktest('milling_wheat', scoresOf(WHEAT_FAILS))
    decisionBacktest('corn')
    // The demo database's decision set: corn #3, milling wheat #27 and soybean meal #39 need the CFO; malt's card needs the
    // committee but is unpriced (ranks fourth); corn's November card needs only the Head; soybean meal's wait carries no tonnes.
    const corn = storeRun('corn', [
      { input: recInput('corn', '2026-11', { tonnes: 1_485, requiredTier: 'head_procurement' }), notionalPhp: 33_400_000 },
      { input: recInput('corn', '2027-01', { tonnes: 36_745 }), notionalPhp: 812_700_000 },
      { input: recInput('corn', '2027-02', { tonnes: 60_000 }), notionalPhp: 1_500_000_000 },
    ])
    const wheat = storeRun('milling_wheat', [{ input: recInput('milling_wheat', '2027-01', { tonnes: 47_226 }), notionalPhp: 1_152_300_000 }])
    const soy = storeRun('soymeal', [
      { input: recInput('soymeal', '2026-12', { action: 'wait', tonnes: 0, instrument: 'none', tranches: { count: 0, cadenceDays: 0, completeBy: AS_OF }, requiredTier: 'risk_committee' }), notionalPhp: 0 },
      { input: recInput('soymeal', '2027-01', { tonnes: 44_657, action: 'buy_now' }), notionalPhp: 1_405_000_000 },
    ])
    const malt = storeRun('malt', [{ input: recInput('malt', '2027-02', { tonnes: 7_342, requiredTier: 'risk_committee' }), notionalPhp: null }])
    ids.cornNov = corn[0].id
    ids.cornJan = corn[1].id
    ids.wheatJan = wheat[0].id
    ids.soyJan = soy[1].id
    ids.maltFeb = malt[0].id
    r = reportView(desk())
    o = overviewView(desk())
    book = bookView(desk())
  })

  it('the period names the WASDE cycle public at the cut: the live instant, the start of a pinned day (a release later that day is not public yet)', () => {
    expect(r.period).toBe('November 2026 · WASDE-676 cycle')
    expect(reportView(desk('2026-11-10')).period).toBe('November 2026 · WASDE-676 cycle')
    expect(reportView(desk('2026-11-11')).period).toBe('November 2026 · WASDE-677 cycle')
    expect(reportView({ persona: 'cfo' })).toMatchObject({ persona: 'cfo', preparedBy: 'cfo', authenticated: false })
    // Its publication instant reads as a date, time and zone, never a raw ISO instant.
    // (the date and the time with its zone each held by no-break spaces: a line never splits them)
    expect(r.sources.find((s) => s.name.startsWith('USDA WASDE-676'))).toEqual({ name: 'USDA WASDE-676 (proc_releases, public from 09\u00a0Oct\u00a02026 16:00\u00a0UTC)', url: 'https://www.usda.gov/oce/commodity/wasde/wasde1026.pdf', date: '2026-10-09' })
    for (const s of r.sources) expect(s.name, s.name).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
  })

  it('the Monthly plan covers every line with a requirement, from each line’s own run, compacted for paper: only the months that need something', () => {
    const lines = r.plan.lines.map((l) => l.line)
    expect(lines).toEqual(expect.arrayContaining(['corn', 'milling_wheat', 'soymeal', 'malt']))
    expect(r.plan.month).toBe('2026-11')
    for (const l of r.plan.lines) for (const row of l.rows) expect((row.action != null && row.action.tonnes > 0) || row.pending.length > 0 || row.options.length > 0, `${l.line} ${row.month}`).toBe(true)
    const corn = r.plan.lines.find((l) => l.line === 'corn')!
    expect(corn.rows.map((x) => x.month)).toEqual(expect.arrayContaining(['2026-11', '2027-01']))
    expect(corn.runId).not.toBeNull()
  })

  it('the requirement is the Overview total with the group state, and its group window sum is the figure the drawer opens', () => {
    const req = r.sixNumbers.requirement12mT
    expect(req.value).toBeCloseTo(o.totals.requirementT, 6)
    expect(req.value).toBeCloseTo(3_160_000, 3)
    expect(req).toMatchObject({ state: 'modeled', derivationId: GROUP_ID })
    const g = derivationView(GROUP_ID, AS_OF)!
    expect(g.value).toBeCloseTo(req.value, 6)
    expect(g.label).toBe('All procurement lines · 12-month requirement (Nov-2026 – Oct-2027)')
    expect(g.inputs).toHaveLength(7 * 12) // one per line and month, ethanol holding no row
    expect(g.inputs[0].label).toBe('Yellow corn · Nov-2026')
    expect(g.formula).toMatch(/^Σ P50 of Yellow corn \+ Milling wheat \+ Feed wheat \+ Soybean meal \+ Sugar \(domestic, SRA-regulated\) \+ Molasses \(Ginebra\) \+ Barley malt over Nov-2026…Oct-2027 across the business units \(/)
    expect(g.formula).toMatch(/= 3,160,000 t; P10 and P90 summed the same way; no requirement rows for Ethanol \(bought-in, Ginebra\)$/)
    expect(g.formula).not.toMatch(/of 96 stored/)
    expect(g).toMatchObject({ unit: 't', override: null, scalePrior: null, horizonBand: null })
    expect(g.low!).toBeLessThan(g.value)
    expect(g.high!).toBeGreaterThan(g.value)
    expect(derivationView('sum:group:2027-10:2026-11', AS_OF)).toBeNull()
    expect(derivationView('sum:group:2031-01:2031-12', AS_OF)).toBeNull()
    expect(derivationView('sum:group:corn:2026-11:2027-10', AS_OF)).toBeNull()
    // An impossible month is no window (never a 'undefined-2026' label over the rows it happens to match).
    expect(derivationView('sum:group:2026-13:2027-10', AS_OF)).toBeNull()
    expect(derivationView('sum:group:2026-11:2027-00', AS_OF)).toBeNull()
  })

  it('price protection, exposure and ladders read the first twelve cells of the Book ladders, in cockpit order', () => {
    const lines = cockpitLines().filter((l) => l !== 'ethanol')
    expect(r.ladders.map((l) => l.commodity)).toEqual(lines)
    for (const l of r.ladders) {
      const b = book.ladders.find((x) => x.commodity === l.commodity)!
      expect(l.cells).toEqual(b.cells.slice(0, 12))
      expect(l.cells.map((c) => c.month)).toEqual(WINDOW)
      // The Book's summary, its breach count taken over the twelve cells served (the hub counts its whole ladder).
      expect(l.summary).toEqual({ ...b.summary, breaches: b.cells.slice(0, 12).filter((c) => c.breaches.length > 0).length })
      expect(l.asset).toBe(PROC_COMMODITIES[l.commodity].asset)
    }
    // The seeded book breaches beyond the window too: some hub counts are larger than the report's.
    expect(r.ladders.some((l) => l.summary.breaches < book.ladders.find((x) => x.commodity === l.commodity)!.summary.breaches)).toBe(true)
    const cells = book.ladders.flatMap((l) => l.cells.slice(0, 12))
    const r50 = cells.reduce((s, c) => s + c.r50, 0)
    expect(r.sixNumbers.priceProtectedPct!).toBeCloseTo((100 * cells.reduce((s, c) => s + c.priceProtectedT, 0)) / r50, 9)
    expect(r.exposure.openT).toBeCloseTo(cells.reduce((s, c) => s + Math.max(0, c.r50 - c.priceProtectedT), 0), 6)
    const usd = cells.filter((c) => c.openUsdExposure != null)
    expect(r.exposure.fxOpenUsd!).toBeCloseTo(usd.reduce((s, c) => s + c.openUsdExposure! - c.fxHedgedUsd, 0), 3)
    expect(r.exposure.openPhp).toBeCloseTo(usd.reduce((s, c) => s + c.openUsdExposure!, 0) * r.fx.bspRate!, 2)
    expect(notesOf(r)).toContain('Ladders: Ethanol (bought-in, Ginebra) has no requirement in the window (Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes)')
    expect(notesOf(r).some((n) => n.startsWith('Price protected:') || n.startsWith('Exposure: open USD exposure not computed'))).toBe(false)
  })

  it('landed vs budget is the P50-weighted mean over the lines with both figures for the next month, the others named', () => {
    const lines = o.rows.flatMap((x) => x.lines).filter((l) => l.p50T != null && l.budgetPhpT != null && l.landed?.value != null)
    expect(lines.length).toBeGreaterThan(0)
    const w = lines.reduce((s, l) => s + l.p50T!, 0)
    const expected = lines.reduce((s, l) => s + l.p50T! * ((100 * (l.landed!.value! - l.budgetPhpT!)) / l.budgetPhpT!), 0) / w
    expect(r.sixNumbers.landedVsBudgetPct!).toBeCloseTo(expected, 9)
    const out = o.rows.flatMap((x) => x.lines).filter((l) => l.p50T != null && !lines.includes(l))
    const sentence = notesOf(r).find((n) => n.startsWith('Landed vs budget: the P50-weighted mean'))!
    expect(sentence).toContain('for delivery 2026-12 over ')
    for (const l of lines) expect(sentence).toContain(l.label)
    for (const l of out) expect(sentence).toContain(`${l.label}: no `)
    expect(notesOf(r)).toContain('Landed vs budget: Barley malt: no budget row for 2026-12 set on or before 2026-11-08 — POST /api/procurement/budgets/from-strip')
    // The page and the summary quote a head's FIRST sentence beside its figure and list the rest as notes:
    // the headline must come before the per-line details.
    const landed = notesOf(r).filter((n) => n.startsWith('Landed vs budget: '))
    expect(landed.length).toBeGreaterThan(1)
    expect(landed[0]).toBe(sentence)
  })

  it('PPV, cost at risk and earnings at risk are the Overview totals; P(over budget) is the stored mark’s, null with the lines that lack a budget', () => {
    expect(r.sixNumbers.ppvYtdPhp).toBeNull()
    expect(o.totals.ppvYtdPhp).toBeNull()
    expect(r.ppvBridge).toEqual({ legs: [], totalPhp: 0 })
    expect(r.sixNumbers.cfar95Php).toBe(o.totals.cfar95Php)
    expect(r.sixNumbers.cfar95Php!).toBeGreaterThan(0)
    expect(r.exposure.cfar95Php).toBe(o.totals.cfar95Php)
    expect(r.exposure.earningsAtRiskPhp).toBe(o.totals.earningsAtRiskPhp)
    const mark = listGroupMarks().at(-1)!
    // The seed's budgets skip the lines without a price chain (malt, sugar, molasses): the mark holds no group budget.
    expect(mark.risk.budgetAtRisk).toBeNull()
    expect(r.exposure.pOverBudget).toBeNull()
    const missing = `the group mark of 2026-11-08 holds no group budget, ${grp(mark.totals.budgetMissing as number)} requirement line-months without one`
    // The seed's FY2027 rows carry the wall clock, after this as-of: at 2026-11-08 every line lacks a 2027 month (budgetFor reads "set on or before").
    expect(notesOf(r).find((n) => n.startsWith('P(over budget): '))).toBe(
      `P(over budget): not computed: Yellow corn, Milling wheat, Feed wheat, Soybean meal, Sugar (domestic, SRA-regulated), Molasses (Ginebra) and Barley malt have no budget for some requirement months of the 12-month horizon; ${missing}`,
    )
    // Every horizon month of the four futures lines budgeted at the as-of (their December row as the template): the three lines
    // the strip budgets skip remain (demo.db's state).
    const filled: BudgetRow[] = []
    for (const line of ['corn', 'milling_wheat', 'feed_wheat', 'soymeal'] as const) {
      const dec = listBudgets({ fiscalYear: 2026, commodity: line }).find((b) => b.month === '2026-12')!
      for (const month of monthRange('2027-01', 11)) filled.push({ ...dec, id: `T-${line}-${month}`, fiscalYear: 2027, version: 99, month, setAt: `${AS_OF}T00:00:00Z` })
    }
    upsertBudgets(filled)
    expect(notesOf(reportView(desk())).find((n) => n.startsWith('P(over budget): '))).toBe(
      `P(over budget): not computed: Sugar (domestic, SRA-regulated), Molasses (Ginebra) and Barley malt have no budget for some requirement months of the 12-month horizon; ${missing}`,
    )
    const risk = r.methodology.find((m) => m.startsWith('Cost at risk:'))!
    expect(risk).toContain(
      `the group mark of ${mark.asOf} simulates ${grp(mark.risk.paths)} correlated lognormal paths (seed ${mark.risk.seed}) over ${mark.risk.horizonMonths} months centred on the reference curve (each month's budget USD/t known at the mark, else the landed cost off the futures strip); CFaR95 is`,
    )
    expect(r.sources).toContainEqual({ name: `proc_marks_group: the group mark of ${mark.asOf} (procurement.mark, ${grp(mark.risk.paths)} paths, seed ${mark.risk.seed})`, url: null, date: mark.asOf })
  })

  it('the decisions: the earliest committee card of each line by notional, three at most, read-only, each the Strategy card as stored', () => {
    expect(r.decisions.map((d) => d.id)).toEqual([ids.soyJan, ids.wheatJan, ids.cornJan])
    for (const d of r.decisions) {
      expect(d).toMatchObject({ allowedActions: [], blockedReason: null, modeled: true, validation: 'failed' })
      const card = strategyView(d.asset, null, 'spot', desk()).recommendations.find((x) => x.id === d.id)!
      expect(d).toEqual({ ...card, allowedActions: [], blockedReason: null })
    }
    const corn = r.decisions[2]
    expect(corn).toMatchObject({ line: 'corn', deliveryMonth: '2027-01', sizeT: 36_745, notionalPhp: 812_700_000, requiredTier: 'cfo' })
    expect(corn.expectedSavingVsRatablePhp).toEqual({ value: -82 * 36_745, ciLow: -225 * 36_745, ciHigh: 17 * 36_745 })
    expect(corn.worstCasePhp).toBe(-486 * 36_745)
    expect(notesOf(r)).toContain(`Decisions: 3 cards needing the CFO or the Risk Committee (the earliest delivery month per line in the window, ranked by notional); not shown: #${ids.maltFeb} Barley malt Feb-2027, unpriced`)
    expect(notesOf(r).some((n) => n.startsWith('Decisions: outside the window'))).toBe(false)
    for (const d of r.decisions) expect(r.sources).toContainEqual({ name: `proc_strategy_runs #${d.runId}: the ${label(d.line)} recommend run`, url: null, date: AS_OF })
    expect(r.sources.filter((s) => s.name.startsWith('proc_strategy_runs #'))).toHaveLength(3)
    // A later as-of names the runs it does not pin.
    expect(notesOf(reportView(desk('2026-11-09')))).toContain('Decisions: the latest strategy run of each line (as of 2026-11-08), not pinned to the as-of 2026-11-09')
  })

  it('the scorecard reads each line’s price run (feed wheat → milling wheat, molasses → sugar) through skillCell; null cells with the reason otherwise', () => {
    expect(r.scorecard.map((s) => s.line)).toEqual(r.ladders.map((l) => l.commodity))
    const row = (line: ProcCommodityId) => r.scorecard.find((s) => s.line === line)!
    expect(row('corn')).toMatchObject({ asset: 'corn', h3: { line: 'corn', target: 'price_usd', h: 3, value: 1.215, dmP: 0.015, n: 99 }, h6: { h: 6, value: 1.1, n: 96 }, h12: { h: 12, value: 1.1, n: 90 } })
    expect(row('corn').h3!.ciLow).toBeCloseTo(1.115, 9)
    expect(row('milling_wheat').h3).toMatchObject({ line: 'milling_wheat', value: 1.04, n: 99 })
    expect(row('feed_wheat')).toEqual({ ...row('milling_wheat'), line: 'feed_wheat' })
    for (const line of ['soymeal', 'sugar', 'molasses', 'malt'] as const) expect(row(line)).toMatchObject({ h3: null, h6: null, h12: null })
    const notes = notesOf(r)
    expect(notes).toContain(`Scorecard: Feed wheat reads the Milling wheat price run (backtest #${ids.wheatBt})`)
    expect(notes).toContain('Scorecard: Soybean meal: no forecast backtest of soymeal yet')
    expect(notes).toContain('Scorecard: Molasses (Ginebra) reads the Sugar price run: no forecast backtest of sugar yet')
    expect(notes).toContain('Scorecard: Barley malt: malt has no listed future: no price forecast (a cost build-up applies)')
  })

  it('skill vs futures is the h3 cell of the largest scored line, its n the cell’s; the gate result is said, never a pass that is not stored', () => {
    expect(r.sixNumbers.skillVsFutures).toEqual({ value: 1.215, scoredOrigins: 99, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: false })
    expect(notesOf(r)).toContain(`Skill vs futures: Yellow corn (the largest 12-month P50 among the lines with scored origins), the ensemble at h3 of backtest #${ids.cornBt}: rRMSE 1.215 vs the futures strip over 99 origins — futures wins at h3 (no model passes the promotion gate)`)
    const forecasts = r.methodology.find((m) => m.startsWith('Forecasts:'))!
    expect(forecasts).toContain('in the stored backtests no model passes at any horizon for Yellow corn and Milling wheat, so the futures strip stands')
    expect(forecasts).toContain('Soybean meal, Sugar (domestic, SRA-regulated) and Barley malt have no scored backtest')
    expect(r.methodology.find((m) => m.startsWith('Timing:'))).toBe(
      `Timing: the decision backtest of the policy ladder with the signal tilt against buying ratably (Jun-2015 – Nov-2026) puts the ladder's saving (a negative saving means the ladder cost more than buying ratably) at −82${NB}PHP/t for Yellow corn (95 % CI −225 to 17, permutation p 0.91); no line's saving clears zero with a permutation p below 0.1.`,
    )
  })

  it('derivations are the report figures only (the group, the ladder lines, the budget rate) and the sources are theirs plus the stored rows read', () => {
    expect(r.derivations.map((d) => d.id)).toEqual([GROUP_ID, ...r.ladders.map((l) => `sum:line:${l.commodity}:2026-11:2027-10`), 'fx_budget_rate'])
    for (const d of r.derivations) expect(d).toEqual(derivationView(d.id, AS_OF))
    const keys = r.sources.map((s) => `${s.name}|${s.url}|${s.date}`)
    expect(new Set(keys).size).toBe(keys.length)
    // Every derivation source is listed: as served, or — the shape note a seeded seasonal profile carries as its source text —
    // as the analyst estimate it is, the note beside it; no shape note is itself a listed source (the derivations keep them).
    const SHAPES: Record<string, string> = {
      'Sep–Dec +10 %, Q2 dip': 'Analyst estimate (Feed seasonality (monthly index))',
      'Peaks Mar–May and Nov–Dec': 'Analyst estimate (Sugar seasonality (monthly index))',
      'Sep–Dec +5 %, Jun–Aug +3 %': 'Analyst estimate (Flour seasonality (monthly index))',
    }
    const derived = r.derivations.flatMap((d) => d.sources)
    for (const note of Object.keys(SHAPES)) expect(derived.some((s) => s.name === note), note).toBe(true)
    for (const s of derived) expect(r.sources).toContainEqual(SHAPES[s.name] ? { name: SHAPES[s.name], url: null, date: s.date, note: s.name } : s)
    for (const note of Object.keys(SHAPES)) expect(r.sources.some((s) => s.name === note), note).toBe(false)
    expect(r.sources).toContainEqual({ name: 'Analyst estimate (Malt seasonality (beer index led by one month))', url: null, date: null })
    const stored = /^(USD\/PHP spot: |proc_marks_group: |proc_forecast_scores: backtest #|proc_strategy_runs #|USDA WASDE-)/
    for (const s of r.sources)
      expect(derived.some((x) => x.name === s.name && x.date === s.date) || stored.test(s.name) || (s.note != null && SHAPES[s.note] === s.name && derived.some((x) => x.name === s.note)), s.name).toBe(true)
    expect(r.sources.filter((s) => s.name.startsWith('proc_forecast_scores'))).toEqual([
      { name: `proc_forecast_scores: backtest #${ids.cornBt} of Yellow corn (expanding window)`, url: null, date: '2026-10-30' },
      { name: `proc_forecast_scores: backtest #${ids.wheatBt} of Milling wheat (expanding window)`, url: null, date: '2026-10-30' },
    ])
  })

  it('the methodology is seven sentences of rules with the stored parameters; the note opens with the Book’s demo sentence', () => {
    expect(r.methodology).toHaveLength(7)
    expect(r.methodology[0]).toBe(
      "Window: the 12 delivery months Nov-2026 – Oct-2027 from the as-of month; a month's price-protected tonnes are the stock on hand, fixed-price physical (a basis contract once its futures are fixed) and delta-adjusted derivatives, read against its P50 requirement on the coverage ladder of policy v1.",
    )
    expect(r.methodology.find((m) => m.startsWith('Governance:'))).toBe(
      `Governance: physical purchases route Head of Procurement (${lim('≤ ₱320 M')}) → CFO (${lim('≤ ₱1.6 B')}) → Risk Committee (unlimited), derivatives Treasury (${lim('≤ ₱320 M')}) → CFO (${lim('≤ ₱1.6 B')}) → Risk Committee (unlimited), and a policy breach goes to the Risk Committee whatever its size; the decisions shown are the cards that need the CFO or the Risk Committee, and the report is read-only (personas are asserted, never authenticated).`,
    )
    expect(notesOf(r)[0]).toBe(DEMO_BOOK_NOTE)
    expect(book.provenance.note!.startsWith(DEMO_BOOK_NOTE)).toBe(true)
    expect(r.provenance).toMatchObject({ asOf: AS_OF, modeled: true })
    expect(r.provenance.source).toMatch(/^proc_requirements · coverage ladder v1 · proc_budgets · landedCost@v1 · /)
  })

  it('fewer than three committee cards are filled from the Overview’s next actions by notional, never a card twice', () => {
    // Newer runs replace corn's and milling wheat's: only corn's January card still needs the CFO.
    const corn = storeRun('corn', [
      { input: recInput('corn', '2026-11', { tonnes: 1_485, requiredTier: 'head_procurement' }), notionalPhp: 33_400_000 },
      { input: recInput('corn', '2027-01', { tonnes: 36_745 }), notionalPhp: 812_700_000 },
    ])
    const wheat = storeRun('milling_wheat', [{ input: recInput('milling_wheat', '2026-12', { tonnes: 9_000, requiredTier: 'head_procurement' }), notionalPhp: 200_000_000 }])
    const soy = storeRun('soymeal', [{ input: recInput('soymeal', '2026-12', { tonnes: 9_500, requiredTier: 'head_procurement' }), notionalPhp: 300_000_000 }])
    const malt = storeRun('malt', [{ input: recInput('malt', '2027-02', { tonnes: 7_342, requiredTier: 'head_procurement' }), notionalPhp: null }])
    nextActions({ corn: corn[1], wheat: wheat[0], soymeal: soy[0], barley: malt[0] })
    const filled = reportView(desk())
    expect(filled.decisions.map((d) => d.id)).toEqual([corn[1].id, soy[0].id, wheat[0].id])
    for (const d of filled.decisions) expect(d).toMatchObject({ allowedActions: [], blockedReason: null })
    expect(notesOf(filled)).toContain("Decisions: 1 card needing the CFO or the Risk Committee (the earliest delivery month per line in the window, ranked by notional), plus 2 of the Overview's next actions")
    // The Governance sentence says what the block holds: one committee card, two next actions.
    expect(governanceOf(filled)).toContain("; 1 of the decisions shown needs the CFO or the Risk Committee, the other 2 are the Overview's next actions, and the report is read-only")
    // Only the next actions left: corn's January card now needs the Head, and only two assets name one.
    const corn2 = storeRun('corn', [{ input: recInput('corn', '2027-01', { tonnes: 9_000, requiredTier: 'head_procurement' }), notionalPhp: 250_000_000 }])
    nextActions({ corn: corn2[0], barley: malt[0] })
    const fewer = reportView(desk())
    expect(fewer.decisions.map((d) => d.id)).toEqual([corn2[0].id, malt[0].id])
    expect(fewer.decisions[1].notionalPhp).toBeNull()
    expect(notesOf(fewer)).toContain("Decisions: 0 cards needing the CFO or the Risk Committee (the earliest delivery month per line in the window, ranked by notional), plus 2 of the Overview's next actions; no other card qualifies")
    expect(notesOf(fewer)).toContain(`Decisions: card #${malt[0].id} (Barley malt Feb-2027) has no notional: its run could not price it`)
    expect(governanceOf(fewer)).toContain("; no strategy card in the window needs the CFO or the Risk Committee, so the 2 decisions shown are the Overview's next actions, and the report is read-only")
    expect(governanceOf(fewer)).not.toContain('the decisions shown are the cards that need')
  })
})

describe('the PPV bridge: the priced split summed over the lines, withheld while a delivered contract cannot be priced', () => {
  beforeAll(async () => {
    useTestDb()
    delete process.env.MODULES
    await seedDemo(OPTS)
    budgetsAsOf()
  })

  it('a priced delivery: the bridge legs are the exposure split keys, total pesos each, summing to the Overview’s PPV YTD', () => {
    const corn = getContract('DEMO-CT-0007')!
    upsertContract({ ...corn, id: 'PROBE-CT-CORN', status: 'delivered', deliveryMonth: '2026-11', shipmentStart: '2026-10-05', shipmentEnd: '2026-10-20', approvalId: null })
    const r = reportView(desk())
    const o = overviewView(desk())
    expect(o.totals.ppvYtdPhp).not.toBeNull()
    expect(r.sixNumbers.ppvYtdPhp).toBe(o.totals.ppvYtdPhp)
    expect(r.ppvBridge.totalPhp).toBe(o.totals.ppvYtdPhp)
    expect(r.ppvBridge.legs.map((l) => l.key)).toEqual(['price', 'basis', 'freight', 'fx', 'volume'])
    expect(r.ppvBridge.legs.reduce((s, l) => s + l.phpT, 0)).toBeCloseTo(r.ppvBridge.totalPhp, 3)
    for (const l of r.ppvBridge.legs) expect(l.modeled).toBe(true)
    expect(notesOf(r).some((n) => n.startsWith('PPV YTD:'))).toBe(false)
  })

  it('an unpriced delivery withholds it: null, the empty bridge and the line named with the exposure view’s reason', () => {
    const malt = getContract('DEMO-CT-0018')!
    upsertContract({ ...malt, id: 'PROBE-CT-MALT', status: 'delivered', deliveryMonth: '2026-11', shipmentStart: '2026-10-05', shipmentEnd: '2026-10-20', approvalId: null })
    const r = reportView(desk())
    expect(overviewView(desk()).totals.ppvYtdPhp).toBeNull()
    expect(r.sixNumbers.ppvYtdPhp).toBeNull()
    expect(r.ppvBridge).toEqual({ legs: [], totalPhp: 0 })
    expect(notesOf(r)).toContain('PPV YTD: withheld — Barley malt has delivered contracts this fiscal year that could not be priced')
    expect(notesOf(r).some((n) => n.startsWith('PPV YTD: malt: PROBE-CT-MALT: no budget row for malt 2026-11 set on or before 2026-11-08'))).toBe(true)
  })
})

describe('a short track record and a passing gate', () => {
  it('fewer than 24 scored origins: track record building, the gate untested; a plan-only requirement reads as the client figure', () => {
    useTestDb()
    upsertRequirements([...plan('corn', 50_000), ...plan('milling_wheat', 10_000)])
    const bt = storeBacktest('corn', scoresOf(() => ({ rrmse: 0.9, dmP: 0.05, n: 12 })))
    const r = reportView(desk())
    expect(r.sixNumbers.skillVsFutures).toEqual({ value: 0.9, scoredOrigins: 12, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: true })
    expect(notesOf(r)).toContain(`Skill vs futures: Yellow corn (the largest 12-month P50 among the lines with scored origins), the ensemble at h3 of backtest #${bt}: rRMSE 0.9 vs the futures strip over 12 origins — the promotion gate is untested at h3 (fewer than 24 scored origins or no evidence)`)
    expect(r.sixNumbers.requirement12mT).toEqual({ value: 12 * 60_000, state: 'client', derivationId: GROUP_ID })
    expect(r.ladders.map((l) => l.commodity)).toEqual(['corn', 'milling_wheat'])
    expect(r.scorecard.map((s) => s.line)).toEqual(['corn', 'milling_wheat'])
  })

  it('a model that passes is said with its horizons, only where the stored gate passed', () => {
    useTestDb()
    upsertRequirements(plan('corn', 50_000))
    const bt = storeBacktest('corn', scoresOf((h) => (h <= 3 ? { rrmse: 0.9, dmP: 0.05, n: 40 } : { rrmse: 1.1, dmP: 0.4, n: 40 })))
    const r = reportView(desk())
    expect(notesOf(r)).toContain(`Skill vs futures: Yellow corn (the largest 12-month P50 among the lines with scored origins), the ensemble at h3 of backtest #${bt}: rRMSE 0.9 vs the futures strip over 40 origins — ensemble passes the promotion gate at h3`)
    expect(r.methodology.find((m) => m.startsWith('Forecasts:'))).toContain('; a model passes for Yellow corn at h1–h3.')
  })
})

describe('the gate is worded by the method it promotes, never by the lowest-rRMSE method alone', () => {
  const WITH_THETA: ForecastParams = { ...PARAMS, methods: ['naive', 'futures', 'theta', 'ensemble'] }
  const PASSING_ENSEMBLE = { rrmse: 0.9, dmP: 0.05, n: 40 }

  it('the lowest-rRMSE method fails while a runner-up passes: the runner-up passes and is shown, never "futures wins"', () => {
    useTestDb()
    upsertRequirements(plan('corn', 50_000))
    const bt = storeBacktest('corn', thetaAndEnsemble({ rrmse: 0.85, dmP: 0.3, n: 40 }, PASSING_ENSEMBLE), WITH_THETA)
    // The stored gate: theta has the lowest rRMSE and fails the DM test; the ensemble passed and is promoted.
    expect(gateByHorizon(bt).find((g) => g.horizon === 3)).toMatchObject({ status: 'failed', promoted: 'ensemble', best: { method: 'theta', status: 'failed' } })
    const r = reportView(desk())
    expect(r.sixNumbers.skillVsFutures).toEqual({ value: 0.9, scoredOrigins: 40, requiredOrigins: MIN_SCORED_ORIGINS, trackRecordBuilding: false })
    expect(notesOf(r)).toContain(
      `Skill vs futures: Yellow corn (the largest 12-month P50 among the lines with scored origins), the ensemble at h3 of backtest #${bt}: rRMSE 0.9 vs the futures strip over 40 origins — ensemble passes the promotion gate at h3 (theta has the lowest rRMSE vs futures, 0.85, but fails the gate)`,
    )
    const forecasts = r.methodology.find((m) => m.startsWith('Forecasts:'))!
    expect(forecasts).toContain('; a model passes for Yellow corn at h1–h12.')
    expect(r.methodology.join(' ')).not.toMatch(/futures wins|no model passes/)
    expect(notesOf(r).join(' ')).not.toContain('futures wins')
  })

  it('the lowest-rRMSE method is untested (12 origins) while a runner-up passes: the runner-up passes, the untested one named', () => {
    useTestDb()
    upsertRequirements(plan('corn', 50_000))
    const bt = storeBacktest('corn', thetaAndEnsemble({ rrmse: 0.85, dmP: 0.02, n: 12 }, PASSING_ENSEMBLE), WITH_THETA)
    expect(gateByHorizon(bt).find((g) => g.horizon === 3)).toMatchObject({ status: 'untested', promoted: 'ensemble', best: { method: 'theta', status: 'untested' } })
    const r = reportView(desk())
    expect(notesOf(r)).toContain(
      `Skill vs futures: Yellow corn (the largest 12-month P50 among the lines with scored origins), the ensemble at h3 of backtest #${bt}: rRMSE 0.9 vs the futures strip over 40 origins — ensemble passes the promotion gate at h3 (theta has the lowest rRMSE vs futures, 0.85, but is untested at the gate)`,
    )
    expect(notesOf(r).join(' ')).not.toContain('the promotion gate is untested at h3')
    expect(r.methodology.find((m) => m.startsWith('Forecasts:'))).toContain('; a model passes for Yellow corn at h1–h12.')
  })
})

describe('the governance sentence reads the policy and the decisions shown', () => {
  it('a breach routed to the CFO is said so; one committee card alone is "the decision shown"', () => {
    useTestDb()
    const p = currentPolicy().policy
    appendPolicy({ ...p, doa: { ...p.doa, breachRoutesTo: 'cfo' } }, 'system', 'test: breaches to the CFO')
    expect(currentPolicy().policy.doa.breachRoutesTo).toBe('cfo')
    const corn = storeRun('corn', [{ input: recInput('corn', '2027-01', { tonnes: 36_745 }), notionalPhp: 812_700_000 }])
    const r = reportView(desk())
    expect(r.decisions.map((d) => d.id)).toEqual([corn[0].id])
    const g = governanceOf(r)
    expect(g).toContain('and a policy breach goes to the CFO whatever its size; the decision shown is the card that needs the CFO or the Risk Committee, and the report is read-only')
    expect(g).not.toContain('goes to the Risk Committee')
  })
})

describe('one window: a card for a delivery month outside it is named, never a committee decision', () => {
  it('a stale run: its past month and its month beyond the window are left out; the in-window card is the decision', () => {
    useTestDb()
    ensureProcurement() // policy v1, which the run reads
    const RUN = '2026-10-05'
    const corn = storeRun(
      'corn',
      [
        { input: recInput('corn', '2026-10', { tonnes: 20_000 }, RUN), notionalPhp: 900_000_000 },
        { input: recInput('corn', '2026-12', { tonnes: 10_000 }, RUN), notionalPhp: 300_000_000 },
        { input: recInput('corn', '2027-11', { tonnes: 5_000 }, RUN), notionalPhp: 2_000_000_000 },
      ],
      RUN,
    )
    // The Overview's next action is the stale October card: outside the window, so no fill either.
    nextActions({ corn: corn[0] })
    const r = reportView(desk())
    expect(r.decisions.map((d) => d.deliveryMonth)).toEqual(['2026-12'])
    expect(r.decisions[0]).toMatchObject({ id: corn[1].id, allowedActions: [], blockedReason: null })
    const notes = notesOf(r)
    expect(notes).toContain('Decisions: 1 card needing the CFO or the Risk Committee (the earliest delivery month per line in the window, ranked by notional); no other card qualifies')
    expect(notes).toContain(`Decisions: outside the window Nov-2026 – Oct-2027, not shown: #${corn[0].id} Yellow corn Oct-2026, #${corn[2].id} Yellow corn Nov-2027`)
    expect(notes).toContain('Decisions: the latest strategy run of each line (as of 2026-10-05), not pinned to the as-of 2026-11-08')
    expect(governanceOf(r)).toContain('; the decision shown is the card that needs the CFO or the Risk Committee, and the report is read-only')
  })
})

describe('the open peso exposure without a USD reference: null beside the null USD figure, never 0', () => {
  it('a BSP rate and only a peso-priced line: open tonnes, no USD exposure, no peso value', () => {
    useTestDb()
    upsertRequirements(plan('sugar', 5_000))
    upsertMacro([{ seriesId: 'USDPHP_BSP', date: '2026-11-06', value: 58.5, source: 'bsp' }])
    const r = reportView(desk())
    expect(r.fx.bspRate).toBe(58.5)
    expect(r.exposure).toMatchObject({ openPhp: null, fxOpenUsd: null })
    expect(r.exposure.openT).toBeGreaterThan(0)
    expect(r.ladders.map((l) => l.commodity)).toEqual(['sugar'])
    expect(notesOf(r)).toContain('Exposure: open USD exposure and its peso value not computed — no month of the window carries a USD reference')
    expect(notesOf(r).some((n) => n.startsWith('Exposure: open exposure in pesos not computed — the FX tile names no BSP rate'))).toBe(false)
  })
})

describe('requirement rows only outside the window: the empty window is said, never an empty store', () => {
  it('plan rows for 2026-11…2027-10 read as of 2030-01-15: no month in the window, no seed advice', () => {
    useTestDb()
    upsertRequirements(plan('corn', 50_000))
    const r = reportView(desk('2030-01-15'))
    expect(r.sixNumbers.requirement12mT).toEqual({ value: 0, state: 'modeled', derivationId: null })
    expect(notesOf(r)).toContain('Requirement: no line has a requirement month in the window Jan-2030 – Dec-2030')
    expect(notesOf(r)).not.toContain(`Requirement: ${EMPTY_REQUIREMENTS_NOTE}`)
  })
})

describe('the Timing sentence words each saving as the saving it is, its sign kept', () => {
  it('a positive saving reads without a gloss; once a negative one is shown, the sentence says once, as a rule, what a negative saving means (the list may mix signs)', () => {
    useTestDb()
    upsertRequirements([...plan('corn', 50_000), ...plan('milling_wheat', 40_000)])
    const timing = (): string => reportView(desk()).methodology.find((m) => m.startsWith('Timing:'))!
    decisionBacktest('corn', { mean: 48.2, ciLo: -153.1, ciHi: 229.4 })
    expect(timing()).toBe(
      `Timing: the decision backtest of the policy ladder with the signal tilt against buying ratably (Jun-2015 – Nov-2026) puts the ladder's saving at 48${NB}PHP/t for Yellow corn (95 % CI −153 to 229, permutation p 0.91); no line's saving clears zero with a permutation p below 0.1.`,
    )
    decisionBacktest('milling_wheat')
    expect(timing()).toBe(
      `Timing: the decision backtest of the policy ladder with the signal tilt against buying ratably (Jun-2015 – Nov-2026) puts the ladder's saving (a negative saving means the ladder cost more than buying ratably) at 48${NB}PHP/t for Yellow corn (95 % CI −153 to 229, permutation p 0.91) and −82${NB}PHP/t for Milling wheat (95 % CI −225 to 17, permutation p 0.91); no line's saving clears zero with a permutation p below 0.1.`,
    )
    expect(timing()).not.toMatch(/\bsaves\b/)
    // the rule is said once, never a claim that every listed saving is negative
    expect(timing().match(/negative/g)).toHaveLength(1)
    expect(timing()).not.toContain('(negative:')
  })
})
