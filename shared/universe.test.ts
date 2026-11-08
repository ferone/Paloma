import { describe, expect, it } from 'vitest'
import { MODULE_IDS } from './modules'
import {
  ASSETS,
  RELATIVE_VALUE_PAIRS,
  UNIVERSE,
  assetOfSymbol,
  datasetOfRoot,
  futuresRoots,
  isAssetId,
  isCashOnly,
  pairScale,
  parseAssetId,
  physicalAssets,
  usdPerTonne,
  yahooContractSymbol,
} from './universe'

describe('universe', () => {
  it('matches symbols exactly, never by prefix', () => {
    expect(assetOfSymbol('GC=F')).toBe('gold')
    expect(assetOfSymbol('GCZ26.CMX')).toBe('gold')
    expect(assetOfSymbol('GCZ26')).toBe('gold')
    expect(assetOfSymbol('MGCZ26.CMX')).toBe('gold')
    expect(assetOfSymbol('SILU26.CMX')).toBe('silver')
    expect(assetOfSymbol('SIVR')).toBe('silver')
    expect(assetOfSymbol('SILJ')).toBe('silver')
    expect(assetOfSymbol('ZCZ26.CBT')).toBe('corn')
    expect(assetOfSymbol('SBH27.NYB')).toBe('sugar')
    expect(assetOfSymbol('PBARLUSDM')).toBe('barley')
    expect(assetOfSymbol('CORN')).toBe('corn')
    // Tickers that merely share a prefix with a root are not assets.
    expect(assetOfSymbol('GCO')).toBeUndefined()
    expect(assetOfSymbol('SIG')).toBeUndefined()
    expect(assetOfSymbol('SPY')).toBeUndefined()
    expect(assetOfSymbol('KE=F')).toBeUndefined() // HRW wheat is history-only, not an asset
  })

  it('builds exchange-specific Yahoo contract symbols', () => {
    expect(yahooContractSymbol('GC', 12, 2026)).toBe('GCZ26.CMX')
    expect(yahooContractSymbol('SI', 3, 2027)).toBe('SIH27.CMX')
    expect(yahooContractSymbol('ZC', 12, 2026)).toBe('ZCZ26.CBT')
    expect(yahooContractSymbol('ZM', 1, 2027)).toBe('ZMF27.CBT')
    expect(yahooContractSymbol('SB', 3, 2027)).toBe('SBH27.NYB')
  })

  it('keeps every spec internally consistent', () => {
    for (const a of ASSETS) {
      const s = UNIVERSE[a]
      expect(s.id).toBe(a)
      expect(MODULE_IDS).toContain(s.module)
      for (const f of s.futures) {
        expect(f.pointValue).toBeGreaterThan(0)
        expect(f.contractSize).toBeGreaterThan(0)
        // $/unit quotes: a 1.00 move is worth contractSize dollars; ¢-quoted contracts (grains, sugar) a hundredth of that.
        const cents = s.unitLabel.startsWith('¢')
        expect(f.pointValue).toBe(cents ? f.contractSize / 100 : f.contractSize)
        expect(f.activeMonths.every((m) => m >= 1 && m <= 12)).toBe(true)
        expect(['GLBX.MDP3', 'IFUS.IMPACT']).toContain(f.dataset)
      }
    }
    expect(new Set(futuresRoots()).size).toBe(futuresRoots().length)
    expect(futuresRoots()).toEqual(expect.arrayContaining(['ZC', 'ZW', 'ZM', 'SB']))
  })

  it('converts quotes to USD per tonne and scales USD/t pairs by tonne factors', () => {
    expect(usdPerTonne('corn', 450)).toBeCloseTo(177.16, 2) // 450 ¢/bu × 0.393683
    expect(usdPerTonne('soymeal', 300)).toBeCloseTo(330.69, 2) // $/short ton → $/t
    expect(usdPerTonne('sugar', 18)).toBeCloseTo(396.83, 2) // ¢/lb → $/t
    expect(usdPerTonne('gold', 4000)).toBeNull()
    const mc = RELATIVE_VALUE_PAIRS.find((p) => p.id === 'MC')!
    expect(pairScale(mc)).toEqual({ num: UNIVERSE.soymeal.tonneFactor, den: UNIVERSE.corn.tonneFactor })
    expect(pairScale(RELATIVE_VALUE_PAIRS.find((p) => p.id === 'GS')!)).toEqual({ num: 1, den: 1 })
    expect(pairScale(RELATIVE_VALUE_PAIRS.find((p) => p.id === 'WC')!)).toEqual({ num: 1, den: 1 }) // both legs in ¢/bu
  })

  it('knows each root dataset and which assets are cash-only', () => {
    expect(datasetOfRoot('GC')).toBe('GLBX.MDP3')
    expect(datasetOfRoot('ZC')).toBe('GLBX.MDP3')
    expect(datasetOfRoot('SB')).toBe('IFUS.IMPACT')
    expect(datasetOfRoot('XX')).toBe('GLBX.MDP3')
    expect(isCashOnly('barley')).toBe(true)
    expect(isCashOnly('corn')).toBe(false)
    expect(UNIVERSE.barley.spotSource).toBe('fred')
    expect(UNIVERSE.sugar.futures[0].yahooMonths).toBe(false)
  })

  it('parses untrusted asset ids with a fallback', () => {
    expect(isAssetId('silver')).toBe(true)
    expect(isAssetId('bitcoin?')).toBe(false)
    expect(parseAssetId('nope')).toBe('gold')
    expect(parseAssetId('silver')).toBe('silver')
    expect(physicalAssets()).toEqual(ASSETS.filter((a) => UNIVERSE[a].physical != null))
    expect(physicalAssets()).toEqual(expect.arrayContaining(['gold', 'silver']))
  })
})
