// The ONE USD/PHP resolver of the Commodity Procurement module: every surface that quotes pesos
// (landed cost, marks, the strip, budgets, the demo seed, backtests) goes through fxQuoteFor(), so
// one FX tick with one source label travels everywhere. Spot precedence: BSP weighted average
// (macro_series USDPHP_BSP) → Yahoo PHP=X (prices_daily, labelled indicative) → ECB reference cross
// (macro_series USDPHP_ECB) → the module's dated snapshot ('USDPHP', labelled 'snapshot:<source>',
// the demo DB's tick); the first source with a point on or before the date wins. Two decisions a
// reader must know: (1) a forward is read off the latest strip on or before the as-of and
// interpolated linearly between tenors (below one month it is spot, beyond the longest tenor it is
// held flat and says so); the budget rate is the mean of the 1M…12M mids (63.65 for the 2026-11-06
// strip), Modeled. Without a strip on or before the as-of (every backtest before 2026-11-06) the
// forward and budget kinds fall back to the spot quote, kind 'spot', its label saying the strip
// was absent — and without any stored rate every function returns null, never an invented rate;
// (2) AUD has no forward strip, so an AUD quote crosses the spot AUD leg (Yahoo AUDPHP=X, else
// AUDUSD=X × USD/PHP, else the module's dated AUDUSD snapshot × USD/PHP — the demo DB's AUD
// driver, labelled 'snapshot:<source>') with the USD leg of the requested kind, both legs named in
// the label; (3) governanceFx() is the ONE tick approvals are sized at — the budget rate with the
// AUD cross on that same USD leg — shared by the router and the demo seed, so DEMO-APR-0001 sizes
// at the same pesos over HTTP as in the seeded database. Reads only: nothing is ingested here.
import { getDb } from '../db/client.js'
import { readDailyBars } from '../db/repo.js'
import { readMacro } from '../db/shared-repo.js'
import { ISO_DATE_RE, type Currency, type FxQuote, type PriceSnapshot } from '../../shared/procurement.js'
import { MACRO_SYMBOLS } from '../../shared/universe.js'
import type { GovernanceFx } from './governance.js'
import { latestSnapshot, listFxForwards } from './repo.js'

export type FxSource = 'bsp' | 'yahoo' | 'ecb'
export type FxKind = 'spot' | 'forward' | 'budget'

/** The label each spot source carries on its quote (the same words on every surface). */
export const FX_SOURCE_LABEL: Record<FxSource, string> = {
  bsp: 'BSP weighted average (USDPHP_BSP)',
  yahoo: 'Yahoo PHP=X (indicative)',
  ecb: 'ECB reference cross via Frankfurter (USDPHP_ECB)',
}
const FX_PRECEDENCE: readonly FxSource[] = ['bsp', 'yahoo', 'ecb']
const SERIES: Record<Exclude<FxSource, 'yahoo'>, string> = { bsp: 'USDPHP_BSP', ecb: 'USDPHP_ECB' }
const FX_PAIR = 'USDPHP'
const AUD_PHP = 'AUDPHP=X'
const AUD_USD = 'AUDUSD=X'
/** The dated snapshot of the AUD/USD leg (proc_price_snapshots symbol), the last AUD fallback. */
const AUD_USD_SNAPSHOT = 'AUDUSD'

/** What to run when no rate is stored at all (named in notes, never guessed around). */
export const FX_FIX = 'run npm run data:yahoo (Yahoo PHP=X) or npm run proc:data (BSP)'
/** Why a forward or budget quote is the spot: no strip on or before the date (store one in proc_fx_forwards, repo upsertFxForwards). */
const noStrip = (date: string, wanted: string): string => `no USD/PHP forward strip dated on or before ${date} in proc_fx_forwards: spot stands in for the ${wanted}`

interface Point {
  date: string
  value: number
}

/** The date part of an as-of (a datetime is truncated); anything else is a bug and throws. */
export function dateOf(asOf: string): string {
  const d = asOf.slice(0, 10)
  if (!ISO_DATE_RE.test(d)) throw new Error(`as-of must be an ISO date (got ${asOf})`)
  return d
}

/** Latest positive macro_series value dated on or before `date`; null when none. */
function macroPoint(seriesId: string, date: string): Point | null {
  const row = getDb().prepare(`SELECT date, value FROM macro_series WHERE series_id = ? AND date <= ? AND value > 0 ORDER BY date DESC LIMIT 1`).get(seriesId, date) as Point | undefined
  return row ?? null
}

/** Latest positive Yahoo close of a prices_daily symbol dated on or before `date`; null when none. */
function yahooPoint(symbol: string, date: string): Point | null {
  const row = getDb().prepare(`SELECT date, close AS value FROM prices_daily WHERE symbol = ? AND source = 'yahoo' AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1`).get(symbol, date) as Point | undefined
  return row ?? null
}

function spotPoint(source: FxSource, date: string): Point | null {
  return source === 'yahoo' ? yahooPoint(MACRO_SYMBOLS.usdphp, date) : macroPoint(SERIES[source], date)
}

