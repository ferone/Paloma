// The procurement block provider (Stage 10, S10-1; data/scratch/stage10/facts.md decisions 1–8) on
// in-memory databases: the block names per route (each base path, a tab path, an unknown path), the
// module switch, the group pages ignoring the asset, an asset without a line (its asset blocks; a
// group block on its page still built), the 1,300-character cap, the allowed URLs (cited and
// printed; a URL leaving with the line it backs), MODELED and DEMO wording, 'Track record building'
// below 24 scored origins, an empty database naming each fix, serverBlocks reaching the provider,
// release cuts that never read a vintage — or a late row of one — before its publication, the data
// dates that do not move with the clock, each view read at most once per call, every line of a
// multi-line asset in its own rows (the seeded wheat and sugar, and a hand-built three-line view with
// long cards and chips), the overview's next actions and regime kept, and no fetch, child process
// or write. The seeded database is the procurement demo seed (server/procurement/seed-demo.ts, the
// e2e's) plus one strategy run, with WASDE, PSD and GAIN rows inserted by hand.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PERSONA, DEFAULT_POLICY, PROC_COMMODITIES, commoditiesForAsset, monthRange, type ProcCommodityId } from '../../shared/procurement.js'
import type { FanView, OutlookView, StrategyView } from '../../shared/procurement-views.js'
import type { ReleaseRow } from '../../shared/procurement/releases.js'
import { UNIVERSE, type AssetId } from '../../shared/universe.js'
import { serverBlocks } from '../ai/assistant/context.js'
import type { ContextBlock } from '../ai/context.js'
import { getDb, useTestDb } from '../db/client.js'
import type { JobContext } from '../jobs/registry.js'
import { setEnabledModules } from '../lib/modules.js'
import {
  PROC_ALLOWED_URLS,
  PROC_BLOCK_MAX_CHARS,
  PROC_BLOCK_NAMES,
  PROC_ROUTE_BLOCKS,
  cotPositioningBlock,
  fitBlockText,
  forecastScorecardBlock,
  freightFxBlock,
  gainExcerptsBlock,
  isProcAllowedUrl,
  noLineBlock,
  policyStatusBlock,
  pricesCurveBlock,
  procPageOf,
  procurementBlocks,
  readWasdeBalance,
  recommendationsBlock,
  withFix,
  type ProcPage,
} from './ai-blocks.js'
import { upsertDocument, upsertReleases } from './data/repo.js'
import { GAIN_DOWNLOAD_URL } from './data/gain.js'
import { seedDemo } from './seed-demo.js'
import { getRecommendation } from './strategy/repo.js'
import { runStrategy } from './strategy/service.js'
import * as views from './views.js'

// Every child-process entry point is wrapped: the provider must reach none of them.
const spawned = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const record =
    <T extends (...args: never[]) => unknown>(name: string, fn: T): T =>
    ((...args: Parameters<T>) => {
      spawned.calls.push(`${name} ${String(args[0])}`)
      return fn(...args)
    }) as T
  return {
    ...actual,
    spawn: record('spawn', actual.spawn),
    spawnSync: record('spawnSync', actual.spawnSync),
    exec: record('exec', actual.exec),
    execSync: record('execSync', actual.execSync),
    execFile: record('execFile', actual.execFile),
    execFileSync: record('execFileSync', actual.execFileSync),
    fork: record('fork', actual.fork),
  }
})

// The five page views, counted (each one is read at most once per provider call).
vi.mock('./views.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./views.js')>()
  return {
    ...actual,
    overviewView: vi.fn(actual.overviewView),
    bookView: vi.fn(actual.bookView),
    requirementsView: vi.fn(actual.requirementsView),
    outlookView: vi.fn(actual.outlookView),
    strategyView: vi.fn(actual.strategyView),
  }
})

const AS_OF = '2026-11-12'
const CLOCK = '2026-11-12T03:00:00Z'
const NOOP: JobContext = { progress() {}, log() {}, runId: null }
const PROC_ASSETS: AssetId[] = ['corn', 'wheat', 'soymeal', 'sugar', 'barley']
const ROUTES: Record<ProcPage, string> = {
  overview: '/procurement',
  book: '/procurement/book',
  requirements: '/procurement/requirements',
  outlook: '/procurement/outlook',
  strategy: '/procurement/strategy',
}
/** Every route the analyst may send, tabs included, with the assets that page reads. */
const ALL_CALLS: [string, AssetId][] = [
  ['/procurement', 'corn'],
  ['/procurement/report', 'corn'],
  ['/procurement/book/coverage', 'corn'],
  ...PROC_ASSETS.flatMap((a): [string, AssetId][] => [
    ['/procurement/requirements/drivers', a],
    ['/procurement/outlook/scorecard', a],
    ['/procurement/strategy/evidence', a],
  ]),
]
/** How a reason names its fix: a command, a job, a Data Center path, an API write, the user action, or that none fills it. */
const NAMES_FIX = /npm run|Data Center|procurement\.[a-z.]+|macro\.refresh|no job fills|No command fills|proc:seed-demo|enter (?:the supplier contract|plan volumes|contracts)|commodity switch/
const namesOf = (page: ProcPage): string[] => PROC_ROUTE_BLOCKS[page].map((k) => PROC_BLOCK_NAMES[k])
const blockOf = (blocks: readonly ContextBlock[], name: string): ContextBlock => {
  const b = blocks.find((x) => x.name === name)
  if (!b) throw new Error(`no block ${name}`)
  return b
}
const totalChanges = (): number => (getDb().prepare('SELECT total_changes() AS n').get() as { n: number }).n
const viewMocks = () => ({
  overview: vi.mocked(views.overviewView),
  book: vi.mocked(views.bookView),
  requirements: vi.mocked(views.requirementsView),
  outlook: vi.mocked(views.outlookView),
  strategy: vi.mocked(views.strategyView),
})
const clearViewCalls = (): void => Object.values(viewMocks()).forEach((m) => m.mockClear())
/** Every URL written inside a block text (trailing punctuation dropped). */
const printedUrls = (text: string): string[] => [...text.matchAll(/https?:\/\/[^\s)]+/g)].map((m) => m[0].replace(/[.,;:]+$/, ''))
/** The body rows of a block (its head line dropped). */
const bodyOf = (b: ContextBlock): string[] => b.text.split('\n').slice(1)
const labelOf = (line: ProcCommodityId): string => PROC_COMMODITIES[line].label

// ---------------------------------------------------------------------------
// Hand-inserted releases and documents
// ---------------------------------------------------------------------------

