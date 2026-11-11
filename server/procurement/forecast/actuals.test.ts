import { beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars } from '../../db/shared-repo.js'
import { addMonths } from '../../../shared/procurement.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { contractSymbol } from '../prices.js'
import { ACTUAL_SOURCE_PREFIX, actualsLineText, computeActuals, hasPriceRun, priceRunLines } from './actuals.js'
import { readActuals } from './repo.js'
import { priceTargetSeries } from './targets.js'

const CORN = UNIVERSE.corn.tonneFactor!

function weekdays(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** A contract's ordinal (2015-03 → 3) and a date's month index (2013-01 → 1): every close is 400 + 2·ord + idx, constant within a month. */
const ord = (contractMonth: string) => (Number(contractMonth.slice(0, 4)) - 2015) * 12 + Number(contractMonth.slice(5, 7))
const idx = (date: string) => (Number(date.slice(0, 4)) - 2013) * 12 + Number(date.slice(5, 7))
const close = (contractMonth: string, date: string) => 400 + 2 * ord(contractMonth) + idx(date)

/** ZC contracts of 2015–2024, each trading from the 1st of the month 14 months before its contract month through the 12th of it, dated on or before `through`; `skip` leaves bars out. */
function seedZc(through: string, skip: (symbol: string, date: string) => boolean = () => false): void {
  const rows = []
  for (let y = 2015; y <= 2024; y++) {
    for (const m of [3, 5, 7, 9, 12]) {
      const c = `${y}-${String(m).padStart(2, '0')}`
      const symbol = contractSymbol('ZC', c)
      for (const date of weekdays(`${addMonths(c, -14)}-01`, `${c}-12`)) {
        if (date > through || skip(symbol, date)) continue
        rows.push({ symbol, date, open: null, high: null, low: null, close: close(c, date), volume: null, openInterest: null, source: 'databento' })
      }
    }
  }
  upsertContractBars(rows)
}

beforeEach(() => {
  useTestDb()
})

describe('priceRunLines / hasPriceRun', () => {
  it('the lines holding a price run are each line’s price run with a listed future: corn, milling_wheat, soymeal, sugar; malt has none', () => {
    expect(priceRunLines()).toEqual(['corn', 'milling_wheat', 'soymeal', 'sugar'])
    expect(hasPriceRun('malt')).toBe(false)
    for (const line of priceRunLines()) expect(hasPriceRun(line), line).toBe(true)
  })
})

describe('computeActuals', () => {
  it('writes one actual per complete month with a value — the export target, sourced from its covering contract — and a second run changes nothing', () => {
    seedZc('2024-01-15')
    const first = computeActuals({ asOf: '2024-01-15', computedAt: '2024-01-15T22:30:00Z' })
    expect(first).toMatchObject({ asOf: '2024-01-15', inserted: 108, updated: 0, unchanged: 0 })
    expect(first.lines.map((l) => l.line)).toEqual(['corn', 'milling_wheat', 'soymeal', 'sugar'])
    expect(first.lines[0]).toMatchObject({ line: 'corn', months: 108, inserted: 108, through: '2023-12-01', gaps: [], note: null })
    for (const l of first.lines.slice(1)) {
      expect(l, l.line).toMatchObject({ months: 0, inserted: 0, through: null })
      expect(l.note, l.line).toMatch(/no (ZW|ZM|SB) contract bars stored on or before 2024-01-15/)
    }

    const actuals = readActuals('corn', 'price_usd')
    expect(actuals).toHaveLength(108)
    expect(actuals[0]).toEqual({ commodity: 'corn', target: 'price_usd', month: '2015-01-01', value: 431 * CORN, source: `${ACTUAL_SOURCE_PREFIX}ZCH15`, asOf: '2024-01-15T22:30:00Z' })
    expect(actuals.at(-1)).toMatchObject({ month: '2023-12-01', source: 'contract_bars:ZCZ23' })
    expect(actuals.some((a) => a.month === '2024-01-01')).toBe(false) // the as-of month has not ended
    // Exactly the export's target: every value is the series' own.
    const series = priceTargetSeries('corn', { asOf: '2024-01-15' })
    expect(actuals.map((a) => [a.month, a.value])).toEqual(series.months.map((t) => [t.ds, t.y]))

    const again = computeActuals({ asOf: '2024-01-15', computedAt: '2024-02-01T22:30:00Z' })
    expect(again).toMatchObject({ inserted: 0, updated: 0, unchanged: 108 })
    expect(readActuals('corn', 'price_usd')[0].asOf).toBe('2024-01-15T22:30:00Z') // unchanged keeps computed_at
    expect(actualsLineText(again.lines[0])).toBe('corn 108 month(s) through 2023-12 (0 new, 0 revised)')
    expect(actualsLineText(again.lines[3])).toMatch(/^sugar: no SB contract bars/)
  })

  it('a corrected bar revises only its month (a new computed_at); a later month becomes an actual once a bar after its last day is stored', () => {
    seedZc('2024-01-15')
    computeActuals({ asOf: '2024-01-15', lines: ['corn'], computedAt: '2024-01-15T22:30:00Z' })
    upsertContractBars([{ symbol: 'ZCH15', date: '2015-01-05', open: null, high: null, low: null, close: 431 + 22 * 10, volume: null, openInterest: null, source: 'databento' }])
    const revised = computeActuals({ asOf: '2024-01-15', lines: ['corn'], computedAt: '2024-01-16T22:30:00Z' })
    expect(revised).toMatchObject({ inserted: 0, updated: 1, unchanged: 107 })
    const jan15 = readActuals('corn', 'price_usd', { from: '2015-01-01', to: '2015-01-01' })[0]
    expect(jan15).toMatchObject({ value: (431 + 10) * CORN, asOf: '2024-01-16T22:30:00Z' }) // 22 closes, one of them 220 higher: the mean moves by 10
    expect(readActuals('corn', 'price_usd', { from: '2015-02-01', to: '2015-02-01' })[0].asOf).toBe('2024-01-15T22:30:00Z')

    seedZc('2024-02-20')
    const later = computeActuals({ asOf: '2024-02-20', lines: ['corn'] })
    expect(later.lines[0]).toMatchObject({ inserted: 1, through: '2024-01-01' })
    expect(readActuals('corn', 'price_usd', { from: '2024-01-01' })).toEqual([expect.objectContaining({ month: '2024-01-01', source: 'contract_bars:ZCH24' })])
  })

  it('a gap month gets no actual, a month whose last sessions are not stored waits, lines map to their price run once and malt is noted', () => {
    // ZCH16 keeps 3 closes in February 2016: below MIN_TARGET_BARS, a gap inside the series; no bar after 2023-12-29.
    let kept = 0
    seedZc('2023-12-29', (symbol, date) => symbol === 'ZCH16' && date.startsWith('2016-02') && ++kept > 3)
    const report = computeActuals({ asOf: '2024-01-02', lines: ['feed_wheat', 'corn', 'malt', 'milling_wheat'] })
    expect(report.lines.map((l) => l.line)).toEqual(['milling_wheat', 'corn', 'malt'])
    const corn = report.lines[1]
    expect(corn).toMatchObject({ months: 106, inserted: 106, gaps: ['2016-02'], through: '2023-11-01' }) // December waits for a bar dated after its last day
    expect(readActuals('corn', 'price_usd').some((a) => a.month === '2016-02-01' || a.month === '2023-12-01')).toBe(false)
    expect(report.lines[2]).toMatchObject({ line: 'malt', months: 0, inserted: 0, note: 'malt has no listed future: no price_usd actual (a cost build-up applies)' })
    expect(() => computeActuals({ asOf: '2024-02-30' })).toThrow(/calendar date/)
  })
})