const usdQuote = (value: number, kind: FxQuote['kind'], asOf: string | null, source: string): FxQuote => ({ currency: 'USD', toPhp: value, usdPhp: value, kind, asOf, source })

/**
 * USD/PHP spot on or before `date`: the preferred source first, then the others in the standard
 * precedence (BSP → Yahoo → ECB), then the dated snapshot; the label names the source that answered.
 */
export function fxRate(date: string, prefer: FxSource = 'bsp'): FxQuote | null {
  const d = dateOf(date)
  for (const s of [prefer, ...FX_PRECEDENCE.filter((x) => x !== prefer)]) {
    const p = spotPoint(s, d)
    if (p) return usdQuote(p.value, 'spot', p.date, FX_SOURCE_LABEL[s])
  }
  const snap = latestSnapshot(FX_PAIR, d)
  return snap ? usdQuote(snap.price, 'spot', snap.asOf, `snapshot:${snap.source}`) : null
}

const older = (a: string | null, b: string | null): string | null => (a == null || b == null ? (a ?? b) : a < b ? a : b)

/**
 * AUD/PHP spot on or before `date`: Yahoo AUDPHP=X, else AUDUSD=X × the USD/PHP spot, else the
 * dated AUDUSD snapshot × the USD/PHP spot, with both legs in the label. Null without a USD/PHP
 * spot (the cross every AUD figure also needs) or without any AUD leg; the as-of is the older of
 * the two legs' dates.
 */
export function audPhp(date: string): FxQuote | null {
  const d = dateOf(date)
  const usd = fxRate(d)
  if (!usd) return null
  return audCross(usd, d)
}

function audCross(usd: FxQuote, date: string, preferDirect = true): FxQuote | null {
  const direct = yahooPoint(AUD_PHP, date)
  const viaUsd = yahooPoint(AUD_USD, date)
  if (direct && (preferDirect || !viaUsd)) {
    return { currency: 'AUD', toPhp: direct.value, usdPhp: usd.usdPhp, kind: usd.kind, asOf: older(direct.date, usd.asOf), source: `Yahoo AUDPHP=X (spot cross) · ${usd.source}` }
  }
  if (viaUsd) {
    return { currency: 'AUD', toPhp: viaUsd.value * usd.usdPhp, usdPhp: usd.usdPhp, kind: usd.kind, asOf: older(viaUsd.date, usd.asOf), source: `Yahoo AUDUSD=X ${viaUsd.value} × ${usd.source}` }
  }
  const snap = latestSnapshot(AUD_USD_SNAPSHOT, date)
  if (snap && snap.price > 0) {
    return { currency: 'AUD', toPhp: snap.price * usd.usdPhp, usdPhp: usd.usdPhp, kind: usd.kind, asOf: older(snap.asOf, usd.asOf), source: `snapshot:${snap.source} ${snap.price} × ${usd.source}` }
  }
  return null
}

/**
 * The FX tick governance sizes approvals with, the same for the router and the demo seed: the
 * budget rate (12M forward-strip average, Modeled; the spot stand-in without a strip) and the
 * AUD/PHP cross on that same USD leg, each leg with its own source label. Null legs when nothing
 * is stored (a USD-priced subject is then a 422 no_reference_price, an AUD one likewise).
 */
export function governanceFx(asOf: string): GovernanceFx {
  const d = dateOf(asOf)
  const usd = budgetRate(d)
  const aud = usd ? audCross(usd, d, false) : null
  return { usdPhp: usd?.usdPhp ?? null, audPhp: aud?.toPhp ?? null, source: usd?.source ?? null, audSource: aud?.source ?? null, asOf: usd?.asOf ?? null }
}

export interface FxForward {
  mid: number
  indicative: boolean
  /** As-of date of the strip the point was read from. */
  asOf: string
  source: string
}

/**
 * USD/PHP forward for a tenor in months from the latest strip dated on or before `asOf`: the
 * stored tenor, or a linear interpolation between its neighbours; a tenor beyond the longest
 * stored one is held flat at it (the label says so). Null for a tenor below one month or when no
 * strip is stored.
 */
export function fxForward(tenorMonths: number, asOf: string): FxForward | null {
  if (!Number.isFinite(tenorMonths) || tenorMonths < 1) return null
  const rows = listFxForwards(dateOf(asOf), FX_PAIR)
  if (rows.length === 0) return null
  const indicative = rows.some((r) => r.indicative)
  const base = { indicative, asOf: rows[0].asOf }
  const exact = rows.find((r) => r.tenorMonths === tenorMonths)
  if (exact) return { ...base, mid: exact.mid, source: `${exact.source} · USDPHP ${tenorMonths}M forward` }
  const lo = [...rows].reverse().find((r) => r.tenorMonths < tenorMonths)
  const hi = rows.find((r) => r.tenorMonths > tenorMonths)
  if (lo && hi) {
    const mid = lo.mid + ((hi.mid - lo.mid) * (tenorMonths - lo.tenorMonths)) / (hi.tenorMonths - lo.tenorMonths)
    return { ...base, mid, source: `${lo.source} · USDPHP ${tenorMonths}M forward (interpolated ${lo.tenorMonths}M–${hi.tenorMonths}M)` }
  }
  const edge = (lo ?? hi)!
  return { ...base, mid: edge.mid, source: `${edge.source} · USDPHP ${tenorMonths}M forward (held flat at the ${edge.tenorMonths}M tenor)` }
}