const wasdeRow = (attribute: string, region: string, vintage: string, pub: string, values: [number, number], unit: string): ReleaseRow[] =>
  (['2025/26', '2026/27'] as const).map((marketYear, i) => ({
    source: 'wasde',
    report: 'WASDE',
    seriesKey: `WASDE:Corn:${region}:${attribute}`,
    effectiveDate: i === 0 ? '2025-09-01' : '2026-09-01',
    pubTimestamp: pub,
    vintage,
    value: values[i],
    unit,
    meta: { marketYear, projEstFlag: i === 0 ? 'Est.' : 'Proj.' },
  }))

/** WASDE-676 (October) and -677 (November) of the corn tables, and a -678 stamped after the test clock that must stay invisible. */
function insertWasde(): void {
  const vintages: [string, string, number][] = [
    ['676', '2026-10-09T17:00:00Z', 0],
    ['677', '2026-11-10T17:00:00Z', 1],
    ['678', '2026-12-10T17:00:00Z', 2],
  ]
  for (const [vintage, pub, k] of vintages) {
    const late = k === 2
    upsertReleases([
      ...wasdeRow('Production', 'United States', vintage, pub, [16964, late ? 99_999 : 15_893 + 141 * (1 - k)], 'Million Bushels'),
      ...wasdeRow('Ending Stocks', 'United States', vintage, pub, [2095, late ? 9_999 : 1_758 + 91 * (1 - k)], 'Million Bushels'),
      ...wasdeRow('StocksToUse', 'United States', vintage, pub, [0.1273, late ? 0.5 : 0.1082], 'ratio'),
      ...wasdeRow('Avg. Farm Price', 'United States', vintage, pub, [4.16, late ? 9.9 : 4.6], '$/bu'),
      ...wasdeRow('Ending Stocks', 'World', vintage, pub, [308.31, late ? 999 : 281.94], 'Million Metric Tons'),
    ])
  }
}

const psdRow = (attribute: string, vintage: string, pub: string, value: number): ReleaseRow => ({
  source: 'psd',
  report: 'PSD',
  seriesKey: `PSD:0440000:RP:${attribute}`,
  effectiveDate: '2026-01-01',
  pubTimestamp: pub,
  vintage,
  value,
  unit: '(1000 MT)',
  meta: { marketYear: 2026, marketYearLabel: '2026/27' },
})

/** Philippine corn 2026/27: two published vintages (imports revised 3,100 → 3,000) and a December one stamped after the clock. */
function insertPsd(): void {
  upsertReleases([
    psdRow('Imports', '2026-10', '2026-10-09T17:00:00Z', 3100),
    psdRow('Imports', '2026-11', '2026-11-10T17:00:00Z', 3000),
    psdRow('Imports', '2026-12', '2026-12-10T17:00:00Z', 777),
    psdRow('Production', '2026-11', '2026-11-10T17:00:00Z', 7850),
    psdRow('Ending Stocks', '2026-11', '2026-11-10T17:00:00Z', 334),
  ])
}

const SHA = (c: string): string => c.repeat(64)
/** Three GAIN reports: the download endpoint's URL (not cited), one under the GAIN landing page (cited) and a foreign URL (never cited). */
const GAIN_DOCS = [
  { docKey: 'gain:RP2026-0030', title: 'Philippines: Grain and Feed Update (GAIN RP2026-0030)', url: `${GAIN_DOWNLOAD_URL}?fileName=Grain%20and%20Feed%20Update_Manila_Philippines_RP2026-0030.pdf`, publishedAt: '2026-09-23', excerpt: 'Post forecasts corn imports at 3.1 million metric tons in MY 2026/27 as feed demand recovers.' },
  { docKey: 'gain:RP2026-0029', title: 'Philippines: Poultry and Products Annual (GAIN RP2026-0029)', url: 'https://gain.fas.usda.gov/Recent%20GAIN%20Publications/RP2026-0029.pdf', publishedAt: '2026-09-17', excerpt: 'Post forecasts higher chicken meat production in 2027 as integrators expand.' },
  { docKey: 'gain:RP2026-0013', title: 'Philippines: Sugar Annual (GAIN RP2026-0013)', url: 'https://example.org/not-a-source/RP2026-0013.pdf', publishedAt: '2026-04-29', excerpt: 'Raw sugar production is forecast to fall on El Niño dryness.' },
]
function insertGain(): void {
  GAIN_DOCS.forEach((d, i) => upsertDocument({ source: 'gain', ...d, sha256: SHA('abc'[i]), pages: 10, text: d.excerpt, fetchedAt: '2026-11-11T00:00:00Z' }))
}

// ---------------------------------------------------------------------------
// Pure helpers and builders
// ---------------------------------------------------------------------------

