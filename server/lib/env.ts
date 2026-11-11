import 'dotenv/config'
import type { IntegrationStatus, KeySource } from '../../shared/api.js'
import { isDatabentoRoot } from '../../shared/marketdata.js'
import { dbPath, getDb, isDbReady } from '../db/client.js'
import { getSetting } from '../db/repo.js'
import { enabledModules } from './modules.js'
import { secretValue, type SecretName } from './secrets.js'

// Central, typed access to configuration. API keys resolve per read in the
// order: key saved in Settings (encrypted in the DB) → .env → empty, so a key
// changed in Settings takes effect on the next request without a restart.
// Secrets are only ever exposed to the client masked (see server/settings).

function secret(name: SecretName): string {
  return secretValue(name) || process.env[name] || ''
}

export function keySource(name: SecretName): KeySource {
  if (secretValue(name)) return 'settings'
  return process.env[name] ? 'env' : 'none'
}

function numberSetting(key: string, fallback: number): number {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    const n = row ? Number(JSON.parse(row.value)) : NaN
    return Number.isFinite(n) && n >= 0 ? n : fallback
  } catch {
    return fallback
  }
}

export const env = {
  port: Number(process.env.PORT || 3001),
  /** Interface the API listens on. Local-only by default; set HOST=0.0.0.0 to expose it deliberately. */
  host: process.env.HOST || '127.0.0.1',
  get databentoKey() {
    return secret('DATABENTO_API_KEY')
  },
  get openrouterKey() {
    return secret('OPENROUTER_API_KEY')
  },
  openrouterModel: process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4.6',
  get fredKey() {
    return secret('FRED_API_KEY')
  },
  /** Optional CFTC Socrata app token (raises COT rate limits). */
  get cftcAppToken() {
    return secret('CFTC_APP_TOKEN')
  },
  /** Optional USDA NASS Quick Stats key (procurement fundamentals: US grain stocks, prices). Empty → the NASS source is skipped. */
  get usdaNassKey() {
    return secret('USDA_NASS_API_KEY')
  },
  /** Max USD a single Databento pull may cost without an explicit override (Settings → databento.budget). */
  get databentoBudget() {
    return numberSetting('databento.budget', Number(process.env.DATABENTO_BUDGET || 1))
  },
  /**
   * Cumulative ceiling (USD) the Databento ledger may reach across every pull of this
   * install: no download starts once spend + its estimate would pass it. Set it to the
   * free quota left on the account (Settings → Data spend guard; env DATABENTO_CEILING).
   */
  get databentoCeilingUsd() {
    return numberSetting('databento.ceilingUsd', Number(process.env.DATABENTO_CEILING || 100))
  },
  /** Roots the nightly job may START from scratch (a paid pull); roots with stored history are pulled anyway. */
  get databentoAutoRoots(): string[] {
    try {
      const v = getSetting<unknown>('databento.autoRoots', [])
      return Array.isArray(v) ? v.filter(isDatabentoRoot) : []
    } catch {
      return []
    }
  },
}

export function integrationStatus(): IntegrationStatus {
  return {
    databento: !!env.databentoKey,
    openrouter: !!env.openrouterKey,
    fred: !!env.fredKey,
    cftc: !!env.cftcAppToken,
    openrouterModel: env.openrouterKey ? env.openrouterModel : null,
    dbPath: dbPath(),
    dbReady: isDbReady(),
    modules: enabledModules(),
  }
}
