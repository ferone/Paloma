// @vitest-environment jsdom
// The Strategy page against the demo fixture (the reference shape: a run whose forecast passes the gate at
// h1–h4, a layer card and a wait card clipped by the release blackout) and against views shaped as the
// strategy engine answers them on the demo database at 2026-11-12 (data/scratch/stage9/facts.md §5a: value +1
// at the 27th percentile, carry 'buy deferred paper', COT neutral, every seasonal walk-forward failed and every
// forecast horizon gated — 'futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins'), their cards built in
// recommend.ts's literal shape: the evidence in its order (five signal chips, coverage, decision 20's awaiting
// chip, substitution, the validation chip last — kind 'forecast', label 'Strategy backtest (ladder_model vs
// ratable)'), and the policy rows as policy.ts writes them (authority, liquidity, margin and a release blackout
// before = after, on a card with tonnes). The states: populated, no run (decision 16), the gated forecast kept
// apart from the validation the run read (decision 2), no decision backtest (per line, facts §5a), no budget
// (decision 14), the substitution monitor not judged (§5a), a submitted card and the governance actions, the
// next run's month netted by the tonnes awaiting approval (decision 20), the fold of decision 9 with the
// Overview's #rec link, a multi-line asset whose lines carry their own runs, the landed cost at each FX mode
// with the 'FX vs budget' leg (decision 13), long unbroken server strings that must never widen a phone
// screen, the assistant summary and the refusals.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { reachableCoverage, type EvidenceChip, type StrategyBacktestResult } from '@shared/procurement/strategy'
import type { BacktestView, CfarView, FxMode, LandedCostView, RecommendationView, SeasonalBlock, StrategyView } from '@shared/procurement-views'
import { setPersona } from '../../../api/persona'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { DerivationProvider, useDerivation } from '../components/derivation-context'
import type { StrategyTab } from '../tabs'
import StrategyPage from './StrategyPage'
import * as h from './strategy-helpers'
import * as ph from './plan-helpers'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(), delete: vi.fn() } }))

const corn = fixture['/views/strategy?asset=corn'] as unknown as StrategyView
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i
/** A long unbroken server token (Stage 8: a long version string pushed a populated page to 809 px on a phone). */
const LONG = `proc_strategy_runs_7_${'ZCH27ZCK27ZCN27'.repeat(14)}_end`

// ── Server-shaped views (the demo database at 2026-11-12) ───────────────────
const AS_OF = '2026-11-12'
const MONTHS = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']
const SRV = {
  forecast: 'futures wins at h1–h12 (h5: theta rRMSE 1.14, DM p 0.016, 97 origins)',
  seasonal: 'ZC instrument walk-forward (seasonal-window strategy) failed: winRate 64 %, avg $27.95, t = 0.13 — no window counts',
  noBudget: 'no budget for corn 2026-11, 2026-12 (FY2027 budgets start 2027-01)',
} as const
const chip = (c: Partial<EvidenceChip> & Pick<EvidenceChip, 'kind' | 'label' | 'value'>): EvidenceChip => ({ asOf: '2026-11-11', stance: 'neutral', modeled: false, source: 'strategy engine', ...c })
const VALUE = chip({ kind: 'value', label: 'ZC value percentile (48 months, CPI-deflated)', value: '27th at 176.47 USD/t (ZCZ26, 2026-11-11): buy below the 30th', stance: 'supports', source: 'contract_bars ZCZ26 · CPIAUCSL' })
const SEASONAL_GATED = chip({ kind: 'seasonal', label: 'Seasonal windows (ZC continuous front)', value: 'Not counted: the ZC instrument walk-forward failed', stance: 'absent', source: 'quant engine seasonality ZC.out' })
const CARRY = chip({ kind: 'carry', label: 'ZCH27 − ZCZ26 carry', value: '+5.12 USD/t vs physical carry 12.43 USD/t: buy deferred paper', stance: 'contradicts', modeled: true })
const COT = chip({ kind: 'cot', label: 'Managed-money net % OI (3-year percentile)', value: '62nd: neither crowded long nor short', source: 'CFTC COT disaggregated, published by 2026-11-06' })
const SUBSTITUTION = chip({ kind: 'substitution', label: 'Feed wheat ÷ corn landed', value: '0.824: feed wheat cheaper per unit of energy', stance: 'contradicts', modeled: true })
const noTilt = (hh: number): EvidenceChip => chip({ kind: 'forecast', label: `No forecast tilt: futures wins at h${hh}`, value: 'Futures-implied (model not promoted)', asOf: '2026-10-31', stance: 'absent', source: 'proc_forecast_scores backtest #3 (expanding) · proc_forecast_live origin 2026-10-31' })
/** recommend.ts validationChip: kind 'forecast' (EvidenceKind has no validation kind), its value the read's text. */
const validationChip = (value: string, stance: EvidenceChip['stance'] = 'neutral'): EvidenceChip => chip({ kind: 'forecast', label: 'Strategy backtest (ladder_model vs ratable)', value, stance, modeled: true, source: 'proc_strategy_backtests run #5 (2014-06 → 2026-10)' })
const VALIDATION_FAILED = validationChip('Strategy backtest: no significant saving vs ratable (p 0.31)')
/** coverage.ts coverageChip: kind 'coverage' too; with tonnes netted its value counts them ('… awaiting approval counted'). */
const coverageChipOf = (month: string, value: string, stance: EvidenceChip['stance'] = 'supports'): EvidenceChip => chip({ kind: 'coverage', label: `${month} price-protected`, value, stance, source: 'coverage ladder v1' })
/** recommend.ts awaitingChip (decision 20). */
const AWAITING = chip({ kind: 'coverage', label: 'Awaiting approval', value: '60,000 t (approval #12)', source: 'proc_contracts and proc_hedges in state submitted: counted as covered for this month (decision 20)' })
/** recommend.ts unfixedBasisChip: counted basis contracts whose futures are not fixed yet. */
const UNFIXED = chip({ kind: 'coverage', label: 'On basis, futures not fixed', value: '7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again', source: 'proc_contracts priced on basis or to be fixed, counted by the ladder, less their proc_fixations' })
/** A card's evidence in recommend.ts's order: value, seasonal, forecast, carry, cot, coverage, awaiting, unfixed basis, substitution, validation. */
function u4Evidence(o: { h: number; coverage: EvidenceChip; awaiting?: EvidenceChip; unfixed?: EvidenceChip; validation?: EvidenceChip }): EvidenceChip[] {
  return [VALUE, SEASONAL_GATED, noTilt(o.h), CARRY, COT, o.coverage, ...(o.awaiting ? [o.awaiting] : []), ...(o.unfixed ? [o.unfixed] : []), SUBSTITUTION, o.validation ?? VALIDATION_FAILED]
}
const NOT_JUDGED = 'not judged: no margin facility recorded'

function card(over: Partial<RecommendationView> & Pick<RecommendationView, 'id' | 'deliveryMonth'>): RecommendationView {
  return {
    hedge: null,
    runId: 7,
    asset: 'corn',
    line: 'corn',
    action: 'wait',
    sizeT: 0,
    sizeRangeT: [0, 0],
    instrument: 'none',
    window: { from: AS_OF, to: '2026-11-30' },
    tranches: { count: 0, cadenceDays: 7, completeBy: AS_OF },
    confidence: 'low',
    validation: 'failed',
    evidence: u4Evidence({ h: 1, coverage: coverageChipOf('Nov ’26', '93.5 % of P50 98,400 t (target 95 %, min 90 %, max 95 %)', 'neutral') }),
    counterArgument: 'ZCH27 − ZCZ26 carry — +5.12 USD/t vs physical carry 12.43 USD/t: buy deferred paper',
    agreementScore: 0.5,
    // a 0 t month routes nothing: policy.ts writes no authority, liquidity, margin or blackout row for it
    clips: [],
    coverage: { current: 93.5, target: 95, min: 90, max: 95, p10Cap: 95 },
    expectedSavingVsRatablePhp: { value: null, ciLow: null, ciHigh: null },
    worstCasePhp: null,
    notionalUsd: 0,
    notionalPhp: 0,
    fxRate: 63.65,
    ladder: 'physical',
    requiredTier: 'desk',
    approvalId: null,
    state: null,
    allowedActions: [],
    blockedReason: 'No tonnes to submit: the recommendation is to wait',
    policyVersion: 1,
    text: 'Wait on Nov ’26 corn (M+0): covered to target (93.5 % of P50, target 95 %); confidence low; no expected saving vs ratable (strategy backtest: no significant saving vs ratable (p 0.31)).',
    modeled: true,
    ...over,
  }
}
/** policy.ts's rows for a CFR basis card (an exchange leg) the CFO must approve: authority, liquidity and margin route or are not judged — before = after. */
const routed = (t: number, tier = 'CFO'): RecommendationView['clips'] => [
  { rule: 'authority', before: t, after: t, reason: `₱407.4 M notional (${t.toLocaleString('en-US')} t × 271.19 USD/t, the coverage reference, × 63.65 PHP/USD) needs the ${tier}: above the Head of Procurement's ₱250.0 M limit; the Q1 band names the Head of Procurement — authority routes the approval, it never shrinks the size` },
  { rule: 'liquidity', before: t, after: t, reason: `${NOT_JUDGED} (the liquidity rule stresses the exchange lots against that facility; CFR basis contract, fix futures carries an exchange leg)` },
  { rule: 'margin', before: t, after: t, reason: `${NOT_JUDGED} (CFR basis contract, fix futures carries an exchange leg)` },
]
const BLACKOUT_REASON = 'WASDE-678 is due 2026-11-13T17:00:00Z (verified, during or within 24 h of the as-of day): tranches start from 2026-11-14, after the release'
const LAYER_JAN = card({ id: 301, deliveryMonth: '2027-01', action: 'layer', sizeT: 23_600, sizeRangeT: [20_000, 27_000], instrument: 'cfr_basis_fix_futures', tranches: { count: 1, cadenceDays: 7, completeBy: '2026-11-19' }, confidence: 'low', validation: 'failed', evidence: u4Evidence({ h: 3, coverage: coverageChipOf('Jan ’27', '51.5 % of P50 55,500 t (target 94 %, min 90 %, max 94 %)') }), clips: routed(23_600), coverage: { current: 51.5, target: 94, min: 90, max: 94, p10Cap: 93.6 }, expectedSavingVsRatablePhp: { value: 2_832_000, ciLow: -2_596_000, ciHigh: 22_420_000 }, notionalUsd: 6_400_000, notionalPhp: 407_360_000, requiredTier: 'cfo', allowedActions: ['submit'], blockedReason: null, text: 'Layer in 23,600 t of Jan ’27 corn (M+2) via CFR basis and fix futures in 1 tranche over 7 days; confidence low; expected saving vs ratable PHP 120/t (CI −110…+950, n=149); worst case −PHP 1,310/t.' })
// the submitted card of the SAME run: linked to approval #12 by the seam; no awaiting chip (the run read the gap before the submit)
const LAYER_MAR = card({ id: 302, deliveryMonth: '2027-03', action: 'layer', sizeT: 60_000, sizeRangeT: [60_000, 60_000], instrument: 'cfr_basis_fix_futures', confidence: 'low', validation: 'failed', evidence: u4Evidence({ h: 5, coverage: coverageChipOf('Mar ’27', '13.4 % of P50 83,600 t (target 85 %, min 70 %, max 90.9 %)') }), clips: routed(60_000), coverage: { current: 13.4, target: 85, min: 70, max: 90.9, p10Cap: 90.9 }, notionalUsd: 14_200_000, notionalPhp: 903_830_000, requiredTier: 'cfo', approvalId: 12, state: 'submitted', allowedActions: [], blockedReason: 'Awaiting CFO', text: 'Layer in 60,000 t of Mar ’27 corn (M+4) via CFR basis and fix futures in 2 tranches over 14 days; confidence low.' })
const WAIT_NOV = card({ id: 303, deliveryMonth: '2026-11' })
const WAIT_DEC = card({ id: 304, deliveryMonth: '2026-12', evidence: u4Evidence({ h: 2, coverage: coverageChipOf('Dec ’26', '92.1 % of P50 101,200 t (target 95 %, min 90 %, max 95 %)') }), coverage: { current: 92.1, target: 95, min: 90, max: 95, p10Cap: 95 } })
// a verified WASDE within 24 h holds the tranches (policy.ts: before = after on a card with tonnes), beside the exchange-leg rows
const LAYER_APR = card({ id: 305, deliveryMonth: '2027-04', action: 'layer', sizeT: 9_000, sizeRangeT: [4_500, 9_000], instrument: 'cfr_basis_fix_futures', tranches: { count: 1, cadenceDays: 7, completeBy: '2026-11-21' }, evidence: u4Evidence({ h: 6, coverage: coverageChipOf('Apr ’27', '14 % of P50 64,300 t (target 65 %, min 50 %, max 85 %)') }), clips: [...routed(9_000).slice(1), { rule: 'release_blackout', before: 9_000, after: 9_000, reason: BLACKOUT_REASON }], coverage: { current: 14, target: 65, min: 50, max: 85, p10Cap: 89.5 }, notionalUsd: 2_440_000, notionalPhp: 155_310_000, requiredTier: 'head_procurement', allowedActions: ['submit'], blockedReason: null, text: 'Layer in 9,000 t of Apr ’27 corn (M+5) via CFR basis and fix futures in 1 tranche over 7 days starting after WASDE-678 (2026-11-14); confidence low.' })