describe('routes, names and the text contract (pure)', () => {
  it('a route resolves to its page on a segment boundary: base paths, tabs, query and hash dropped, an unknown path the overview', () => {
    expect(procPageOf('/procurement')).toBe('overview')
    expect(procPageOf('/procurement/')).toBe('overview')
    expect(procPageOf('/procurement/report')).toBe('overview')
    expect(procPageOf('/procurement/book')).toBe('book')
    expect(procPageOf('/procurement/book/coverage?asset=corn#x')).toBe('book')
    expect(procPageOf('/procurement/requirements/drivers')).toBe('requirements')
    expect(procPageOf('/procurement/outlook/scorecard')).toBe('outlook')
    expect(procPageOf('/procurement/strategy/landed-cost?asset=wheat')).toBe('strategy')
    expect(procPageOf('/procurement/strategyx')).toBe('overview')
    expect(procPageOf('/procurement/nowhere/at/all')).toBe('overview')
  })

  it('the blocks of each page are decision 4’s, in order', () => {
    expect(namesOf('overview')).toEqual(['Procurement overview', 'Policy status', 'Freight & FX'])
    expect(namesOf('book')).toEqual(['Book exposure', 'Policy status', 'Freight & FX'])
    expect(namesOf('requirements')).toEqual(['Requirements & coverage', 'PSD Philippines balance', 'GAIN excerpts'])
    expect(namesOf('outlook')).toEqual(['Prices & curve', 'Forecast scorecard', 'WASDE balance', 'PSD Philippines balance', 'COT positioning', 'Freight & FX'])
    expect(namesOf('strategy')).toEqual(['Recommendations', 'Requirements & coverage', 'Prices & curve', 'Seasonality & windows', 'Landed cost', 'Cost at risk', 'WASDE balance', 'COT positioning'])
  })

  it('an overflowing block drops whole trailing lines and says how many, within the cap; a single long line is cut at a word', () => {
    const lines = ['HEAD — scope, data through 2026-11-12', ...Array.from({ length: 40 }, (_, i) => `Line ${i}: figure 1,234,567.89 and ₱4.2B over the months 2026-11 → 2027-10.`)]
    const text = fitBlockText(lines, 600)
    expect(text.length).toBeLessThanOrEqual(600)
    const out = text.split('\n')
    expect(out.at(-1)).toMatch(/^\(… \d+ more lines on the page\)$/)
    const dropped = Number(/(\d+) more/.exec(out.at(-1)!)![1])
    expect(out.length - 1 + dropped).toBe(lines.length)
    for (const l of out.slice(0, -1)) expect(lines).toContain(l)
    expect(fitBlockText(['short', 'two'], 600)).toBe('short\ntwo')
    // Decision 5's marker word for word, one dropped line included.
    expect(fitBlockText(['HEAD', 'x'.repeat(40), 'y'.repeat(40)], 80)).toBe(`HEAD\n${'x'.repeat(40)}\n(… 1 more lines on the page)`)
    const one = fitBlockText([`${'word '.repeat(400)}12,345.67`], 100)
    expect(one.length).toBeLessThanOrEqual(100)
    expect(one.endsWith('…')).toBe(true)
    expect(one).not.toMatch(/\d…$/)
  })

  it('URLs: the landing pages and the pages under them are allowed, anything else never', () => {
    for (const u of PROC_ALLOWED_URLS) expect(isProcAllowedUrl(u)).toBe(true)
    expect(isProcAllowedUrl('https://gain.fas.usda.gov/Recent%20GAIN%20Publications/x.pdf')).toBe(true)
    expect(isProcAllowedUrl('https://www.usda.gov/oce/commodity/wasde/wasde1126.pdf')).toBe(true)
    expect(isProcAllowedUrl('https://www.usda.gov/oce/commodity/wasdefake')).toBe(false)
    expect(isProcAllowedUrl('https://gain.fas.usda.gov.example.org/')).toBe(false)
    expect(isProcAllowedUrl(`${GAIN_DOWNLOAD_URL}?fileName=x.pdf`)).toBe(false)
    expect(isProcAllowedUrl('https://publicreporting.cftc.gov/resource/72hh-3qpy.json')).toBe(false)
    expect(isProcAllowedUrl(null)).toBe(false)
  })

  it('a not-available reason keeps the fix it names and gains one when it names none; an asset without a line reads decision 4’s sentence', () => {
    expect(withFix('No PSD corn balance is stored — npm run proc:data -- source=psd', 'X')).toBe('No PSD corn balance is stored — npm run proc:data -- source=psd')
    expect(withFix('needs 96 months of contract history; 95 available.', 'npm run proc:backtest -- line=sugar')).toBe('needs 96 months of contract history; 95 available — npm run proc:backtest -- line=sugar')
    expect(noLineBlock('Prices & curve', 'gold')).toEqual({ name: 'Prices & curve', present: false, asOf: null, text: 'PRICES & CURVE: not available (Gold has no procurement requirement line; the commodity switch picks one).', urls: [] })
  })
})

/** An Outlook view with a futures fan at origin 2026-10 (history 2026-05 → 2026-10, twelve forecast months). */
function outlook(over: Partial<OutlookView> = {}): OutlookView {
  const dates = [...monthRange('2026-05', 6), ...monthRange('2026-11', 12)]
  const ahead = (f: (i: number) => number): (number | null)[] => [...Array.from({ length: 6 }, () => null), ...Array.from({ length: 12 }, (_, i) => f(i))]
  const fan: FanView = {
    dates,
    history: [180, 181, 182, 183, 184, 187, ...Array.from({ length: 12 }, () => null)],
    forecast: { p10: ahead((i) => 168 - i), p25: ahead((i) => 172 - i), p50: ahead((i) => 176 + i), p75: ahead((i) => 180 + i), p90: ahead((i) => 184 + i) },
    futuresStrip: ahead((i) => 177 + i),
    budget: null,
    unit: 'USD/t (ZC contract covering the month)',
    realisedCoverage80: { hit: 80, n: 100 },
  }
  return {
    persona: 'desk',
    authenticated: false,
    asset: 'corn',
    line: 'corn',
    asOf: AS_OF,
    origin: '2026-10',
    dataThrough: '2026-10-30',
    ensembleVersion: 'ensemble@lite',
    runId: 3,
    validation: 'untested',
    validationByBucket: { h1: 'untested', 'h1-3': 'untested', 'h4-6': 'untested', 'h7-12': 'untested', all: 'untested' },
    fans: { usdT: fan, landedPhpT: null },
    skill: [],
    leaderboard: [{ method: 'futures', family: 'futures', rrmseVsFutures: 1, ci: null, crpsSkill: 0, coverage80: 0.8, coverage90: 0.9, winkler90: 70, hitRate: 0.7, ptP: 0.01, dmP: null, n: 10, cleanWindow: true, licence: 'n/a' }],
    fva: [],
    hedgehog: { dates: [], realised: [], vintages: [] },
    reliability: { sentence: null, rmse: null, band90: null, h: 6, yearsAbove: null, yearsBelow: null },
    regime: { enso: 'Neutral (ONI +0.10, ASO 2026)', stocksToUseTercile: 'mid', flags: ['WASDE: next WASDE-678 2026-12-10T17:00:00Z'], errorByRegime: [] },
    scoredOrigins: 10,
    requiredOrigins: 24,
    trackRecordBuilding: true,
    emptyReason: null,
    provenance: {
      source: 'proc_forecast_runs #3',
      asOf: '2026-10-30',
      modeled: false,
      note: 'The promotion gate is untested at every horizon (fewer than 24 scored origins or no evidence): the fan is the futures-implied benchmark with its own bands · landed PHP/t fan not built: no budget USD/PHP rate',
    },
    ...over,
  }
}

/**
 * A three-line Strategy view (sugar's lines) built from a real one: every line has twelve layered cards
 * with long texts and counter-arguments, and long dated value and carry chips (the overflow stress case).
 */
