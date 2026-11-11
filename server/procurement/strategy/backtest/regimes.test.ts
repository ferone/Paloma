import { describe, expect, it } from 'vitest'
import { GRAIN_REGIME_WINDOWS, regimesForAsset } from '../../../quant/validation/regimes.js'
import { PH_REGIME_WINDOWS, backtestRegimes, regimeMonths, regimesOfMonth } from './regimes.js'

describe('PH_REGIME_WINDOWS', () => {
  it('holds the five dated windows of blueprint D (BD:415), each with its note, frozen', () => {
    expect(PH_REGIME_WINDOWS.map((w) => [w.name, w.start, w.end])).toEqual([
      ['ASF-2019-21', '2019-08-01', '2021-12-31'],
      ['COVID-2020', '2020-03-01', '2020-06-30'],
      ['Black-Sea-2022', '2022-02-24', '2022-07-31'],
      ['Peso-2026', '2026-07-01', '2026-12-31'],
      ['El-Nino-2026-27', '2026-09-01', '2027-06-30'],
    ])
    expect(PH_REGIME_WINDOWS.every((w) => w.note.length > 10)).toBe(true)
    expect(Object.isFrozen(PH_REGIME_WINDOWS)).toBe(true)
    expect(PH_REGIME_WINDOWS.every((w) => Object.isFrozen(w))).toBe(true)
  })
})

describe('backtestRegimes: regimesForAsset(asset) ∪ the PH windows', () => {
  it('joins the grain windows with the PH ones by start then name, Black-Sea-2022 once (the grain window wins the tie)', () => {
    const w = backtestRegimes('corn')
    expect(w.map((x) => x.name)).toEqual(['US-Drought-2012', 'ASF-2019-21', 'COVID-2020', 'COVID-Ethanol-2020', 'Black-Sea-2022', 'Peso-2026', 'El-Nino-2026-27'])
    const blackSea = w.filter((x) => x.name === 'Black-Sea-2022')
    expect(blackSea).toHaveLength(1)
    expect(blackSea[0]).toEqual(GRAIN_REGIME_WINDOWS.find((x) => x.name === 'Black-Sea-2022'))
    expect(backtestRegimes('wheat').map((x) => x.name)).toEqual(w.map((x) => x.name))
    expect(backtestRegimes('soymeal').map((x) => x.name)).toEqual(w.map((x) => x.name))
  })

  it('joins the soft windows for sugar (Black-Sea-2022 from the PH list)', () => {
    const w = backtestRegimes('sugar')
    expect(w.map((x) => x.name)).toEqual(['ASF-2019-21', 'COVID-2020', 'COVID-Ethanol-Parity-2020', 'Brazil-Frost-2021', 'Black-Sea-2022', 'India-Export-Curbs-2023', 'Peso-2026', 'El-Nino-2026-27'])
    expect(w.find((x) => x.name === 'Black-Sea-2022')?.note).toBe('Ukraine export closure; wheat limit-up.')
  })

  it('hands back copies: mutating the result never touches the quant list or the PH list', () => {
    const w = backtestRegimes('corn')
    w[0].name = 'mutated'
    w.push({ name: 'extra', start: '2000-01-01', end: '2000-01-31', note: 'x' })
    expect(regimesForAsset('corn')[0].name).toBe('US-Drought-2012')
    expect(backtestRegimes('corn')).toHaveLength(7)
    expect(backtestRegimes('corn')[0].name).toBe('US-Drought-2012')
  })
})

describe('regimeMonths / regimesOfMonth: a month belongs to a window when one of its days does', () => {
  it('lists every month a window touches, both ends inclusive', () => {
    const blackSea = PH_REGIME_WINDOWS.find((w) => w.name === 'Black-Sea-2022')!
    expect(regimeMonths(blackSea)).toEqual(['2022-02', '2022-03', '2022-04', '2022-05', '2022-06', '2022-07'])
    expect(regimeMonths(PH_REGIME_WINDOWS.find((w) => w.name === 'ASF-2019-21')!)).toHaveLength(29)
    expect(regimeMonths(PH_REGIME_WINDOWS.find((w) => w.name === 'El-Nino-2026-27')!)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'])
    expect(() => regimeMonths({ name: 'bad', start: '2022-07-31', end: '2022-02-24', note: '' })).toThrow()
    expect(() => regimeMonths({ name: 'bad', start: '2022-02-30', end: '2022-07-31', note: '' })).toThrow()
  })

  it('names the windows a month overlaps and agrees with regimeMonths at every edge', () => {
    const w = backtestRegimes('corn')
    expect(regimesOfMonth('2020-04', w)).toEqual(['ASF-2019-21', 'COVID-2020', 'COVID-Ethanol-2020'])
    expect(regimesOfMonth('2022-02', w)).toEqual(['Black-Sea-2022'])
    expect(regimesOfMonth('2018-01', w)).toEqual([])
    for (const win of w) {
      const months = regimeMonths(win)
      for (const m of months) expect(regimesOfMonth(m, [win])).toEqual([win.name])
      expect(regimesOfMonth(`${Number(months[0].slice(0, 4)) - 1}${months[0].slice(4)}`, [win])).toEqual([])
    }
    expect(() => regimesOfMonth('2022-2', w)).toThrow()
  })
})
