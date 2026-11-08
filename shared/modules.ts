// Switchable product modules ("editions"). The dashboard ships two: the Real
// Assets Fund (metals, bitcoin) and Commodity Procurement (grains, softs). A
// module owns a nav group, the assets of its classes and its nightly jobs; the
// Markets, Quant Lab, Macro, Intelligence and Data Center sections are shared.
// Switching a module off hides its surfaces and skips its jobs; data is kept.
//
// Resolution of the enabled set (server/lib/modules.ts): settings key
// `modules.enabled` → env MODULES → both. The client reads it from /api/status.
import { ASSETS, UNIVERSE, type AssetClass, type AssetId } from './universe.js'

export type ModuleId = 'fund' | 'procurement'
export const MODULE_IDS: readonly ModuleId[] = ['fund', 'procurement'] as const

export interface ModuleSpec {
  id: ModuleId
  label: string
  description: string
  /** Sidebar groups this module owns (nav.ts). */
  navGroups: string[]
  /** Asset classes whose assets belong to this module. */
  assetClasses: AssetClass[]
}

export const MODULES: Record<ModuleId, ModuleSpec> = {
  fund: {
    id: 'fund',
    label: 'Real Assets Fund',
    description: 'Precious and industrial metals and digital assets held through ETFs, futures and allocated bullion.',
    navGroups: ['Fund'],
    assetClasses: ['precious', 'industrial', 'crypto'],
  },
  procurement: {
    id: 'procurement',
    label: 'Commodity Procurement',
    description: 'Corn, wheat, soybean meal, sugar and barley malt bought for a food and beverage group; coverage, landed cost, outlook and governance.',
    navGroups: ['Procurement'],
    // Grains and softs join the universe with the agri assets (Stage 1, universe extension).
    assetClasses: [],
  },
}

/** Both modules on: the default for installs that never chose. */
export const DEFAULT_MODULES: readonly ModuleId[] = MODULE_IDS

export function isModuleId(x: unknown): x is ModuleId {
  return typeof x === 'string' && (MODULE_IDS as readonly string[]).includes(x)
}

/**
 * Parse an untrusted module list (settings JSON array, env "fund,procurement").
 * Unknown ids are dropped, duplicates collapsed; an empty result means the default.
 */
export function parseModules(x: unknown): ModuleId[] {
  const raw: unknown[] = Array.isArray(x) ? x : typeof x === 'string' ? x.split(',') : []
  const out: ModuleId[] = []
  for (const v of raw) {
    const id = typeof v === 'string' ? v.trim() : v
    if (isModuleId(id) && !out.includes(id)) out.push(id)
  }
  return out.length ? out : [...DEFAULT_MODULES]
}

/** The module an asset belongs to (every spec declares one). */
export function moduleOfAsset(a: AssetId): ModuleId {
  return UNIVERSE[a].module
}

/** Assets of one module, in universe order. */
export function assetsInModule(m: ModuleId): AssetId[] {
  return ASSETS.filter((a) => UNIVERSE[a].module === m)
}

/** Assets of every enabled module, in universe order. */
export function assetsOf(enabled: readonly ModuleId[]): AssetId[] {
  return ASSETS.filter((a) => enabled.includes(UNIVERSE[a].module))
}

/** The fund's assets: what the portfolio, NAV and investor report may ever hold. */
export const FUND_ASSETS: readonly AssetId[] = assetsInModule('fund')
