// @vitest-environment jsdom
// The Price outlook page against the demo fixture served by a mocked api (layout checks), and
// against views shaped as the server answers them — transcribed from
// server/procurement/views.test.ts (outlookView, Stage 8): the server's own sentences and shapes,
// since a src test cannot import the server module (it opens the database client). The Outlook tab:
// the strip (line, origin, data-through date, run, the headline gate chip and the server's notes as
// visible text), the fan in landed PHP/t by default with its Modeled chip and the USD/t switch, the
// budget line, the coverage sentence, the gate worded as the contract defines it (a bucket's
// lowest-rRMSE model, pooled), the reliability read and the regime. The Scorecard tab: the skill
// heatmap with its benchmark × metric switch, the leaderboard sorted by rRMSE vs futures with the
// rows scored over fewer than 24 origins withheld (n only, last), the value-added stairstep with its
// bucket switch and the hedgehog. The states: not computed, fewer than 96 months (sugar's
// world-reference eyebrow), malt (no fan, no origin, no gate, no track record), no live fan, no
// landed fan (by design on a regulated line), track record building, futures winning everywhere,
// the gate disagreement and its mirror, the lite-mode note — each a sentence in place of the chart,
// never a blank axis — and the refusals.
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FanView, FvaStep, LeaderboardRow, OutlookView, SkillGrid } from '@shared/procurement-views'
import { SettingsProvider } from '../../../store/settings-context'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import type { OutlookTab } from '../tabs'
import OutlookPage from './OutlookPage'
import * as h from './outlook-helpers'

const get = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

const corn = fixture['/views/outlook?asset=corn'] as unknown as OutlookView
const barley = fixture['/views/outlook?asset=barley'] as unknown as OutlookView
const UNTESTED = { h1: 'untested', 'h1-3': 'untested', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' } as const
const FAILED = { h1: 'failed', 'h1-3': 'failed', 'h4-6': 'failed', 'h7-12': 'failed', all: 'failed' } as const
// 3- to 8-digit hex: colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i

/** The server's sentences, verbatim (views.ts: notComputed, OUTLOOK_* and the gate notes; views.test.ts expectations). */
const SRV = {
  lite: 'lite mode: statsmodels ETS / Theta / SARIMAX and xgboost quantile; Chronos-2 and LightGBM not run',
  notComputed: 'not computed — run the backtest from Data Center → Jobs or npm run proc:backtest -- line=corn',
  short: 'needs 96 months of contract history; 95 available',
  noLive: 'no live forecast yet — run npm run proc:forecast -- line=corn',
  noFan: 'the live vintage of origin 2026-10 holds neither the methods the fan shows (ets, futures) nor the futures benchmark: no fan',
  malt: 'Malt has no fan: a cost build-up and the crop-year contracting rule apply (no listed future; the barley series is US feed barley, IMF via FRED, never a malt price)',
  shownEts: 'The fan shows a model where it passed the promotion gate — ets at h1, ets at h2, ets at h3 — and the futures-implied benchmark at every other horizon',
  h1Ensemble: 'h1: ensemble has the lowest rRMSE vs futures (0.85) but fails the gate (DM/HLN p 0.2, n 30); ets, which passed, is shown',
  failedThenUntested: 'No model passes the promotion gate at any horizon: futures wins at h1–h7; h8–h12 are untested (fewer than 24 scored origins or no evidence) — the fan is the futures-implied benchmark with its own bands',
  pooledEts: 'ets passes the promotion gate over h1–3 pooled (rRMSE vs futures 0.9, DM/HLN p 0.04, n 28) but at no single horizon, so the fan shows the futures benchmark at every horizon',
  untested: 'The promotion gate is untested at every horizon (fewer than 24 scored origins or no evidence): the fan is the futures-implied benchmark with its own bands',
  usdBudget: 'USD/t fan: no budget line — the budget rows store a landed DDP-mill USD/t, not the contract price the fan is quoted in (the budget is on the landed PHP/t fan)',
  sugar: 'Sugar: ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
  sugarLanded: 'landed PHP/t fan not built: the sugar budget origin is the domestic route (PH), which the contract price does not price — ICE No. 11 is a world reference only; the domestic price is set by SRA allocation',
  stuNone: 'stocks-to-use tercile: 0 visible vintages of WASDE:Corn:United States:StocksToUse at the start of 2026-11-11 (three are needed)',
  attempt: 'the latest backtest attempt #3 (2026-11-10) failed: run.py backtest exited with 1: python crashed',
  ensoNone: 'no ENSO series stored — run npm run proc:data (Data Center → Jobs → procurement.data.refresh)',
} as const
const note = (...xs: string[]) => xs.join(' · ')

/** A line the server answers without a run (views.test.ts 'no run'): no fan, no per-line scorecard, the server's sentence. */
function noRun(over: Partial<OutlookView> = {}): OutlookView {
  return {
    ...corn,
    runId: null,
    ensembleVersion: null,
    dataThrough: null,
    validation: 'untested',
    validationByBucket: UNTESTED,
    fans: { usdT: null, landedPhpT: null },
    skill: [],
    leaderboard: [],
    fva: [],
    hedgehog: { dates: [], realised: [], vintages: [] },
    reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
    regime: { ...corn.regime, errorByRegime: [] },
    scoredOrigins: 0,
    trackRecordBuilding: true,
    emptyReason: SRV.notComputed,
    provenance: { source: 'proc_forecast_runs (no scored backtest of corn)', asOf: corn.asOf },
    ...over,
  }
}

// ── Server-shaped views (views.test.ts outlookView) ─────────────────────────
const H12 = Array.from({ length: 12 }, (_, i) => i + 1)
/** The six observed months to the 2026-10 origin, then its twelve target months. */
const MONTHS = Array.from({ length: 18 }, (_, i) => `${i < 8 ? '2026' : '2027'}-${String(((i + 4) % 12) + 1).padStart(2, '0')}`)
function fanOf(k: number, unit: string, budget: number | null): FanView {
  const at = (off: number) => MONTHS.map((_, i) => (i < 6 ? null : (190 + i - 5 + off) * k))
  return { dates: MONTHS, history: MONTHS.map((_, i) => (i < 6 ? (180 + i) * k : null)), forecast: { p10: at(-8), p25: at(-4), p50: at(0.5), p75: at(4), p90: at(8) }, futuresStrip: at(-2), budget, unit, realisedCoverage80: { hit: 225, n: 294 } }
}
const STAT = 'Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite)'
const lbRow = (method: LeaderboardRow['method'], family: LeaderboardRow['family'], rr: number, ci: [number, number] | null, dmP: number | null, n: number, licence = 'n/a'): LeaderboardRow => ({
  method,
  family,
  rrmseVsFutures: rr,
  ci,
  crpsSkill: method === 'futures' ? 0 : 1 - rr,
  coverage80: 0.78,
  coverage90: 0.88,
  winkler90: 41,
  hitRate: 0.56,
  ptP: 0.08,
  dmP,
  n,
  cleanWindow: true,
  licence,
})
/** The h1–3 board of views.test.ts: ets passes (0.9, p 0.04), the ensemble fails (0.92, p 0.25). */
const board = (n = 28) => [lbRow('ets', 'stat', 0.9, [0.84, 0.97], 0.04, n, STAT), lbRow('ensemble', 'ensemble', 0.92, [0.88, 0.97], 0.25, n), lbRow('futures', 'futures', 1, null, null, n), lbRow('naive', 'naive', 1.05, [1, 1.1], 0.3, n)]
/** The four grids of the ensemble, 31 − h origins at h unless a count is given. */
const grids = (n?: number): SkillGrid[] =>
  (['futures', 'naive'] as const).flatMap((benchmark) =>
    (['rrmse', 'crps_skill'] as const).map((metric) => ({ benchmark, metric, cells: H12.map((hh) => ({ line: 'corn' as const, target: 'price_usd' as const, h: hh, value: hh <= 2 ? 0.95 : hh === 3 ? 0.85 : 1.05, ciLow: null, ciHigh: null, dmP: hh <= 2 ? 0.2 : hh === 3 ? 0.3 : 0.5, n: n ?? 31 - hh })) })),
  )
const REGIME: OutlookView['regime'] = {
  enso: 'El Niño · very strong (ONI +2.5, RONI +1.97, ASO 2026)',
  stocksToUseTercile: 'high',
  flags: ['WASDE: WASDE-677 out 2026-11-10T17:00:00Z; next WASDE-678 2026-12-10T17:00:00Z', 'COT: no earlier release in the calendar; next COT (positions as of 10-Nov-2026) 2026-11-16T20:30:00Z'],
  errorByRegime: [
    { regime: 'El Niño', mae: 9.1, n: 120 },
    { regime: 'La Niña', mae: 7.2, n: 90 },
    { regime: 'Neutral', mae: 6.5, n: 60 },
  ],
}
/** views.test.ts 'a stored backtest and live vintage': ets promoted at h1–3; h1–3 passed, h4–6 failed, h7–12 untested; 25 origins at h6. */
function ready(over: Partial<OutlookView> = {}): OutlookView {
  return {
    persona: 'desk',
    authenticated: false,
    asset: 'corn',
    line: 'corn',
    asOf: '2026-11-11',
    origin: '2026-10',
    dataThrough: '2026-10-30',
    ensembleVersion: 'ensemble@lite#p7',
    runId: 7,
    validation: 'passed',
    validationByBucket: { h1: 'passed', 'h1-3': 'passed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' },
    fans: { usdT: fanOf(1, 'USD/t (ZC contract covering the month)', null), landedPhpT: fanOf(110, 'PHP/t landed (budget origin, legs as stored, FX at the budget rate) — Modeled', 21_055) },
    skill: grids(),
    leaderboard: board(),
    fva: [
      { bucket: 'h1-3', step: 'naive', metric: 'mae', value: 9, deltaVsPrev: null, n: 87 },
      { bucket: 'h1-3', step: 'futures', metric: 'mae', value: 8, deltaVsPrev: -1, n: 87 },
    ],
    hedgehog: { dates: MONTHS, realised: MONTHS.map((_, i) => (i < 6 ? 180 + i : null)), vintages: [{ origin: '2026-09', values: MONTHS.map(() => 185) }, { origin: '2026-10', values: MONTHS.map(() => 186) }] },
    reliability: { sentence: 'At h = 6 (Futures-implied strip) the 90 % band is ±$16/t over the 25 scored targets (RMSE $8/t); 1 of 2 years ended above it and 1 below (December outcomes)', rmse: 8, band90: 16, h: 6, yearsAbove: 1, yearsBelow: 1 },
    regime: REGIME,
    scoredOrigins: 25,
    requiredOrigins: 24,
    trackRecordBuilding: false,
    emptyReason: null,
    provenance: { source: 'proc_forecast_runs #7 (backtest 2024-04 → 2026-09, expanding window)', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.shownEts, SRV.usdBudget) },
    ...over,
  }
}
/** The disagreement: the bucket's lowest-rRMSE model (the ensemble, 0.85, p 0.25) fails while ets passes there and is shown at h1–h3. */
const disagree = (): OutlookView =>
  ready({
    validation: 'failed',
    validationByBucket: { h1: 'failed', 'h1-3': 'failed', 'h4-6': 'failed', 'h7-12': 'untested', all: 'untested' },
    leaderboard: [lbRow('ensemble', 'ensemble', 0.85, [0.8, 0.9], 0.25, 28), ...board().filter((r) => r.method !== 'ensemble')],
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.shownEts, SRV.h1Ensemble, SRV.usdBudget) },
  })
