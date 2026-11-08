import { MACRO_SYMBOLS, RELATIVE_VALUE_PAIRS, UNIVERSE, type AssetId } from '@shared/universe'
import { MACRO_COMPARISON, assetInstruments } from './symbols'

// Instrument picker of the Comparison page, over the assets of the enabled modules.

/**
 * Default selection: the first relative-value pair whose legs are both enabled
 * (fund: gold/silver → GC=F, SI=F, GLD, SLV; procurement: wheat/corn → ZW=F, ZC=F,
 * WEAT, CORN), its benchmark ETFs, plus SPY and the dollar. PURE.
 */
export function defaultComparison(assets: readonly AssetId[]): string[] {
  const pair = RELATIVE_VALUE_PAIRS.find((p) => assets.includes(p.numerator) && assets.includes(p.denominator))
  const specs = pair ? [UNIVERSE[pair.numerator], UNIVERSE[pair.denominator]] : assets.length ? [UNIVERSE[assets[0]]] : []
  return [...specs.map((u) => u.spot), ...specs.flatMap((u) => (u.benchmarkEtf ? [u.benchmarkEtf] : [])), 'SPY', MACRO_SYMBOLS.dxy]
}

/** One instrument group per enabled asset, then the macro references. PURE. */
export function comparisonGroups(assets: readonly AssetId[]): { label: string; symbols: string[] }[] {
  return [...assets.map((a) => ({ label: UNIVERSE[a].label, symbols: assetInstruments(a) })), { label: 'Macro', symbols: [...MACRO_COMPARISON] }]
}

/** Enabled assets whose reference series is a front future (their returns include the roll). PURE. */
export function futureSpots(assets: readonly AssetId[]): AssetId[] {
  return assets.filter((a) => UNIVERSE[a].futures.some((f) => f.yahoo === UNIVERSE[a].spot))
}
