import { describe, expect, it } from 'vitest'
import { optionExpiry } from './optionExpiry'

describe('optionExpiry: standard-month exchange options (CBOT grains, ICE sugar)', () => {
  it('CBOT corn: the last Friday at least two business days before the first notice day (published expiries)', () => {
    // FND 2025-06-30 (Mon): Friday 06-27 is only one business day before it, so 06-20.
    expect(optionExpiry('ZC', '2025-07')).toMatchObject({ lastTrade: '2025-06-20', firstNotice: '2025-06-30', exchange: 'CBOT', exercise: 'american' })
    expect(optionExpiry('ZC', '2025-09')?.lastTrade).toBe('2025-08-22')
    expect(optionExpiry('ZC', '2025-05')?.lastTrade).toBe('2025-04-25')
    // FND 2025-11-28 (the Friday after Thanksgiving is a business day): Friday 11-21.
    expect(optionExpiry('ZC', '2025-12')?.lastTrade).toBe('2025-11-21')
    // FND 2026-02-27 is itself a Friday (0 business days after): one week earlier.
    expect(optionExpiry('ZC', '2026-03')?.lastTrade).toBe('2026-02-20')
    // FND 2026-06-30 (Tue): Friday 06-26 precedes it by exactly two business days (06-29, 06-30).
    expect(optionExpiry('ZC', '2026-07')?.lastTrade).toBe('2026-06-26')
  })

  it('the same CBOT rule for wheat (SRW and HRW) and soybean meal', () => {
    expect(optionExpiry('ZW', '2025-12')?.lastTrade).toBe('2025-11-21')
    expect(optionExpiry('KE', '2025-12')?.lastTrade).toBe('2025-11-21')
    expect(optionExpiry('ZM', '2025-12')?.lastTrade).toBe('2025-11-21')
    // Soybean meal lists August and October too.
    expect(optionExpiry('ZM', '2026-08')?.lastTrade).toBe('2026-07-24')
  })

  it('a Friday that is an exchange holiday moves to the business day before it', () => {
    // Easter 2038 is 04-25, so Good Friday 2038-04-23 is the qualifying Friday before FND 2038-04-30 of May-38.
    expect(optionExpiry('ZC', '2038-05')?.lastTrade).toBe('2038-04-22')
    // In 2026 Good Friday (04-03) is not the qualifying Friday for May: 04-24 stands.
    expect(optionExpiry('ZM', '2026-05')?.lastTrade).toBe('2026-04-24')
  })

  it('ICE sugar No. 11: the 15th of the month before, or the next business day', () => {
    // 2026-02-15 is a Sunday and 02-16 Presidents Day: 02-17.
    expect(optionExpiry('SB', '2026-03')).toMatchObject({ lastTrade: '2026-02-17', firstNotice: null, exchange: 'ICE' })
    expect(optionExpiry('SB', '2026-05')?.lastTrade).toBe('2026-04-15')
    expect(optionExpiry('SB', '2026-07')?.lastTrade).toBe('2026-06-15')
    expect(optionExpiry('SB', '2026-10')?.lastTrade).toBe('2026-09-15')
  })

  it('no listed standard option: a month the root does not list, the FX leg, an unknown root; a malformed month throws', () => {
    expect(optionExpiry('ZC', '2026-04')).toBeNull()
    expect(optionExpiry('SB', '2026-12')).toBeNull()
    expect(optionExpiry('USDPHP', '2026-12')).toBeNull()
    expect(optionExpiry('XX', '2026-12')).toBeNull()
    expect(() => optionExpiry('ZC', '2026-13')).toThrow()
  })

  it('always expires before the future itself (CBOT last trade = business day before the 15th of the month)', () => {
    for (const m of ['2026-03', '2026-05', '2026-07', '2026-09', '2026-12']) {
      const e = optionExpiry('ZC', m)!
      expect(e.lastTrade < `${m}-01`).toBe(true)
    }
  })
})