/** The mirror: ets passes h1–3 pooled but at no single horizon, so the fan is futures at every horizon. */
const mirror = (): OutlookView => ready({ provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.failedThenUntested, SRV.pooledEts, SRV.usdBudget) } })
/** views.test.ts 'track record building': every count 10. */
const building = (): OutlookView =>
  ready({
    validation: 'untested',
    validationByBucket: UNTESTED,
    skill: grids(10),
    leaderboard: board(10),
    reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
    scoredOrigins: 10,
    trackRecordBuilding: true,
    provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: true, note: note(SRV.lite, SRV.untested) },
  })
/** views.test.ts 'malt': no run, no fan, the cross-asset grids of the lines that have one. */
const malt = (): OutlookView =>
  noRun({ asset: 'barley', line: 'malt', origin: '2026-10', asOf: '2026-11-11', skill: grids(), regime: { ...REGIME, stocksToUseTercile: null, flags: [], errorByRegime: [] }, emptyReason: SRV.malt, provenance: { source: 'proc_forecast_runs (no malt run: no listed future) · macro_series ENSO_ONI · proc_release_calendar', asOf: '2026-11-11', modeled: false } })

/** The outlook view served per asset (the asset param of GET /procurement/views/outlook). */
let served: Record<string, unknown>
let failure: unknown = null

function serve() {
  get.mockImplementation(async (path: string, config?: { params?: { asset?: string } }) => {
    if (failure) throw failure
    if (path === '/procurement/views/outlook') {
      const asset = config?.params?.asset ?? ''
      if (asset in served) return { data: served[asset] }
      throw new Error(`No outlook view for ${asset}`)
    }
    throw new Error(`No fixture for ${path}`)
  })
}

function renderPage(tab: OutlookTab, asset = 'corn') {
  localStorage.setItem('gid.asset', asset)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const registry = createRegistry()
  render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantCtx.Provider value={{ isOpen: false, open() {}, close() {}, toggle() {}, registry }}>
          <MemoryRouter>
            <OutlookPage tab={tab} />
          </MemoryRouter>
        </AssistantCtx.Provider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return registry
}

const panel = async (heading: string) => (await screen.findByRole('heading', { name: heading })).closest('section') as HTMLElement
const pageEntry = (registry: ReturnType<typeof createRegistry>) => registry.getSnapshot().find((e) => e.layer === 'page')
const noNaNPaths = () => {
  for (const p of document.querySelectorAll('path')) expect(p.getAttribute('d') ?? '').not.toContain('NaN')
}
/** The page's own words: everything rendered except the server's run notes (which quote the server's gate sentences). */
const pageOwnText = () => {
  const clone = document.body.cloneNode(true) as HTMLElement
  clone.querySelector('[aria-label="Run notes"]')?.remove()
  return clone.textContent ?? ''
}
/** The leaderboard's rows as method id → cell texts. */
const boardRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) => ({ method: r.querySelector('td:first-child .num')?.textContent, cells: [...r.querySelectorAll('td')].slice(1).map((td) => td.textContent) }))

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
  served = { corn, barley }
  failure = null
  get.mockReset()
  serve()
})
afterEach(cleanup)

