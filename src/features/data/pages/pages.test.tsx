// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GENERIC_EXPORT_TABLES, MARKET_EXPORT_DATASETS, type FreshnessResponse, type FreshnessRow } from '@shared/marketdata'
import { DATASET_LABEL } from '../labels'
import { fmtDateTime } from '../../../design/format'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn() } }))

import DatasetsPage from './DatasetsPage'
import DatabentoPage from './DatabentoPage'
import DownloadPage from './DownloadPage'
import JobsPage from './JobsPage'
import type { RegisteredJob } from '@shared/api'
import type { JobRunRow, ScheduleStatus } from '@shared/marketdata'

function wrap(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const freshness: FreshnessResponse = {
  generatedAt: '2026-09-30T16:00:00Z',
  rows: [
    { dataset: 'prices_daily', source: 'yahoo', exists: true, rows: 103388, symbols: 20, from: '2000-01-03', to: '2026-09-30', lastJob: { name: 'marketdata.yahoo', finishedAt: '2026-09-30T15:00:00Z' }, ageDays: 0, stale: false, maxAgeDays: 4 },
    { dataset: 'contract_bars', source: 'databento', exists: true, rows: 281, symbols: 24, from: '2026-08-31', to: '2026-09-18', lastJob: null, ageDays: 12, stale: true, maxAgeDays: 4 },
    { dataset: 'pf_transactions', source: '—', exists: false, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays: null },
  ],
}

const refreshed = { name: 'procurement.data.refresh', finishedAt: '2026-11-10T22:38:00Z' }

/** What GET /marketdata/freshness answers once the procurement data layer has stored something. */
const procurementFreshness: FreshnessResponse = {
  generatedAt: '2026-11-11T16:00:00Z',
  rows: [
    { dataset: 'prices_daily', source: 'yahoo', exists: true, rows: 103388, symbols: 20, from: '2000-01-03', to: '2026-11-10', lastJob: { name: 'marketdata.yahoo', finishedAt: '2026-11-10T22:31:00Z' }, ageDays: 1, stale: false, maxAgeDays: 4 },
    // As the first live pull left it: USDA posts in weekly batches, so the newest observation was a week old right after the refresh.
    { dataset: 'macro_series', source: 'agtransport', exists: true, rows: 8300, symbols: 7, from: '1996-01-01', to: '2026-11-04', lastJob: refreshed, ageDays: 7, stale: false, maxAgeDays: 14 },
    { dataset: 'macro_series', source: 'noaa', exists: true, rows: 1842, symbols: 2, from: '1950-01-01', to: '2026-09-01', lastJob: refreshed, ageDays: 71, stale: false, maxAgeDays: 110 },
    { dataset: 'macro_series', source: 'psa', exists: true, rows: 640, symbols: 7, from: '2010-01-01', to: '2026-07-01', lastJob: refreshed, ageDays: 133, stale: true, maxAgeDays: 105 },
    { dataset: 'proc_releases', source: 'wasde', exists: true, rows: 58214, symbols: 104, from: '2010-04-09T17:00:00Z', to: '2026-11-10T17:00:00Z', lastJob: refreshed, ageDays: 1, stale: false, maxAgeDays: 45 },
    { dataset: 'proc_releases', source: 'nass', exists: true, rows: 412, symbols: 3, from: '2026-03-31T17:00:00Z', to: '2026-06-30T17:00:00Z', lastJob: refreshed, ageDays: 134, stale: true, maxAgeDays: 120 },
    { dataset: 'proc_documents', source: '—', exists: true, rows: 6, symbols: 0, from: '2026-03-20', to: '2026-10-01', lastJob: refreshed, ageDays: 41, stale: false, maxAgeDays: null },
    { dataset: 'proc_release_calendar', source: '—', exists: true, rows: 29, symbols: 0, from: '2026-11-04T00:00:00Z', to: '2027-12-10T17:00:00Z', lastJob: null, ageDays: 0, stale: false, maxAgeDays: null },
  ],
}

/** The figure a Stat shows under its label. */
const statValue = (label: string): string => screen.getByText(label).nextElementSibling?.textContent ?? ''

/** A dataset that exists and holds nothing: the '—' row GET /marketdata/freshness answers for it. */
const emptyRow = (dataset: string, maxAgeDays: number | null): FreshnessRow => ({ dataset, source: '—', exists: true, rows: 0, symbols: 0, from: null, to: null, lastJob: null, ageDays: null, stale: false, maxAgeDays })

/** The 29 rows ensureProcurement() seeds on the first request to the Procurement API: nothing a refresh stored. */
const seededCalendar: FreshnessRow = { dataset: 'proc_release_calendar', source: '—', exists: true, rows: 29, symbols: 0, from: '2026-11-04T00:00:00Z', to: '2027-12-10T17:00:00Z', lastJob: null, ageDays: 0, stale: false, maxAgeDays: null }

describe('Data Center pages', () => {
  beforeEach(() => {
    get.mockReset()
    post.mockReset()
  })

  it('lists the procurement datasets with their labels, publication coverage and each row’s own tolerance', async () => {
    get.mockResolvedValue({ data: procurementFreshness })
    wrap(<DatasetsPage />)
    expect(await screen.findByText('58,214')).toBeInTheDocument()
    const row = (source: string) => screen.getByText(source).closest('tr')!

    const wasde = within(row('USDA WASDE'))
    expect(wasde.getByText('Procurement releases')).toBeInTheDocument()
    // Coverage of a release dataset is when its vintages were published (instants, shown as dates).
    expect(wasde.getByText(/09 Apr 2010/)).toHaveTextContent('09 Apr 2010 → 10 Nov 2026')
    expect(wasde.getByText('procurement.data.refresh')).toBeInTheDocument()
    expect(wasde.getByText('Fresh')).toBeInTheDocument()

    // A slow publisher inside its tolerance is fresh; past it, the chip quotes the row's own figure.
    expect(within(row('USDA agtransport')).getByText('7 d')).toBeInTheDocument()
    expect(within(row('USDA agtransport')).getByText('Fresh')).toBeInTheDocument()
    expect(within(row('NOAA CPC')).getByText('Fresh')).toBeInTheDocument()
    expect(within(row('PSA OpenSTAT')).getByTitle('Latest data is 133 days old; tolerance is 105 days')).toHaveTextContent('Stale')
    expect(within(row('USDA NASS Quick Stats')).getByTitle('Latest data is 134 days old; tolerance is 120 days')).toHaveTextContent('Stale')

    // The two generic tables are reference rows: no tolerance, so never stale.
    for (const label of ['Procurement documents', 'Release calendar']) expect(within(screen.getByText(label).closest('tr')!).getByText('Reference')).toBeInTheDocument()

    // The explainer quotes the tolerances the rows above carry (the server's figures, pinned in freshness.test.ts).
    const tolerance = (dataset: string, source: string) => procurementFreshness.rows.find((r) => r.dataset === dataset && r.source === source)!.maxAgeDays
    expect(screen.getByText(/macro series after 7, CFTC reports after 10/)).toHaveTextContent(
      `USDA agtransport ${tolerance('macro_series', 'agtransport')} (weekly batches), SRA 30, PSA ${tolerance('macro_series', 'psa')}, NOAA ${tolerance('macro_series', 'noaa')}, and the monthly FRED barley price 105.`,
    )
    expect(screen.getByText(/are dated by publication/)).toHaveTextContent(
      `WASDE and FAS PSD are stale after ${tolerance('proc_releases', 'wasde')} days, NASS after ${tolerance('proc_releases', 'nass')}.`,
    )
  })

  it('labels every procurement table it lists, and shows the stores of the procurement jobs with the job that writes each', async () => {
    const listed = [...MARKET_EXPORT_DATASETS, ...GENERIC_EXPORT_TABLES].filter((t) => t.startsWith('proc_'))
    expect(listed).toEqual(['proc_releases', 'proc_documents', 'proc_release_calendar', 'proc_forecast_live', 'proc_forecast_scores', 'proc_recommendations', 'proc_strategy_backtests', 'proc_marks'])
    for (const t of listed) expect(DATASET_LABEL[t]?.label, t).toBeTruthy()

    const store = (dataset: string, rows: number, lastJob: FreshnessRow['lastJob'], from: string | null = null, to: string | null = null, ageDays: number | null = null): FreshnessRow => ({ dataset, source: '—', exists: true, rows, symbols: 0, from, to, lastJob, ageDays, stale: false, maxAgeDays: null })
    const yahoo: FreshnessRow = { dataset: 'prices_daily', source: 'yahoo', exists: true, rows: 10, symbols: 2, from: '2026-01-02', to: '2026-11-11', lastJob: null, ageDays: 1, stale: false, maxAgeDays: 4 }
    get.mockResolvedValue({
      data: {
        generatedAt: '2026-11-12T16:00:00Z',
        rows: [
          yahoo,
          store('proc_forecast_live', 48, { name: 'procurement.forecast', finishedAt: '2026-11-11T17:22:29Z' }, '2026-11-11T17:22:20Z', '2026-11-11T17:22:20Z', 1),
          store('proc_forecast_scores', 0, null),
          store('proc_recommendations', 72, { name: 'procurement.strategy', finishedAt: '2026-11-12T09:40:00Z' }, '2026-11-12', '2026-11-12', 0),
          store('proc_strategy_backtests', 0, null),
          store('proc_marks', 16, { name: 'procurement.mark', finishedAt: '2026-11-11T09:25:29Z' }, '2026-11-10', '2026-11-11', 1),
        ],
      } satisfies FreshnessResponse,
    })
    wrap(<DatasetsPage />)
    expect(await screen.findByText('Daily marks')).toBeInTheDocument()
    const row = (label: string) => within(screen.getByText(label).closest('tr')!)
    expect(row('Daily marks').getByText('proc_marks')).toBeInTheDocument()
    expect(row('Daily marks').getByText('procurement.mark')).toBeInTheDocument()
    expect(row('Daily marks').getByText('Reference')).toBeInTheDocument() // no tolerance: never stale
    expect(row('Live forecast vintages').getByText('procurement.forecast')).toBeInTheDocument()
    expect(row('Strategy recommendations').getByText('procurement.strategy')).toBeInTheDocument()
    // A labelled store that holds nothing yet is still listed: Empty, never refreshed.
    for (const label of ['Forecast backtest scores', 'Decision backtests']) {
      expect(row(label).getByText('Empty')).toBeInTheDocument()
      expect(row(label).getByText('never')).toBeInTheDocument()
    }
  })

  it('reads “Latest market data” and “data through” from observation dates, never from a release’s publication stamp', async () => {
    const yahoo = (to: string, ageDays: number): FreshnessRow => ({ dataset: 'prices_daily', source: 'yahoo', exists: true, rows: 10, symbols: 2, from: '2026-01-02', to, lastJob: null, ageDays, stale: ageDays > 4, maxAgeDays: 4 })

    // A WASDE published four days after the newest stored close, and a daily rate observed in between.
    get.mockResolvedValue({
      data: {
        generatedAt: '2026-11-11T12:00:00Z',
        rows: [
          yahoo('2026-11-06', 5),
          { dataset: 'macro_series', source: 'bsp', exists: true, rows: 251, symbols: 1, from: '2025-11-03', to: '2026-11-07', lastJob: null, ageDays: 4, stale: false, maxAgeDays: 7 },
          { dataset: 'proc_releases', source: 'wasde', exists: true, rows: 42389, symbols: 79, from: '2010-04-09T17:00:00Z', to: '2026-11-10T17:00:00Z', lastJob: null, ageDays: 1, stale: false, maxAgeDays: 45 },
        ],
      } satisfies FreshnessResponse,
    })
    const first = wrap(<DatasetsPage />)
    expect(await screen.findByText('USDA WASDE')).toBeInTheDocument()
    // The newest OBSERVATION is the BSP rate of the 7th: a procurement source counts, the release stamp of the 10th does not.
    expect(statValue('Latest market data')).toBe('07 Nov 2026')
    expect(screen.getByText('data through 07 Nov 2026')).toBeInTheDocument()
    first.unmount()

    // A PSD vintage carries the 13th of its month until the calendar verifies that month's WASDE:
    // stored on the 12th, its stamp is tomorrow, and the page must not name a day that has not come.
    get.mockResolvedValue({
      data: {
        generatedAt: '2027-01-12T16:00:00Z',
        rows: [
          yahoo('2027-01-12', 0),
          { dataset: 'proc_releases', source: 'psd', exists: true, rows: 7175, symbols: 118, from: '2006-06-13T00:00:00Z', to: '2027-01-13T00:00:00Z', lastJob: null, ageDays: 0, stale: false, maxAgeDays: 45 },
        ],
      } satisfies FreshnessResponse,
    })
    wrap(<DatasetsPage />)
    expect(await screen.findByText('USDA FAS PSD')).toBeInTheDocument()
    expect(statValue('Latest market data')).toBe('12 Jan 2027')
    expect(screen.getByText('data through 12 Jan 2027')).toBeInTheDocument()
  })

  it('still says no market data is stored when the only rows are the seeded release calendar', async () => {
    // A fresh install after one visit to a Procurement page: every dataset empty, the calendar seeded.
    const fresh = [emptyRow('prices_daily', 4), emptyRow('contract_bars', 4), emptyRow('macro_series', 7), emptyRow('proc_releases', 45), emptyRow('proc_documents', null), seededCalendar]
    get.mockResolvedValue({ data: { generatedAt: '2026-11-11T16:00:00Z', rows: fresh } satisfies FreshnessResponse })
    const first = wrap(<DatasetsPage />)
    expect(await screen.findByText('No market data stored yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Run the Yahoo refresh' })).toHaveAttribute('href', '/data/jobs')
    expect(screen.queryByRole('table')).toBeNull()
    expect(statValue('Latest market data')).toBe('—')
    first.unmount()

    // Whatever a refresh stored brings the table back, the calendar row with it.
    const stored: FreshnessRow = { dataset: 'prices_daily', source: 'yahoo', exists: true, rows: 10, symbols: 2, from: '2026-01-02', to: '2026-11-10', lastJob: null, ageDays: 1, stale: false, maxAgeDays: 4 }
    get.mockResolvedValue({ data: { generatedAt: '2026-11-11T16:00:00Z', rows: [stored, ...fresh.slice(1)] } satisfies FreshnessResponse })
    const second = wrap(<DatasetsPage />)
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(within(screen.getByText('Release calendar').closest('tr')!).getByText('Reference')).toBeInTheDocument()
    expect(screen.queryByText('No market data stored yet')).toBeNull()
    second.unmount()

    // Only the seeded calendar is discounted: a table another domain filled (the fund's ledger) still shows.
    const ledger: FreshnessRow = { dataset: 'pf_transactions', source: '—', exists: true, rows: 2, symbols: 0, from: '2026-09-01', to: '2026-09-24', lastJob: null, ageDays: 48, stale: false, maxAgeDays: null }
    get.mockResolvedValue({ data: { generatedAt: '2026-11-11T16:00:00Z', rows: [...fresh, ledger] } satisfies FreshnessResponse })
    wrap(<DatasetsPage />)
    expect(await screen.findByText('Transactions')).toBeInTheDocument()
    expect(screen.queryByText('No market data stored yet')).toBeNull()
  })

  it('exports the procurement releases with their series-key, source and date filters', async () => {
    get.mockImplementation(async (url: string) => ({ data: url === '/marketdata/freshness' ? procurementFreshness : [] }))
    wrap(<DownloadPage />)
    const dataset = await screen.findByLabelText(/^Dataset/)
    const option = (name: string) => within(dataset).getByRole('option', { name })
    expect(option('Procurement releases')).toHaveValue('proc_releases')
    expect(option('Procurement documents')).toHaveValue('proc_documents')
    expect(option('Release calendar')).toHaveValue('proc_release_calendar')
    // The second group names what it holds: the documents and the calendar are neither fund nor research tables.
    const groups = [...dataset.querySelectorAll('optgroup')]
    expect(groups.map((g) => g.label)).toEqual(['Market data', 'Fund, research and procurement tables'])
    // The data layer's two tables, then the five stores of the procurement jobs (Stage 10), each under its label.
    const generic = [...groups[1].querySelectorAll('option')]
    expect(generic.map((o) => o.value).slice(-7)).toEqual(['proc_documents', 'proc_release_calendar', 'proc_forecast_live', 'proc_forecast_scores', 'proc_recommendations', 'proc_strategy_backtests', 'proc_marks'])
    expect(generic.map((o) => o.textContent).slice(-5)).toEqual(['Live forecast vintages', 'Forecast backtest scores', 'Strategy recommendations', 'Decision backtests', 'Daily marks'])
    // Daily prices (the default) are bounded on their observation dates.
    expect(screen.getByText('Inclusive; blank = earliest')).toBeInTheDocument()
    expect(screen.getByText('Inclusive; blank = latest')).toBeInTheDocument()

    fireEvent.change(dataset, { target: { value: 'proc_releases' } })
    expect(screen.getByText('58,626 rows stored')).toBeInTheDocument()
    // From / To bound when a vintage was PUBLISHED (pub_timestamp), not the marketing year it describes.
    expect(screen.getByText('Publication date, inclusive; blank = earliest')).toBeInTheDocument()
    expect(screen.getByText('Publication date, inclusive; blank = latest')).toBeInTheDocument()
    expect(screen.queryByText('Inclusive; blank = earliest')).toBeNull()
    const key = screen.getByLabelText(/^Symbol \/ filter/)
    expect(key).toBeEnabled()
    expect(screen.getByText('Series key, e.g. WASDE:Corn:United States:Ending Stocks')).toBeInTheDocument()
    const source = screen.getByLabelText(/^Source/)
    expect(within(source).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)).toEqual(['', 'wasde', 'nass'])

    fireEvent.change(key, { target: { value: 'WASDE:Corn:United States:Ending Stocks' } })
    fireEvent.change(source, { target: { value: 'wasde' } })
    fireEvent.change(screen.getByLabelText(/^From/), { target: { value: '2026-09-01' } })
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      '/api/marketdata/export?dataset=proc_releases&symbol=WASDE%3ACorn%3AUnited+States%3AEnding+Stocks&source=wasde&from=2026-09-01&format=csv',
    )

    // A generic table is exported whole: no key, no source; only its dates.
    fireEvent.change(dataset, { target: { value: 'proc_documents' } })
    expect(screen.getByLabelText(/^Symbol \/ filter/)).toBeDisabled()
    expect(screen.queryByLabelText(/^Source/)).toBeNull()
    expect(screen.getByText('Inclusive; blank = earliest')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/marketdata/export?dataset=proc_documents&from=2026-09-01&format=csv')
  })

  it('shows freshness with stale flags and lists tables not yet created', async () => {
    get.mockResolvedValue({ data: freshness })
    wrap(<DatasetsPage />)
    expect(await screen.findByText('103,388')).toBeInTheDocument()
    expect(screen.getByTitle('Latest data is 12 days old; tolerance is 4 days')).toHaveTextContent('Stale')
    expect(screen.getByText('Fresh')).toBeInTheDocument()
    expect(screen.getByText(/Not created yet by their domains: Transactions/)).toBeInTheDocument()
  })

  it('renders the not-configured state when Databento has no key', async () => {
    get.mockResolvedValue({ data: { configured: false, budget: 10, roots: [], schemas: [], historyStart: '2010-06-06', spend: { totalUsd: 0, pulls: 0, lastPullAt: null }, backfill: null } })
    wrap(<DatabentoPage />)
    expect(await screen.findByText('Integration not configured')).toBeInTheDocument()
    expect(screen.getByText('DATABENTO_API_KEY')).toBeInTheDocument()
  })

  it('requires an explicit, amount-bearing confirmation before a paid backfill', async () => {
    get.mockResolvedValue({ data: { configured: true, budget: 10, roots: ['GC', 'MGC', 'SI', 'SIL'], schemas: ['ohlcv-1d', 'statistics'], historyStart: '2010-06-06', spend: { totalUsd: 0.03, pulls: 4, lastPullAt: null }, backfill: null } })
    post.mockImplementation(async (url: string) => {
      if (url.endsWith('/estimate'))
        return {
          data: {
            dataset: 'GLBX.MDP3',
            start: '2010-06-06',
            end: '2026-09-30',
            lines: [
              { root: 'GC', schema: 'ohlcv-1d', cost: 1.545 },
              { root: 'GC', schema: 'statistics', cost: 0.9916 },
            ],
            total: 2.5366,
            budget: 10,
            withinBudget: true,
          },
        }
      return { status: 202, data: { name: 'marketdata.databento.backfill', state: 'running', startedAt: null, finishedAt: null, message: null } }
    })
    wrap(<DatabentoPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Estimate cost (free)' }))
    expect(await screen.findByText('$2.54')).toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Run backfill…' }))
    const confirm = screen.getByRole('button', { name: /Confirm backfill · \$2\.54/ })
    expect(confirm).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/I authorise spending up to \$2\.81/))
    fireEvent.click(confirm)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post.mock.calls[1][1]).toMatchObject({ roots: ['GC'], maxCost: 2.81, start: '2010-06-06', end: '2026-09-30' })
  })
})

