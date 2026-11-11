import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { buildTargetSeries, candidateOrigins, originCountByHorizon, priceTargetSeries, readRootContractBars, tradingCoverMonth, type TargetBar, type TargetMonth } from './targets.js'

const CORN = UNIVERSE.corn.tonneFactor!

/** Weekdays from `from` to `to` inclusive (the sessions of a hand-built contract). */
function weekdays(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

const store = (symbol: string, dates: string[], close: (date: string, i: number) => number) =>
  upsertContractBars(dates.map((date, i) => ({ symbol, date, open: null, high: null, low: null, close: close(date, i), volume: null, openInterest: null, source: 'databento' })))

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

/** ZCZ26 trades to 14 Dec; ZCH27 from December to its 12 March expiry (10 March sessions); ZCK27 from January to 20 April. */
function seedCorn(): { feb: number[]; mar: number[] } {
  store('ZCZ26', weekdays('2026-12-01', '2026-12-14'), () => 430)
  const h = weekdays('2026-12-01', '2027-03-12')
  store('ZCH27', h, (d, i) => (d < '2027-02-01' ? 440 : d < '2027-03-01' ? 450 + i * 0.25 : 460 + i * 0.5))
  store('ZCK27', weekdays('2027-01-04', '2027-04-20'), (d) => (d.startsWith('2027-03') ? 999 : 470))
  const feb = h.map((d, i) => ({ d, c: d < '2027-03-01' ? 450 + i * 0.25 : 460 + i * 0.5 })).filter((x) => x.d.startsWith('2027-02')).map((x) => x.c)
  const mar = h.map((d, i) => ({ d, c: 460 + i * 0.5 })).filter((x) => x.d.startsWith('2027-03')).map((x) => x.c)
  return { feb, mar }
}

const month = (s: ReturnType<typeof priceTargetSeries>, m: string): TargetMonth => s.months.find((t) => t.month === m)!

describe('price target y(M): the covering contract, the floor, complete months only', () => {
  beforeEach(() => {
    useTestDb()
  })

  it('February and March both price off the March contract — March on its own 10 expiry-month sessions — in USD/t', () => {
    const { feb, mar } = seedCorn()
    expect(feb).toHaveLength(20)
    expect(mar).toHaveLength(10)
    const s = priceTargetSeries('corn', { asOf: '2027-04-20' })
    expect(s.months.map((t) => t.month)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03'])
    expect(month(s, '2026-12')).toEqual({ month: '2026-12', ds: '2026-12-01', origin: '2026-12-31', contract: 'ZCZ26', nBars: 10, y: 430 * CORN })
    expect(month(s, '2027-01')).toMatchObject({ contract: 'ZCH27', nBars: 21, y: 440 * CORN }) // the generator keeps 1 January
    expect(month(s, '2027-02')).toEqual({ month: '2027-02', ds: '2027-02-01', origin: '2027-02-28', contract: 'ZCH27', nBars: 20, y: mean(feb) * CORN })
    // March: ZCH27's 10 sessions to its expiry; ZCK27's March closes (999) are never read
    expect(month(s, '2027-03')).toEqual({ month: '2027-03', ds: '2027-03-01', origin: '2027-03-31', contract: 'ZCH27', nBars: 10, y: mean(mar) * CORN })
    expect(s.gaps).toEqual([])
    expect(s.storeThrough).toBe('2027-04-20')
    expect(s.dataThrough).toBe('2027-03-31')
    // April is the as-of month: never a target, said in the notes
    expect(s.notes).toContain('2027-04 has not ended on 2027-04-20: not a target')
  })

  it('converts the mean ¢/bu close with the universe tonne factor (455.75 ¢/bu → 179.421 USD/t)', () => {
    store('ZCH27', weekdays('2027-02-01', '2027-02-26'), () => 455.75)
    store('ZCK27', weekdays('2027-03-01', '2027-03-05'), () => 470)
    const s = priceTargetSeries('corn', { asOf: '2027-03-05' })
    expect(s.months).toHaveLength(1)
    expect(s.months[0].y).toBe(455.75 * CORN)
    expect(s.months[0].y).toBeCloseTo(179.421, 3)
  })

  it('a month inside the series below 5 closes is a listed gap with its contract and count — nothing is refused', () => {
    store('ZCZ26', weekdays('2026-12-01', '2026-12-14'), () => 430)
    store('ZCH27', [...weekdays('2027-01-04', '2027-01-29'), '2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', ...weekdays('2027-03-01', '2027-03-12')], () => 450)
    store('ZCK27', weekdays('2027-04-01', '2027-04-20'), () => 470)
    const s = priceTargetSeries('corn', { asOf: '2027-04-20' })
    expect(s.months.map((t) => t.month)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03'])
    expect(month(s, '2027-02')).toEqual({ month: '2027-02', ds: '2027-02-01', origin: '2027-02-28', contract: 'ZCH27', nBars: 4, y: null })
    expect(s.gaps).toEqual(['2027-02'])
    // five closes are enough (the floor is 5, not the blueprint's 10)
    store('ZCH27', ['2027-02-05'], () => 450)
    const t = priceTargetSeries('corn', { asOf: '2027-04-20' })
    expect(month(t, '2027-02')).toMatchObject({ nBars: 5, y: 450 * CORN })
    expect(t.gaps).toEqual([])
  })

  it('a month with no close of its covering contract inside the series is a gap of 0; months before the first full month are the start of history', () => {
    store('ZCH27', ['2026-06-15'], () => 420) // a stray early bar: June–November 2026 have no covering-contract closes
    store('ZCZ26', weekdays('2026-12-01', '2026-12-14'), () => 430)
    store('ZCH27', weekdays('2027-02-01', '2027-03-12'), () => 450) // no January closes
    store('ZCK27', weekdays('2027-04-01', '2027-04-02'), () => 470)
    const s = priceTargetSeries('corn', { asOf: '2027-04-05' })
    expect(s.months[0].month).toBe('2026-12')
    expect(month(s, '2027-01')).toMatchObject({ contract: 'ZCH27', nBars: 0, y: null })
    expect(s.gaps).toEqual(['2027-01'])
    expect(s.notes[0]).toBe('6 month(s) 2026-06 → 2026-11 before the first month with 5 closes of its covering contract (2026-12): the start of the history, skipped')
  })

  it('a month that has not ended is never a target — not on its last day, not with its bars stored, not while the store stops inside it', () => {
    seedCorn()
    // the last day of March: March has not ended (bars after the as-of are never read)
    const lastDay = priceTargetSeries('corn', { asOf: '2027-03-31' })
    expect(lastDay.months.at(-1)!.month).toBe('2027-02')
    expect(lastDay.storeThrough).toBe('2027-03-31')
    expect(lastDay.notes).toContain('2027-03 has not ended on 2027-03-31: not a target')
    // the first day of April with an April session stored: March is complete
    const next = priceTargetSeries('corn', { asOf: '2027-04-01' })
    expect(next.months.at(-1)).toMatchObject({ month: '2027-03', nBars: 10 })
    // a stale store: March has ended by the clock but nothing after 31 March is stored — March waits
    const stale = priceTargetSeries('corn', { asOf: '2027-04-20', bars: readRootContractBars('ZC', '2027-03-31') })
    expect(stale.months.at(-1)!.month).toBe('2027-02')
    expect(stale.notes).toContain('2027-03 has ended but no ZC bar dated after 2027-03-31 is stored (newest 2027-03-31): not a target until one is')
  })

  it('reads only the root\'s canonical contracts with a positive close, on or before the as-of', () => {
    seedCorn()
    upsertContractBars([
      { symbol: 'ZMH27', date: '2027-02-10', open: null, high: null, low: null, close: 300, volume: null, openInterest: null, source: 'databento' },
      { symbol: 'ZCH27-ZCK27', date: '2027-02-10', open: null, high: null, low: null, close: -5, volume: null, openInterest: null, source: 'databento' },
      { symbol: 'ZCN27', date: '2027-02-10', open: null, high: null, low: null, close: 0, volume: null, openInterest: null, source: 'databento' },
    ])
    const bars = readRootContractBars('ZC', '2027-02-26')
    expect(new Set(bars.map((b) => b.symbol))).toEqual(new Set(['ZCZ26', 'ZCH27', 'ZCK27']))
    expect(bars.every((b) => b.date <= '2027-02-26' && b.close > 0)).toBe(true)
    // the pure builder applies the same rule to bars it is handed
    const handed: TargetBar[] = [...bars, { symbol: 'ZCH27', date: '2027-02-27', close: 10_000 }, { symbol: 'ZCH27', date: '2027-02-25', close: -1 }]
    const s = buildTargetSeries({ root: 'ZC', asset: 'corn', bars: handed, asOf: '2027-02-26' })
    expect(s.months.at(-1)!.month).toBe('2027-01')
    expect(s.storeThrough).toBe('2027-02-26')
  })

  it('the reader\'s optional cuts only shorten the read: from a month\'s first day, only given symbols; nothing else changes', () => {
    seedCorn()
    const all = readRootContractBars('ZC', '2027-04-20')
    expect(readRootContractBars('ZC', '2027-04-20', {})).toEqual(all)
    // from: a month ('YYYY-MM' or its first day) — every bar of the root dated on or after that day
    const fromFeb = all.filter((b) => b.date >= '2027-02-01')
    expect(readRootContractBars('ZC', '2027-04-20', { from: '2027-02' })).toEqual(fromFeb)
    expect(readRootContractBars('ZC', '2027-04-20', { from: '2027-02-01' })).toEqual(fromFeb)
    // a mid-month cut would leave a partial first month that passes the floor with a wrong mean: refused
    expect(() => readRootContractBars('ZC', '2027-04-20', { from: '2027-02-15' })).toThrow("from must be a month ('YYYY-MM' or 'YYYY-MM-01')")
    expect(() => readRootContractBars('ZC', '2027-04-20', { from: '2027-13' })).toThrow('from must be a month')
    // a series built from a cut read keeps the values of the months it holds (display only: its origins are not the series')
    const cut = priceTargetSeries('corn', { asOf: '2027-04-20', bars: readRootContractBars('ZC', '2027-04-20', { from: '2027-02' }) })
    expect(cut.months.map((t) => [t.month, t.y])).toEqual(priceTargetSeries('corn', { asOf: '2027-04-20' }).months.filter((t) => t.month >= '2027-02').map((t) => [t.month, t.y]))
    // symbols: only those canonical contracts of the root, each with every bar on or before the as-of
    expect(readRootContractBars('ZC', '2027-04-20', { symbols: ['ZCK27', 'ZCZ26', 'ZCK27'] })).toEqual(all.filter((b) => b.symbol === 'ZCK27' || b.symbol === 'ZCZ26'))
    expect(readRootContractBars('ZC', '2027-04-20', { symbols: [] })).toEqual([])
    expect(readRootContractBars('ZC', '2027-04-20', { from: '2027-03', symbols: ['ZCH27'] })).toEqual(all.filter((b) => b.symbol === 'ZCH27' && b.date >= '2027-03-01'))
    expect(() => readRootContractBars('ZC', '2027-04-20', { symbols: ['ZMH27'] })).toThrow('"ZMH27" not canonical ZC contract symbol(s)')
    expect(() => readRootContractBars('ZC', '2027-04-20', { symbols: ["ZCH27' OR 1=1 --"] })).toThrow('not canonical ZC contract symbol(s)')
  })

  it('a line without a listed future has no price target', () => {
    expect(() => priceTargetSeries('malt', { asOf: '2027-04-20' })).toThrow('malt has no listed future: no price_usd target')
  })

  it('sugar converts ¢/lb with its own tonne factor; an SB delivery month prices off the next contract, because its own stopped trading the month before', () => {
    store('SBH27', weekdays('2027-01-04', '2027-02-26'), () => 18) // ICE: SBH27's last trading day is the last business day of February
    store('SBK27', weekdays('2027-01-04', '2027-05-03'), () => 18.5)
    const s = priceTargetSeries('sugar', { asOf: '2027-05-03' })
    expect(s.months.map((t) => [t.month, t.contract, t.nBars, t.y])).toEqual([
      ['2027-01', 'SBH27', 20, 18 * UNIVERSE.sugar.tonneFactor!],
      ['2027-02', 'SBH27', 20, 18 * UNIVERSE.sugar.tonneFactor!],
      ['2027-03', 'SBK27', 23, 18.5 * UNIVERSE.sugar.tonneFactor!], // SBH27 trades no session in March: May's contract is the one trading
      ['2027-04', 'SBK27', 22, 18.5 * UNIVERSE.sugar.tonneFactor!],
    ])
    expect(s.gaps).toEqual([])
    // The rule itself: CBOT grains keep their own month, ICE sugar moves on when its contract has expired.
    expect(tradingCoverMonth('ZC', '2027-03')).toBe('2027-03')
    expect(tradingCoverMonth('ZC', '2027-02')).toBe('2027-03')
    expect(tradingCoverMonth('ZM', '2027-02')).toBe('2027-03')
    expect(tradingCoverMonth('SB', '2027-02')).toBe('2027-03')
    expect(tradingCoverMonth('SB', '2027-03')).toBe('2027-05')
    expect(tradingCoverMonth('SB', '2027-10')).toBe('2028-03')
    expect(tradingCoverMonth('SB', '2027-11')).toBe('2028-03')
  })
})

describe('candidate origins and scored origins per horizon', () => {
  const months = (n: number, gapAt: number[] = []): TargetMonth[] =>
    Array.from({ length: n }, (_, i) => {
      const y = 2010 + Math.floor((i + 5) / 12)
      const m = String(((i + 5) % 12) + 1).padStart(2, '0')
      const end = new Date(Date.UTC(y, Number(m), 0)).toISOString().slice(0, 10)
      return { month: `${y}-${m}`, ds: `${y}-${m}-01`, origin: end, contract: 'ZCN10', nBars: 20, y: gapAt.includes(i) ? null : 100 + i }
    })

  it('the first origin is the 96th month; the live (last) month is a candidate; fewer than 96 months → none', () => {
    const series = months(100) // 2010-06 … 2018-09
    const origins = candidateOrigins(series)
    expect(origins).toHaveLength(5)
    expect(origins[0]).toBe(series[95].origin)
    expect(origins[0]).toBe('2018-05-31')
    expect(origins.at(-1)).toBe('2018-09-30')
    expect(candidateOrigins(months(95))).toEqual([])
    expect(candidateOrigins(months(96))).toEqual(['2018-05-31'])
  })

  it('an origin is scored at h only when month origin+h is observed in the series', () => {
    const series = months(100, [98]) // a gap at 2018-08
    const counts = originCountByHorizon(series, candidateOrigins(series), 12)
    expect(counts[1]).toBe(3) // 05→06, 06→07, 08→09 (07→08 is the gap, 09→10 not observed)
    expect(counts[2]).toBe(2) // 05→07, 07→09
    expect(counts[4]).toBe(1) // 05→09
    expect(counts[5]).toBe(0)
    expect(Object.keys(counts)).toHaveLength(12)
  })
})
