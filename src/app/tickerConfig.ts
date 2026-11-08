import { useSyncExternalStore } from 'react'
import { ASSETS, RELATIVE_VALUE_PAIRS, UNIVERSE, type AssetId, type RelativeValuePair } from '@shared/universe'
import { FUND_ASSETS, moduleOfAsset, type ModuleId } from '@shared/modules'

// Configurable top-bar ticker strip. Items are keyed "asset:<AssetId>" or
// "pair:<RelativeValuePair.id>".
//
// Two modes:
// - default (nothing saved): the asset in focus, its module's anchor assets
//   (fund: gold and bitcoin; deduped) and one ratio (the focused asset's natural
//   pair) are shown; every other item sits behind the "+N" overflow menu.
// - custom: the user's chosen list, shown in catalog order, nothing hidden.
//
// Every pure function takes the enabled assets (default: the whole universe):
// a switched-off module's assets and pairs never appear in the catalog.
//
// Stored in localStorage as a JSON array of keys (custom) or absent (default).
// The pre-2026-10 strip stored the full catalog when the user had reset it;
// that exact list migrates to the default mode. PURE except for the storage
// helpers and the hook at the bottom.

export type TickerKey = `asset:${string}` | `pair:${string}`

export type TickerItem =
  | { key: TickerKey; kind: 'asset'; asset: AssetId; label: string; title: string }
  | { key: TickerKey; kind: 'pair'; pair: RelativeValuePair; label: string; title: string }

export type TickerConfig = { mode: 'default' } | { mode: 'custom'; keys: TickerKey[] }

export const TICKER_STORAGE_KEY = 'gid.ticker'
const CHANGE_EVENT = 'gid.ticker-change'

/** Assets shown beside the asset in focus by default, per module. */
export const MODULE_ANCHORS: Record<ModuleId, AssetId[]> = { fund: ['gold', 'btc'], procurement: ['corn', 'wheat'] }

/** Relative-value pairs whose BOTH legs are enabled. */
export function tickerPairs(assets: readonly AssetId[] = ASSETS): RelativeValuePair[] {
  return RELATIVE_VALUE_PAIRS.filter((p) => assets.includes(p.numerator) && assets.includes(p.denominator))
}

/** Every item the strip can show, in catalog order: each enabled asset, then each enabled relative-value ratio. */
export function tickerCatalog(assets: readonly AssetId[] = ASSETS): TickerItem[] {
  return [
    ...assets.map((a): TickerItem => ({ key: `asset:${a}`, kind: 'asset', asset: a, label: UNIVERSE[a].short, title: UNIVERSE[a].label })),
    ...tickerPairs(assets).map(
      (p): TickerItem => ({
        key: `pair:${p.id}`,
        kind: 'pair',
        pair: p,
        label: `${UNIVERSE[p.numerator].short}/${UNIVERSE[p.denominator].short}`,
        title: `${p.label} ratio`,
      }),
    ),
  ]
}

/** Every key, in catalog order. */
export function allTickerKeys(assets: readonly AssetId[] = ASSETS): TickerKey[] {
  return tickerCatalog(assets).map((i) => i.key)
}

/** The focused asset's natural ratio: the first enabled pair it belongs to, else gold/silver, else the first enabled pair. */
export function naturalPair(focus: AssetId, assets: readonly AssetId[] = ASSETS): RelativeValuePair | undefined {
  const pairs = tickerPairs(assets)
  return pairs.find((p) => p.numerator === focus || p.denominator === focus) ?? pairs.find((p) => p.id === 'GS') ?? pairs[0]
}