const ladderModel = (over: Partial<StrategyBacktestResult> = {}): StrategyBacktestResult => ({
  commodity: 'corn',
  strategy: 'ladder_model',
  periodFrom: '2014-06',
  periodTo: '2026-10',
  achievedPhpPerT: 19_520,
  ratablePhpPerT: 19_640,
  savingPhpPerT: { mean: 120, ciLo: -110, ciHi: 950 },
  pBeatRatable: 0.56,
  worst12m: -1_310,
  cfar95: 2_200,
  turnover: 1.6,
  permutation: { pValue: 40 / 128, nullMean: 30, null95: 610, nShifts: 127 },
  regimes: [{ name: 'Black-Sea-2022', months: 12, savingExRegime: 60 }],
  modeledComponents: ['basis (policy default before 2000-07)', 'freight proxy', 'FX spot for the forward'],
  path: [],
  ...over,
})
const BACKTEST_FAILED: BacktestView = { line: 'corn', period: { from: '2014-06', to: '2026-10' }, nYears: 12.4, results: [ladderModel({ strategy: 'ratable', savingPhpPerT: { mean: 0, ciLo: 0, ciHi: 0 }, permutation: null }), ladderModel()], permutationP: 40 / 128, regimeRobust: false, options: null }
const SEASONAL: SeasonalBlock = {
  // daily, as the quant engine serves it (SeasonalityDetail rows)
  envelope: Array.from({ length: 365 }, (_, i) => ({ doy: i + 1, p10: -6 + i / 60, p25: -3 + i / 60, p50: i / 60, p75: 3 + i / 60, p90: 6 + i / 60, mean: 0.2 + i / 60 })),
  current: { year: 2026, points: Array.from({ length: 315 }, (_, i) => ({ doy: i + 1, value: 1 - i / 80 })) },
  monthTicks: [1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335].map((doy, i) => ({ doy, label: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i] })),
  // the quant engine's top windows: three near-duplicates of 22 Nov → 7 Dec, and a window whose mean move runs against its side
  windows: [
    { entryMonth: '2026-11', exitMonth: '2026-12', meanPct: 3.1, winRate: 0.81, years: 16, oos: 'failed' },
    { entryMonth: '2026-11', exitMonth: '2026-12', meanPct: 2.8, winRate: 0.75, years: 16, oos: 'failed' },
    { entryMonth: '2026-11', exitMonth: '2026-12', meanPct: 2.9, winRate: 0.75, years: 16, oos: 'failed' },
    { entryMonth: '2027-01', exitMonth: '2027-03', meanPct: -1.46, winRate: 0.44, years: 16, oos: 'failed' },
    { entryMonth: '2027-07', exitMonth: '2027-09', meanPct: 0.5, winRate: 0.56, years: 16, oos: 'failed' },
    { entryMonth: '2027-02', exitMonth: '2027-04', meanPct: 1.2, winRate: 0.63, years: 16, oos: 'failed' },
    { entryMonth: '2027-10', exitMonth: '2027-11', meanPct: -0.8, winRate: 0.5, years: 16, oos: 'failed' },
    { entryMonth: '2027-05', exitMonth: '2027-06', meanPct: 0.3, winRate: 0.5, years: 16, oos: 'failed' },
  ],
  unit: '% from the first session of each year (ZC.out)',
  provenance: { source: 'quant engine seasonality ZC.out · contract_bars ZC continuous', asOf: '2026-11-11' },
}
/** The landed view at an FX mode (decision 13: the `fx` leg is the total at that FX less the total at the budget FX); `locked` comes back forward (no locked FX on the line's contracts). */
function landedAt(fx: FxMode, origin: string | null = null): LandedCostView {
  const served: FxMode = fx === 'locked' ? 'forward' : fx
  const rate = { spot: 63.143, forward: 63.171, budget: 63.65, locked: 63.4 }[served]
  const delta = served === 'budget' ? 0 : Math.round((rate - 63.65) * 236.7)
  const base = corn.landed!
  const legs = base.legs.map((l) => (l.key === 'fx' ? { ...l, label: 'FX vs budget', phpT: delta, usdT: null, note: `total at ${served} ${rate} − total at the budget rate 63.65` } : l))
  return {
    ...base,
    origin: (origin ?? 'US') as LandedCostView['origin'],
    fxMode: served,
    fx: { ...base.fx, kind: served, usdPhp: rate, toPhp: rate, source: served === 'forward' && fx === 'locked' ? 'forward rate: no locked FX on the line’s counted contracts in the month' : `${served} USD/PHP` },
    legs,
    totalPhpT: base.totalPhpT + delta,
  }
}
const CFAR: CfarView = corn.cfar!

function demoView(over: Partial<StrategyView> = {}): StrategyView {
  const weights = { value: 1, seasonal: 1, forecast: 1, carry: 0.5, cot: 0.5 } as const
  return {
    persona: 'desk',
    authenticated: false,
    asset: 'corn',
    line: 'corn',
    lines: ['corn'],
    asOf: AS_OF,
    runId: 7,
    policyVersion: 1,
    calendar: {
      months: MONTHS,
      components: [
        { key: 'value', label: 'Value (inflation-adjusted percentile)', weight: weights.value, scores: MONTHS.map(() => 1), gated: false, gateReason: null },
        { key: 'seasonal', label: 'Seasonal window', weight: weights.seasonal, scores: MONTHS.map(() => null), gated: true, gateReason: SRV.seasonal },
        { key: 'forecast', label: 'Validated model tilt', weight: weights.forecast, scores: MONTHS.map(() => null), gated: true, gateReason: SRV.forecast },
        { key: 'carry', label: 'Carry (curve vs physical carry)', weight: weights.carry, scores: MONTHS.map(() => -1), gated: false, gateReason: null },
        { key: 'cot', label: 'Positioning (COT)', weight: weights.cot, scores: MONTHS.map(() => 0), gated: false, gateReason: null },
      ],
      total: MONTHS.map(() => 0.25),
    },
    seasonal: SEASONAL,
    carry: { spreadUsdT: 5.12, physicalCarryUsdT: 12.43, verdict: 'buy_deferred_paper', trending: false, asOf: '2026-11-11', modeled: true },
    recommendations: [WAIT_NOV, WAIT_DEC, LAYER_JAN, LAYER_MAR, LAYER_APR],
    coverageGap: corn.coverageGap,
    substitution: corn.substitution,
    landed: landedAt('spot'),
    backtest: BACKTEST_FAILED,
    cfar: CFAR,
    plan: corn.plan,
    provenance: { source: 'proc_strategy_runs #7 (recommend, 2026-11-12) · coverage ladder v1 · forecast backtest #3', asOf: AS_OF, modeled: true, note: 'every seasonal walk-forward failed: the engine runs on value, carry, COT and the coverage gap' },
    ...over,
  }
}

/** The strategy view served per asset; a function receives the request params (fx, origin). */
let served: Record<string, unknown>
let failure: unknown = null

function serve() {
  get.mockImplementation(async (path: string, config?: { params?: { asset?: string; origin?: string; fx?: FxMode } }) => {
    if (failure) throw failure
    if (path === '/procurement/views/strategy') {
      const asset = config?.params?.asset ?? ''
      if (!(asset in served)) throw new Error(`No strategy view for ${asset}`)
      const v = served[asset]
      return { data: typeof v === 'function' ? (v as (p: unknown) => unknown)(config?.params) : v }
    }
    throw new Error(`No fixture for ${path}`)
  })
}

/** What the layout's one derivation drawer would open (the layout mounts the drawer; the page only calls open). */
function DrawerProbe() {
  const d = useDerivation()
  return <span data-testid="drawer-probe">{d.current ?? ''}</span>
}

function renderPage(tab: StrategyTab, { asset = 'corn', hash = '' } = {}) {
  localStorage.setItem('gid.asset', asset)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const registry = createRegistry()
  render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantCtx.Provider value={{ isOpen: false, open() {}, close() {}, toggle() {}, registry }}>
          <MemoryRouter initialEntries={[`/procurement/strategy${hash}`]}>
            <DerivationProvider>
              <StrategyPage tab={tab} />
              <DrawerProbe />
            </DerivationProvider>
          </MemoryRouter>
        </AssistantCtx.Provider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return registry
}

const panel = async (heading: string) => (await screen.findByRole('heading', { name: heading })).closest('section') as HTMLElement
const cardOf = (id: number) => document.getElementById(`rec-${id}`) as HTMLElement
/** A definition list under a card, by term. */
function termsOf(dl: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dt of dl.querySelectorAll('dt')) out[dt.textContent ?? ''] = dt.nextElementSibling?.textContent ?? ''
  return out
}
/** The validation and forecast lines under a card, by term. */
const gateLines = (id: number): Record<string, string> => termsOf(within(cardOf(id)).getByLabelText(`Validation of recommendation ${id}`))
/** The tonnes counted as cover while they await approval or their futures fixing, and the policy rows that change nothing, under a card, by term; {} when the card has none. */
function policyLines(id: number): Record<string, string> {
  const dl = within(cardOf(id)).queryByLabelText(`Cover and policy of recommendation ${id}`)
  return dl ? termsOf(dl) : {}
}
/** A long unbroken server string can wrap: an ancestor breaks words anywhere and none forbids wrapping — or it sits in a table that scrolls in its own box. */
function canWrap(el: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    if (n.classList.contains('whitespace-nowrap')) return false
    if (n.tagName === 'TABLE') return n.closest('.overflow-x-auto') != null
    if (n.classList.contains('wrap-anywhere')) return true
  }
  return false
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setPersona('desk')
  served = { corn }
  failure = null
  get.mockReset()
  post.mockReset()
  serve()
})
afterEach(cleanup)