describe('outlook helpers (PURE)', () => {
  it('reads the state of the line from the structure: ready, malt (no listed future), no run, fewer than 96 months, no live fan', () => {
    expect(h.isOutlookView(corn)).toBe(true)
    expect(h.isOutlookView(barley)).toBe(true)
    expect(h.isOutlookView(ready())).toBe(true)
    expect(h.isOutlookView(malt())).toBe(true)
    expect(h.isOutlookView({ status: 'module_disabled' })).toBe(false)
    expect(h.isOutlookView(null)).toBe(false)
    expect(h.lineState(corn)).toEqual({ kind: 'ready' })
    // the server's sentence stands alone (it says the whole state); the fixture carries a run id beside it
    expect(h.lineState(barley)).toEqual({ kind: 'blocked', noFuture: true, title: 'No price fan for Barley malt', body: [barley.emptyReason] })
    expect(h.lineState(malt())).toEqual({ kind: 'blocked', noFuture: true, title: 'No price fan for Barley malt', body: [SRV.malt] })
    expect(h.lineState(noRun())).toEqual({ kind: 'blocked', noFuture: false, title: 'No price forecast for Corn yet', body: [SRV.notComputed] })
    // the page's own fallback names the run line
    expect(h.lineState(noRun({ emptyReason: null }))).toMatchObject({ kind: 'blocked', body: [h.NOT_COMPUTED_FALLBACK, 'From the command line: `npm run proc:backtest -- line=corn`.'] })
    expect(h.lineState(noRun({ emptyReason: '   ' }))).toMatchObject({ kind: 'blocked', body: [h.NOT_COMPUTED_FALLBACK, h.backtestCommand('corn')] })
    expect(h.lineState(noRun({ asset: 'sugar', line: 'sugar', emptyReason: SRV.short }))).toEqual({ kind: 'blocked', noFuture: false, title: 'No price forecast for Sugar yet', body: [SRV.short] })
    // malt without the server's sentence: the page's fallback, then the line's own note
    expect(h.lineState({ ...barley, emptyReason: null, runId: null })).toMatchObject({ kind: 'blocked', noFuture: true, body: [h.MALT_FALLBACK, expect.stringMatching(/^No listed futures/)] })
    expect(h.lineState({ ...corn, emptyReason: null, fans: { usdT: null, landedPhpT: null } })).toEqual({ kind: 'no_live', title: 'No live fan yet', body: [h.noLiveText(12, 'corn')] })
    // both readings named — no live vintage, or one the fan cannot use — and the forecast command names the run line
    expect(h.noLiveText(12, 'corn')).toBe(
      'The backtest is stored (run #12), but no fan is served: no live vintage is stored yet, or the stored one holds none of the methods the fan shows (the run notes say which). The monthly forecast job writes one once a calibrated backtest is stored (without one it answers “not forecast” and names both ways out): Data Center → Jobs → procurement.forecast, or `npm run proc:forecast -- line=corn`.',
    )
    expect(h.noLiveText(5, 'feed_wheat')).toContain('`npm run proc:forecast -- line=milling_wheat`')
    // robustness: a reason sent in emptyReason beside a stored run is still "no live fan", never blocked
    expect(h.lineState({ ...corn, emptyReason: SRV.noLive, fans: { usdT: null, landedPhpT: null } })).toEqual({ kind: 'no_live', title: 'No live fan yet', body: [SRV.noLive] })
    // a reason beside a drawn fan is a note, never dropped
    expect(h.lineState({ ...corn, emptyReason: 'stale strip' })).toEqual({ kind: 'ready' })
    expect(h.strayReason({ ...corn, emptyReason: 'stale strip' })).toBe('stale strip')
    expect(h.strayReason(corn)).toBeNull()
    expect(h.strayReason(barley)).toBeNull()
  })

  it('refuses a 200 body without a key the page reads unguarded', () => {
    const v = ready()
    const without = (key: string) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== key))
    for (const key of ['provenance', 'validationByBucket', 'fans', 'skill', 'leaderboard', 'fva', 'hedgehog', 'reliability', 'regime', 'scoredOrigins', 'requiredOrigins']) expect(h.isOutlookView(without(key)), key).toBe(false)
    expect(h.isOutlookView({ ...v, regime: { ...v.regime, flags: undefined } })).toBe(false)
    expect(h.isOutlookView({ ...v, regime: { ...v.regime, errorByRegime: null } })).toBe(false)
    expect(h.isOutlookView({ ...v, reliability: { ...v.reliability, h: undefined } })).toBe(false)
    expect(h.isOutlookView({ ...v, fans: { usdT: v.fans.usdT } })).toBe(false)
    expect(h.isOutlookView({ ...v, fans: { usdT: { dates: [] }, landedPhpT: null } })).toBe(false)
    expect(h.isOutlookView({ ...v, hedgehog: { dates: [], realised: [] } })).toBe(false)
    expect(h.isOutlookView({ ...v, skill: [{ benchmark: 'futures', metric: 'rrmse' }] })).toBe(false)
    expect(h.isOutlookView({ ...v, emptyReason: 3 })).toBe(false)
  })

  it('picks the fan of the unit, the landed default when served, and names a missing landed fan — by design on a regulated line', () => {
    expect(h.defaultFanUnit(corn)).toBe('landedPhpT')
    const usdOnly = { ...corn, fans: { usdT: corn.fans.usdT, landedPhpT: null } }
    expect(h.defaultFanUnit(usdOnly)).toBe('usdT')
    expect(h.fanRead(corn, 'usdT')).toEqual({ kind: 'fan', fan: corn.fans.usdT })
    expect(h.fanRead(usdOnly, 'landedPhpT')).toEqual({ kind: 'empty', title: h.NO_LANDED_TITLE, body: [h.NO_LANDED_TEXT] })
    expect(h.fanRead({ ...usdOnly, asset: 'sugar', line: 'sugar' }, 'landedPhpT')).toEqual({ kind: 'empty', title: h.NO_LANDED_TITLE, body: [h.noLandedText({ line: 'sugar' })] })
    expect(h.noLandedText({ line: 'sugar' })).toBe('Sugar is bought at the domestic regulated price, which the world contract does not price, so no landed PHP/t fan is built. The USD/t fan is the world-reference forecast.')
    expect(h.noLandedText({ line: 'corn' })).toBe(h.NO_LANDED_TEXT)
    expect(h.fanRead(barley, 'usdT')).toMatchObject({ kind: 'empty', title: 'No price fan for Barley malt' })
    expect(h.fanFormat('usdT')(173.01)).toBe('$173.0 /t')
    expect(h.fanFormat('landedPhpT')(21845.92)).toBe('₱21,846 /t')
    // the axis drops the per-tonne suffix (the eyebrow names the unit) so a peso tick fits the margin
    expect(h.fanAxisFormat('usdT')(173.01)).toBe('$173.0')
    expect(h.fanAxisFormat('landedPhpT')(25000)).toBe('₱25,000')
    expect(h.chartDates(['2026-06', '2026-07-15'])).toEqual(['2026-06-01', '2026-07-15'])
    // budgets are landed costs: the USD/t fan carries none, without claiming nothing is stored
    expect(h.budgetMissing('usdT')).toBe('No budget line on the USD/t fan: budgets are set as landed costs, not as the contract price the fan is quoted in, and a contract price is never back-solved from them.')
  })

  it('maps a horizon to the month after the origin month, whatever the history holds', () => {
    const fan = corn.fans.usdT!
    expect(h.monthAfter('2026-11', 1)).toBe('2026-12')
    expect(h.monthAfter('2026-12-31', 1)).toBe('2027-01')
    expect(h.monthAfter('2026-11', 14)).toBe('2028-01')
    expect(h.forecastStart(fan, corn.origin)).toBe(6)
    expect(h.forecastMonths(fan, corn.origin)).toBe(12)
    expect(h.observedMonths(fan)).toBe(6)
    expect(h.lastObserved(fan)).toEqual({ month: '2026-11', value: 171.4 })
    expect(h.fanAt(fan, corn.origin, 1)).toEqual({ month: '2026-12', p10: 164.68, p25: 168.63, p50: 173.01, p75: 177.39, p90: 181.34, strip: 170.96 })
    expect(h.fanAt(fan, corn.origin, 12)?.month).toBe('2027-11')
    expect(h.fanAt(fan, corn.origin, 13)).toBeNull()
    expect(h.fanAt(fan, corn.origin, 0)).toBeNull()
    const hollow = { ...fan, history: fan.history.map(() => null) }
    expect(h.fanAt(hollow, corn.origin, 1)?.month).toBe('2026-12')
    expect(h.lastObserved(hollow)).toBeNull()
    // no origin month served: h1 is the month after the last observed one
    expect(h.originMonth('2026-11')).toBe('2026-11')
    expect(h.originMonth('2026-10-31')).toBe('2026-10')
    for (const bad of ['', null, undefined, '2026-13', 'n/a']) expect(h.originMonth(bad)).toBeNull()
    expect(h.forecastStart(fan, '')).toBe(6)
    expect(h.fanAt(fan, '', 1)?.month).toBe('2026-12')
    expect(h.fanAt(fan, null, 12)?.month).toBe('2027-11')
    expect(h.fanAt(fan, '', 13)).toBeNull()
    // the server's origin month ('2026-10') places h1 in 2026-11
    expect(h.fanAt(ready().fans.usdT!, '2026-10', 1)?.month).toBe('2026-11')
    expect(h.coverageSentence(fan)).toBe('The 80% band held 77 of 96 backtest outcomes (80%; a calibrated band holds 80%).')
    expect(h.coverageSentence({ realisedCoverage80: null })).toBe('Realised coverage of the 80% band: not scored yet.')
    expect(h.coverageSentence({ realisedCoverage80: { hit: 0, n: 0 } })).toBe('Realised coverage of the 80% band: not scored yet.')
  })

  it('words the gate as the contract defines it: each bucket on its lowest-rRMSE model, the headline board read for passes, futures wins only when no row passes', () => {
    expect(h.gateRead(corn)).toEqual({
      buckets: [
        { bucket: 'h1-3', status: 'passed' },
        { bucket: 'h4-6', status: 'failed' },
        { bucket: 'h7-12', status: 'failed' },
      ],
      pooled: [corn.leaderboard[0]],
      finding: "Pooled over h1–3, Ensemble at rRMSE 0.93 vs futures (DM/HLN p 0.07, n 94) passed the gate. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate.",
    })
    // the disagreement: a failed bucket whose runner-up passes never reads as futures winning
    expect(h.gateRead(disagree()).finding).toBe(
      "Pooled over h1–3, Exponential smoothing (ETS) at rRMSE 0.90 vs futures (DM/HLN p 0.04, n 28) passed the gate, while the bucket's lowest-rRMSE model did not. Pooled over h4–6, the bucket's lowest-rRMSE model did not pass the gate. h7–12 is untested (fewer than 24 scored origins or no test result).",
    )
    // futures wins: a failed headline bucket and no row of the board passing — a finding, not a fault
    const noPass = corn.leaderboard.map((r) => ({ ...r, dmP: r.dmP == null ? null : 0.4 }))
    expect(h.gateRead({ validationByBucket: FAILED, leaderboard: noPass }).finding).toBe(
      "Pooled over h1–3, futures wins: no model on the leaderboard beat the futures curve with rRMSE below 1 and DM/HLN p below 0.10 over at least 24 scored origins — a finding, not a fault. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate.",
    )
    expect(h.gateRead({ validationByBucket: UNTESTED, leaderboard: [] }).finding).toBe('Untested in every horizon bucket: fewer than 24 scored origins or no test result yet.')
    expect(h.gateRead({ validationByBucket: { 'h1-3': 'failed', 'h4-6': 'untested', 'h7-12': 'untested' }, leaderboard: noPass }).finding).toBe(
      'Pooled over h1–3, futures wins: no model on the leaderboard beat the futures curve with rRMSE below 1 and DM/HLN p below 0.10 over at least 24 scored origins — a finding, not a fault. h4–6 and h7–12 are untested (fewer than 24 scored origins or no test result).',
    )
    // without a board, the bucket statuses only
    expect(h.gateRead({ validationByBucket: { 'h1-3': 'passed', 'h4-6': 'passed', 'h7-12': 'untested' }, leaderboard: [] }).finding).toBe(
      "Pooled over h1–3, the bucket's lowest-rRMSE model passed the gate. Pooled over h4–6, the bucket's lowest-rRMSE model passed the gate. h7–12 is untested (fewer than 24 scored origins or no test result).",
    )
    expect(h.gateRead({ validationByBucket: FAILED, leaderboard: [] }).finding).not.toMatch(/futures wins|no model/i)
    expect(h.gateRead({ validationByBucket: {}, leaderboard: [] })).toEqual({ buckets: [], pooled: [], finding: 'No promotion gate is served for this line.' })
    // a benchmark never passes the gate, whatever its figures (wasde's board family is 'judgment')
    expect(h.pooledPasses([lbRow('naive', 'naive', 0.8, null, 0.01, 30), lbRow('wasde', 'judgment', 0.7, null, 0.01, 30), lbRow('theta', 'stat', 0.95, null, 0.09, 24)]).map((r) => r.method)).toEqual(['theta'])
    expect(h.pooledPasses([lbRow('theta', 'stat', 0.95, null, 0.09, 23)])).toEqual([])
    // a failed gate is a neutral chip (the expected finding on real data); only a pass is coloured
    expect(h.GATE_TONE).toEqual({ passed: 'strong', failed: 'neutral', untested: 'neutral' })
    expect(h.gateTitle('failed', 'h4-6')).toMatch(/^h4–6, pooled over its horizons: the bucket's lowest-rRMSE model did not pass the gate \(a model with a higher rRMSE may still pass\)\. A model is promoted/)
    expect(h.gateTitle('passed', 'h1-3')).toMatch(/^h1–3, pooled over its horizons: the bucket's lowest-rRMSE model passed the gate\. The fan is chosen horizon by horizon, so a pooled pass does not by itself put a model on it\./)
    for (const s of ['passed', 'failed', 'untested'] as const) expect(h.gateTitle(s, 'h1-3')).not.toMatch(/futures wins|no model beat/i)
  })

  it('reads reliability (none on a line without a future), the regime words, the sugar eyebrow, the shared run and the code spans of a sentence', () => {
    expect(h.reliabilityRead(corn)).toEqual({ kind: 'ready', sentence: corn.reliability.sentence })
    expect(h.reliabilityRead(barley)).toEqual({ kind: 'none', title: 'No forecast to score', text: h.noForecastText(barley) })
    expect(h.noForecastText(barley)).toBe('No forecast is run for Barley malt: Barley lists no future, so there is no promotion gate and no track record to score (a cost build-up prices the line).')
    expect(h.reliabilityRead(noRun())).toEqual({ kind: 'building', title: 'Track record building: 0 of 24 origins scored' })
    expect(h.reliabilityRead({ ...corn, reliability: { ...corn.reliability, sentence: null, rmse: null, band90: null } })).toEqual({ kind: 'missing', title: 'No reliability figure at h = 6' })
    // the building state says only what it withholds
    expect(h.buildingText(24, 6)).toBe('No reliability figure is shown until 24 origins are scored at h = 6; a skill figure appears at each horizon, and a leaderboard row, once its own count reaches 24. Each origin is a forecast scored out of sample once its month is observed.')
    expect(h.yearsText(corn.reliability)).toBe('2 · 1')
    expect(h.yearsText({ yearsAbove: 3, yearsBelow: null })).toBe('3 · —')
    // the pipeline's regime ids are worded; an already-worded label passes through
    expect(['el_nino', 'la_nina', 'neutral', 'unknown', 'El Niño'].map(h.regimeLabel)).toEqual(['El Niño', 'La Niña', 'Neutral', 'Unknown', 'El Niño'])
    expect(h.yearsText({ yearsAbove: null, yearsBelow: null })).toBeNull()
    // the domestic SRA price is charted on Requirements › Drivers (the millsite composite), not in the Book
    expect(h.worldReferenceNote({ asset: 'sugar', line: 'sugar' })).toBe('ICE Sugar No. 11 — world reference; the domestic SRA millsite price is charted on Requirements › Drivers')
    expect(h.worldReferenceNote(corn)).toBeNull()
    expect(h.sharedRunLines({ asset: 'wheat', line: 'milling_wheat' })).toEqual(['feed_wheat'])
    expect(h.sharedRunLines({ asset: 'sugar', line: 'sugar' })).toEqual([])
    expect(h.contractName('corn')).toBe('CBOT Corn (ZC)')
    expect(h.contractName('barley')).toBeNull()
    // the server's sentences carry no backticks: plain text; the page's own commands are code
    expect(h.codeSpans(SRV.notComputed)).toEqual([{ text: SRV.notComputed, code: false }])
    expect(h.codeSpans(h.noLiveText(12, 'corn')).filter((p) => p.code)).toEqual([{ text: 'npm run proc:forecast -- line=corn', code: true }])
    expect(h.codeSpans('plain')).toEqual([{ text: 'plain', code: false }])
    expect(h.plainSentence(h.backtestCommand('corn'))).toBe('From the command line: npm run proc:backtest -- line=corn.')
    // the header shows a live vintage's version without its library list (the full one is the title)
    expect(h.ensembleVersionLabel('ensemble@lite(python=3.13.3,numpy=2.4.4,xgboost=3.1.3)#d54f37c44d72')).toBe('ensemble@lite #d54f37c44d72')
    expect(h.ensembleVersionLabel('ensemble@lite#p7')).toBe('ensemble@lite#p7')
    expect(h.ensembleVersionLabel('ens-2026.11-r12')).toBe('ensemble ens-2026.11-r12')
  })

  it('finds the skill grids and the value-added buckets, and orders the leaderboard with the rows under 24 origins last', () => {
    expect(h.skillGridOf(corn, 'futures', 'rrmse')?.cells).toHaveLength(12)
    expect(h.skillGridOf(corn, 'futures', 'crps_skill')).toBeNull()
    expect(h.skillGridOf({ skill: [{ benchmark: 'futures', metric: 'rrmse', cells: [] }] }, 'futures', 'rrmse')).toBeNull()
    expect(h.servedGrids(corn)).toBe('rRMSE vs futures, CRPS skill vs no-change')
    expect(h.servedGrids(barley)).toBe('')
    expect(h.fvaBuckets(corn.fva)).toEqual(['h1-3'])
    expect(h.defaultFvaBucket(['h4-6', 'h1-3'])).toBe('h1-3')
    expect(h.defaultFvaBucket(['h7-12'])).toBe('h7-12')
    expect(h.defaultFvaBucket([])).toBeNull()
    const lb = corn.leaderboard
    const shuffled = [lb[7], lb[0], { ...lb[3], rrmseVsFutures: null }, lb[5]]
    expect(h.byRrmse(shuffled).map((r) => r.method)).toEqual(['ensemble', 'ets', 'naive', 'arimax'])
    // chronos is scored over 12 origins: withheld, after every scored row whatever its rRMSE
    expect(h.byRrmse([lb[2], lb[7], lb[1]]).map((r) => r.method)).toEqual(['lgbm', 'naive', 'chronos'])
    expect(h.byRrmse([lb[2], lb[7], lb[1]], 12).map((r) => r.method)).toEqual(['lgbm', 'chronos', 'naive'])
    expect([h.isThin(23, 24), h.isThin(24, 24), h.isThin(0, 24)]).toEqual([true, false, true])
    expect(h.leaderSortValue(lb[2], 24)).toBeNull()
    expect(h.leaderSortValue(lb[0], 24)).toBe(0.93)
    expect(h.rrmseText(lb[0])).toBe('0.93 [0.88, 0.98]')
    expect(h.methodLabel('lgbm')).toBe('Gradient-boosted quantiles')
    // every licence once, its methods in the table's order (by rRMSE, withheld rows last)
    expect(h.licenceLine(shuffled.slice().reverse())).toBe('n/a — ensemble, naive; Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite) — ets, arimax')
    expect(h.licenceLine([lb[2], lb[1]])).toBe('MIT (LightGBM) / Apache-2.0 (xgboost fallback) — lgbm; Apache-2.0 — chronos')
    expect(h.licenceLine([])).toBe('')
    expect(h.HEDGEHOG_SCOPE).toBe('the latest backtest vintages, at most 60, and every live vintage')
  })
})