function stressView(base: StrategyView): StrategyView {
  const template = base.recommendations[0]
  if (!template) throw new Error('stressView: the base view holds no card')
  const lines = commoditiesForAsset('sugar')
  const long = (head: string): string => `${head}: ${Array.from({ length: 14 }, (_, i) => `clause ${i + 1} holds 1,234.5 USD/t over ${i + 2} months`).join('; ')}`
  const recommendations = lines.flatMap((line, li) =>
    monthRange('2026-11', 12).map((month, k) => ({
      ...template,
      id: 1000 + 100 * li + k,
      runId: 50 + li,
      asset: 'sugar' as const,
      line,
      deliveryMonth: month,
      action: 'layer' as const,
      sizeT: 1000 + k,
      clips: [],
      approvalId: null,
      text: long(`Layer in ${1000 + k} t for ${month}`),
      counterArgument: long(`The case against ${line} ${month}`),
      evidence: [
        { kind: 'value' as const, label: 'SB 4-year inflation-adjusted percentile', value: long('35th percentile'), asOf: '2026-11-05', stance: 'neutral' as const, modeled: false, source: 'test' },
        { kind: 'carry' as const, label: 'Carry (curve vs physical carry)', value: long('spread'), asOf: '2026-11-05', stance: 'contradicts' as const, modeled: true, source: 'test' },
      ],
    })),
  )
  return {
    ...base,
    asset: 'sugar',
    line: 'sugar',
    lines,
    runId: 50,
    recommendations,
    carry: null,
    provenance: { ...base.provenance, source: `proc_strategy_runs ${lines.map((l, i) => `#${50 + i} (${l} 2026-11-12)`).join(', ')} · proc_recommendations` },
  }
}

describe('the outlook builders (pure, a view in, a block out)', () => {
  it('Forecast scorecard: fewer than 24 scored origins reads Track record building, dated by the run’s data; the clock-relative release flags stay out', () => {
    const b = forecastScorecardBlock(outlook())
    expect(b).toMatchObject({ name: 'Forecast scorecard', present: true, asOf: '2026-10-30' })
    expect(b.text.split('\n')[0]).toBe('FORECAST SCORECARD — Corn (run line Yellow corn), data through 2026-10-30')
    expect(b.text).toContain('Track record building: 10 of 24 origins scored at h = 6')
    expect(b.text).toContain('The promotion gate is untested at every horizon')
    expect(b.text).not.toContain('WASDE-678')
    // the market state in the Outlook Regime panel's words, read at the as-of after the origin — never 'at the origin' — and
    // without the view's day (today on the live path): the block's text never moves with the clock
    expect(b.text).toContain('Market state as of today · after the 2026-10 forecast origin: ENSO Neutral (ONI +0.10, ASO 2026); US stocks-to-use mid tercile; ensemble MAE by ENSO regime: not scored.')
    expect(b.text).not.toMatch(/Regime at the origin|2026-11-12/)
    // an origin in the as-of month (a pinned as-of on the origin's month) names no 'after'
    expect(forecastScorecardBlock(outlook({ origin: '2026-11' })).text).toContain('Market state as of today: ENSO Neutral')
    const seasoned = forecastScorecardBlock(outlook({ scoredOrigins: 30, trackRecordBuilding: false, reliability: { sentence: 'At h = 6 (ETS) the 90 % band is ±$40.5/t over the 30 scored targets (RMSE $20/t)', rmse: 20, band90: 40.5, h: 6, yearsAbove: 0, yearsBelow: 0 } }))
    expect(seasoned.text).not.toContain('Track record building')
    expect(seasoned.text).toContain('Track record: 30 origins scored at h = 6 (the floor is 24)')
    expect(seasoned.text).toContain('the 90 % band is ±$40.5/t over the 30 scored targets')
  })

  it('Forecast scorecard and Prices & curve without a scored backtest are not available, naming what fills them (malt: nothing does)', () => {
    const malt = outlook({ asset: 'barley', line: 'malt', runId: null, fans: { usdT: null, landedPhpT: null }, emptyReason: views.OUTLOOK_MALT_REASON })
    expect(forecastScorecardBlock(malt)).toMatchObject({ present: false, asOf: null, urls: [] })
    expect(forecastScorecardBlock(malt).text).toMatch(/^FORECAST SCORECARD: not available \(Malt has no fan: .* — no job fills it\)\.$/)
    expect(pricesCurveBlock({ asset: 'barley', outlook: malt }).text).toMatch(/^PRICES & CURVE: not available \(Malt has no fan: .*no job fills it\)\.$/)
    const sugar = outlook({ asset: 'sugar', line: 'sugar', runId: null, fans: { usdT: null, landedPhpT: null }, emptyReason: 'needs 96 months of contract history; 95 available' })
    expect(forecastScorecardBlock(sugar).text).toBe(
      'FORECAST SCORECARD: not available (needs 96 months of contract history; 95 available — the contract history is stored by npm run data:yahoo; then npm run proc:backtest -- line=sugar and npm run proc:forecast -- line=sugar (Data Center → Jobs → procurement.backtest, procurement.forecast)).',
    )
  })

  it('Prices & curve: the fan at h1, h3, h6 and h12 beside the futures-implied strip, the last observed month, and the landed fan MODELED when built', () => {
    const b = pricesCurveBlock({ asset: 'corn', outlook: outlook() })
    expect(b).toMatchObject({ present: true, asOf: '2026-10-30', urls: [] })
    expect(b.text).toContain('last observed 2026-10 $187.0 /t')
    expect(b.text).toContain('h1 2026-11 $168.0 /t · $176.0 /t · $184.0 /t, futures $177.0 /t')
    expect(b.text).toContain('h12 2027-10 $157.0 /t · $187.0 /t · $195.0 /t, futures $188.0 /t')
    expect(b.text).toContain('Landed PHP/t fan: landed PHP/t fan not built: no budget USD/PHP rate.')
    const landed: FanView = { ...outlook().fans.usdT!, unit: 'PHP/t landed — Modeled', budget: 22_356, forecast: { ...outlook().fans.usdT!.forecast, p50: [...Array.from({ length: 6 }, () => null), ...Array.from({ length: 12 }, (_, i) => 22_500 + i)] } }
    const withLanded = pricesCurveBlock({ asset: 'corn', outlook: outlook({ fans: { usdT: outlook().fans.usdT, landedPhpT: landed } }) })
    expect(withLanded.text).toContain('Landed PHP/t fan, MODELED (budget origin, legs as stored, FX at the budget rate): h1 P50 ₱22,500 /t, h3 P50 ₱22,502 /t, h6 P50 ₱22,505 /t, h12 P50 ₱22,511 /t; budget ₱22,356 /t.')
  })
})

describe('the other builders (pure)', () => {
  it('Freight & FX: the reference strip alone is not data (not available, naming the jobs); a spot makes it present with the budget rate MODELED', () => {
    const budget = { currency: 'USD' as const, toPhp: 63.65, usdPhp: 63.650667, kind: 'budget' as const, asOf: '2026-11-06', source: '12M forward-strip average · Modeled' }
    const fwd = { mid: 64.111, indicative: true, asOf: '2026-11-06', source: 'strip' }
    const none = freightFxBlock({ spot: null, budget, forward12m: fwd, proxies: [], missing: ['FRT_GULF_JAPAN'] })
    expect(none.present).toBe(false)
    expect(none.text).toMatch(/^FREIGHT & FX: not available \(no USD\/PHP spot and no freight proxy stored — run npm run data:yahoo .*npm run proc:data/)
    const spot = { currency: 'USD' as const, toPhp: 63.04, usdPhp: 63.04, kind: 'spot' as const, asOf: '2026-11-11', source: 'BSP weighted average (USDPHP_BSP)' }
    const b = freightFxBlock({ spot, budget, forward12m: fwd, proxies: [{ id: 'FRT_GULF_JAPAN', label: 'Ocean freight, US Gulf → Japan', unit: 'USD/t', source: 'agtransport', value: 76, date: '2026-10-01' }], missing: [] })
    expect(b).toMatchObject({ present: true, asOf: '2026-11-11', urls: ['https://www.bsp.gov.ph/', 'https://agtransport.usda.gov/'] })
    expect(b.text).toContain('USD/PHP spot 63.040 on 2026-11-11 (BSP weighted average (USDPHP_BSP)); budget rate 63.65 PHP/USD MODELED')
    expect(b.text).toContain('Ocean freight, US Gulf → Japan 76 USD/t (2026-10-01)')
  })

  it('Policy status: no requirement on any line is not available, naming the seed and the mark job', () => {
    const policy = { version: 1, setAt: '2026-11-10T00:00:00Z', setBy: 'system', note: null, policy: DEFAULT_POLICY }
    const b = policyStatusBlock({ policy, lines: [{ line: 'corn', status: 'no_requirement', cover3m: null, cover12m: null, breachMonths: 0 }], alerts: [], requirementsAsOf: null })
    expect(b.present).toBe(false)
    expect(b.text).toMatch(/proc:seed-demo.*procurement\.mark/)
    const held = policyStatusBlock({ policy, lines: [{ line: 'corn', status: 'below_min', cover3m: 80, cover12m: 45, breachMonths: 5 }], alerts: [{ severity: 'breach', text: 'Yellow corn 2027-01: price-protected 51.5 % of P50 is below the 90.0 % minimum', asOf: '2026-11-11' }], requirementsAsOf: '2026-11-10' })
    expect(held).toMatchObject({ present: true, asOf: '2026-11-11' })
    expect(held.text).toContain('Corn: below minimum, cover 80% / 45%, 5 breaching months on the ladder.')
    expect(held.text).toContain('Open alerts (procurement.mark): 1 (1 breach, 0 watch, 0 info).')
  })

  it('COT positioning frames cotBlock: the decision-5 head line, its Source line naming a URL outside the allowed list dropped, and a not-available text naming macro.refresh (or that no market exists)', () => {
    const cot: ContextBlock = {
      name: 'COT positioning',
      present: true,
      asOf: '2026-11-03',
      text: 'CFTC DISAGGREGATED FUTURES-ONLY COT — CBOT Corn, positions as of 2026-11-03.\nManaged money net +0.5% of OI.\nSource: https://publicreporting.cftc.gov/resource/72hh-3qpy.json',
      urls: ['https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm'],
    }
    const b = cotPositioningBlock('corn', cot)
    expect(b).toMatchObject({ name: 'COT positioning', present: true, asOf: '2026-11-03', urls: ['https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm'] })
    expect(b.text.split('\n')).toEqual(['COT POSITIONING — Corn (Yellow corn), data through 2026-11-03', 'CFTC DISAGGREGATED FUTURES-ONLY COT — CBOT Corn, positions as of 2026-11-03.', 'Managed money net +0.5% of OI.'])
    for (const u of printedUrls(b.text)) expect(isProcAllowedUrl(u), u).toBe(true)
    expect(cotPositioningBlock('corn', { ...cot, present: false, asOf: null, text: 'CFTC COT (CORN): not available (not fetched yet).', urls: [] }).text).toBe(
      'COT POSITIONING: not available (CFTC COT (CORN) not fetched yet — npm run macro:refresh (Data Center → Jobs → macro.refresh)).',
    )
    expect(cotPositioningBlock('barley').text).toBe('COT POSITIONING: not available (Barley has no CFTC market; no job fills it).')
  })

  it('GAIN excerpts cite the GAIN landing page, and a stored document URL only when it starts with an allowed URL', () => {
    const excerpts = GAIN_DOCS.map((d) => ({ key: d.docKey.slice(5), title: d.title, publishedAt: d.publishedAt, url: d.url, excerpt: d.excerpt, figures: [] }))
    const b = gainExcerptsBlock({ asset: 'corn', excerpts, stored: 3 })
    expect(b.urls).toEqual(['https://gain.fas.usda.gov/', 'https://gain.fas.usda.gov/Recent%20GAIN%20Publications/RP2026-0029.pdf'])
    expect(b.text).toContain('USDA FAS GAIN reports are public domain: cite the report number')
    // The block cites landing pages (decision 6): its notice never asks for the download URL it does not carry.
    expect(b.text).not.toMatch(/download URL/i)
    expect(b.text).toContain('not necessarily official U.S. government policy')
    expect(b.text).toContain('GAIN RP2026-0030, Philippines: Grain and Feed Update, 2026-09-23: "Post forecasts corn imports at 3.1 million metric tons')
    expect(b.asOf).toBe('2026-09-23')
    expect(gainExcerptsBlock({ asset: 'barley', excerpts: [], stored: 3 }).text).toMatch(/hold none on Barley .*no job fills it\)\.$/)
    expect(gainExcerptsBlock({ asset: 'corn', excerpts: [], stored: 0 }).text).toBe(
      'GAIN EXCERPTS: not available (No GAIN report is stored yet — npm run proc:data -- source=gain (Data Center → Jobs → procurement.data.refresh)).',
    )
  })

  it('a URL rides with its line: an excerpt dropped by the overflow rule takes its document URL with it', () => {
    const doc = (n: number) => ({
      key: `RP2026-00${n}0`,
      title: `Philippines: Grain and Feed Update (GAIN RP2026-00${n}0)`,
      publishedAt: `2026-09-0${n}`,
      url: `https://gain.fas.usda.gov/Recent%20GAIN%20Publications/RP2026-00${n}0.pdf`,
      excerpt: `Post forecasts corn imports of ${n} million tonnes. `.repeat(14),
      figures: [],
    })
    const b = gainExcerptsBlock({ asset: 'corn', excerpts: [doc(1), doc(2), doc(3)], stored: 3 })
    expect(b.text.length).toBeLessThanOrEqual(PROC_BLOCK_MAX_CHARS)
    expect(b.text).toMatch(/\(… \d+ more lines on the page\)$/)
    expect(b.urls[0]).toBe('https://gain.fas.usda.gov/')
    for (const n of [1, 2, 3]) expect(b.urls.includes(doc(n).url), `RP2026-00${n}0`).toBe(b.text.includes(`GAIN RP2026-00${n}0`))
    expect(b.text).toContain('GAIN RP2026-0010')
    expect(b.text).not.toContain('GAIN RP2026-0030')
  })
})

describe('the WASDE reader at a cut (its own database)', () => {
  it('a vintage read at a cut shows only its rows published by then, even when the vintage carries a later stamp', () => {
    useTestDb()
    upsertReleases([
      ...wasdeRow('Production', 'United States', '677', '2026-11-10T17:00:00Z', [16964, 15893], 'Million Bushels'),
      ...wasdeRow('Ending Stocks', 'United States', '677', '2026-11-20T17:00:00Z', [2095, 4242], 'Million Bushels'),
    ])
    const r = readWasdeBalance('corn', '2026-11-12T03:00:00Z')
    expect(r.vintage?.number).toBe('677')
    const us = r.tables.find((t) => t.region === 'United States')
    expect(us?.rows.map((x) => x.attribute)).toEqual(['Production'])
    expect(JSON.stringify(r.tables)).not.toMatch(/4242|2095/)
    // Once the late rows are public they are read.
    const later = readWasdeBalance('corn', '2026-11-21T00:00:00Z')
    expect(later.tables.find((t) => t.region === 'United States')?.rows.map((x) => x.attribute)).toEqual(['Production', 'Ending Stocks'])
  })
})

// ---------------------------------------------------------------------------
// The provider on an empty database and with the module off
// ---------------------------------------------------------------------------

describe('the provider on an empty database', () => {
  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(CLOCK))
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('every block of every route is present:false and names the job or command that fills it (or that none does)', () => {
    for (const [route, asset] of ALL_CALLS) {
      const blocks = procurementBlocks(route, asset)
      expect(blocks.map((b) => b.name), route).toEqual(namesOf(procPageOf(route)))
      for (const b of blocks) {
        expect(b.present, `${route} ${asset} ${b.name}: ${b.text}`).toBe(false)
        expect(b.asOf).toBeNull()
        expect(b.urls).toEqual([])
        expect(b.text.startsWith(`${b.name.toUpperCase()}: not available (`), b.text).toBe(true)
        expect(b.text, `${route} ${asset} ${b.name}`).toMatch(NAMES_FIX)
        expect(b.text.length).toBeLessThanOrEqual(PROC_BLOCK_MAX_CHARS)
      }
    }
  })

  it('module off → [] from the provider and from serverBlocks; back on, the blocks return', () => {
    setEnabledModules(['fund'])
    expect(procurementBlocks('/procurement/strategy', 'corn')).toEqual([])
    expect(procurementBlocks('/procurement', 'corn')).toEqual([])
    expect(serverBlocks('/procurement/strategy', 'corn')).toEqual([])
    setEnabledModules(['fund', 'procurement'])
    expect(procurementBlocks('/procurement/strategy', 'corn').map((b) => b.name)).toEqual(namesOf('strategy'))
  })
})

