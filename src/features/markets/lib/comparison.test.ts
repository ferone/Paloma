import { describe, expect, it } from 'vitest'
import { FUND_ASSETS, assetsInModule } from '@shared/modules'
import { MACRO_SYMBOLS, UNIVERSE } from '@shared/universe'
import { comparisonGroups, defaultComparison, futureSpots } from './comparison'

const PROC = assetsInModule('procurement')

describe('comparison picker over the enabled modules', () => {
  it('defaults to the first relative-value pair whose legs are both enabled', () => {
    expect(defaultComparison(FUND_ASSETS)).toEqual(['GC=F', 'SI=F', 'GLD', 'SLV', 'SPY', MACRO_SYMBOLS.dxy])
    expect(defaultComparison(PROC)).toEqual([UNIVERSE.wheat.spot, UNIVERSE.corn.spot, 'WEAT', 'CORN', 'SPY', MACRO_SYMBOLS.dxy])
    // A lone asset without a pair: its own reference (and ETF when it has one).
    expect(defaultComparison(['barley'])).toEqual([UNIVERSE.barley.spot, 'SPY', MACRO_SYMBOLS.dxy])
    expect(defaultComparison([])).toEqual(['SPY', MACRO_SYMBOLS.dxy])
  })

  it('offers one group per enabled asset plus the macro references, nothing from a module that is off', () => {
    const groups = comparisonGroups(PROC)
    expect(groups.map((g) => g.label)).toEqual([...PROC.map((a) => UNIVERSE[a].label), 'Macro'])
    expect(groups.flatMap((g) => g.symbols)).not.toContain('GC=F')
    expect(comparisonGroups(FUND_ASSETS).flatMap((g) => g.symbols)).toContain('GC=F')
  })

  it('names the enabled assets priced off a front future', () => {
    expect(futureSpots(PROC)).toContain('corn')
    expect(futureSpots(PROC)).not.toContain('barley') // a monthly cash series, no futures
    expect(futureSpots(FUND_ASSETS)).toContain('gold') // GC=F is gold's reference as well
  })
})