// ── PURE helpers ────────────────────────────────────────────────────────────

describe('strategy helpers (PURE)', () => {
  it('accepts a strategy view by its structure and refuses a body without a key the page reads unguarded', () => {
    expect(h.isStrategyView(corn)).toBe(true)
    expect(h.isStrategyView(demoView())).toBe(true)
    expect(h.isStrategyView(demoView({ runId: null, recommendations: [], seasonal: null, substitution: null, landed: null, backtest: null, cfar: null, carry: null }))).toBe(true)
    expect(h.isStrategyView({ status: 'module_disabled' })).toBe(false)
    expect(h.isStrategyView(null)).toBe(false)
    const v = demoView()
    const without = (key: string) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== key))
    for (const key of ['provenance', 'calendar', 'recommendations', 'coverageGap', 'lines', 'policyVersion']) expect(h.isStrategyView(without(key)), key).toBe(false)
    expect(h.isStrategyView({ ...v, calendar: { ...v.calendar, total: undefined } })).toBe(false)
    expect(h.isStrategyView({ ...v, recommendations: [{ ...LAYER_JAN, evidence: undefined }] })).toBe(false)
    expect(h.isStrategyView({ ...v, landed: { ...v.landed, legs: null } })).toBe(false)
    expect(h.isStrategyView({ ...v, substitution: { ...v.substitution, current: null } })).toBe(false)
    expect(h.isStrategyView({ ...v, backtest: { line: 'corn' } })).toBe(false)
    expect(h.isStrategyView({ ...v, runId: 'seven' })).toBe(false)
  })

  it('keeps on screen a card with tonnes, a binding clip, an approval or an action, and folds the rest per line (decisions 9 and 10)', () => {
    const [g] = h.cardGroups(demoView())
    expect(g.line).toBe('corn')
    expect(g.runId).toBe(7)
    expect(g.shown.map((r) => r.id)).toEqual([301, 302, 305])
    expect(g.folded.map((r) => r.id)).toEqual([303, 304])
    // the engine's tolerance (policy.ts isBinding: 1e-6 t): authority, liquidity, margin and blackout rows are before = after
    expect(h.bindingClip({ before: 0, after: 0 })).toBe(false)
    expect(h.bindingClip({ before: 9_000, after: 9_000 + 5e-7 })).toBe(false)
    expect(h.bindingClip({ before: 9_000, after: 9_000 + 2e-6 })).toBe(true)
    expect(h.bindingClip({ before: 9_000, after: 0 })).toBe(true)
    // rows that change nothing never unfold a month; a binding one keeps even a 0 t month on screen
    expect(h.isActionCard({ ...WAIT_DEC, clips: routed(0) })).toBe(false)
    expect(h.isActionCard({ ...WAIT_DEC, clips: [{ rule: 'p10cap', before: 9_000, after: 0, reason: 'hard rule: price-protected cover never exceeds the P10 low case' }] })).toBe(true)
    expect(h.isActionCard({ ...WAIT_DEC, allowedActions: ['withdraw'] })).toBe(true)
    expect(h.isActionCard({ ...WAIT_DEC, approvalId: 9 })).toBe(true)
    expect(h.foldTitle(2)).toBe('2 months inside policy')
    expect(h.foldTitle(1)).toBe('1 month inside policy')
    // a multi-line asset lists per line, in the served order, a line no card names left empty and naming no run
    const wheat = h.cardGroups({ line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [{ ...LAYER_JAN, line: 'feed_wheat', runId: 8 }] })
    expect(wheat.map((x) => [x.line, x.runId, x.shown.length, x.folded.length])).toEqual([
      ['milling_wheat', null, 0, 0],
      ['feed_wheat', 8, 1, 0],
    ])
    expect(h.recIdFromHash('#rec-303')).toBe(303)
    expect(h.recIdFromHash('#rec-x')).toBeNull()
    expect(h.recIdFromHash('')).toBeNull()
  })

  it('names each line’s own recommend run: one run when the lines share it, each line’s when they differ (facts §5a)', () => {
    expect(h.runsText(demoView())).toBe('run #7')
    expect(h.runsText(corn)).toBe('run #14')
    expect(h.runsText({ ...demoView(), runId: null })).toBe('No strategy run yet')
    const wheat = { line: 'milling_wheat' as const, lines: ['milling_wheat' as const, 'feed_wheat' as const], runId: 7 }
    expect(h.runsText({ ...wheat, recommendations: [{ ...LAYER_JAN, line: 'milling_wheat' }, { ...LAYER_JAN, id: 402, line: 'feed_wheat', runId: 8 }] })).toBe('Milling wheat run #7 · Feed wheat run #8')
    expect(h.runsText({ ...wheat, recommendations: [{ ...LAYER_JAN, line: 'milling_wheat' }, { ...LAYER_JAN, id: 402, line: 'feed_wheat' }] })).toBe('run #7')
    // a line without a card names no run
    expect(h.runsText({ ...wheat, recommendations: [{ ...LAYER_JAN, line: 'feed_wheat', runId: 8 }] })).toBe('Feed wheat run #8')
  })

  it('words the policy rows that change nothing as "<Rule>: <reason>", the tranches as the card does, and finds decision 20’s chip — never the coverage chip that counts the same tonnes', () => {
    expect(h.policyNotes(LAYER_APR).map((p) => [p.label, p.reason])).toEqual([
      ['Liquidity', `${NOT_JUDGED} (the liquidity rule stresses the exchange lots against that facility; CFR basis contract, fix futures carries an exchange leg)`],
      ['Margin', `${NOT_JUDGED} (CFR basis contract, fix futures carries an exchange leg)`],
      ['Release blackout', BLACKOUT_REASON],
    ])
    expect(h.policyNotes(LAYER_JAN).map((p) => p.label)).toEqual(['Authority', 'Liquidity', 'Margin'])
    // the fixture's wait card: its blackout binds (15 kt → 0), so only the not-judged rows are notes
    expect(h.policyNotes(corn.recommendations[1]).map((p) => p.rule)).toEqual(['liquidity', 'margin'])
    expect(h.tranchesText(LAYER_JAN)).toBe('1 tranche, complete by 19 Nov 2026')
    expect(h.tranchesText(corn.recommendations[0])).toBe('3 tranches every 10 d, complete by 15 Dec 2026')
    expect(h.tranchesText(WAIT_NOV)).toBeNull()
    // recommend.ts's order: the coverage chip ('… 60,000 t awaiting approval counted') comes BEFORE decision 20's chip
    const netted = coverageChipOf('Mar ’27', '93.6 % of P50 83,600 t (target 85 %, min 70 %, max 90.9 %, 60,000 t awaiting approval counted)', 'neutral')
    const mar = { evidence: u4Evidence({ h: 5, coverage: netted, awaiting: AWAITING }) }
    expect(mar.evidence.indexOf(AWAITING)).toBe(6)
    expect(h.awaitingChipOf(mar)).toBe(AWAITING)
    expect(h.awaitingText(mar)).toBe('Awaiting approval: 60,000 t (approval #12)')
    expect(h.awaitingText({ evidence: u4Evidence({ h: 5, coverage: netted }) })).toBeNull()
    // an older shape whose value carries the words is printed as it is
    expect(h.awaitingText({ evidence: [chip({ kind: 'coverage', label: 'Mar ’27 cover', value: 'Awaiting approval: 60,000 t (approval #12)' })] })).toBe('Awaiting approval: 60,000 t (approval #12)')
    expect(h.foldAwaitingText([WAIT_NOV, { ...WAIT_DEC, deliveryMonth: '2027-03', evidence: mar.evidence }])).toBe('tonnes awaiting approval counted as cover in Mar ’27')
    expect(h.foldAwaitingText([{ ...WAIT_NOV, evidence: mar.evidence }, { ...WAIT_DEC, deliveryMonth: '2027-03', evidence: mar.evidence }])).toBe('tonnes awaiting approval counted as cover in Nov ’26 and Mar ’27')
    expect(h.foldAwaitingText([WAIT_NOV, WAIT_DEC])).toBeNull()
    // the unfixed-basis chip (also kind 'coverage', after the awaiting one): its own line, never mistaken for either other coverage chip
    const both = { evidence: u4Evidence({ h: 6, coverage: netted, awaiting: AWAITING, unfixed: UNFIXED }) }
    expect(h.unfixedChipOf(both)).toBe(UNFIXED)
    expect(h.awaitingChipOf(both)).toBe(AWAITING)
    expect(h.unfixedText(both)).toBe('On basis, futures not fixed: 7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again')
    expect(h.unfixedText(mar)).toBeNull()
    expect(h.foldUnfixedText([WAIT_NOV, { ...WAIT_DEC, deliveryMonth: '2027-04', evidence: both.evidence }])).toBe('basis futures to fix in Apr ’27')
    expect(h.foldUnfixedText([WAIT_NOV, { ...WAIT_DEC, deliveryMonth: '2027-03', evidence: mar.evidence }])).toBeNull()
  })

  it('words a card’s validation by decision 2 — the run’s own read, verbatim — and keeps the server’s forecast line apart from it', () => {
    const [layer, wait] = corn.recommendations
    // the fixture's layer month passes the gate at h4: the tilt is applied and the gate validates
    expect(h.tiltApplied(layer)).toBe(true)
    expect(h.validationNote(layer, corn.backtest)).toBe('Forecast gate passed at h4: the model tilt is applied')
    expect(h.forecastNote(layer)).toMatch(/^Ensemble h4 vs futures: P50 \$[\d.]+\/t vs strip \$[\d.]+\/t \(rRMSE 0\.94, DM p 0\.08\)$/)
    // the wait month has no tilt (h10 fails) and no validation chip (the fixture predates it): worded from its own line's backtest
    expect(h.tiltApplied(wait)).toBe(false)
    expect(h.validationNote(wait, corn.backtest)).toBe('Strategy backtest: saving vs ratable ₱460 /t, CI ₱110 … ₱810, p 0.08')
    expect(h.forecastNote(wait)).toBe('No forecast tilt: futures wins at h10')
    // a card in recommend.ts's shape: the validation chip (kind 'forecast') sits LAST, after the gated forecast chip
    expect(h.validationChipOf(LAYER_JAN)).toBe(VALIDATION_FAILED)
    expect(h.forecastChipOf(LAYER_JAN)?.label).toBe('No forecast tilt: futures wins at h3')
    expect(h.tiltApplied(LAYER_JAN)).toBe(false)
    expect(h.validationNote(LAYER_JAN, BACKTEST_FAILED)).toBe('Strategy backtest: no significant saving vs ratable (p 0.31)')
    expect(h.forecastNote(LAYER_JAN)).toBe('No forecast tilt: futures wins at h3')
    // …and in the other order the gated forecast chip is still the forecast line: never read as an applied tilt
    const first = { ...LAYER_JAN, evidence: [VALIDATION_FAILED, noTilt(3)] }
    expect(h.forecastChipOf(first)?.label).toBe('No forecast tilt: futures wins at h3')
    expect(h.tiltApplied(first)).toBe(false)
    expect(h.validationNote(first, BACKTEST_FAILED)).toBe('Strategy backtest: no significant saving vs ratable (p 0.31)')
    expect(h.forecastNote({ evidence: [VALIDATION_FAILED] })).toBeNull()
    // a tilted month keeps the gate's wording whatever the validation chip says; its forecast line is the tilt chip
    const tilted = { ...LAYER_JAN, validation: 'passed' as const, evidence: [VALIDATION_FAILED, layer.evidence.find((e) => e.kind === 'forecast')!] }
    expect(h.tiltApplied(tilted)).toBe(true)
    expect(h.validationNote(tilted, BACKTEST_FAILED)).toBe('Forecast gate passed at h4: the model tilt is applied')
    expect(h.forecastNote(tilted)).toMatch(/^Ensemble h4 vs futures: /)
    // the chip is the run's read: a backtest re-run since never rewords it (a passed card against a later failing backtest)
    const passedChip = validationChip('Strategy backtest: saving vs ratable PHP 460/t, CI 110…810, p 0.08', 'supports')
    expect(h.validationNote({ ...LAYER_JAN, validation: 'passed', evidence: [noTilt(3), passedChip] }, BACKTEST_FAILED)).toBe('Strategy backtest: saving vs ratable PHP 460/t, CI 110…810, p 0.08')
    expect(h.validationNote({ ...LAYER_JAN, validation: 'untested', evidence: [noTilt(3), validationChip('No strategy backtest yet', 'absent')] }, null)).toBe('No strategy backtest yet')
    // without the chip (a view that predates it): recommend.ts's three failed branches, from the card's own line only
    const bare = { ...LAYER_JAN, evidence: [noTilt(3)] }
    expect(h.validationNote(bare, BACKTEST_FAILED)).toBe('Strategy backtest: no significant saving vs ratable (p 0.31)')
    const ciFailed: BacktestView = { ...BACKTEST_FAILED, results: [ladderModel({ savingPhpPerT: { mean: 420, ciLo: -50, ciHi: 900 }, permutation: { pValue: 0.06, nullMean: 30, null95: 610, nShifts: 127 } })], permutationP: 0.06 }
    expect(h.validationNote(bare, ciFailed)).toBe('Strategy backtest: no significant saving vs ratable (CI −₱50 … ₱900, p 0.06)')
    expect(h.validationNote(bare, { ...BACKTEST_FAILED, results: [ladderModel({ permutation: null })], permutationP: null })).toBe('Strategy backtest: no significant saving vs ratable (CI −₱110 … ₱950, permutation not run)')
    expect(h.backtestStatusOf(ciFailed)).toBe('failed')
    expect(h.backtestStatusOf(corn.backtest)).toBe('passed')
    expect(h.backtestStatusOf(null)).toBeNull()
    // a backtest that no longer reads as the card's status is never quoted against it: the status alone
    expect(h.validationNote({ ...bare, validation: 'passed' }, BACKTEST_FAILED)).toBe('Strategy backtest of Yellow corn: significant saving vs ratable')
    expect(h.validationNote(bare, corn.backtest)).toBe('Strategy backtest of Yellow corn: no significant saving vs ratable')
    expect(h.validationNote({ ...bare, validation: 'untested' }, null)).toBe('No strategy backtest yet')
    // another line's backtest is never read for a card: feed wheat in the wheat view is worded by its status alone
    expect(h.validationNote({ ...bare, line: 'feed_wheat', validation: 'passed' }, { ...BACKTEST_FAILED, line: 'milling_wheat' })).toBe('Strategy backtest of Feed wheat: significant saving vs ratable')
    expect(h.validationNote({ ...bare, line: 'feed_wheat', validation: 'failed' }, { ...BACKTEST_FAILED, line: 'milling_wheat' })).toBe('Strategy backtest of Feed wheat: no significant saving vs ratable')
    // a line without a decision backtest by design says why, in the engine's words (service.ts SUGAR_NO_BACKTEST)
    expect(h.validationNote({ ...bare, line: 'sugar', validation: 'untested' }, null)).toBe('No decision backtest: sugar is an SRA-regulated domestic line with no FOB basis (the ICE No. 11 contract is a world reference only)')
    expect(h.forecastNote({ evidence: [VALUE] })).toBeNull()
    expect(h.pText(0.0079)).toBe('< 0.01')
    expect(h.pText(null)).toBe('—')
  })

  it('maps the seasonal block for the chart and its table without ever reading a side off the sign (decision 5a)', () => {
    const { rows, hidden } = h.seasonalWindows(SEASONAL)
    // the near-duplicate spans collapse to the first (the quant engine's rank), then at most five rows
    expect(rows.map((r) => r.span)).toEqual(['Nov ’26 → Dec ’26', 'Jan ’27 → Mar ’27', 'Jul ’27 → Sep ’27', 'Feb ’27 → Apr ’27', 'Oct ’27 → Nov ’27'])
    expect(hidden).toBe(1)
    expect(rows[0]).toMatchObject({ move: '+3.1 %', won: '81%', years: '16', oos: 'failed' })
    expect(rows[1].move).toBe('−1.5 %')
    expect(JSON.stringify(rows)).not.toMatch(/buy|defer|long|short/i)
    expect(h.seasonalStatus(SEASONAL)).toBe('failed')
    expect(h.seasonalStatus({ windows: [SEASONAL.windows[0], { ...SEASONAL.windows[1], oos: 'passed' }] })).toBeNull()
    expect(h.seasonalStatus({ windows: [] })).toBeNull()
    // the chart draws a daily envelope only: a sparse one is said, never interpolated
    expect(h.seasonalDrawable(SEASONAL)).toBe(true)
    expect(h.seasonalDrawable(corn.seasonal!)).toBe(false)
    expect(h.seasonalDrawable({ envelope: [{ doy: 1, p10: null, p25: null, p50: null, p75: null, p90: null, mean: null }, { doy: 2, p10: null, p25: null, p50: null, p75: null, p90: null, mean: null }] })).toBe(false)
    expect(h.sparseSeasonalText(corn.seasonal!)).toMatch(/^The seasonal envelope is served at 13 points, not day by day/)
    expect(h.noSeasonalText(demoView())).toBe(`No seasonal envelope for Yellow corn: ${SRV.seasonal}`)
    expect(h.noSeasonalText({ line: 'malt', calendar: { months: [], components: [], total: [] } })).toMatch(/^No seasonal envelope for Barley malt: the quant engine stores no seasonality/)
    expect(h.carryText(demoView().carry)).toBe("Curve carry +$5.1 /t vs physical carry $12.4 /t over the spread's months → Buy deferred paper")
    expect(h.carryText({ ...demoView().carry!, trending: true, verdict: 'neutral' })).toMatch(/→ Neutral \(the curve is trending: carry gives no signal\)$/)
    expect(h.carryText(null)).toBeNull()
  })

  it('reads the landed view by what it serves: the FX quote, the FX-vs-budget leg, the duty basis and the fallback of a locked request', () => {
    const l = landedAt('spot')
    expect(h.fxLegOf(l)).toMatchObject({ key: 'fx', label: 'FX vs budget', phpT: -120 })
    expect(h.fxRateText(l)).toBe('Priced at Spot USD/PHP 63.143 (spot USD/PHP, 06 Nov 2026) · budget rate 63.650')
    expect(h.fxRateText(landedAt('budget'))).toBe('Priced at Budget USD/PHP 63.650 (budget USD/PHP, 06 Nov 2026)')
    const locked = landedAt('locked')
    expect(locked.fxMode).toBe('forward')
    expect(h.fxFellBack('locked', locked)).toBe(true)
    expect(h.fxFellBack('spot', l)).toBe(false)
    const us = l.byOrigin.find((o) => o.origin === 'US')!
    const br = l.byOrigin.find((o) => o.origin === 'BR')!
    const mm = l.byOrigin.find((o) => o.origin === 'MM')!
    const ph = l.byOrigin.find((o) => o.origin === 'PH')!
    expect(h.dutyText(us, l)).toBe('MFN 5% · in-quota')
    expect(h.dutyText(br, l)).toBe('MFN 5%')
    expect(h.dutyText(mm, l)).toBe('ATIGA 5%')
    expect(h.dutyText(ph, l)).toBe('Domestic: no duty')
    expect(h.dutyText({ ...us, dutyPct: 7.5, dutyRegime: 'AANZFTA' })).toBe('AANZFTA 7.5%')
    expect(h.noBudgetText('corn')).toBe('No budget for Yellow corn')
    expect(h.budgetNotes([SRV.noBudget, 'every seasonal walk-forward failed'])).toEqual([SRV.noBudget])
  })

  it('judges the substitution only with a current ratio — never the frozen "indifferent" — and states the LP descope (decision 5)', () => {
    const judged = h.substitutionRead(corn.substitution!)
    expect(judged).toMatchObject({ judged: true, verdict: 'Feed wheat cheaper per unit of energy' })
    expect(judged.switches.poultry).toBeCloseTo(0.948 - 0.015, 9)
    expect(judged.switches.swine).toBeCloseTo(0.974 - 0.015, 9)
    // break-even = corn landed at the current point × (ME ratio − hurdle); the fixture's series is monthly, so the current
    // point is the last date of the as-of's month (the server's history ends on the as-of itself)
    const s = corn.substitution!
    expect(s.dates[s.dates.length - 1]).toBe(s.current.asOf!.slice(0, 7))
    expect(judged.breakEven).toMatchObject({ cornPhpT: s.cornLandedPhpT[s.dates.length - 1] })
    expect(judged.breakEven!.poultry).toBeCloseTo(s.cornLandedPhpT[s.dates.length - 1]! * (0.948 - 0.015), 6)
    const exact = h.substitutionRead({ ...s, dates: ['2026-10-31', '2026-11-12'], cornLandedPhpT: [20_000, 21_000], current: { ...s.current, asOf: '2026-11-12' } })
    expect(exact.breakEven!.cornPhpT).toBe(21_000)
    expect(h.substitutionRead({ ...s, current: { ...s.current, asOf: '2030-01-31' } }).breakEven).toBeNull()
    const none = h.substitutionRead({ ...corn.substitution!, current: { ratio: null, verdict: 'indifferent', asOf: null } })
    expect(none).toMatchObject({ judged: false, ratio: null, verdict: 'Not judged', breakEven: null })
    expect(h.lpState({ lpStatus: 'not_run', shadowPrices: null })).toMatchObject({ title: 'Least-cost ration LP not run' })
    expect(h.lpState({ lpStatus: 'unavailable', shadowPrices: null })?.title).toBe('Least-cost ration LP unavailable')
    expect(h.lpState({ lpStatus: 'ok', shadowPrices: [{ ingredient: 'corn', shadowPhpT: 10, breakEvenPhpT: 20, binding: true }] })).toBeNull()
    expect(h.substitutionApplies('corn')).toBe(true)
    expect(h.substitutionApplies('wheat')).toBe(true)
    expect(h.substitutionApplies('soymeal')).toBe(false)
  })

  it('states a line’s decision backtest per line: served, none yet (with the command), none by design (facts §5a), or another line’s', () => {
    const v = demoView()
    expect(h.backtestState(v, 'corn')).toEqual({ kind: 'served', backtest: BACKTEST_FAILED })
    const yet = h.backtestState({ ...v, backtest: null }, 'corn')
    expect(yet).toMatchObject({ kind: 'none', title: 'No decision backtest of Yellow corn yet' })
    // the engine's words (service.ts STRATEGY_BACKTEST_FIX), the command as code
    expect(yet.kind === 'none' && yet.text).toBe('No strategy backtest is stored for Yellow corn: run `npm run proc:backtest -- kind=strategy` or `npm run proc:strategy -- backtest=yes` (the Data Center’s Run now starts the price-forecast backtest, procurement.backtest’s default kind).')
    expect(h.backtestState({ line: 'sugar', backtest: null }, 'molasses')).toEqual({ kind: 'none', title: 'Molasses (Ginebra): no decision backtest', text: 'No decision backtest: cash-only / regulated line (molasses: SRA-regulated, no free price series)' })
    expect(h.backtestState({ line: 'milling_wheat', backtest: { ...BACKTEST_FAILED, line: 'milling_wheat' } }, 'feed_wheat')).toMatchObject({ kind: 'none', title: 'Feed wheat: not in this view' })
    expect(h.permutationText(corn.backtest)).toBe('p 0.08 over 78 circular shifts')
    expect(h.permutationText({ results: [], permutationP: 0.2 })).toBe('p 0.20')
    expect(h.permutationText(null)).toBe('permutation test not run')
    expect(h.regimeChip(true)).toEqual({ label: 'Survives regimes', tone: 'strong' })
    expect(h.regimeChip(false).label).toBe('Not regime-robust')
    expect(h.regimeChip(null).label).toBe('Regimes not tested')
    expect(h.savingText(ladderModel())).toBe('₱120 /t [−₱110, ₱950]')
    expect(h.cfarRows(CFAR).map((r) => r.label)).toEqual(['Before', 'After'])
    expect(h.cfarRows({ ...CFAR, after: null })).toHaveLength(1)
  })

  it('marks the P10 cap that binds below the band maximum and the gap it trims', () => {
    const jul = corn.coverageGap.find((g) => g.month === '2027-07')!
    expect(h.gapCapped(jul)).toBe(true)
    expect(h.capTrimsGap(jul)).toBe(true)
    expect(h.gapCapped({ p10CapPct: 95, maxPct: 95 })).toBe(false)
    expect(h.gapCapped({ p10CapPct: null, maxPct: 95 })).toBe(false)
    expect(h.corridorText(jul)).toBe('25–25%')
    expect(h.corridorText({ effectiveMinPct: null, effectiveMaxPct: 90 })).toBe('—')
  })

  it('reads a gap row’s target as the reachable one — the cards’ rule — and the served gap is measured to it', () => {
    for (const g of corn.coverageGap) {
      const t = h.gapTargetPct(g)!
      // the same target as reachableCoverage gives a card on the same band and cap
      expect(t).toBe(reachableCoverage({ current: g.priceProtectedPct!, target: g.targetPct!, min: g.minPct!, max: g.effectiveMaxPct!, p10Cap: g.p10CapPct! }).target)
      // the server's gap to target is (reachable target − cover) of the P50, to the tonne
      expect(((t - g.priceProtectedPct!) / 100) * g.r50).toBeCloseTo(g.gapToTargetT!, 0)
      expect(h.capHoldsTarget(g)).toBe(t < g.targetPct!)
    }
    const nov = corn.coverageGap.find((g) => g.month === '2026-11')!
    expect(h.gapTargetPct(nov)).toBe(95) // band 100 %, corridor 90–95 %: the P10 cap holds it
    expect(h.capHoldsTarget(nov)).toBe(true)
    expect(h.gapTargetPct(corn.coverageGap.find((g) => g.month === '2027-02')!)).toBe(85) // the cap (92 %) sits above the band target
    expect(h.gapTargetPct({ targetPct: 65, effectiveMaxPct: null })).toBe(65)
    expect(h.gapTargetPct({ targetPct: null, effectiveMaxPct: 90 })).toBeNull()
    expect(h.capHoldsTarget({ targetPct: null, effectiveMaxPct: 90 })).toBe(false)
  })
})