// ---------------------------------------------------------------------------
// Data Center → Jobs (Stage 10 decision 18): variants, and the layout contract the gate's screenshots check
// ---------------------------------------------------------------------------

describe('Jobs page', () => {
  /** The demo database's own refresh message (1,372 characters): the one that made recent-runs rows very tall. */
  const LONG =
    'procurement data: 10 ok, 1 partial, 0 failed, 1 skipped — fred: 9/9 series · 9 points · 2026-09-01 → 2026-11-03 · via csv · PMAIZMTUSDM 1 pts 2026-09-01→2026-09-01 | ' +
    'agtransport: 7/7 series · 8300 points · FRT_GULF_JAPAN 370 pts 1996-01-01→2026-10-01 | bsp: USDPHP_BSP 251 points 2025-11-03 → 2026-11-11 (the page’s trailing window) | ' +
    'sra: not loaded — The operation was aborted due to timeout; PH_SUGAR_MILLSITE_COMPOSITE unchanged (0 rows stored) | nass: skipped (NASS key missing)'
  const LOCK = 'procurement.forecast: corn: failed — the hand-off folder C:\\Development Projects\\Paloma\\data\\procurement\\gold.db\\corn is in use by process 41236 (backtest of corn); delete C:\\Development Projects\\Paloma\\data\\procurement\\gold.db\\corn\\.forecast.lock'
  const VARIANTS = [
    { id: 'forecast', label: 'Price forecasts', params: { kind: 'forecast' } },
    { id: 'strategy', label: 'Decision backtest', params: { kind: 'strategy' } },
    { id: 'both', label: 'Both (forecasts first)', params: { kind: 'both' } },
  ]
  const job = (name: string, extra: Partial<RegisteredJob> = {}): RegisteredJob => ({ name, state: 'idle', startedAt: null, finishedAt: null, message: null, description: `${name} does its work`, ...extra })
  const JOBS: RegisteredJob[] = [
    job('portfolio.nav'),
    job('procurement.data.refresh', { state: 'succeeded', startedAt: '2026-11-12T09:00:00Z', finishedAt: '2026-11-12T09:01:00Z', progress: 1, message: LONG }),
    job('procurement.forecast', { state: 'failed', startedAt: '2026-11-12T09:10:00Z', finishedAt: '2026-11-12T09:10:01Z', progress: 0, message: LOCK }),
    job('procurement.backtest', { variants: VARIANTS }),
  ]
  const RUNS: JobRunRow[] = [
    { id: 3, name: 'procurement.data.refresh', state: 'succeeded', startedAt: '2026-11-12 09:00:00', finishedAt: '2026-11-12 09:01:00', message: LONG },
    { id: 2, name: 'portfolio.nav', state: 'succeeded', startedAt: '2026-11-11 22:40:00', finishedAt: '2026-11-11 22:40:05', message: 'ok' },
    { id: 1, name: 'procurement.forecast', state: 'failed', startedAt: '2026-11-11 22:41:00', finishedAt: '2026-11-11 22:41:01', message: LOCK },
    { id: 4, name: 'procurement.backtest', state: 'running', startedAt: '2026-11-12 09:30:00', finishedAt: null, message: null },
  ]
  const SCHEDULE: ScheduleStatus = { enabled: true, timeUtc: '22:30', skipWeekends: true, jobs: ['portfolio.nav'], nextRunAt: '2026-11-12T22:30:00.000Z', lastRun: null, running: false, unknownJobs: [], isDefault: true }
  const STATUS = { databento: true, openrouter: false, fred: true, cftc: false, openrouterModel: null, dbPath: ':memory:', dbReady: true, modules: { enabled: ['fund', 'procurement'], source: 'default' } }

  /** ResizeObserver reports at once; an element's text over 120 characters overflows its two clamped lines. */
  class ReportingObserver {
    private readonly cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb
    }
    observe(target: Element) {
      this.cb([{ target } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve() {}
    disconnect() {}
  }
  const realObserver = globalThis.ResizeObserver

  beforeEach(() => {
    get.mockReset()
    post.mockReset()
    get.mockImplementation(async (url: string) => {
      const data = { '/jobs': JOBS, '/marketdata/jobs/runs': RUNS, '/marketdata/schedule': SCHEDULE, '/status': STATUS }[url]
      if (data === undefined) throw new Error(`unexpected GET ${url}`)
      return { data }
    })
    post.mockImplementation(async (url: string) => ({ data: { name: url.split('/')[2], state: 'running', startedAt: '2026-11-12T10:00:00Z', finishedAt: null, message: null } }))
    globalThis.ResizeObserver = ReportingObserver as unknown as typeof ResizeObserver
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 32 })
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return (this.textContent ?? '').length > 120 ? 96 : 16
      },
    })
  })

  afterEach(() => {
    globalThis.ResizeObserver = realObserver
    delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
    delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight
  })

  it('a job with variants has a select beside Run now, its first variant chosen; Run posts the chosen variant’s params, a job without variants posts {}', async () => {
    wrap(<JobsPage />)
    const select = (await screen.findByLabelText('Variant of procurement.backtest')) as HTMLSelectElement
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual(VARIANTS.map((v) => [v.id, v.label]))
    expect(select).toHaveValue('forecast')
    // Only a job that declares variants gets a select.
    expect(screen.queryByLabelText('Variant of portfolio.nav')).toBeNull()
    expect(screen.getAllByRole('combobox', { name: /^Variant of / })).toHaveLength(1)
    // The select and the button share one action cell, which never wraps.
    const run = screen.getByRole('button', { name: 'Run procurement.backtest' })
    expect(run.closest('div.whitespace-nowrap')).toContainElement(select)

    fireEvent.click(run)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post).toHaveBeenLastCalledWith('/jobs/procurement.backtest/run', { kind: 'forecast' })
    fireEvent.change(select, { target: { value: 'both' } })
    expect(select).toHaveValue('both')
    await waitFor(() => expect(run).toBeEnabled())
    fireEvent.click(run)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post).toHaveBeenLastCalledWith('/jobs/procurement.backtest/run', { kind: 'both' })
    fireEvent.click(screen.getByRole('button', { name: 'Run portfolio.nav' }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3))
    expect(post).toHaveBeenLastCalledWith('/jobs/portfolio.nav/run', {})
  })

  it('lists the registered jobs as rows whose actions keep their own width, every job with its Run button', async () => {
    wrap(<JobsPage />)
    const list = await screen.findByRole('list', { name: 'Registered background jobs' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('.num')?.textContent)).toEqual(JOBS.map((j) => j.name))
    for (const [i, li] of items.entries()) {
      // From @lg (the panel's width) the text takes the free width and the actions their own; below it they stack.
      expect(li).toHaveClass('grid', '@lg:grid-cols-[minmax(0,1fr)_auto]')
      expect(within(li).getByRole('button', { name: `Run ${JOBS[i].name}` }).parentElement).toHaveClass('whitespace-nowrap')
      // A description breaks anywhere: a long unbroken token in one (a path, a list of roots) never widens the page.
      expect(within(li).getByText(`${JOBS[i].name} does its work`)).toHaveClass('wrap-anywhere')
    }
    expect(within(items[2]).getByText('failed')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Registered background jobs' })).toBeNull()
  })

  it('clamps a long message to two lines, breaking anywhere, with a button that unfolds the whole text; a short one has none', async () => {
    wrap(<JobsPage />)
    await screen.findByRole('table', { name: 'Recent job runs' })
    // The long refresh message twice (the job's last message and its run) and the lock failure twice: four disclosures.
    const toggles = await screen.findAllByRole('button', { name: 'Show full message' })
    expect(toggles).toHaveLength(4)
    const table = screen.getByRole('table', { name: 'Recent job runs' })
    const [refresh, , lock] = within(table).getAllByRole('row').slice(1)
    const toggle = within(refresh).getByRole('button', { name: 'Show full message' })
    const message = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(message).toHaveTextContent(LONG) // the whole text is in the DOM (screen readers read it); the clamp is visual
    expect(message).toHaveClass('line-clamp-2', 'wrap-anywhere', 'whitespace-normal')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('Show less')
    expect(message).not.toHaveClass('line-clamp-2')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(message).toHaveClass('line-clamp-2')
    // A failed run's message keeps the failure colour; a short message has nothing to unfold.
    expect(within(lock).getByText(LOCK)).toHaveClass('text-neg-text')
    const ok = within(table).getByText('ok')
    expect(ok).toHaveClass('line-clamp-2')
    expect(within(ok.closest('td')!).queryByRole('button')).toBeNull()
  })

  it('fits the recent runs in a narrow panel: below @lg Started and Duration fold into a line under the job name, which breaks after its dots', async () => {
    wrap(<JobsPage />)
    const table = await screen.findByRole('table', { name: 'Recent job runs' })
    // Five columns where the panel holds them; the 4th and 5th fold away below @lg, header and cells alike.
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['#', 'Job · message', 'Result', 'Started', 'Duration'])
    expect(table.parentElement!.parentElement).toHaveClass('@max-lg:[&_th:nth-child(n+4)]:hidden', '@max-lg:[&_td:nth-child(n+4)]:hidden')
    const [refresh, nav, , running] = within(table).getAllByRole('row').slice(1)
    const cells = (row: HTMLElement) => within(row).getAllByRole('cell')

    // The job name breaks after its dots (wrap-anywhere is the last resort), also in a phone's one-line cells.
    const name = within(refresh).getByText('procurement.data.refresh')
    expect(name).toHaveClass('whitespace-normal', 'wrap-anywhere')
    expect(name.querySelectorAll('wbr')).toHaveLength(2)

    // The folded line repeats the start and how long the run took, and is hidden from @lg, where the columns show them.
    const navStart = fmtDateTime('2026-11-11 22:40:00')
    expect(within(cells(nav)[1]).getByText(`${navStart} · took 5 s`)).toHaveClass('@lg:hidden', 'whitespace-normal', 'text-muted')
    expect(cells(nav).slice(3).map((td) => td.textContent)).toEqual([navStart, '5 s'])
    // A run still going has no duration yet: the line shows its start only, the column a dash.
    const runStart = fmtDateTime('2026-11-12 09:30:00')
    expect(within(cells(running)[1]).getByText(runStart)).toHaveClass('@lg:hidden')
    expect(cells(running).slice(3).map((td) => td.textContent)).toEqual([runStart, '—'])
  })
})
