import type { OHLCV, Quote } from '../../shared/markets.js'
import { UNIVERSE, assetOfSymbol } from '../../shared/universe.js'
import { readDailyBars } from '../db/repo.js'
import { readMacro } from '../db/shared-repo.js'

// Quotes and history for assets whose reference price is a MONTHLY CASH SERIES
// (spotSource 'fred', e.g. barley = IMF PBARLUSDM). There is no live market:
// the "quote" is the latest stored monthly point, marked CLOSED, and the
// history is the stored points. Nothing is fetched from Yahoo for these symbols.

/** True for the reference series of a cash-only asset (`spotSource: 'fred'`). */
export function isCashSeries(symbol: string): boolean {
  const a = assetOfSymbol(symbol)
  return a !== undefined && UNIVERSE[a].spot === symbol && UNIVERSE[a].spotSource === 'fred'
}

/** Stored points (prices_daily source 'fred', else macro_series), oldest first. */
function cashPoints(symbol: string, from?: string): { date: string; value: number }[] {
  const daily = readDailyBars(symbol, { source: 'fred', from }).filter((b) => b.close > 0)
  if (daily.length) return daily.map((b) => ({ date: b.date, value: b.close }))
  return readMacro(symbol, from).map((p) => ({ date: p.date, value: p.value }))
}

/** The latest monthly point as a quote; null when nothing is stored yet (run the macro refresh). */
export function cashQuote(symbol: string): Quote | null {
  const a = assetOfSymbol(symbol)
  if (!a) return null
  const pts = cashPoints(symbol)
  const last = pts.at(-1)
  if (!last) return null
  const prev = pts.at(-2)?.value ?? last.value
  return {
    symbol,
    shortName: `${UNIVERSE[a].label} (IMF via FRED, monthly)`,
    price: last.value,
    previousClose: prev,
    change: last.value - prev,
    changePercent: prev > 0 ? ((last.value - prev) / prev) * 100 : 0,
    dayHigh: last.value,
    dayLow: last.value,
    volume: 0,
    marketState: 'CLOSED',
    timestamp: Date.parse(`${last.date}T00:00:00Z`),
  }
}

/** Months covered by a UI range; null = everything stored. */
function monthsFor(range: string): number | null {
  switch (range) {
    case '1D':
    case '1W':
    case '1M':
      return 1
    case '3M':
      return 3
    case '6M':
      return 6
    case '1Y':
      return 12
    case '5Y':
      return 60
    default:
      return null
  }
}

/** Monthly points as flat bars (open = high = low = close), oldest first. */
export function cashHistory(symbol: string, range: string): OHLCV[] {
  const months = monthsFor(range)
  let from: string | undefined
  if (months != null) {
    const d = new Date()
    d.setUTCMonth(d.getUTCMonth() - months)
    from = d.toISOString().slice(0, 10)
  }
  return cashPoints(symbol, from).map((p) => ({ date: `${p.date}T00:00:00.000Z`, open: p.value, high: p.value, low: p.value, close: p.value, volume: 0 }))
}
