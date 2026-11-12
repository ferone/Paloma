// The figure keys the AI analyst and the procurement window check compare (numbers.ts), PURE: a date
// and a month are figures of their own and never yield a negative month or day, and a minus written
// before a currency sign or code stays with its amount while a hyphen joined to a figure stays a
// hyphen. The analyst's own cases (canonical forms, the marks of a reading) are in analyst.test.ts.
import { describe, expect, it } from 'vitest'
import { canonical, corpusKeys, numberKeys } from './numbers.js'

describe('dates and months', () => {
  it('a month is its own key plus its year — never a negative month — on either side of a range', () => {
    expect(numberKeys('delivery 2027-03')).toEqual(new Set(['2027-03', '2027']))
    expect(numberKeys('delivery 2027-03, then 2026-12')).toEqual(new Set(['2027-03', '2027', '2026-12', '2026']))
    expect(numberKeys('MY 2025/26, 12 months 2026-11 → 2027-10')).toEqual(new Set(['2025', '26', '12', '2026-11', '2026', '2027-10', '2027']))
    expect(numberKeys('2026-11–2027-10')).toEqual(new Set(['2026-11', '2026', '2027-10', '2027']))
    expect(canonical('2027-03')).toBe('2027-03')
    expect(canonical('2026-11 → 2027-10')).toBe('2026-11')
  })

  it('a full date stays one key; no date or month yields a negative number', () => {
    expect(numberKeys('as of 2026-11-05; released 2026-11-10T17:00:00Z')).toEqual(new Set(['2026-11-05', '2026-11-10', '17', '0']))
    const keys = corpusKeys(['RECOMMENDATIONS — delivery 2027-03 as of 2026-11-05', 'REQUIREMENTS — 12 months 2026-11 → 2027-10, entered 2026-11-01'], 'Mar 2027')
    expect([...keys].filter((k) => k.startsWith('-'))).toEqual([])
  })

  it('what is not a calendar month is two figures joined by a hyphen, never a negative one: a month 13, a year outside 1900–2099, a number glued to the year', () => {
    expect(numberKeys('2027-13')).toEqual(new Set(['2027', '13']))
    expect(numberKeys('1200-11')).toEqual(new Set(['1200', '11']))
    expect(numberKeys('12027-03')).toEqual(new Set(['12027', '3']))
    expect(canonical('2027-13')).toBe('2027')
  })

  it('a hyphen joined to a word or a figure is no sign: month labels, report numbers and year ranges', () => {
    expect(numberKeys('Nov-26 and Dec-26')).toEqual(new Set(['26']))
    expect(numberKeys('WASDE-677 (2026-11-10)')).toEqual(new Set(['677', '2026-11-10']))
    expect(numberKeys('market year 2026-2027')).toEqual(new Set(['2026', '2027']))
    expect(canonical('Nov-26')).toBe('26')
    // So a model's "−26 %" is not in a corpus whose only 26 is a month label, while a spaced or bracketed minus stays a sign.
    const corpus = corpusKeys(['CALENDAR — Nov-26 layer, WASDE-677 out'], '')
    expect([...numberKeys('Corn fell −26 %.')].every((k) => corpus.has(k))).toBe(false)
    expect(numberKeys('saving −26 (CI −40, +3)')).toEqual(new Set(['-26', '-40', '3']))
  })

  it('"−3 %" is not in a corpus whose only 3 is the month of 2027-03; the month itself and its year are', () => {
    const corpus = corpusKeys(['RECOMMENDATIONS — Corn: layer for delivery 2027-03.'], '')
    expect([...numberKeys('Corn futures fell −3 % last week.')].every((k) => corpus.has(k))).toBe(false)
    expect([...numberKeys('Delivery 2027-03.')].every((k) => corpus.has(k))).toBe(true)
    expect([...numberKeys('The March 2027 delivery.')].every((k) => corpus.has(k))).toBe(true)
    expect([...numberKeys('Delivery 2027-07.')].every((k) => corpus.has(k))).toBe(false)
  })
})

describe('signed amounts', () => {
  it('a minus directly before a currency sign or code stays with the amount, as a minus before the figure does', () => {
    for (const t of ['worst case −₱2,600 /t', '(CI -₱2,600', '−PHP 2,600', '−2,600 PHP/t', '−$2,600', '−US$2,600', '−USD 2,600', '−USD2,600']) expect(numberKeys(t), t).toEqual(new Set(['-2600']))
    expect(canonical('−₱2,600 /t')).toBe('-2600')
    expect(canonical('−PHP 2,600')).toBe('-2600')
    expect(canonical('−2,600 PHP/t')).toBe('-2600')
  })

  it('an unsigned amount stays positive, a spaced minus is a dash, and a hyphen joined to a word or figure is no sign', () => {
    expect(numberKeys('₱2,600 /t')).toEqual(new Set(['2600']))
    expect(numberKeys('+₱9.6M')).toEqual(new Set(['9.6']))
    expect(numberKeys('worst case − $2,600')).toEqual(new Set(['2600']))
    expect(numberKeys('₱110-₱950 /t')).toEqual(new Set(['110', '950']))
    expect(numberKeys('USD-PHP 58.2')).toEqual(new Set(['58.2']))
    expect(numberKeys('each signal −1 … +1')).toEqual(new Set(['-1', '1']))
    expect(canonical('₱110-₱950')).toBe('110')
  })

  it('"−2,600 PHP/t" and "−₱2,600 /t" are both in a corpus holding "−₱2,600 /t"; "₱2,600 /t" without its minus is not', () => {
    const corpus = corpusKeys(['WORST CASE — −₱2,600 /t'], '')
    expect(corpus).toEqual(new Set(['-2600']))
    for (const t of ['The worst case is −2,600 PHP/t.', 'The worst case is −₱2,600 /t.']) expect([...numberKeys(t)].every((k) => corpus.has(k)), t).toBe(true)
    expect([...numberKeys('The worst case is ₱2,600 /t.')].every((k) => corpus.has(k))).toBe(false)
    // The analyst's listed figures read the same way.
    expect(corpus.has(canonical('−₱2,600')!)).toBe(true)
    expect(corpus.has(canonical('₱2,600')!)).toBe(false)
  })
})
