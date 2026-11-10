import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { upsertDailyBars } from '../db/repo.js'
import { upsertMacro } from '../db/shared-repo.js'
import { FX_SOURCE_LABEL, audPhp, budgetRate, dateOf, fxForward, fxQuoteFor, fxRate, fxSeries, fxSnapshot } from './fx.js'
import { ensureProcurement, upsertPriceSnapshots } from './repo.js'

const AS_OF = '2026-11-08'

const yahoo = (symbol: string, date: string, close: number) => upsertDailyBars([{ symbol, date, close, source: 'yahoo' }])
const macro = (seriesId: string, date: string, value: number, source: string) => upsertMacro([{ seriesId, date, value, source }])

describe('fxRate precedence', () => {
  beforeEach(() => {
    useTestDb()
    ensureProcurement()
  })

  it('answers from Yahoo PHP=X when it is the only source, dated on or before the date, with its label', () => {
    yahoo('PHP=X', '2026-11-06', 63.143)
    yahoo('PHP=X', '2026-11-09', 63.2)
    const q = fxRate(AS_OF)
    expect(q).toEqual({ currency: 'USD', toPhp: 63.143, usdPhp: 63.143, kind: 'spot', asOf: '2026-11-06', source: FX_SOURCE_LABEL.yahoo })
    expect(fxRate('2026-11-09')!.usdPhp).toBe(63.2)
    expect(fxRate('2026-11-05')).toBeNull()
  })

  it('prefers BSP over Yahoo over ECB, and honours `prefer` as the first source tried', () => {
    yahoo('PHP=X', '2026-11-06', 63.143)
    macro('USDPHP_ECB', '2026-11-06', 63.0, 'frankfurter')
    expect(fxRate(AS_OF)!.source).toBe(FX_SOURCE_LABEL.yahoo)
    macro('USDPHP_BSP', '2026-11-06', 63.1, 'bsp')
    const bsp = fxRate(AS_OF)!
    expect(bsp.usdPhp).toBe(63.1)
    expect(bsp.source).toBe(FX_SOURCE_LABEL.bsp)
    expect(fxRate(AS_OF, 'ecb')).toMatchObject({ usdPhp: 63.0, source: FX_SOURCE_LABEL.ecb })
    expect(fxRate(AS_OF, 'yahoo')).toMatchObject({ usdPhp: 63.143, source: FX_SOURCE_LABEL.yahoo })
  })

  it('falls back to the dated USDPHP snapshot, labelled, and to null when nothing is stored (never 0)', () => {
    expect(fxRate(AS_OF)).toBeNull()
    upsertPriceSnapshots([{ asOf: '2026-11-06', symbol: 'USDPHP', price: 63.143, source: 'bsp', tag: 'DEMO' }])
    expect(fxRate(AS_OF)).toMatchObject({ usdPhp: 63.143, asOf: '2026-11-06', source: 'snapshot:bsp' })
    expect(fxRate('2026-11-05')).toBeNull()
    expect(() => dateOf('2026-11')).toThrow(/ISO date/)
    expect(dateOf('2026-11-08T10:00:00Z')).toBe(AS_OF)
  })
})

describe('forwards and the budget rate', () => {
  beforeEach(() => {
    useTestDb()
    ensureProcurement()
    yahoo('PHP=X', '2026-11-06', 63.143)
  })

  it('reads a stored tenor, interpolates between tenors and holds flat beyond the longest', () => {
    expect(fxForward(2, AS_OF)).toMatchObject({ mid: 63.261, indicative: true, asOf: '2026-11-06' })
    expect(fxForward(2, AS_OF)!.source).toContain('2M forward')
    const f13 = fxForward(13, AS_OF)!
    expect(f13.mid).toBeCloseTo(64.111 + (65.031 - 64.111) / 12, 6)
    expect(f13.source).toContain('interpolated 12M–24M')
    const f30 = fxForward(30, AS_OF)!
    expect(f30.mid).toBe(65.031)
    expect(f30.source).toContain('held flat at the 24M tenor')
    expect(fxForward(0, AS_OF)).toBeNull()
    expect(fxForward(3, '2026-01-01')).toBeNull()
  })

  it('budget rate = the 1M…12M average of the seeded strip (63.65), kind budget; spot without a strip; null without any rate', () => {
    const b = budgetRate(AS_OF)!
    expect(b.usdPhp).toBeCloseTo(63.65, 2)
    expect(b.kind).toBe('budget')
    expect(b.source).toContain('12M forward-strip average')
    expect(b.source).toContain('Modeled')
    expect(budgetRate('2026-01-01')).toBeNull()
    yahoo('PHP=X', '2025-12-31', 58.5)
    expect(budgetRate('2026-01-01')).toMatchObject({ usdPhp: 58.5, kind: 'spot', source: expect.stringContaining('spot stands in for the budget rate') })
  })

  it('forward and budget kinds without a strip on or before the as-of (a backtest date) are the labelled spot, never the empty state; nothing stored is still null', () => {
    yahoo('PHP=X', '2026-09-30', 58.9)
    const fwd = fxQuoteFor('forward', '2026-10-01', 5)!
    expect(fwd).toMatchObject({ currency: 'USD', kind: 'spot', usdPhp: 58.9, toPhp: 58.9, asOf: '2026-09-30' })
    expect(fwd.source).toBe(`${FX_SOURCE_LABEL.yahoo} · no USD/PHP forward strip dated on or before 2026-10-01 in proc_fx_forwards: spot stands in for the 5M forward`)
    expect(fxQuoteFor('budget', '2026-10-01')).toMatchObject({ kind: 'spot', usdPhp: 58.9, source: expect.stringContaining('spot stands in for the budget rate') })
    expect(fxForward(5, '2026-10-01')).toBeNull()
    expect(fxQuoteFor('forward', '2026-10-01', 5, 'AUD')).toBeNull()
    yahoo('AUDUSD=X', '2026-09-30', 0.66)
    const aud = fxQuoteFor('forward', '2026-10-01', 5, 'AUD')!
    expect(aud).toMatchObject({ currency: 'AUD', kind: 'spot', usdPhp: 58.9 })
    expect(aud.toPhp).toBeCloseTo(0.66 * 58.9, 9)
    expect(fxQuoteFor('forward', '2026-09-01', 5)).toBeNull()
    expect(fxQuoteFor('forward', AS_OF, 5)).toMatchObject({ kind: 'forward', usdPhp: 63.531 })
  })
})

