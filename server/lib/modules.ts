import type { RequestHandler } from 'express'
import type { ModuleDisabled } from '../../shared/api.js'
import { DEFAULT_MODULES, MODULES, assetsOf, parseModules, type ModuleId } from '../../shared/modules.js'
import type { AssetId } from '../../shared/universe.js'
import { getSetting, setSetting } from '../db/repo.js'

// Which product modules are on. Resolved on every read (like API keys) so a
// change in Settings → Modules applies to the next request without a restart:
//   settings `modules.enabled` (admin PIN) → env MODULES → both.

export const MODULES_KEY = 'modules.enabled'

export type ModulesSource = 'settings' | 'env' | 'default'

export function enabledModules(): { enabled: ModuleId[]; source: ModulesSource } {
  let saved: unknown = null
  try {
    saved = getSetting<unknown>(MODULES_KEY, null)
  } catch {
    saved = null // no database yet (boot, tests without a DB): fall through to env/default
  }
  if (Array.isArray(saved) && saved.length) return { enabled: parseModules(saved), source: 'settings' }
  const fromEnv = process.env.MODULES?.trim()
  if (fromEnv) return { enabled: parseModules(fromEnv), source: 'env' }
  return { enabled: [...DEFAULT_MODULES], source: 'default' }
}

export function isModuleEnabled(m: ModuleId): boolean {
  return enabledModules().enabled.includes(m)
}

/** Assets of every enabled module, in universe order. */
export function enabledAssets(): AssetId[] {
  return assetsOf(enabledModules().enabled)
}

/** Persist the enabled set (callers guard with requireAdmin). At least one module stays on. */
export function setEnabledModules(ms: readonly ModuleId[]): void {
  const clean = parseModules([...ms])
  if (!ms.length) throw new Error('At least one module must stay enabled')
  setSetting(MODULES_KEY, clean)
}

export function moduleDisabledBody(m: ModuleId): ModuleDisabled {
  return { status: 'module_disabled', module: m, message: `${MODULES[m].label} is switched off in Settings → Modules` }
}

/** Express guard: 403 `module_disabled` when the module is off. Mount before the domain router. */
export function requireModule(m: ModuleId): RequestHandler {
  return (_req, res, next) => {
    if (isModuleEnabled(m)) return next()
    res.status(403).json(moduleDisabledBody(m))
  }
}