// ── The page ────────────────────────────────────────────────────────────────

describe('StrategyPage · Windows & actions', () => {
  it('renders the populated fixture: the tabs, the strip, the calendar with its gated chip, the cards with their validation and forecast lines, the gap with its capped chip and the seasonal windows', async () => {
    const registry = renderPage('windows')
    const actions = await panel('Recommended actions')
    expect(get).toHaveBeenCalledWith('/procurement/views/strategy', { params: { asset: 'corn', origin: undefined, fx: 'spot' } })
    const tabs = screen.getByRole('navigation', { name: 'Section' })
    expect(within(tabs).getAllByRole('link').map((a) => a.textContent)).toEqual(['Windows & actions', 'Monthly plan', 'Landed cost', 'Evidence'])
    expect(screen.getByText('Yellow corn', { selector: '.label' })).toBeInTheDocument()
    expect(screen.getByText('run #14')).toBeInTheDocument()
    expect(screen.getByText('policy v1')).toBeInTheDocument()
    // the calendar: the gated COT row says why
    const cot = screen.getByRole('row', { name: /Positioning \(COT\)/ })
    expect(within(cot).getByText('gated')).toBeInTheDocument()
    expect(within(cot).getByText('COT delayed to Mon 16-Nov (CFTC backlog)')).toBeInTheDocument()
    expect(screen.getByText(/Curve carry \+\$3\.4 \/t vs physical carry \$4\.9 \/t/)).toBeInTheDocument()
    // both cards on screen: the layer (tonnes) and the wait (the release blackout binds); nothing folds
    expect(within(actions).getAllByRole('article')).toHaveLength(2)
    expect(within(actions).queryByText(/inside policy/)).toBeNull()
    expect(cardOf(101)).toContainElement(screen.getByRole('article', { name: /^Layer in 12\.0 kt Corn Mar ’27$/ }))
    expect(within(cardOf(101)).getByRole('list', { name: 'Evidence' }).querySelectorAll('li')).toHaveLength(4)
    expect(within(cardOf(101)).getByText('Against')).toBeInTheDocument()
    expect(gateLines(101)).toEqual({ Validation: 'Forecast gate passed at h4: the model tilt is applied', Forecast: expect.stringMatching(/^Ensemble h4 vs futures: P50 /) })
    expect(gateLines(102)).toEqual({ Validation: 'Strategy backtest: saving vs ratable ₱460 /t, CI ₱110 … ₱810, p 0.08', Forecast: 'No forecast tilt: futures wins at h10' })
    // the clip that changed the tonnes stays on the card; the not-judged rows (before = after) are said under it, never as 'Clipped by'
    expect(within(cardOf(102)).getByText(/Clipped by release blackout/)).toBeInTheDocument()
    expect(within(cardOf(102)).queryByText(/Clipped by (liquidity|margin)/)).toBeNull()
    expect(policyLines(102)).toEqual({ Liquidity: 'not judged: no margin facility recorded', Margin: 'not judged: no margin facility recorded' })
    expect(policyLines(101)).toEqual({})
    // the gap: the July cap binds below the band maximum; the status chip says so too
    const gap = screen.getByRole('table', { name: 'Coverage gap per month, Yellow corn' })
    const jul = within(gap).getByText('Jul ’27').closest('tr')!
    expect(within(jul).getByText('capped')).toBeInTheDocument()
    expect(within(jul).getByText('Capped at P10')).toBeInTheDocument()
    // the target column reads the reachable target, the band's own beneath where the cap holds it: never 'target 100%' beside 'corridor 90–95%'
    const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent)
    const nov = within(gap).getByText('Nov ’26').closest('tr')!
    expect(cells(nov).slice(3, 6)).toEqual(['95%band 100%', '90–95%', '95%capped'])
    expect(cells(jul).slice(3, 5)).toEqual(['25%band 45%', '25–25%'])
    expect(cells(within(gap).getByText('Feb ’27').closest('tr')!)[3]).toBe('85%')
    // the note says what the target is and what the gap is measured to (a gap is not a target)
    expect(screen.getByText(/^The target is the reachable one, the band target clipped by the P10 cap \(the band’s own beneath, where the cap holds it\), and the gap is measured to it, on the ladder as booked/)).toBeInTheDocument()
    expect(screen.getByText(/Tonnes awaiting approval are netted on the recommendations, never twice/)).toBeInTheDocument()
    // the fixture's envelope is served at 13 points: said, never drawn as an empty axis; the windows are a table with the price move's own sign
    expect(screen.getByText(/^The seasonal envelope is served at 13 points, not day by day/)).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Seasonal envelope with the current season overlaid' })).toBeNull()
    const windows = screen.getByRole('table', { name: 'Seasonal windows of the series' })
    expect(within(windows).getByText('Jul ’27 → Oct ’27')).toBeInTheDocument()
    expect(within(windows).getByText('−6.2 %')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/green = long|red = short/)
    // the assistant reads the page's own summary
    expect(registry.getSnapshot().find((e) => e.layer === 'page')).toMatchObject({ label: 'Strategy — Corn · Windows & actions' })
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('sends a recommendation to the committee: the form, the post of the frozen body and the server’s answer', async () => {
    post.mockResolvedValueOnce({ data: { id: 12, title: 'Corn 12,000 t US Gulf CFR basis, ZCH27, Mar-2027', state: 'submitted', requiredTier: 'cfo' } })
    renderPage('windows')
    await panel('Recommended actions')
    fireEvent.click(within(cardOf(101)).getByRole('button', { name: 'Send to committee' }))
    const form = screen.getByRole('form', { name: 'Send to committee: recommendation 101' })
    expect(within(form).getByText(/Layer in 12\.0 kt Yellow corn Mar ’27 · as Desk \(buyer\)/)).toBeInTheDocument()
    // the card's own buttons wait while the form is open
    expect(within(cardOf(101)).getByRole('button', { name: 'Send to committee' })).toBeDisabled()
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/from-recommendation', { recommendationId: 101, note: null }))
    expect(await screen.findByRole('status')).toHaveTextContent('Send to committee: approval #12 (Corn 12,000 t US Gulf CFR basis, ZCH27, Mar-2027) — submitted, requires CFO.')
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('keeps the form open with the server’s refusal (a stale recommendation)', async () => {
    post.mockRejectedValueOnce({ response: { status: 409, data: { error: 'stale_recommendation', message: 'Recommendation #101 belongs to run #14; the latest recommend run of corn is #15' } } })
    renderPage('windows')
    await panel('Recommended actions')
    fireEvent.click(within(cardOf(101)).getByRole('button', { name: 'Send to committee' }))
    const form = screen.getByRole('form', { name: 'Send to committee: recommendation 101' })
    fireEvent.change(within(form).getByLabelText('Note'), { target: { value: 'March cargo, per the committee' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/from-recommendation', { recommendationId: 101, note: 'March cargo, per the committee' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent('Recommendation #101 belongs to run #14; the latest recommend run of corn is #15')
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('a submitted card of the run: the desk reads the server’s reason; the CFO approves its approval with a reason', async () => {
    served.corn = demoView()
    renderPage('windows')
    await panel('Recommended actions')
    const mar = cardOf(302)
    expect(within(mar).getByText('submitted')).toBeInTheDocument()
    expect(within(mar).getByText('Awaiting CFO')).toBeInTheDocument()
    // the run read the gap before the submit: its own card carries no awaiting chip, so no 'In approval' line
    expect(policyLines(302)['In approval']).toBeUndefined()
    expect(within(mar).queryByRole('button', { name: 'Approve' })).toBeNull()
    cleanup()
    setPersona('cfo')
    served.corn = demoView({ persona: 'cfo', recommendations: [WAIT_NOV, WAIT_DEC, LAYER_JAN, { ...LAYER_MAR, allowedActions: ['approve', 'reject', 'escalate'], blockedReason: null }, LAYER_APR] })
    post.mockResolvedValueOnce({ data: { id: 12, title: 'Corn 60,000 t US Gulf CFR basis, ZCH27, Mar-2027', state: 'approved', requiredTier: 'cfo' } })
    renderPage('windows')
    await panel('Recommended actions')
    fireEvent.click(within(cardOf(302)).getByRole('button', { name: 'Approve' }))
    const form = screen.getByRole('form', { name: 'Approve: recommendation 302' })
    const confirm = within(form).getByRole('button', { name: 'Confirm' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Within the FY2027 plan' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/approvals/12/approve', { reason: 'Within the FY2027 plan' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Approve: approval #12 (Corn 60,000 t US Gulf CFR basis, ZCH27, Mar-2027) — approved, requires CFO.')
  })

  it('the next run nets the submitted tonnes (decision 20): its 0 t March folds, and "Awaiting approval: 60,000 t (approval #12)" is named on the closed fold, on its row once open and in the summary', async () => {
    // recommend.ts's order: the coverage chip counts the netted tonnes ('… awaiting approval counted') BEFORE decision 20's own chip
    const netted = coverageChipOf('Mar ’27', '85.2 % of P50 83,600 t (target 85 %, min 70 %, max 90.9 %, 60,000 t awaiting approval counted)', 'neutral')
    const mar = card({ id: 412, runId: 8, deliveryMonth: '2027-03', evidence: u4Evidence({ h: 5, coverage: netted, awaiting: AWAITING }), coverage: { current: 85.2, target: 85, min: 70, max: 90.9, p10Cap: 90.9 }, text: 'Wait on Mar ’27 corn (M+4): covered to target (85.2 % of P50, target 85 %); confidence low; no expected saving vs ratable (strategy backtest: no significant saving vs ratable (p 0.31)).' })
    expect(mar.evidence.indexOf(AWAITING)).toBe(6)
    // April counts a basis contract whose futures are not fixed (recommend.ts unfixedBasisChip): to fix, never to buy again
    const apr = card({ id: 414, runId: 8, deliveryMonth: '2027-04', evidence: u4Evidence({ h: 6, coverage: coverageChipOf('Apr ’27', '65.1 % of P50 64,300 t (target 65 %, min 50 %, max 85 %)', 'neutral'), unfixed: UNFIXED }), coverage: { current: 65.1, target: 65, min: 50, max: 85, p10Cap: 89.5 } })
    // January is on screen (tonnes) and counts unfixed basis tonnes too: said under its card
    const jan = { ...LAYER_JAN, id: 411, runId: 8, evidence: u4Evidence({ h: 3, coverage: coverageChipOf('Jan ’27', '58.2 % of P50 55,500 t (target 94 %, min 90 %, max 94 %)'), unfixed: UNFIXED }) }
    const nextRun = () => demoView({ runId: 8, recommendations: [{ ...WAIT_NOV, id: 413, runId: 8 }, jan, mar, apr] })
    served.corn = nextRun()
    const registry = renderPage('windows')
    const actions = await panel('Recommended actions')
    expect(screen.getByText('run #8')).toBeInTheDocument()
    expect(policyLines(411)['On basis']).toBe('On basis, futures not fixed: 7,500 t (DEMO-CT-0003): counted as covered — fix their futures, do not buy the volume again')
    const fold = within(actions).getByText('3 months inside policy').closest('details')!
    expect(fold).not.toHaveAttribute('open')
    // closed, the fold already names the months whose cover counts tonnes not booked yet — the gap table, as booked, still shows them open
    const summary = within(fold.querySelector('summary')!)
    expect(summary.getByText(/· tonnes awaiting approval counted as cover in Mar ’27$/)).toBeVisible()
    expect(summary.getByText(/· basis futures to fix in Apr ’27$/)).toBeVisible()
    expect(within(fold).getByText(/^On basis, futures not fixed: 7,500 t \(DEMO-CT-0003\): counted as covered — fix their futures/).closest('li')).toHaveAttribute('id', 'rec-414')
    expect(screen.getByText(/Tonnes awaiting approval are netted on the recommendations, never twice/)).toBeInTheDocument()
    // the row names decision 20's chip — the approval, never the coverage chip's count — hidden until the fold opens
    const row = within(fold).getByText('Awaiting approval: 60,000 t (approval #12)')
    expect(row).not.toBeVisible()
    expect(row.closest('li')).toHaveAttribute('id', 'rec-412')
    expect(row.parentElement).toHaveTextContent(/— counted as cover for this month, so the run never proposes them twice; the coverage gap table shows the ladder as booked/)
    // the assistant reads it among the months inside policy
    expect(registry.getSnapshot().find((e) => e.layer === 'page')?.summary).toContain('Inside policy: Nov ’26 Wait; Mar ’27 Wait, awaiting approval: 60,000 t (approval #12); Apr ’27 Wait, basis futures to fix.')
    cleanup()
    // the Overview's #rec link to the month opens its fold: the line is on screen
    served.corn = nextRun()
    renderPage('windows', { hash: '#rec-412' })
    await panel('Recommended actions')
    expect(screen.getByText('Awaiting approval: 60,000 t (approval #12)')).toBeVisible()
  })

  it('the demo database’s run: gated forecast and seasonal rows with their reasons, a validation line apart from the forecast line, and the months inside policy folded', async () => {
    served.corn = demoView()
    renderPage('windows')
    const actions = await panel('Recommended actions')
    const forecast = screen.getByRole('row', { name: /Validated model tilt/ })
    expect(within(forecast).getByText('gated')).toBeInTheDocument()
    expect(within(forecast).getByText(SRV.forecast)).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Seasonal window/ })).getByText(SRV.seasonal)).toBeInTheDocument()
    // decision 2: no tilt is never a failed recommendation — the forecast line and the strategy-backtest line are two lines
    expect(gateLines(301)).toEqual({ Validation: 'Strategy backtest: no significant saving vs ratable (p 0.31)', Forecast: 'No forecast tilt: futures wins at h3' })
    expect(gateLines(302)).toEqual({ Validation: 'Strategy backtest: no significant saving vs ratable (p 0.31)', Forecast: 'No forecast tilt: futures wins at h5' })
    expect(within(cardOf(301)).getByText('Not validated')).toBeInTheDocument()
    // policy.ts's rows that change nothing are said under the card in their own words, never as 'Clipped by …: X → X'
    expect(Object.keys(policyLines(301))).toEqual(['Authority', 'Liquidity', 'Margin'])
    expect(policyLines(301).Authority).toMatch(/needs the CFO: .* — authority routes the approval, it never shrinks the size$/)
    expect(policyLines(305)).toEqual({ Liquidity: expect.stringMatching(/^not judged: no margin facility recorded/), Margin: expect.stringMatching(/^not judged/), 'Release blackout': BLACKOUT_REASON })
    for (const id of [301, 302, 305]) expect(within(cardOf(id)).queryByText(/Clipped by/)).toBeNull()
    // shown: the three layers (tonnes; March submitted); folded: November and December
    expect(within(actions).getAllByRole('article')).toHaveLength(3)
    const fold = within(actions).getByText('2 months inside policy').closest('details')!
    expect(fold).not.toHaveAttribute('open')
    expect(within(fold).getByText('Nov ’26')).toBeInTheDocument()
    expect(fold.querySelector('#rec-303')).not.toBeNull()
    // the daily envelope is drawn; the seasonal table lists five distinct windows of eight, every one failed, and the note says what feeds the signal
    expect(screen.getByRole('img', { name: 'Seasonal envelope with the current season overlaid' })).toBeInTheDocument()
    // the envelope is drawn as centred 7-day averages (each calendar day pools a different set of seasons) and the panel says so
    expect(screen.getByText('mean (7-day)')).toBeInTheDocument()
    expect(screen.getByText(/^Bands, mean and median are centred 7-day averages of the daily envelope: each calendar day pools only the seasons that traded that day/)).toBeInTheDocument()
    const windows = screen.getByRole('table', { name: 'Seasonal windows of the series' })
    expect(within(windows).getAllByRole('row')).toHaveLength(6)
    expect(screen.getByText(/1 more window not listed\. .*Instrument walk-forward \(seasonal-window strategy\): failed — a window feeds the seasonal signal only when it passed\./)).toBeInTheDocument()
  })

  it('the Overview’s #rec link opens the fold its card sits in; a month picked in the calendar does the same', async () => {
    served.corn = demoView()
    renderPage('windows', { hash: '#rec-303' })
    const actions = await panel('Recommended actions')
    expect(within(actions).getByText('2 months inside policy').closest('details')).toHaveAttribute('open')
    cleanup()
    renderPage('windows')
    const again = await panel('Recommended actions')
    const fold = within(again).getByText('2 months inside policy').closest('details')!
    expect(fold).not.toHaveAttribute('open')
    fireEvent.click(screen.getByRole('button', { name: 'Dec ’26' }))
    await waitFor(() => expect(fold).toHaveAttribute('open'))
  })

  it('the nearest action month is a full card; later ones are one-line rows that open into their card by a click, a calendar month or the #rec link', async () => {
    served.corn = demoView()
    renderPage('windows')
    const actions = await panel('Recommended actions')
    // January (the nearest action month, the Overview's next action) in full; March and April as closed rows
    expect(cardOf(301).tagName).toBe('DIV')
    expect(cardOf(301).closest('details')).toBeNull()
    const later = within(actions).getByRole('list', { name: 'Later months, Yellow corn' })
    for (const id of [302, 305]) {
      expect(cardOf(id).tagName).toBe('DETAILS')
      expect(cardOf(id)).not.toHaveAttribute('open')
      expect(later.contains(cardOf(id))).toBe(true)
    }
    const mar = cardOf(302).querySelector('summary')!
    expect(mar.textContent).toMatch(/^Mar ’27 Layer in 60\.0 kt · CFR basis.* · low confidence · approver CFO · approval #12 submitted$/)
    fireEvent.click(mar)
    await waitFor(() => expect(cardOf(302)).toHaveAttribute('open'))
    fireEvent.click(screen.getByRole('button', { name: 'Apr ’27' }))
    await waitFor(() => expect(cardOf(305)).toHaveAttribute('open'))
    cleanup()
    renderPage('windows', { hash: '#rec-305' })
    await panel('Recommended actions')
    expect(cardOf(305)).toHaveAttribute('open')
  })

  it('no strategy run: decision 16’s sentence on the strip and in place of the cards; the calendar names the job; the gap still shows', async () => {
    served.corn = demoView({ runId: null, recommendations: [], calendar: { months: [], components: [], total: [] }, backtest: null, cfar: null })
    renderPage('windows')
    const actions = await panel('Recommended actions')
    expect(screen.getByText('No strategy run yet', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getAllByText(/run procurement\.strategy \(Data Center → Jobs\) or/).length).toBeGreaterThan(0)
    expect(within(actions).getByText('No strategy run yet')).toBeInTheDocument()
    expect(within(actions).getByText('npm run proc:strategy', { selector: 'code' })).toBeInTheDocument()
    expect(within(actions).queryByRole('article')).toBeNull()
    expect(screen.getByText(/No purchase-window scores for this line yet — the strategy job \(npm run proc:strategy\)/)).toBeInTheDocument()
    expect(within(screen.getByRole('table', { name: 'Coverage gap per month, Yellow corn' })).getAllByRole('row')).toHaveLength(1 + corn.coverageGap.length)
    expect(document.body.textContent).not.toMatch(/\bStage \d/)
  })

  it('a multi-line asset lists its cards per line under each line’s own run, names the line of every one-line panel and never reads milling wheat’s backtest for feed wheat', async () => {
    // milling wheat's card predates the validation chip (worded from the view's milling backtest); feed wheat's carries its own line's read
    const milling = { ...LAYER_JAN, id: 401, runId: 7, asset: 'wheat' as const, line: 'milling_wheat' as const, evidence: [noTilt(3)] }
    const feed = { ...LAYER_JAN, id: 402, runId: 8, asset: 'wheat' as const, line: 'feed_wheat' as const, validation: 'passed' as const, evidence: [noTilt(3), validationChip('Strategy backtest: saving vs ratable PHP 310/t, CI 40…620, p 0.06', 'supports')] }
    const bare = { ...feed, id: 403, deliveryMonth: '2027-02', evidence: [noTilt(4)] }
    served.wheat = demoView({ asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [milling, feed, bare], backtest: { ...BACKTEST_FAILED, line: 'milling_wheat' }, substitution: null })
    renderPage('windows', { asset: 'wheat' })
    const actions = await panel('Recommended actions')
    expect(within(actions).getByRole('heading', { name: 'Milling wheat' })).toBeInTheDocument()
    expect(within(actions).getByRole('heading', { name: 'Feed wheat' })).toBeInTheDocument()
    const feedRegion = within(actions).getByRole('region', { name: 'Recommendations, Feed wheat' })
    expect(within(feedRegion).getAllByRole('article')).toHaveLength(2)
    // each line names its own recommend run (facts §5a), on the strip and over its cards
    expect(screen.getByText('Milling wheat run #7 · Feed wheat run #8')).toBeInTheDocument()
    expect(within(feedRegion).getByText('run #8')).toBeInTheDocument()
    expect(within(within(actions).getByRole('region', { name: 'Recommendations, Milling wheat' })).getByText('run #7')).toBeInTheDocument()
    expect(gateLines(401).Validation).toBe('Strategy backtest: no significant saving vs ratable (p 0.31)')
    expect(gateLines(402).Validation).toBe('Strategy backtest: saving vs ratable PHP 310/t, CI 40…620, p 0.06')
    expect(gateLines(403).Validation).toBe('Strategy backtest of Feed wheat: significant saving vs ratable')
    expect(screen.getByText('Milling wheat · Feed wheat', { selector: '.label' })).toBeInTheDocument()
    expect(screen.getByText(/^Milling wheat · score per signal/)).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Coverage gap per month, Milling wheat' })).toBeInTheDocument()
  })

  it('long unbroken server strings wrap anywhere on a phone instead of widening the page; tables scroll in their own box', async () => {
    const longCard = {
      ...LAYER_JAN,
      text: `Layer in ${LONG}`,
      counterArgument: LONG,
      evidence: [chip({ kind: 'value', label: 'ZC value percentile', value: LONG, stance: 'contradicts' }), noTilt(3), chip({ kind: 'coverage', label: 'Awaiting approval', value: LONG })],
      clips: [
        { rule: 'margin' as const, before: 23_600, after: 23_600, reason: LONG },
        { rule: 'release_blackout' as const, before: 9_000, after: 0, reason: LONG },
      ],
    }
    served.corn = demoView({
      recommendations: [longCard],
      provenance: { source: LONG, asOf: AS_OF, modeled: true, note: LONG },
      calendar: { ...demoView().calendar, components: demoView().calendar.components.map((c) => (c.key === 'forecast' ? { ...c, gateReason: LONG } : c)) },
    })
    renderPage('windows')
    await panel('Recommended actions')
    const hits = screen.getAllByText((_, el) => el != null && el.children.length === 0 && (el.textContent ?? '').includes(LONG))
    // the awaiting line and the not-judged margin row under the card are among them
    expect(hits.length).toBeGreaterThanOrEqual(8)
    expect(policyLines(301)).toEqual({ 'In approval': expect.stringContaining(`Awaiting approval: ${LONG}`), Margin: LONG })
    for (const el of hits) expect(canWrap(el), el.outerHTML.slice(0, 80)).toBe(true)
    expect(screen.getByRole('table', { name: /Purchase-window scores/ }).closest('.overflow-x-auto')).not.toBeNull()
    // the page root (the box around the tab bar and the body) carries the rule; tables opt out so their numbers never
    // break mid-figure
    const root = screen.getByRole('navigation', { name: 'Section' }).closest('.wrap-anywhere')
    expect(root).not.toBeNull()
    expect(root).toHaveClass('min-w-0', 'wrap-anywhere', '[&_table]:wrap-normal')
    expect(root).toContainElement(screen.getByRole('table', { name: /Purchase-window scores/ }))
  })
})

describe('StrategyPage · Landed cost', () => {
  it('draws the waterfall at the served FX with the FX-vs-budget leg, the origins with their duty basis and the substitution monitor', async () => {
    served.corn = (p: { fx: FxMode; origin?: string }) => demoView({ landed: landedAt(p.fx, p.origin ?? null) })
    renderPage('landed-cost')
    const build = await panel('Landed cost build-up — CFR Manila to mill')
    expect(within(build).getByRole('group', { name: /^Landed cost build-up for Yellow corn from United States at the spot rate: .*FX vs budget −₱120.*; Budget ₱21,400\.$/ })).toBeInTheDocument()
    expect(within(build).getByText(/^Priced at Spot USD\/PHP 63\.143/)).toBeInTheDocument()
    expect(within(build).getByText(/^FX vs budget: −₱120 \/t — total at spot 63\.143 − total at the budget rate 63\.65$/)).toBeInTheDocument()
    const origins = screen.getByRole('table', { name: 'Landed cost by origin, Yellow corn' })
    expect(within(origins).getByText('MFN 5% · in-quota')).toBeInTheDocument()
    expect(within(origins).getAllByText('ATIGA 5%')).toHaveLength(2)
    expect(within(origins).getByText('Domestic: no duty')).toBeInTheDocument()
    // a leg that owns a derivation opens the layout's drawer on it
    fireEvent.click(within(build).getByRole('button', { name: /^Ocean freight: .* — show derivation$/ }))
    expect(screen.getByTestId('drawer-probe')).toHaveTextContent('freight_us_gulf_manila')
    // the FX picked re-reads the view; the figures follow the served quote
    fireEvent.click(within(build).getByRole('button', { name: 'Budget' }))
    await waitFor(() => expect(get).toHaveBeenCalledWith('/procurement/views/strategy', { params: { asset: 'corn', origin: undefined, fx: 'budget' } }))
    expect(await within(build).findByText(/^Priced at Budget USD\/PHP 63\.650/)).toBeInTheDocument()
    // a locked request the server answers at the forward rate says so
    fireEvent.click(within(build).getByRole('button', { name: 'Locked' }))
    expect(await within(build).findByText('· asked locked, served forward')).toBeInTheDocument()
    expect(within(build).getByText(/forward rate: no locked FX on the line’s counted contracts in the month/)).toBeInTheDocument()
    // the origin picked re-reads the view
    fireEvent.click(within(build).getByRole('button', { name: 'BR' }))
    await waitFor(() => expect(get).toHaveBeenCalledWith('/procurement/views/strategy', { params: { asset: 'corn', origin: 'BR', fx: 'locked' } }))
    expect(await within(build).findByText(/^Yellow corn · Brazil · PHP\/t$/)).toBeInTheDocument()
    // the substitution monitor: the ratio, its verdict in words, the switches and the LP descope
    const sub = await panel('Substitution monitor — feed wheat vs corn')
    expect(within(sub).getByText('Feed wheat cheaper per unit of energy')).toBeInTheDocument()
    expect(within(sub).getByText(/poultry 0\.933, swine 0\.959/)).toBeInTheDocument()
    expect(within(sub).getByRole('img', { name: /Feed wheat over corn landed price ratio, 12 dates/ })).toBeInTheDocument()
    expect(within(sub).getByText('Least-cost ration LP not run')).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(HEX)
  })

  it('no budget: the waterfall draws no budget line and says so, with the server’s note naming the months (decision 14)', async () => {
    served.corn = demoView({ landed: { ...landedAt('spot'), budgetPhpT: null }, provenance: { ...demoView().provenance, note: SRV.noBudget } })
    renderPage('landed-cost')
    const build = await panel('Landed cost build-up — CFR Manila to mill')
    expect(within(build).getByRole('group', { name: /from United States at the spot rate/ }).getAttribute('aria-label')).not.toMatch(/Budget/)
    expect(within(build).getByText(/No budget for Yellow corn: no budget line is drawn/)).toBeInTheDocument()
    expect(within(build).getByText(SRV.noBudget, { selector: 'li' })).toBeInTheDocument()
  })

  it('the substitution monitor is "Not judged" without a current ratio — never the frozen "indifferent" — and says when no view is served; soybean meal has none', async () => {
    served.corn = demoView({ substitution: { ...corn.substitution!, current: { ratio: null, verdict: 'indifferent', asOf: null } } })
    renderPage('landed-cost')
    const sub = await panel('Substitution monitor — feed wheat vs corn')
    expect(within(sub).getAllByText('Not judged').length).toBeGreaterThan(0)
    expect(within(sub).queryByText(/Indifferent/)).toBeNull()
    expect(within(sub).queryByText(/feed wheat wins below/)).toBeNull()
    cleanup()
    served.corn = demoView({ substitution: null })
    renderPage('landed-cost')
    expect(await screen.findByText('No substitution view')).toBeInTheDocument()
    cleanup()
    served.soymeal = demoView({ asset: 'soymeal', line: 'soymeal', lines: ['soymeal'], recommendations: [], substitution: null, landed: null })
    renderPage('landed-cost', { asset: 'soymeal' })
    expect(await screen.findByText('No landed cost for Soybean meal')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Substitution monitor/ })).toBeNull()
  })
})

describe('StrategyPage · Evidence', () => {
  it('renders the decision backtest with its permutation p and number of shifts, the regime chip, and cost at risk before and after', async () => {
    renderPage('evidence')
    const bt = await panel('Decision backtest — strategies on identical demand')
    const table = within(bt).getByRole('table', { name: 'Decision backtest, Yellow corn' })
    expect(within(table).getAllByRole('row')).toHaveLength(6)
    expect(within(table).getByText('Policy ladder + signal tilt')).toBeInTheDocument()
    expect(within(table).getByText('₱460 /t [₱110, ₱810]')).toBeInTheDocument()
    expect(within(bt).getByText('p 0.08 over 78 circular shifts')).toBeInTheDocument()
    expect(within(bt).getByText('Survives regimes')).toBeInTheDocument()
    // the period, once in the body and once as the panel's source (a month range, never a "data through" date)
    expect(within(bt).getByText('proc_strategy_backtests · Yellow corn, 2018-06 → 2026-10')).toBeInTheDocument()
    expect(within(bt).queryByText(/data through/)).toBeNull()
    const cfar = await panel(`Cost at risk — ${corn.cfar!.horizonMonths} months, before and after the proposed actions`)
    expect(within(cfar).getByRole('img', { name: /^Cost distribution against a budget of ₱10\.7B: Before P5 ₱8\.4B, .*; After P5 / })).toBeInTheDocument()
    const dl = within(cfar).getByLabelText('Cost at risk before and after')
    expect(within(dl).getByText('After the proposed actions')).toBeInTheDocument()
    expect(within(dl).getByText('CFaR95')).toBeInTheDocument()
  })

  it('states the backtest per line: none yet with its command, none by design for the sugar lines, and another line’s for feed wheat', async () => {
    served.corn = demoView({ backtest: null })
    renderPage('evidence')
    expect(await screen.findByText('No decision backtest of Yellow corn yet')).toBeInTheDocument()
    expect(screen.getByText('npm run proc:strategy -- backtest=yes', { selector: 'code' })).toBeInTheDocument()
    cleanup()
    served.sugar = demoView({ asset: 'sugar', line: 'sugar', lines: ['sugar', 'molasses', 'ethanol'], recommendations: [], backtest: null, substitution: null })
    renderPage('evidence', { asset: 'sugar' })
    expect(await screen.findByText('Sugar (domestic, SRA-regulated): no decision backtest')).toBeInTheDocument()
    expect(screen.getByText(h.NO_DECISION_BACKTEST.sugar!)).toBeInTheDocument()
    expect(screen.getByText(h.NO_DECISION_BACKTEST.molasses!)).toBeInTheDocument()
    expect(screen.getByText(h.NO_DECISION_BACKTEST.ethanol!)).toBeInTheDocument()
    cleanup()
    served.wheat = demoView({ asset: 'wheat', line: 'milling_wheat', lines: ['milling_wheat', 'feed_wheat'], recommendations: [], backtest: { ...BACKTEST_FAILED, line: 'milling_wheat' }, substitution: null })
    renderPage('evidence', { asset: 'wheat' })
    expect(await screen.findByRole('table', { name: 'Decision backtest, Milling wheat' })).toBeInTheDocument()
    expect(screen.getByText('Not regime-robust')).toBeInTheDocument()
    expect(screen.getByText('Feed wheat: not in this view')).toBeInTheDocument()
  })

  it('no budget: no budget line and no P(cost > budget), said in words; no run: decision 16’s sentence in place of cost at risk', async () => {
    served.corn = demoView({ cfar: { ...CFAR, budgetPhp: null, before: { ...CFAR.before, pOverBudget: null }, after: { ...CFAR.after!, pOverBudget: null } } })
    renderPage('evidence')
    const cfar = await panel(`Cost at risk — ${CFAR.horizonMonths} months, before and after the proposed actions`)
    expect(within(cfar).getByRole('img', { name: /^Cost distribution: Before P5/ })).toBeInTheDocument()
    expect(within(cfar).getByText('No budget for Yellow corn over the horizon: no budget line, and P(cost > budget) is not computed.')).toBeInTheDocument()
    cleanup()
    served.corn = demoView({ runId: null, recommendations: [], cfar: null })
    renderPage('evidence')
    const none = await panel('Cost at risk — 12 months, before and after the proposed actions')
    expect(within(none).getByText('No strategy run yet')).toBeInTheDocument()
  })
})

describe('StrategyPage · Monthly plan', () => {
  it('this month’s to-dos grouped by who acts, one row per delivery month with its layers, and the lock / call / collar comparison of the month compared', async () => {
    const registry = renderPage('plan')
    const plan = corn.plan
    const head = await panel(ph.thisMonthTitle(plan))
    expect(ph.thisMonthTitle(plan)).toBe('This month (Nov 2026): 2 things to do')
    const desk = within(head).getByRole('region', { name: 'Desk submits' })
    expect(desk).toHaveTextContent(ph.toDoText(plan.thisMonth.items[0]))
    // The April contract awaiting approval is a to-do though no card of the run links it, under its approvers.
    const approval = plan.thisMonth.items.find((x) => x.recommendationId == null)!
    expect(approval).toMatchObject({ approvalId: 1, month: '2027-04' })
    expect(within(head).getByRole('region', { name: approval.next.label })).toHaveTextContent('Corn · Apr ’27: approval #1, Corn 60,000 t US Gulf FOB')
    expect(within(head).getByText(/Option premium due this month/)).toHaveTextContent('none')
    const table = screen.getByRole('table', { name: 'Monthly plan, Yellow corn' })
    expect(within(table).getAllByRole('row')).toHaveLength(1 + plan.lines[0].rows.length)
    const mar = plan.lines[0].rows.find((r) => r.month === '2027-03')!
    expect(within(table).getByText(ph.actionText(mar.action!))).toBeInTheDocument()
    expect(within(table).getByRole('img', { name: ph.segmentsText(mar) })).toBeInTheDocument()
    // The month compared: the lock picked, the call and the collar beside it.
    const compared = screen.getByRole('table', { name: 'Structures compared' })
    const rows = within(compared).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.querySelector('th')?.textContent)).toEqual(['Lock (fix futures)Picked', 'Call (cap)', 'Zero-cost collar'])
    expect(rows[0]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('No option is booked on these months.')).toBeInTheDocument()
    expect(registry.getSnapshot().find((e) => e.layer === 'page')).toMatchObject({ label: 'Strategy — Corn · Monthly plan', summary: expect.stringContaining('Monthly plan: rows are delivery months') })
  })

  it('a collar month: the option layer, its premium, who approves (the Head of Procurement advising), and a booked collar’s cap, floor and expiry', async () => {
    const base = corn.plan
    const row = base.lines[0].rows.find((r) => r.month === '2027-03')!
    const recHedge = corn.recommendations[0].hedge!
    const hedge = {
      ...recHedge,
      pick: 'collar' as const,
      why: 'price at the 85th percentile (restrict ≥ 80): a call would cost 5.4 % of the forward (limit 5 %), so a zero-cost collar caps the rise',
      legs: [
        { kind: 'call' as const, side: 'buy' as const, strikeQuote: 495.5, strikeUsdT: 195, premiumQuote: 12, premiumUsdT: 4.7, delta: 0.36 },
        { kind: 'put' as const, side: 'sell' as const, strikeQuote: 430.25, strikeUsdT: 169.4, premiumQuote: 12, premiumUsdT: 4.7, delta: -0.3 },
      ],
      premiumUsdTotal: 0,
      premiumPhpTotal: 0,
      premiumPhpPerT: 0,
    }
    const next = { step: 'approve' as const, who: ['treasury', 'cfo', 'risk_committee'] as const, label: 'Treasury, CFO or Risk Committee approves (Head of Procurement advises)' }
    const action = { ...row.action!, instrument: 'collar' as const, layer: 'options' as const, hedge, state: 'submitted' as const, approvalId: 77, ladder: 'derivative' as const, next: { ...next, who: [...next.who] } }
    const option = { hedgeId: 'DEMO-HG-0009', structureId: 'ST-0001', kind: 'collar' as const, root: 'ZC' as const, contractMonth: '2027-03', status: 'open' as const, lots: 40, notionalT: 40 * 127.006, coverT: 40 * 127.006 * 0.66, capQuote: 495.5, floorQuote: 430.25, unit: '¢/bu', expiry: '2027-02-19', watch: null }
    const rows = base.lines[0].rows.map((r) => (r.month === '2027-03' ? { ...r, action, options: [option] } : r))
    const watch = { expiry: '2027-02-19', bizDaysLeft: 6, window: 'watch' as const, settle: { quote: 500, date: '2027-02-09' }, moneyness: 'above_cap' as const, intrinsicPhp: 2_400_000, timeValuePhp: 120_000, valuePhp: 2_520_000, action: 'exercise_or_sell' as const, why: 'expires 2027-02-19; the 495.50 call (the put lapses) is in the money' }
    const expiries = [{ line: 'corn' as const, hedgeId: 'DEMO-HG-0009', structureId: 'ST-0001', kind: 'collar' as const, root: 'ZC' as const, contractMonth: '2027-03', lots: 40, capQuote: 495.5, floorQuote: 430.25, unit: '¢/bu', months: ['2027-03'], watch, next: { step: 'execute' as const, who: ['treasury' as const, 'risk_committee' as const], label: 'Treasury or Risk Committee decides at expiry (not the CFO, who approved)' } }]
    served.corn = demoView({ plan: { ...base, expiries, lines: [{ ...base.lines[0], rows }], thisMonth: { items: [{ line: 'corn', month: '2027-03', recommendationId: action.recommendationId, approvalId: 77, title: null, layer: 'options', action: action.action, tonnes: action.tonnes, next: action.next, premiumPhp: 0 }], premiumPhp: 0 } } })
    renderPage('plan')
    const head = await panel('This month (Nov 2026): 1 thing to do')
    expect(within(head).getByRole('region', { name: next.label })).toHaveTextContent('Corn · Mar ’27: Layer in 12.0 kt · Options')
    const table = screen.getByRole('table', { name: 'Monthly plan, Yellow corn' })
    expect(within(table).getByText('Layer in 12.0 kt · Zero-cost collar')).toBeInTheDocument()
    expect(within(table).getByText(`submitted · ${next.label}`)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Options booked' })).toHaveTextContent('DEMO-HG-0009 · 40 lots ZC 2027-03 · cap 495.50 ¢/bu · floor 430.25 ¢/bu · expires 19 Feb 2027')
    const compared = screen.getByRole('table', { name: 'Structures compared' })
    expect(within(compared).getAllByRole('row')[3]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('region', { name: 'Lock, call or collar, ZCH27' })).toHaveTextContent('sell the 430.25 ¢/bu put (margined)')
    // Stage 6: the expiry watch — the date and the business days left on screen, the decision, its value split, who decides.
    const watchList = screen.getByRole('list', { name: 'Expiry watch' })
    expect(watchList).toHaveTextContent('19 Feb 2027 · 6 business days left')
    expect(watchList).toHaveTextContent('Exercise at expiry, or sell')
    expect(watchList).toHaveTextContent('Value now ₱2.5M = intrinsic ₱2.4M + time value ₱120K')
    expect(watchList).toHaveTextContent('Treasury or Risk Committee decides at expiry (not the CFO, who approved)')
  })
})

describe('StrategyPage · refusals', () => {
  it('shows the switched-off state on a module_disabled refusal, the server’s message on a coded one, and a refusal for a body that is not a view', async () => {
    failure = Object.assign(new Error('Request failed with status code 403'), { response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' } } })
    renderPage('windows')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    cleanup()
    failure = Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: 'invalid', message: 'fx must be one of spot, forward, budget, locked' } } })
    renderPage('windows')
    expect(await screen.findByRole('alert')).toHaveTextContent('fx must be one of spot, forward, budget, locked')
    cleanup()
    failure = null
    served.corn = { asset: 'corn' }
    renderPage('windows')
    expect(await screen.findByRole('alert')).toHaveTextContent('The server answered without a strategy view')
  })
})
