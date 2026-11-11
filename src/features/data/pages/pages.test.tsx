// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FreshnessResponse, FreshnessRow } from '@shared/marketdata'

const get = vi.fn()
const post = vi.fn()
vi.mock('../../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: vi.fn() } }))

import DatasetsPage from './DatasetsPage'
import DatabentoPage from './DatabentoPage'
import DownloadPage from './DownloadPage'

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
    expect([...groups[1].querySelectorAll('option')].map((o) => o.value).slice(-2)).toEqual(['proc_documents', 'proc_release_calendar'])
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
