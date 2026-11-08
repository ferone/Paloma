import { describe, expect, it } from 'vitest'
import { DEFAULT_MODULES, FUND_ASSETS, MODULES, MODULE_IDS, assetsInModule, assetsOf, isModuleId, moduleOfAsset, parseModules } from './modules'
import { ASSETS, UNIVERSE } from './universe'

describe('modules', () => {
  it('parses settings arrays and env strings; unknown ids dropped; empty means the default (both)', () => {
    expect(parseModules('procurement')).toEqual(['procurement'])
    expect(parseModules(' fund , procurement ')).toEqual(['fund', 'procurement'])
    expect(parseModules(['procurement', 'fund', 'procurement'])).toEqual(['procurement', 'fund'])
    expect(parseModules(['nope'])).toEqual([...DEFAULT_MODULES])
    expect(parseModules([])).toEqual([...DEFAULT_MODULES])
    expect(parseModules(undefined)).toEqual([...DEFAULT_MODULES])
    expect(parseModules('')).toEqual([...DEFAULT_MODULES])
    expect(isModuleId('fund')).toBe(true)
    expect(isModuleId('energy')).toBe(false)
  })

  it('every asset belongs to exactly one declared module, and every module declares its classes', () => {
    for (const a of ASSETS) {
      const m = moduleOfAsset(a)
      expect(MODULE_IDS).toContain(m)
      expect(MODULES[m].assetClasses).toContain(UNIVERSE[a].assetClass)
    }
    expect(assetsOf(MODULE_IDS)).toEqual([...ASSETS])
    for (const m of MODULE_IDS) expect(assetsOf([m])).toEqual(assetsInModule(m))
  })

  it('the fund keeps its six original assets, in universe order', () => {
    expect(FUND_ASSETS).toEqual(['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc'])
    expect(assetsOf(['fund'])).toEqual([...FUND_ASSETS])
  })
})