/** Keys shown up front by default: focus asset, its module anchors (deduped, in that order), then the natural ratio. */
export function defaultTickerKeys(focus: AssetId, assets: readonly AssetId[] = ASSETS): TickerKey[] {
  const known = new Set<string>(allTickerKeys(assets))
  const anchors = MODULE_ANCHORS[moduleOfAsset(focus)]
  const keys = [...new Set<AssetId>([focus, ...anchors])].map((a): TickerKey => `asset:${a}`)
  const pair = naturalPair(focus, assets)
  return [...keys, ...(pair ? [`pair:${pair.id}` as TickerKey] : [])].filter((k) => known.has(k))
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every((k, i) => a[i] === k)

/** The old strip saved the full catalog after "Reset to default" (whole universe, or the fund's when only it existed). */
function isLegacyFullCatalog(keys: readonly string[]): boolean {
  return sameList(keys, allTickerKeys(ASSETS)) || sameList(keys, allTickerKeys(FUND_ASSETS))
}

/**
 * Parse a stored config. Absent, malformed or legacy-default (the full
 * catalog) means default mode. Otherwise a custom list: unknown keys (an asset
 * removed from the universe or of a switched-off module) and duplicates are
 * dropped; an empty array is a valid choice (strip hidden); a list of only
 * unknown keys falls back to default.
 */
export function parseTickerConfig(raw: string | null | undefined, assets: readonly AssetId[] = ASSETS): TickerConfig {
  if (raw == null || raw === '') return { mode: 'default' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { mode: 'default' }
  }
  if (!Array.isArray(parsed)) return { mode: 'default' }
  if (isLegacyFullCatalog(parsed)) return { mode: 'default' }
  const known = new Set<string>(allTickerKeys(assets))
  const keys: TickerKey[] = []
  for (const k of parsed) {
    if (typeof k === 'string' && known.has(k) && !keys.includes(k as TickerKey)) keys.push(k as TickerKey)
  }
  if (keys.length === 0 && parsed.length > 0) return { mode: 'default' }
  return { mode: 'custom', keys }
}

/** Serialized form, or null for the default mode (nothing stored). */
export function serializeTickerConfig(cfg: TickerConfig): string | null {
  return cfg.mode === 'default' ? null : JSON.stringify(cfg.keys)
}

/** Items in catalog order. */
export function tickerItems(keys: readonly TickerKey[], assets: readonly AssetId[] = ASSETS): TickerItem[] {
  const on = new Set(keys)
  return tickerCatalog(assets).filter((i) => on.has(i.key))
}

/** What the strip shows up front and what goes behind the overflow button. */
export function resolveTicker(cfg: TickerConfig, focus: AssetId, assets: readonly AssetId[] = ASSETS): { visible: TickerItem[]; overflow: TickerItem[] } {
  if (cfg.mode === 'custom') return { visible: tickerItems(cfg.keys, assets), overflow: [] }
  const catalog = tickerCatalog(assets)
  const byKey = new Map(catalog.map((i) => [i.key, i]))
  const front = defaultTickerKeys(focus, assets)
  const visible = front.map((k) => byKey.get(k)!).filter(Boolean)
  const shown = new Set(front)
  return { visible, overflow: catalog.filter((i) => !shown.has(i.key)) }
}

/** Keys currently shown up front (what a checkbox list should reflect). */
export function selectedKeys(cfg: TickerConfig, focus: AssetId, assets: readonly AssetId[] = ASSETS): TickerKey[] {
  return cfg.mode === 'custom' ? cfg.keys : defaultTickerKeys(focus, assets)
}

/** Toggle one key, starting from what is shown; the result is a custom list in catalog order. */
export function toggleTickerKey(cfg: TickerConfig, focus: AssetId, key: TickerKey, assets: readonly AssetId[] = ASSETS): TickerConfig {
  const on = new Set(selectedKeys(cfg, focus, assets))
  if (on.has(key)) on.delete(key)
  else on.add(key)
  return { mode: 'custom', keys: allTickerKeys(assets).filter((k) => on.has(k)) }
}

/** Yahoo symbols the items need: `displaySpot ?? spot` per asset, both spots per ratio. */
export function tickerSymbols(items: readonly TickerItem[]): string[] {
  const s = new Set<string>()
  for (const i of items) {
    if (i.kind === 'asset') s.add(UNIVERSE[i.asset].displaySpot ?? UNIVERSE[i.asset].spot)
    else {
      s.add(UNIVERSE[i.pair.numerator].spot)
      s.add(UNIVERSE[i.pair.denominator].spot)
    }
  }
  return [...s]
}

// ── Storage (per browser) ────────────────────────────────────────────────────

function readRaw(): string | null {
  try {
    return localStorage.getItem(TICKER_STORAGE_KEY)
  } catch {
    return null
  }
}

let memoryRaw: string | null | undefined // used when storage is unavailable

export function readTickerConfig(assets: readonly AssetId[] = ASSETS): TickerConfig {
  return parseTickerConfig(memoryRaw !== undefined ? memoryRaw : readRaw(), assets)
}

export function writeTickerConfig(cfg: TickerConfig): void {
  const raw = serializeTickerConfig(cfg)
  try {
    if (raw == null) localStorage.removeItem(TICKER_STORAGE_KEY)
    else localStorage.setItem(TICKER_STORAGE_KEY, raw)
    memoryRaw = undefined
  } catch {
    memoryRaw = raw // non-persistent is fine
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === TICKER_STORAGE_KEY) onChange()
  }
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}

const snapshot = () => (memoryRaw !== undefined ? memoryRaw : readRaw())

/** The ticker config, shared live by the top-bar strip and Settings (and across tabs), limited to the enabled assets. */
export function useTickerConfig(assets: readonly AssetId[] = ASSETS): [TickerConfig, (cfg: TickerConfig) => void] {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null)
  return [parseTickerConfig(raw, assets), writeTickerConfig]
}