// ---------------------------------------------------------------------------
// The provider on the seeded demo database
// ---------------------------------------------------------------------------

describe('the provider on the seeded demo database', () => {
  const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in this test')))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(CLOCK))
    useTestDb()
    delete process.env.MODULES
    await seedDemo({ asOf: AS_OF, clock: '2026-11-12T01:00:00Z' })
    await runStrategy(NOOP, { asOf: AS_OF, today: AS_OF, paths: 200 })
    insertWasde()
    insertPsd()
    insertGain()
    vi.stubGlobal('fetch', fetchSpy)
  }, 180_000)
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.setSystemTime(new Date(CLOCK))
  })

  it('each base path, a tab path and an unknown path answer their page’s names, every text within 1,300 characters, every URL allowed', () => {
    for (const [route, page] of [
      ['/procurement', 'overview'],
      ['/procurement/report', 'overview'],
      ['/procurement/nowhere', 'overview'],
      ['/procurement/book', 'book'],
      ['/procurement/book/governance', 'book'],
      ['/procurement/requirements', 'requirements'],
      ['/procurement/outlook/scorecard', 'outlook'],
      ['/procurement/strategy', 'strategy'],
      ['/procurement/strategy/landed-cost?asset=corn', 'strategy'],
    ] as const) {
      expect(procurementBlocks(route, 'corn').map((b) => b.name), route).toEqual(namesOf(page))
    }
    for (const [route, asset] of ALL_CALLS) {
      for (const b of procurementBlocks(route, asset)) {
        expect(b.text.length, `${route} ${asset} ${b.name}`).toBeLessThanOrEqual(PROC_BLOCK_MAX_CHARS)
        for (const u of b.urls) expect(isProcAllowedUrl(u), `${b.name} ${u}`).toBe(true)
        for (const u of printedUrls(b.text)) expect(isProcAllowedUrl(u), `${route} ${asset} ${b.name} prints ${u}`).toBe(true)
        // A URL rides with the line it backs: PSD Online backs the national-share line only (malt's is a WITS figure, not citable).
        if (b.name === 'Requirements & coverage') {
          const psd = 'https://apps.fas.usda.gov/psdonline/'
          if (!b.text.includes('National share')) expect(b.urls, `${route} ${asset}`).not.toContain(psd)
          if (/National share.*\(USDA PSD\)/.test(b.text)) expect(b.urls, `${route} ${asset}`).toContain(psd)
        }
        if (b.present) {
          expect(b.text.split('\n')[0], `${route} ${asset}`).toMatch(new RegExp(`^${b.name.toUpperCase().replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')} — .+, data through \\d{4}-\\d{2}-\\d{2}$`))
          expect(b.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        } else expect(b.text).toMatch(/^[A-Z&' ]+: not available \(.+\)\.$/)
      }
    }
  })

  it('the group pages ignore the asset; an asset without a line answers decision 4’s sentence on every asset block of an asset page, reading no view, while a group block there is built as on the group pages', () => {
    expect(procurementBlocks('/procurement', 'gold')).toEqual(procurementBlocks('/procurement', 'corn'))
    expect(procurementBlocks('/procurement/book/coverage', 'sugar')).toEqual(procurementBlocks('/procurement/book', 'wheat'))
    // Policy status reads the same ladders on the overview and the book (one ladder pass each), so it is one block.
    expect(blockOf(procurementBlocks('/procurement', 'corn'), 'Policy status')).toEqual(blockOf(procurementBlocks('/procurement/book', 'corn'), 'Policy status'))
    const groupFreight = blockOf(procurementBlocks('/procurement', 'corn'), 'Freight & FX')
    clearViewCalls()
    for (const route of ['/procurement/requirements', '/procurement/outlook', '/procurement/strategy/evidence']) {
      for (const b of procurementBlocks(route, 'gold')) {
        // Freight & FX is group-wide (decision 4 scopes the asset blocks only): the outlook shows it for any asset.
        if (b.name === 'Freight & FX') expect(b).toEqual(groupFreight)
        else expect(b).toEqual({ name: b.name, present: false, asOf: null, text: `${b.name.toUpperCase()}: not available (Gold has no procurement requirement line; the commodity switch picks one).`, urls: [] })
      }
    }
    for (const m of Object.values(viewMocks())) expect(m).not.toHaveBeenCalled()
  })

  it('every line of a multi-line asset has its own rows: its requirement with its cover, its run head, and its featured card with the strongest case against', () => {
    for (const asset of ['wheat', 'sugar'] as const) {
      const lines = commoditiesForAsset(asset)
      for (const route of [ROUTES.requirements, ROUTES.strategy]) {
        const body = bodyOf(blockOf(procurementBlocks(route, asset), 'Requirements & coverage'))
        for (const line of lines) {
          const row = body.find((r) => r.startsWith(`${labelOf(line)}: `))
          expect(row, `${route} ${line}`).toBeDefined()
          expect(row, `${route} ${line}`).toMatch(/\bcover \d+% next 3 months|no requirement rows/)
        }
      }
      const s = views.strategyView(asset, null, 'spot', { persona: DEFAULT_PERSONA })
      const body = bodyOf(blockOf(procurementBlocks(ROUTES.strategy, asset), 'Recommendations'))
      for (const line of lines) {
        expect(body.some((r) => r.startsWith(`${labelOf(line)} (run #`) || r.startsWith(`${labelOf(line)}: no `)), `head ${line}`).toBe(true)
        const cards = s.recommendations.filter((r) => r.line === line)
        const featured = cards.find((r) => r.sizeT > 0 || r.clips.some((c) => Math.abs(c.after - c.before) > 1e-6) || r.approvalId != null)
        if (!featured) continue
        expect(body.some((r) => r.startsWith(`${labelOf(line)}, featured card ${featured.deliveryMonth}: `)), `featured ${line}`).toBe(true)
        expect(body.some((r) => r.startsWith(`${labelOf(line)}, strongest case against ${featured.deliveryMonth}: `)), `against ${line}`).toBe(true)
      }
    }
  })

  it('Seasonality & windows and Cost at risk read every line, each from its own latest strategy run; Landed cost stays the line in focus the page serves', () => {
    const blocks = procurementBlocks(ROUTES.strategy, 'wheat')
    for (const name of ['Seasonality & windows', 'Cost at risk']) {
      const b = blockOf(blocks, name)
      expect(b.present, name).toBe(true)
      expect(b.text, name).not.toContain('not on this panel')
      for (const line of commoditiesForAsset('wheat')) expect(bodyOf(b).some((r) => r.startsWith(labelOf(line))), `${name} ${line}`).toBe(true)
    }
    expect(blockOf(blocks, 'Landed cost').text.split('\n')[0]).toContain('Milling wheat, the line in focus; Feed wheat not on this panel')
  })

  it('the overview keeps the cockpit’s decision content: every next action and the regime, with the URLs of the lines it keeps only', () => {
    const o = views.overviewView({ persona: DEFAULT_PERSONA })
    const b = blockOf(procurementBlocks(ROUTES.overview, 'corn'), 'Procurement overview')
    const next = bodyOf(b).find((r) => r.startsWith('Next actions'))
    expect(next, b.text).toBeDefined()
    for (const r of o.rows) {
      if (!r.nextAction) continue
      expect(next).toContain(UNIVERSE[r.asset].label)
      const card = r.nextAction.recommendationId != null ? getRecommendation(r.nextAction.recommendationId) : null
      if (card) expect(next).toContain(card.deliveryMonth)
    }
    const regime = bodyOf(b).find((r) => r.startsWith('Regime: ENSO'))
    expect(regime, b.text).toBeDefined()
    for (const u of b.urls) expect(o.regime.flags.some((f) => f.url === u) || u === 'https://www.cpc.ncep.noaa.gov/', u).toBe(true)
    if (b.urls.includes('https://www.cpc.ncep.noaa.gov/')) expect(regime).toContain('ONI')
  })

  it('a three-line asset whose every line carries long cards and long dated chips still gives every line its own rows, each within the cap and cut on a clause', () => {
    const base = views.strategyView('wheat', null, 'spot', { persona: DEFAULT_PERSONA })
    const v = stressView(base)
    const rec = recommendationsBlock(v)
    const prices = pricesCurveBlock({ asset: 'sugar', strategy: v })
    for (const b of [rec, prices]) {
      expect(b.present).toBe(true)
      expect(b.text.length).toBeLessThanOrEqual(PROC_BLOCK_MAX_CHARS)
      for (const r of bodyOf(b)) expect(r, b.name).not.toMatch(/\d…/)
    }
    for (const line of v.lines) {
      const label = labelOf(line)
      expect(bodyOf(rec).some((r) => r.startsWith(`${label} (run #`)), `head ${line}`).toBe(true)
      expect(bodyOf(rec).some((r) => r.startsWith(`${label}, featured card 2026-11: `)), `featured ${line}`).toBe(true)
      expect(bodyOf(rec).some((r) => r.startsWith(`${label}, strongest case against 2026-11: `)), `against ${line}`).toBe(true)
      // A chip row keeps its stance and date whatever its value loses.
      expect(bodyOf(prices).some((r) => r.startsWith(`${label} — `) && r.endsWith('[neutral, 2026-11-05].')), `value ${line}`).toBe(true)
      expect(bodyOf(prices).some((r) => r.startsWith(`${label} — `) && r.endsWith('(MODELED) [contradicts, 2026-11-05].')), `carry ${line}`).toBe(true)
    }
  })

  it('each view is read at most once per provider call and shared by its blocks', () => {
    const calls = (): Record<string, number> => Object.fromEntries(Object.entries(viewMocks()).map(([k, m]) => [k, m.mock.calls.length]))
    clearViewCalls()
    procurementBlocks(ROUTES.strategy, 'wheat')
    expect(calls()).toEqual({ overview: 0, book: 0, requirements: 1, outlook: 0, strategy: 1 })
    clearViewCalls()
    procurementBlocks(ROUTES.overview, 'corn')
    expect(calls()).toEqual({ overview: 1, book: 0, requirements: 0, outlook: 0, strategy: 0 })
    clearViewCalls()
    procurementBlocks(ROUTES.book, 'corn')
    expect(calls()).toEqual({ overview: 0, book: 1, requirements: 0, outlook: 0, strategy: 0 })
    clearViewCalls()
    procurementBlocks(ROUTES.outlook, 'corn')
    expect(calls()).toEqual({ overview: 0, book: 0, requirements: 0, outlook: 1, strategy: 0 })
    clearViewCalls()
    procurementBlocks(ROUTES.requirements, 'sugar')
    expect(calls()).toEqual({ overview: 0, book: 0, requirements: 1, outlook: 0, strategy: 0 })
  })

  it('MODELED figures say MODELED and the DEMO book says DEMO book (fictional)', () => {
    const overview = procurementBlocks(ROUTES.overview, 'corn')
    expect(blockOf(overview, 'Procurement overview').text).toContain('DEMO book (fictional)')
    expect(blockOf(overview, 'Procurement overview').text).toMatch(/P50 [\d,.]+ kt MODELED/)
    expect(blockOf(overview, 'Procurement overview').text).toMatch(/CFaR95 ₱[\d.]+[KMB] MODELED/)
    expect(blockOf(overview, 'Freight & FX').text).toMatch(/budget rate [\d.]+ PHP\/USD MODELED/)
    const book = blockOf(procurementBlocks(ROUTES.book, 'corn'), 'Book exposure')
    expect(book).toMatchObject({ present: true })
    expect(book.text).toContain('DEMO book (fictional)')
    expect(book.text).toMatch(/hedge marks and the MTM are MODELED/)
    const strategy = procurementBlocks(ROUTES.strategy, 'corn')
    expect(blockOf(strategy, 'Recommendations').text).toContain('MODELED recommendations')
    expect(blockOf(strategy, 'Requirements & coverage').text).toMatch(/12-month P50 [\d,.]+ kt \(P10 .* – P90 .*\) MODELED/)
    const landed = blockOf(strategy, 'Landed cost')
    expect(landed.present).toBe(true)
    expect(landed.text).toMatch(/Ocean freight ₱[\d,]+ MODELED/)
    expect(landed.text).toMatch(/budget rate [\d.]+ PHP\/USD MODELED/)
    // The page marks the Landed cost panel Modeled when any leg is: so is the total and the COGS view.
    expect(landed.text).toMatch(/₱[\d,]+ \/t DDP mill MODELED, COGS view ₱[\d,]+ \/t MODELED/)
    // The page marks the Purchase windows panel Modeled: the window score says so.
    const seasonality = blockOf(strategy, 'Seasonality & windows')
    expect(seasonality.present).toBe(true)
    expect(seasonality.text).toContain('MODELED window score')
    expect(blockOf(strategy, 'Cost at risk').text).toMatch(/^COST AT RISK — .*\nMODELED: [\d,]+ seeded Monte Carlo paths/)
  })

  it('serverBlocks reaches the provider once ai-blocks.js is imported', () => {
    const direct = procurementBlocks('/procurement/strategy', 'corn')
    const viaAi = serverBlocks('/procurement/strategy', 'corn')
    expect(viaAi.map((b) => b.name)).toEqual(namesOf('strategy'))
    expect(viaAi).toEqual(direct)
    expect(serverBlocks('/procurement/outlook?asset=wheat', 'wheat').map((b) => b.name)).toEqual(namesOf('outlook'))
  })

  it('WASDE and PSD never read a vintage before its publication instant, and are dated by the vintage shown', () => {
    const wasde = () => blockOf(procurementBlocks(ROUTES.strategy, 'corn'), 'WASDE balance')
    const psd = () => blockOf(procurementBlocks(ROUTES.requirements, 'corn'), 'PSD Philippines balance')
    const w = wasde()
    expect(w).toMatchObject({ present: true, asOf: '2026-11-10', urls: ['https://www.usda.gov/oce/commodity/wasde'] })
    expect(w.text).toContain('USDA WASDE-677, released 2026-11-10 (public from 2026-11-10T17:00:00Z); changes against WASDE-676 of 2026-10-09')
    expect(w.text).toContain('Ending Stocks 2,095 | 1,758 (−91)')
    expect(w.text).toContain('stocks-to-use 0.1273 | 0.1082')
    expect(w.text).toContain('Avg. Farm Price 4.16 | 4.60 $/bu (0.00)')
    expect(w.text).not.toMatch(/9,999|99,999/)
    const p = psd()
    expect(p).toMatchObject({ present: true, asOf: '2026-11-10', urls: ['https://apps.fas.usda.gov/psdonline/'] })
    expect(p.text).toContain('2026/27: Production 7,850; Imports 3,000; Ending Stocks 334')
    expect(p.text).toContain('Imports 2026-10: 3,100 → 2026-11: 3,000')
    expect(p.text).not.toContain('777')
    // Once the December vintages are public, the blocks read them and are dated by them.
    vi.setSystemTime(new Date('2026-12-10T17:00:01Z'))
    expect(wasde()).toMatchObject({ present: true, asOf: '2026-12-10' })
    expect(wasde().text).toContain('USDA WASDE-678, released 2026-12-10')
    expect(wasde().text).toContain('Ending Stocks 2,095 | 9,999')
    expect(psd().text).toContain('Imports 777')
    expect(psd().asOf).toBe('2026-12-10')
  })

  it('the requirements page reads GAIN for the asset’s topics only (sugar: the sugar report; barley: none, said)', () => {
    const corn = blockOf(procurementBlocks(ROUTES.requirements, 'corn'), 'GAIN excerpts')
    expect(corn.text).toContain('GAIN RP2026-0030')
    expect(corn.text).toContain('GAIN RP2026-0029')
    expect(corn.text).not.toContain('RP2026-0013')
    expect(corn.urls).toEqual(['https://gain.fas.usda.gov/', 'https://gain.fas.usda.gov/Recent%20GAIN%20Publications/RP2026-0029.pdf'])
    const sugar = blockOf(procurementBlocks(ROUTES.requirements, 'sugar'), 'GAIN excerpts')
    expect(sugar.text).toContain('GAIN RP2026-0013')
    expect(sugar.urls).toEqual(['https://gain.fas.usda.gov/'])
    expect(blockOf(procurementBlocks(ROUTES.requirements, 'barley'), 'GAIN excerpts').present).toBe(false)
  })

  it('every block’s text and asOf stay the same a day later in the same month: data dates, never the clock', () => {
    const snapshot = () => ALL_CALLS.map(([route, asset]) => procurementBlocks(route, asset).map((b) => ({ name: b.name, asOf: b.asOf, text: b.text, present: b.present })))
    const today = snapshot()
    vi.setSystemTime(new Date('2026-11-13T05:00:00Z'))
    expect(snapshot()).toEqual(today)
  })

  it('reads only: no fetch, no child process, no database write', () => {
    procurementBlocks(ROUTES.overview, 'corn') // the views' once-per-connection reference seeds, if any, run here
    fetchSpy.mockClear()
    spawned.calls.length = 0
    const before = totalChanges()
    for (const [route, asset] of ALL_CALLS) procurementBlocks(route, asset)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(spawned.calls).toEqual([])
    expect(totalChanges()).toBe(before)
  })
})