export interface FxSeries {
  /** Label of the one source the whole series comes from; null when nothing is stored in the range. */
  source: string | null
  points: { date: string; usdPhp: number }[]
}

/**
 * Daily USD/PHP spots between two dates (inclusive) from ONE source — the first of the precedence
 * with any point in the range — so a backtest or a chart never mixes regimes.
 */
export function fxSeries(from: string, to: string, prefer: FxSource = 'bsp'): FxSeries {
  const f = dateOf(from)
  const t = dateOf(to)
  for (const s of [prefer, ...FX_PRECEDENCE.filter((x) => x !== prefer)]) {
    const raw = s === 'yahoo' ? readDailyBars(MACRO_SYMBOLS.usdphp, { source: 'yahoo', from: f }).map((b) => ({ date: b.date, value: b.close })) : readMacro(SERIES[s], f)
    const points = raw.filter((p) => p.date <= t && p.value > 0).map((p) => ({ date: p.date, usdPhp: p.value }))
    if (points.length) return { source: FX_SOURCE_LABEL[s], points }
  }
  return { source: null, points: [] }
}

/** The spot quote standing in for a forward or budget rate (kind 'spot', the label saying why); null without any rate. */
function spotStandIn(date: string, wanted: string): FxQuote | null {
  const spot = fxRate(date)
  return spot ? { ...spot, source: `${spot.source} · ${noStrip(date, wanted)}` } : null
}

/**
 * The budget rate: the mean of the 1M…12M forward mids of the latest strip on or before `asOf`
 * (kind 'budget', Modeled; 63.65 for the 2026-11-06 strip), interpolating any tenor the strip
 * lacks. Falls back to the spot quote (kind 'spot', labelled) when no strip is stored, and to null
 * when no rate exists.
 */
export function budgetRate(asOf: string): FxQuote | null {
  const d = dateOf(asOf)
  const rows = listFxForwards(d, FX_PAIR)
  if (rows.length === 0) return spotStandIn(d, 'budget rate')
  const mids = Array.from({ length: 12 }, (_, i) => fxForward(i + 1, d)!.mid)
  const mean = mids.reduce((s, x) => s + x, 0) / mids.length
  return usdQuote(mean, 'budget', rows[0].asOf, `12M forward-strip average (${rows[0].source}, as-of ${rows[0].asOf}) · Modeled`)
}

/**
 * The one entry point for landed cost, marks, budgets and the strip: the USD/PHP quote of the
 * requested kind ('forward' needs the tenor in months; below one month it is the spot), expressed
 * for `currency` — USD as is, PHP with toPhp 1, AUD crossed through the spot AUD leg (AUDUSD=X ×
 * the USD leg of the kind, else AUDPHP=X). A forward or budget kind without a strip on or before
 * the as-of is the spot quote (kind 'spot', its label saying so); null when no rate is stored.
 */
export function fxQuoteFor(kind: FxKind, asOf: string, tenorMonths?: number, currency: Currency = 'USD'): FxQuote | null {
  const d = dateOf(asOf)
  const usd = usdQuoteFor(kind, d, tenorMonths)
  if (!usd) return null
  if (currency === 'USD') return usd
  if (currency === 'PHP') return { ...usd, currency: 'PHP', toPhp: 1 }
  return audCross(usd, d, kind === 'spot')
}

function usdQuoteFor(kind: FxKind, date: string, tenorMonths?: number): FxQuote | null {
  if (kind === 'budget') return budgetRate(date)
  if (kind === 'forward' && tenorMonths != null && tenorMonths >= 1) {
    const f = fxForward(tenorMonths, date)
    return f ? usdQuote(f.mid, 'forward', f.asOf, f.source) : spotStandIn(date, `${tenorMonths}M forward`)
  }
  return fxRate(date)
}

/** The FX block of a PriceSnapshot: the USD/PHP spot, the AUD/PHP cross and the labels; nulls name the fix. */
export function fxSnapshot(asOf: string): PriceSnapshot['fx'] {
  const d = dateOf(asOf)
  const usd = fxRate(d)
  if (!usd) return { usdPhp: null, audPhp: null, asOf: null, source: `no USD/PHP rate stored on or before ${d} — ${FX_FIX}` }
  const aud = audCross(usd, d)
  return { usdPhp: usd.usdPhp, audPhp: aud?.toPhp ?? null, asOf: usd.asOf, source: aud ? aud.source : `${usd.source} · no AUD/PHP cross stored` }
}