describe('Outlook tab', () => {
  it('renders the strip, the landed fan by default with its Modeled chip, the budget, the coverage and the gate finding, then reliability and regime — no raw colour, no NaN path', async () => {
    const registry = renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    expect(get).toHaveBeenCalledWith('/procurement/views/outlook', { params: { asset: 'corn' } })
    // the strip
    expect(screen.getByText('Yellow corn · origin Nov ’26')).toBeInTheDocument()
    expect(screen.getByText('06 Nov 2026')).toBeInTheDocument()
    expect(screen.getByText('run #12')).toBeInTheDocument()
    expect(screen.getByText('ensemble ens-2026.11-r12')).toBeInTheDocument()
    expect(screen.getByText('CBOT Corn (ZC)')).toBeInTheDocument()
    expect(screen.getAllByText('h1–3 · Validated').length).toBeGreaterThanOrEqual(1)
    // the fan: landed PHP/t first, with its Modeled chip and the landed caveat
    const chart = within(fan).getByRole('img', { name: 'Corn in landed PHP/t: 6 observed months, then a 12-month fan from Dec ’26 to Nov ’27' })
    expect(within(fan).getByRole('button', { name: 'Landed PHP/t' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(fan).getByText('Landed legs modeled')).toBeInTheDocument()
    expect(within(chart).getByText('Budget')).toBeInTheDocument()
    expect(within(chart).getAllByText(/^₱\d{2},\d{3}$/).length).toBeGreaterThanOrEqual(3) // peso ticks, no per-tonne suffix
    expect(within(fan).getByText('Budget ₱21,400 /t')).toBeInTheDocument()
    expect(within(fan).getByText(h.LANDED_NOTE)).toBeInTheDocument()
    expect(within(fan).getByText('The 80% band held 77 of 96 backtest outcomes (80%; a calibrated band holds 80%).')).toBeInTheDocument()
    expect(within(fan).getByText("Pooled over h1–3, Ensemble at rRMSE 0.93 vs futures (DM/HLN p 0.07, n 94) passed the gate. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate.")).toBeInTheDocument()
    const gates = within(fan).getByRole('group', { name: 'Promotion gate by horizon bucket' })
    expect(within(gates).getAllByText(/^h\d/).map((c) => c.textContent)).toEqual(['h1–3 · Validated', 'h4–6 · Not validated', 'h7–12 · Not validated'])
    expect(within(fan).getByText(h.FAN_RULE)).toBeInTheDocument()
    noNaNPaths()
    // reliability: the server's sentence and the three tiles, in USD/t whatever the unit
    const rel = await panel('Reliability')
    expect(within(rel).getByText(corn.reliability.sentence!)).toBeInTheDocument()
    expect(within(rel).getByText('$12.7 /t')).toBeInTheDocument()
    expect(within(rel).getByText('±$21.0 /t')).toBeInTheDocument()
    expect(within(rel).getByText('2 · 1')).toBeInTheDocument()
    expect(within(rel).getByText('Years above · below')).toBeInTheDocument()
    // regime: the market state as of the as-of (the fixture's origin is the as-of month: nothing to say about it), the ENSO
    // sentence as wrapping text, the tercile chip, the flags and the error by regime captioned as the backtest's track record
    const regime = await panel('Regime')
    expect(within(regime).getByText('Market state as of 06 Nov 2026')).toBeInTheDocument()
    expect(regime.querySelector('footer')).toHaveTextContent('ENSO state, WASDE stocks-to-use and the release calendar, read as of 06 Nov 2026')
    expect(within(regime).getByText(corn.regime.enso)).toBeInTheDocument()
    expect(within(regime).getByText('High tercile')).toBeInTheDocument()
    for (const f of corn.regime.flags) expect(within(regime).getByText(f)).toBeInTheDocument()
    expect(within(within(regime).getByRole('table', { name: 'Backtest error by ENSO regime' })).getAllByRole('row')).toHaveLength(1 + 3)
    expect(within(regime).getByText(h.REGIME_ERROR_NOTE)).toBeInTheDocument()
    expect(regime).not.toHaveTextContent(/forecast starts from|at the origin/)
    expect(document.body.innerHTML).not.toMatch(HEX)
    // the page context names the commodity, the tab and the unit on screen
    expect(pageEntry(registry)).toMatchObject({ label: 'Price outlook — Corn · Outlook' })
    expect(pageEntry(registry)!.summary).toContain('unit landed PHP/t.')
  })

  it('switches the fan to USD/t: the Modeled chip and the landed caveat go, the budget follows the unit, and the page context follows the switch', async () => {
    const registry = renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    fireEvent.click(within(fan).getByRole('button', { name: 'USD/t' }))
    expect(within(fan).getByRole('button', { name: 'USD/t' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(fan).getByRole('img', { name: /^Corn in USD\/t: 6 observed months/ })).toBeInTheDocument()
    expect(within(fan).queryByText('Landed legs modeled')).toBeNull()
    expect(within(fan).queryByText(h.LANDED_NOTE)).toBeNull()
    expect(within(fan).getByText('Budget $178.0 /t')).toBeInTheDocument()
    expect(within(fan).getByText(corn.fans.usdT!.unit)).toBeInTheDocument()
    expect(pageEntry(registry)!.summary).toContain('unit USD/t.')
    noNaNPaths()
  })

  it('a line without a landed fan opens on USD/t; picking Landed PHP/t names what is missing instead of drawing an empty chart', async () => {
    served.corn = { ...corn, fans: { usdT: corn.fans.usdT, landedPhpT: null } }
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByRole('button', { name: 'USD/t' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(fan).getByRole('img')).toBeInTheDocument()
    fireEvent.click(within(fan).getByRole('button', { name: 'Landed PHP/t' }))
    expect(within(fan).getByText(h.NO_LANDED_TITLE)).toBeInTheDocument()
    expect(within(fan).getByText(h.NO_LANDED_TEXT)).toBeInTheDocument()
    expect(within(fan).queryByRole('img')).toBeNull()
    expect(within(fan).queryByText('Landed legs modeled')).toBeNull()
  })

  it('not computed: the server sentence in place of the fan, no unit switch, the track record at 0 of 24 and the untested chip; a view without an origin month names none', async () => {
    served.corn = noRun({ origin: '' })
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    expect(screen.getByText('Yellow corn')).toBeInTheDocument()
    expect(screen.queryByText(/· origin/)).toBeNull()
    expect(within(fan).getByText('No price forecast for Corn yet')).toBeInTheDocument()
    expect(within(fan).getByText(SRV.notComputed)).toBeInTheDocument()
    // the server's sentence carries no backticks: no code span is invented
    expect(fan.querySelector('code')).toBeNull()
    expect(within(fan).queryByRole('img')).toBeNull()
    expect(within(fan).queryByRole('group', { name: 'Fan unit' })).toBeNull()
    expect(screen.getByText('Track record building: 0 of 24 origins scored')).toBeInTheDocument()
    expect(screen.getByText(h.buildingText(24, 6))).toBeInTheDocument()
    expect(screen.getByText('h1–3 · Untested')).toBeInTheDocument()
    expect(screen.queryByText(/^run #/)).toBeNull()
    expect(screen.getByText('—')).toBeInTheDocument() // data through: no data yet
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('fewer than 96 months on sugar: the world-reference eyebrow over the server sentence', async () => {
    served.sugar = noRun({ asset: 'sugar', line: 'sugar', emptyReason: SRV.short, provenance: { source: 'proc_forecast_runs (no scored backtest of sugar)', asOf: corn.asOf, note: SRV.sugar } })
    renderPage('outlook', 'sugar')
    const fan = await panel('Twelve-month fan')
    expect(get).toHaveBeenCalledWith('/procurement/views/outlook', { params: { asset: 'sugar' } })
    expect(within(fan).getByText('ICE Sugar No. 11 — world reference; the domestic SRA millsite price is charted on Requirements › Drivers')).toBeInTheDocument()
    expect(within(fan).getByText('No price forecast for Sugar yet')).toBeInTheDocument()
    expect(within(fan).getByText(SRV.short)).toBeInTheDocument()
    expect(within(fan).queryByRole('img')).toBeNull()
    expect(screen.getByText('ICE Sugar No. 11 (SB)')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Run notes' })).getByText(SRV.sugar)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('Book ›')
  })

  it('sugar with a run: the ICE No. 11 USD/t fan under the world-reference eyebrow, and the landed switch says the regulated line has no landed fan by design', async () => {
    served.sugar = ready({
      asset: 'sugar',
      line: 'sugar',
      fans: { usdT: fanOf(1, 'USD/t (SB contract covering the month)', null), landedPhpT: null },
      regime: { ...REGIME, stocksToUseTercile: null, flags: [REGIME.flags[1]] },
      provenance: { source: 'proc_forecast_runs #8', asOf: '2026-10-30', modeled: false, note: note(SRV.lite, SRV.sugar, SRV.shownEts, SRV.usdBudget, SRV.sugarLanded) },
    })
    renderPage('outlook', 'sugar')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByText('ICE Sugar No. 11 — world reference; the domestic SRA millsite price is charted on Requirements › Drivers')).toBeInTheDocument()
    expect(within(fan).getByRole('img', { name: /^Sugar in USD\/t/ })).toBeInTheDocument()
    expect(within(fan).getByText('USD/t (SB contract covering the month)')).toBeInTheDocument()
    expect(within(fan).getByText(h.budgetMissing('usdT'))).toBeInTheDocument()
    fireEvent.click(within(fan).getByRole('button', { name: 'Landed PHP/t' }))
    expect(within(fan).getByText(h.noLandedText({ line: 'sugar' }))).toBeInTheDocument()
    expect(within(fan).queryByText(h.NO_LANDED_TEXT)).toBeNull()
    expect(within(screen.getByRole('list', { name: 'Run notes' })).getByText(SRV.sugarLanded)).toBeInTheDocument()
  })

  it('barley malt (the server’s view): no fan — the server sentence once, no origin, no gate chip and no track record, a cost build-up in their place', async () => {
    served.barley = malt()
    renderPage('outlook', 'barley')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByText('No price fan for Barley malt')).toBeInTheDocument()
    expect(within(fan).getByText(SRV.malt)).toBeInTheDocument()
    // the server's sentence already carries the line's note: it is not printed twice
    expect(document.body.textContent?.match(/US feed barley/g)).toHaveLength(1)
    expect(within(fan).queryByRole('img')).toBeNull()
    expect(screen.getByText('Barley malt')).toBeInTheDocument()
    expect(screen.queryByText(/· origin/)).toBeNull()
    expect(screen.queryByText(/^h1–3 · /)).toBeNull()
    expect(screen.queryByText(/Track record building|Untested/)).toBeNull()
    const rel = await panel('Reliability')
    expect(within(rel).getByText('No forecast to score')).toBeInTheDocument()
    expect(within(rel).getByText(h.noForecastText(malt()))).toBeInTheDocument()
    expect(screen.getAllByText('No listed future').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(h.NO_TERCILE_TEXT)).toBeInTheDocument()
    expect(screen.getByText('No error by regime scored yet.')).toBeInTheDocument()
    // no forecast, no origin: the regime is the market state as of the as-of, as on every line
    const regime = await panel('Regime')
    expect(within(regime).getByText('Market state as of 11 Nov 2026 · no forecast is run for this line')).toBeInTheDocument()
    expect(within(regime).getByText('No release or policy flag as of 11 Nov 2026.')).toBeInTheDocument()
    expect(within(regime).queryByText(h.REGIME_ERROR_NOTE)).toBeNull() // no error by regime scored: no caption either
    expect(document.body.textContent).not.toMatch(/at the origin|forecast starts from/)
  })

  it('barley malt (the fixture, a run id beside the sentence): the same no-forecast reading', async () => {
    renderPage('outlook', 'barley')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByText(barley.emptyReason!)).toBeInTheDocument()
    expect(within(fan).queryByText(/^No listed futures; the barley series/)).toBeNull()
    expect(screen.queryByText(/Track record building: 7 of 24/)).toBeNull()
    expect(screen.queryByText(/^h1–3 · /)).toBeNull()
    expect(within(await panel('Reliability')).getByText('No forecast to score')).toBeInTheDocument()
  })

  it('a run without a fan names both readings, the run line in its command, and the server note that tells them apart stays in the strip', async () => {
    for (const said of [SRV.noLive, SRV.noFan]) {
      served.corn = ready({ fans: { usdT: null, landedPhpT: null }, ensembleVersion: null, regime: { ...REGIME, enso: SRV.ensoNone, stocksToUseTercile: null }, provenance: { source: 'proc_forecast_runs #7', asOf: '2026-10-30', modeled: false, note: note(SRV.lite, SRV.shownEts, said, SRV.stuNone) } })
      renderPage('outlook')
      const fan = await panel('Twelve-month fan')
      expect(within(fan).getByText('No live fan yet')).toBeInTheDocument()
      expect(fan).toHaveTextContent('The backtest is stored (run #7), but no fan is served: no live vintage is stored yet, or the stored one holds none of the methods the fan shows (the run notes say which).')
      expect(fan).not.toHaveTextContent('but no live vintage is:')
      expect(within(fan).getByText('npm run proc:forecast -- line=corn', { selector: 'code' })).toBeInTheDocument()
      expect(within(fan).queryByRole('img')).toBeNull()
      expect(within(screen.getByRole('list', { name: 'Run notes' })).getByText(said)).toBeInTheDocument()
      // no ENSO series and no visible stocks-to-use vintage: the server's command, and both readings of the missing tercile
      const regime = await panel('Regime')
      expect(within(regime).getByText(SRV.ensoNone)).toBeInTheDocument()
      expect(within(regime).getByText(h.NO_TERCILE_TEXT)).toBeInTheDocument()
      expect(regime).not.toHaveTextContent('No WASDE stocks-to-use table for this commodity')
      cleanup()
    }
  })

  it('a no-live reason sent in emptyReason is printed under the same title, and the stored backtest keeps its scorecard', async () => {
    served.corn = { ...corn, emptyReason: SRV.noLive, fans: { usdT: null, landedPhpT: null } }
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByText('No live fan yet')).toBeInTheDocument()
    expect(within(fan).getByText(SRV.noLive)).toBeInTheDocument()
    cleanup()
    renderPage('scorecard')
    expect(within(await panel('Method leaderboard')).getByRole('table', { name: 'Method leaderboard' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Track record (hedgehog)' })).toBeInTheDocument()
  })

  it('a server reason beside a drawn fan is a visible note, never dropped', async () => {
    served.corn = { ...corn, emptyReason: 'the strip of Mar ’27 is stale (last settle 2026-10-28)' }
    renderPage('outlook')
    await panel('Twelve-month fan')
    expect(within(screen.getByRole('list', { name: 'Run notes' })).getByText('the strip of Mar ’27 is stale (last settle 2026-10-28)')).toBeInTheDocument()
    expect(screen.getAllByRole('img').length).toBeGreaterThan(0)
  })

  it('futures winning: a failed headline bucket and no row of the board passing reads as a finding with Not validated chips; track record building replaces the reliability tiles', async () => {
    const noPass = corn.leaderboard.map((r) => ({ ...r, dmP: r.dmP == null ? null : 0.4 }))
    served.corn = { ...corn, validation: 'failed', validationByBucket: FAILED, leaderboard: noPass, scoredOrigins: 12, trackRecordBuilding: true, reliability: { ...corn.reliability, sentence: null, rmse: null, band90: null, yearsAbove: null, yearsBelow: null } }
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    expect(within(fan).getByText(/^Pooled over h1–3, futures wins: no model on the leaderboard beat the futures curve .* — a finding, not a fault\./)).toBeInTheDocument()
    expect(within(within(fan).getByRole('group', { name: 'Promotion gate by horizon bucket' })).getAllByText(/Not validated$/)).toHaveLength(3)
    expect(within(fan).getByRole('img')).toBeInTheDocument()
    const rel = await panel('Reliability')
    expect(within(rel).getByText('Track record building: 12 of 24 origins scored')).toBeInTheDocument()
    expect(within(rel).queryByText('RMSE')).toBeNull()
  })

  it('the disagreement — the bucket’s lowest-rRMSE model fails while a runner-up passes — reads as such on the chip and in the finding, never as futures winning', async () => {
    served.corn = disagree()
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    const gates = within(fan).getByRole('group', { name: 'Promotion gate by horizon bucket' })
    const chip = within(gates).getByText('h1–3 · Not validated')
    expect(chip).toHaveAttribute('title', expect.stringMatching(/^h1–3, pooled over its horizons: the bucket's lowest-rRMSE model did not pass the gate \(a model with a higher rRMSE may still pass\)\./))
    expect(within(fan).getByText(/^Pooled over h1–3, Exponential smoothing \(ETS\) at rRMSE 0\.90 vs futures \(DM\/HLN p 0\.04, n 28\) passed the gate, while the bucket's lowest-rRMSE model did not\./)).toBeInTheDocument()
    expect(pageOwnText()).not.toMatch(/futures wins|no model (beat|has passed)/i)
    // the server's notes, in the strip, say what each horizon shows
    expect(within(screen.getByRole('list', { name: 'Run notes' })).getByText(SRV.shownEts)).toBeInTheDocument()
    for (const el of document.querySelectorAll('[title]')) expect(el.getAttribute('title')).not.toMatch(/futures wins|no model beat/i)
  })

  it('the mirror — a pooled pass while the fan is futures at every horizon — names the pass with the strong chip, ties nothing to the fan, and keeps the server’s pooled note in view', async () => {
    served.corn = mirror()
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    const chip = within(within(fan).getByRole('group', { name: 'Promotion gate by horizon bucket' })).getByText('h1–3 · Validated')
    expect(chip).toHaveAttribute('title', expect.stringContaining('The fan is chosen horizon by horizon, so a pooled pass does not by itself put a model on it.'))
    expect(within(fan).getByText(/^Pooled over h1–3, Exponential smoothing \(ETS\) at rRMSE 0\.90 vs futures \(DM\/HLN p 0\.04, n 28\) passed the gate\./)).toBeInTheDocument()
    expect(within(fan).getByText(h.FAN_RULE)).toBeInTheDocument()
    expect(pageOwnText()).not.toMatch(/a model beat the futures curve|the fan shows (a model|ets)/i)
    const notes = screen.getByRole('list', { name: 'Run notes' })
    expect(within(notes).getByText(SRV.failedThenUntested)).toBeInTheDocument()
    expect(within(notes).getByText(SRV.pooledEts)).toBeInTheDocument()
  })

  it('a fan without a budget, a futures strip or a scored coverage says so under the chart, no flag reads as no flag, and regime ids are worded', async () => {
    const bare = (f: NonNullable<OutlookView['fans']['usdT']>) => ({ ...f, budget: null, futuresStrip: null, realisedCoverage80: null })
    served.corn = {
      ...corn,
      fans: { usdT: bare(corn.fans.usdT!), landedPhpT: bare(corn.fans.landedPhpT!) },
      regime: { ...corn.regime, flags: [], errorByRegime: corn.regime.errorByRegime.map((r, i) => ({ ...r, regime: ['el_nino', 'la_nina', 'neutral'][i] })) },
    }
    renderPage('outlook')
    const fan = await panel('Twelve-month fan')
    const chart = within(fan).getByRole('img')
    expect(within(fan).getByText('Realised coverage of the 80% band: not scored yet.')).toBeInTheDocument()
    expect(within(fan).getByText('No PHP/t budget is stored for these months.')).toBeInTheDocument()
    expect(within(fan).getByText('No futures strip is served for these months.')).toBeInTheDocument()
    expect(within(chart).queryByText('Budget')).toBeNull()
    expect(within(fan).queryByText(/^Futures strip/)).toBeNull()
    fireEvent.click(within(fan).getByRole('button', { name: 'USD/t' }))
    expect(within(fan).getByText(h.budgetMissing('usdT'))).toBeInTheDocument()
    expect(fan).not.toHaveTextContent('No USD/t budget reference is stored')
    noNaNPaths()
    const regime = await panel('Regime')
    expect(within(regime).getByText('No release or policy flag as of 06 Nov 2026.')).toBeInTheDocument()
    expect(within(regime).queryByRole('list', { name: 'Release and policy flags' })).toBeNull()
    const table = within(regime).getByRole('table', { name: 'Backtest error by ENSO regime' })
    for (const label of ['El Niño', 'La Niña', 'Neutral']) expect(within(table).getByText(label)).toBeInTheDocument()
    expect(within(table).queryByText('el_nino')).toBeNull()
    // the regime footer names its sources, never a data-through date (an as-of is not an observation)
    expect(regime.querySelector('footer')).not.toHaveTextContent('data through')
  })

  it('labels the regime as the market state as of the as-of, read after the forecast origin, never the state the forecast starts from', async () => {
    // views.test.ts 'a stored backtest and live vintage': the live origin is Oct ’26, the view is read on 11 Nov 2026 (WASDE-677 of 10 Nov in the flags)
    served.corn = ready()
    renderPage('outlook')
    const regime = await panel('Regime')
    expect(within(regime).getByText('Market state as of 11 Nov 2026 · after the Oct ’26 forecast origin')).toBeInTheDocument()
    const footer = regime.querySelector('footer')!
    expect(footer).toHaveTextContent('ENSO state, WASDE stocks-to-use and the release calendar, read as of 11 Nov 2026')
    expect(footer).not.toHaveTextContent('data through')
    for (const f of REGIME.flags) expect(within(regime).getByText(f)).toBeInTheDocument()
    expect(within(regime).getByText(h.REGIME_ERROR_NOTE)).toBeInTheDocument()
    expect(regime).not.toHaveTextContent(/forecast starts from|at the origin|release calendar at/)
    // the helpers, PURE: the origin is named only when it precedes the as-of month; no listed future, no forecast
    expect(h.regimeEyebrow({ asset: 'corn', asOf: '2026-11-13', origin: '2026-10' })).toBe('Market state as of 13 Nov 2026 · after the Oct ’26 forecast origin')
    expect(h.regimeEyebrow({ asset: 'corn', asOf: '2026-11-13', origin: '2026-11' })).toBe('Market state as of 13 Nov 2026')
    expect(h.regimeEyebrow({ asset: 'corn', asOf: '2026-11-13', origin: '' })).toBe('Market state as of 13 Nov 2026')
    expect(h.regimeEyebrow({ asset: 'barley', asOf: '2026-11-13', origin: '2026-10' })).toBe('Market state as of 13 Nov 2026 · no forecast is run for this line')
    expect(h.noRegimeFlagText({ asOf: '2026-11-13' })).toBe('No release or policy flag as of 13 Nov 2026.')
  })

  it('prints every server note visibly, the lite-mode sentence among them', async () => {
    served.corn = { ...corn, provenance: { ...corn.provenance, note: `${SRV.lite} · Landed PHP/t is the USD/t fan through the stored legs` } }
    renderPage('outlook')
    await panel('Twelve-month fan')
    const notes = screen.getByRole('list', { name: 'Run notes' })
    expect(within(notes).getAllByRole('listitem').map((li) => li.textContent)).toEqual([SRV.lite, 'Landed PHP/t is the USD/t fan through the stored legs'])
  })
})

describe('Scorecard tab', () => {
  const lb = corn.leaderboard
  const shuffled: LeaderboardRow[] = [lb[6], lb[2], lb[7], lb[0], lb[4], lb[1], lb[5], lb[3]]
  const threeBuckets: FvaStep[] = (['h1-3', 'h4-6', 'h7-12'] as const).flatMap((bucket, b) => corn.fva.filter((s) => s.bucket === 'h1-3').map((s) => ({ ...s, bucket, value: s.value == null ? null : s.value + b })))

  it('shows the skill heatmap with 12 horizons, a grid the view does not serve as a sentence, the leaderboard by rRMSE with the row under 24 origins withheld and last, the value added and the hedgehog', async () => {
    served.corn = { ...corn, leaderboard: shuffled }
    const registry = renderPage('scorecard')
    const skill = await panel('Skill by horizon')
    const heat = within(skill).getByRole('table', { name: /^Relative RMSE by horizon vs the futures-implied path/ })
    expect(within(heat).getAllByRole('columnheader')).toHaveLength(1 + 12)
    expect(within(heat).getByRole('rowheader', { name: 'Corn · USD/t' })).toBeInTheDocument()
    expect(within(skill).getByText("Pooled over h1–3, Ensemble at rRMSE 0.93 vs futures (DM/HLN p 0.07, n 94) passed the gate. Pooled over h4–6 and h7–12, each bucket's lowest-rRMSE model did not pass the gate.")).toBeInTheDocument()
    // CRPS skill vs futures is not in the fixture: a sentence naming what is served
    fireEvent.click(within(skill).getByRole('button', { name: 'CRPS skill' }))
    expect(within(skill).getByText('No CRPS skill vs futures grid is served')).toBeInTheDocument()
    expect(within(skill).getByText('The view serves rRMSE vs futures, CRPS skill vs no-change.')).toBeInTheDocument()
    fireEvent.click(within(skill).getByRole('button', { name: 'vs no-change' }))
    expect(within(skill).getByRole('table', { name: /^CRPS skill by horizon vs the no-change forecast/ })).toBeInTheDocument()
    // the leaderboard: sorted by rRMSE vs futures whatever order the server sent; chronos (12 origins) shows n only, last
    const table = within(await panel('Method leaderboard')).getByRole('table', { name: 'Method leaderboard' })
    const rows = boardRows(table)
    expect(rows.map((r) => r.method)).toEqual(['ensemble', 'lgbm', 'arimax', 'theta', 'ets', 'futures', 'naive', 'chronos'])
    expect(rows.at(-1)!.cells).toEqual(['—', '—', '—', '—', '—', '—', '12'])
    expect(rows[0].cells[0]).toBe('0.93 [0.88, 0.98]')
    expect(within(table).getByRole('columnheader', { name: /rRMSE vs futures/ })).toHaveAttribute('aria-sort', 'ascending')
    expect(within(table).getByText('Before release')).toBeInTheDocument()
    expect(within(table).queryByText(/0\.96/)).toBeNull()
    expect(screen.getByText('A row scored over fewer than 24 origins shows n only: its figures are withheld until its own count reaches 24.')).toBeInTheDocument()
    expect(screen.getByText(h.OVERLAP_NOTE)).toBeInTheDocument()
    // licences sit under the table, grouped in the table's order, never as a column the table cannot fit
    expect(within(table).queryByRole('columnheader', { name: /Licence/ })).toBeNull()
    expect(screen.getByText('Licences: n/a — ensemble, futures, naive; MIT (LightGBM) / Apache-2.0 (xgboost fallback) — lgbm; Apache-2.0 (statsforecast) / BSD-3 (statsmodels, lite) — arimax, theta, ets; Apache-2.0 — chronos.')).toBeInTheDocument()
    expect(screen.queryByText(/No Chronos-2 row/)).toBeNull()
    // value added and the hedgehog, which says what it holds
    expect(screen.getByRole('img', { name: /^Forecast value added, h1-3, MAE in USD\/t: Naive 9\.8 → Futures 8\.1/ })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Value-added horizon bucket' })).toBeNull()
    expect(screen.getByRole('img', { name: '3 forecast vintages (the latest backtest vintages, at most 60, and every live vintage) against the realised path, Jan ’26 to May ’27' })).toBeInTheDocument()
    expect(screen.getByText('3 forecast vintages (P50 paths)')).toBeInTheDocument()
    expect(screen.getByText('P50 paths of up to 60 latest backtest vintages and every live vintage · USD/t')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Every (past )?forecast vintage/)
    noNaNPaths()
    expect(document.body.innerHTML).not.toMatch(HEX)
    expect(pageEntry(registry)).toMatchObject({ label: 'Price outlook — Corn · Scorecard' })
  })

  it('switches the value-added bucket when the run serves three, says when no Chronos-2 row exists, and words the track-record sentence at its horizon', async () => {
    served.corn = { ...corn, fva: threeBuckets, leaderboard: lb.filter((r) => r.method !== 'chronos'), scoredOrigins: 12, trackRecordBuilding: true }
    renderPage('scorecard')
    const fva = await panel('Forecast value added')
    const buckets = within(fva).getByRole('group', { name: 'Value-added horizon bucket' })
    expect(within(buckets).getAllByRole('button').map((b) => b.textContent)).toEqual(['h1–3', 'h4–6', 'h7–12'])
    expect(within(buckets).getByRole('button', { name: 'h1–3' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(buckets).getByRole('button', { name: 'h7–12' }))
    expect(within(fva).getByRole('img', { name: /^Forecast value added, h7-12, MAE in USD\/t: Naive 11\.8/ })).toBeInTheDocument()
    expect(within(fva).getByText(h.FVA_NOTE)).toBeInTheDocument()
    expect(screen.getByText('No Chronos-2 row: the foundation model was not run.')).toBeInTheDocument()
    expect(screen.getByText('Track record building: 12 of 24 origins scored at h = 6 — a model is promoted only at a horizon with at least 24 scored origins.')).toBeInTheDocument()
    expect(screen.queryByText(/withheld/)).toBeNull() // every row of this board is scored over 94 origins
  })

  it('track record building (the server’s view at 10 origins): every heatmap cell and leaderboard row shows n only — no skill figure on the page', async () => {
    served.corn = building()
    renderPage('scorecard')
    const skill = await panel('Skill by horizon')
    const heat = within(skill).getByRole('table', { name: /^Relative RMSE by horizon/ })
    expect(within(heat).getAllByRole('cell').map((c) => c.textContent)).toEqual(H12.map(() => 'n 10'))
    expect(within(skill).getByText('Untested in every horizon bucket: fewer than 24 scored origins or no test result yet.')).toBeInTheDocument()
    const table = within(await panel('Method leaderboard')).getByRole('table', { name: 'Method leaderboard' })
    const rows = boardRows(table)
    expect(rows.map((r) => r.method)).toEqual(['ets', 'ensemble', 'futures', 'naive'])
    for (const r of rows) expect(r.cells).toEqual(['—', '—', '—', '—', '—', '—', '10'])
    expect(within(table).queryByText(/\d\.\d/)).toBeNull() // no decimal figure anywhere in the table
    expect(screen.getByText('Track record building: 10 of 24 origins scored at h = 6 — a model is promoted only at a horizon with at least 24 scored origins.')).toBeInTheDocument()
    cleanup()
    renderPage('outlook')
    const rel = await panel('Reliability')
    expect(within(rel).getByText('Track record building: 10 of 24 origins scored')).toBeInTheDocument()
    expect(within(rel).getByText(h.buildingText(24, 6))).toBeInTheDocument()
    expect(rel).not.toHaveTextContent('No reliability or skill figure is shown')
  })

  it('the ready server view’s thin tail: h8–h12 (23 … 19 origins) show n only beside the scored horizons', async () => {
    served.corn = ready()
    renderPage('scorecard')
    const heat = within(await panel('Skill by horizon')).getByRole('table', { name: /^Relative RMSE by horizon/ })
    expect(within(heat).getAllByRole('cell').map((c) => c.textContent?.replace(/(ns|nt)$/, ''))).toEqual(['0.95', '0.95', '0.85', '1.05', '1.05', '1.05', '1.05', 'n 23', 'n 22', 'n 21', 'n 20', 'n 19'])
  })

  it('a line without a run keeps the cross-line skill panel and puts one state panel in place of the leaderboard, value added and hedgehog', async () => {
    served.corn = noRun({ skill: corn.skill.map((g) => ({ ...g, cells: g.cells.map((c) => ({ ...c, line: 'milling_wheat' as const })) })) })
    renderPage('scorecard')
    const skill = await panel('Skill by horizon')
    expect(within(skill).getByRole('rowheader', { name: 'Milling wheat · USD/t' })).toBeInTheDocument()
    const state = await panel('Method leaderboard')
    expect(within(state).getByText('No price forecast for Corn yet')).toBeInTheDocument()
    expect(within(state).getByText('Track record: 0 of 24 origins scored. The value-added stairstep and the hedgehog follow the backtest.')).toBeInTheDocument()
    expect(within(state).queryByRole('table')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Forecast value added' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Track record (hedgehog)' })).toBeNull()
  })

  it('barley malt on the Scorecard: the cross-line heatmap stays, the gate and the track record give way to the no-forecast sentence', async () => {
    served.barley = malt()
    renderPage('scorecard', 'barley')
    const skill = await panel('Skill by horizon')
    expect(within(skill).getByRole('rowheader', { name: 'Corn · USD/t' })).toBeInTheDocument()
    expect(within(skill).queryByRole('group', { name: 'Promotion gate by horizon bucket' })).toBeNull()
    expect(within(skill).getByText(h.noForecastText(malt()))).toBeInTheDocument()
    const state = await panel('Method leaderboard')
    expect(within(state).getByText('No price fan for Barley malt')).toBeInTheDocument()
    expect(within(state).getByText(SRV.malt)).toBeInTheDocument()
    expect(screen.queryByText(/Track record|follow the backtest|Untested/)).toBeNull()
  })

  it('a run without vintages says so in place of the hedgehog', async () => {
    served.corn = { ...corn, hedgehog: { dates: [], realised: [], vintages: [] } }
    renderPage('scorecard')
    const hh = await panel('Track record (hedgehog)')
    expect(within(hh).getByText('No forecast vintage yet: each backtest origin and each live forecast adds one P50 path here.')).toBeInTheDocument()
    expect(within(hh).queryByRole('img')).toBeNull()
  })
})

describe('refusals', () => {
  it('module switched off on the server: the switched-off state, no strip', async () => {
    failure = Object.assign(new Error('Request failed with status code 403'), { response: { status: 403, data: { status: 'module_disabled', module: 'procurement', message: 'Commodity Procurement is switched off in Settings → Modules' } } })
    renderPage('outlook')
    expect(await screen.findByText('Commodity Procurement is switched off')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Twelve-month fan' })).toBeNull()
  })

  it('a server error is an error note with its message and a retry; a 200 body that is not an outlook view — or lacks a key the page reads — is refused, never a crash', async () => {
    failure = Object.assign(new Error('Request failed with status code 500'), { response: { status: 500, data: { error: 'internal', message: 'outlook view failed: no such table proc_forecast_runs' } } })
    renderPage('outlook')
    expect(await screen.findByRole('alert')).toHaveTextContent('outlook view failed: no such table proc_forecast_runs')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    cleanup()
    failure = null
    served.corn = { status: 'ok' }
    renderPage('outlook')
    expect(await screen.findByRole('alert')).toHaveTextContent('The server answered without an outlook view')
    const v = ready()
    for (const broken of [Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'provenance')), { ...v, validationByBucket: undefined }, { ...v, regime: { ...v.regime, flags: undefined } }]) {
      cleanup()
      served.corn = broken
      for (const tab of ['outlook', 'scorecard'] as const) {
        renderPage(tab)
        expect(await screen.findByRole('alert')).toHaveTextContent('The server answered without an outlook view')
        cleanup()
      }
    }
  })
})
