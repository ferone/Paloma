import { describe, expect, it, vi } from 'vitest'

// No network: every Yahoo call is a spy that resolves empty.
vi.mock('../services/yahoo-finance.service.js', () => ({
  getDetailedQuotes: vi.fn(async () => []),
  getBarsSince: vi.fn(async () => []),
  getFundProfile: vi.fn(async () => null),
}))

import { getBarsSince, getDetailedQuotes } from '../services/yahoo-finance.service.js'
import { buildEtfs } from './etfs'

describe('buildEtfs', () => {
  it('answers an asset without funds explicitly, without asking Yahoo (barley is a FRED cash series)', async () => {
    const r = await buildEtfs('barley')
    expect(r).toMatchObject({ metal: 'barley', spotSymbol: 'PBARLUSDM', rows: [], spotReturns: { m1: null, y1: null } })
    expect(r.provenance.source).toMatch(/No ETF or miners proxy for barley/)
    expect(getDetailedQuotes).not.toHaveBeenCalled()
    expect(getBarsSince).not.toHaveBeenCalled()
  })

  it('quotes the spot proxy together with the funds for a Yahoo-priced asset', async () => {
    vi.mocked(getDetailedQuotes).mockClear()
    const r = await buildEtfs('corn')
    expect(r.spotSymbol).toBe('ZC=F')
    const symbols = vi.mocked(getDetailedQuotes).mock.calls[0][0]
    expect(symbols[0]).toBe('ZC=F')
    expect(symbols).toContain('CORN')
    expect(r.rows).toEqual([]) // no quotes came back
  })
})