describe('AUD cross and fxQuoteFor', () => {
  beforeEach(() => {
    useTestDb()
    ensureProcurement()
    yahoo('PHP=X', '2026-11-06', 63.143)
  })

  it('audPhp: AUDPHP=X first, else AUDUSD=X × USD/PHP with both legs in the label, null without an AUD leg', () => {
    expect(audPhp(AS_OF)).toBeNull()
    yahoo('AUDUSD=X', '2026-11-05', 0.655)
    const cross = audPhp(AS_OF)!
    expect(cross.toPhp).toBeCloseTo(0.655 * 63.143, 9)
    expect(cross.usdPhp).toBe(63.143)
    expect(cross.currency).toBe('AUD')
    expect(cross.asOf).toBe('2026-11-05')
    expect(cross.source).toContain('AUDUSD=X')
    expect(cross.source).toContain(FX_SOURCE_LABEL.yahoo)
    yahoo('AUDPHP=X', '2026-11-06', 41.2)
    expect(audPhp(AS_OF)).toMatchObject({ toPhp: 41.2, source: expect.stringContaining('AUDPHP=X') })
  })

  it('fxQuoteFor: spot, forward (tenor < 1 is spot), budget, PHP and AUD currencies, null when the rate is not stored', () => {
    expect(fxQuoteFor('spot', AS_OF)).toMatchObject({ kind: 'spot', usdPhp: 63.143 })
    expect(fxQuoteFor('forward', AS_OF, 3)).toMatchObject({ kind: 'forward', usdPhp: 63.351, toPhp: 63.351, asOf: '2026-11-06' })
    expect(fxQuoteFor('forward', AS_OF, 0)).toMatchObject({ kind: 'spot', usdPhp: 63.143 })
    expect(fxQuoteFor('forward', AS_OF)).toMatchObject({ kind: 'spot' })
    expect(fxQuoteFor('budget', AS_OF)!.usdPhp).toBeCloseTo(63.65, 2)
    expect(fxQuoteFor('spot', AS_OF, undefined, 'PHP')).toMatchObject({ currency: 'PHP', toPhp: 1, usdPhp: 63.143 })
    expect(fxQuoteFor('spot', AS_OF, undefined, 'AUD')).toBeNull()
    yahoo('AUDPHP=X', '2026-11-06', 41.2)
    const audDirect = fxQuoteFor('forward', AS_OF, 3, 'AUD')!
    expect(audDirect).toMatchObject({ currency: 'AUD', toPhp: 41.2, usdPhp: 63.351, kind: 'forward' })
    expect(audDirect.source).toContain('AUDPHP=X (spot cross)')
    yahoo('AUDUSD=X', '2026-11-06', 0.655)
    const audFwd = fxQuoteFor('forward', AS_OF, 3, 'AUD')!
    expect(audFwd.toPhp).toBeCloseTo(0.655 * 63.351, 9)
    expect(audFwd.usdPhp).toBe(63.351)
    expect(audFwd.kind).toBe('forward')
    expect(fxQuoteFor('spot', '2026-01-01')).toBeNull()
  })

  it('fxSeries returns one source for the whole range and fxSnapshot the FX block of a price snapshot', () => {
    yahoo('PHP=X', '2026-11-09', 63.2)
    yahoo('PHP=X', '2026-12-01', 63.4)
    const s = fxSeries('2026-11-01', '2026-11-30')
    expect(s.source).toBe(FX_SOURCE_LABEL.yahoo)
    expect(s.points).toEqual([
      { date: '2026-11-06', usdPhp: 63.143 },
      { date: '2026-11-09', usdPhp: 63.2 },
    ])
    macro('USDPHP_BSP', '2026-11-07', 63.1, 'bsp')
    expect(fxSeries('2026-11-01', '2026-11-30')).toEqual({ source: FX_SOURCE_LABEL.bsp, points: [{ date: '2026-11-07', usdPhp: 63.1 }] })
    expect(fxSeries('2020-01-01', '2020-12-31')).toEqual({ source: null, points: [] })
    expect(fxSnapshot(AS_OF)).toMatchObject({ usdPhp: 63.1, audPhp: null, asOf: '2026-11-07' })
    expect(fxSnapshot('2020-01-01')).toMatchObject({ usdPhp: null, audPhp: null, asOf: null, source: expect.stringContaining('npm run data:yahoo') })
  })
})
