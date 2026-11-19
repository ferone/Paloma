// What to do with an option as it nears its expiry (options program Stage 6): lapse, sell, exercise, or — for a
// collar's sold put — face assignment. PURE: the option (one leg, or a collar as one unit), its contract's settle,
// its modeled value now and how much of the months it protects is still unpriced come in; a decision and the
// sentence that says why come out. Decisions a reader must know:
// - Judged against TODAY (the caller's date), never a strategy run's as-of: a stale run must not hide an expiry.
// - The window: 'far' until the policy's warn days (business days, CME calendar) before the last trading day,
//   'watch' inside them, 'due' on the day itself, 'past' after it. Before 'watch' the decision is to hold.
// - Out of the money: let it lapse (any time value left is said, it is the most selling could fetch).
// - In the money, the protected months already priced by physical or futures: SELL — the option protects tonnes
//   that need no protection, and selling keeps its time value, which exercising gives up.
// - In the money with tonnes still open: let it EXERCISE at expiry into a long futures position (fixed later against
//   a basis purchase), or sell it and buy the physical. Exercising early never beats selling (an American option's
//   time value is lost), so the early exercise is never the advice.
// - A collar is one event: above its cap the call is exercised and the put lapses; below its floor the SOLD put is
//   assigned (a long futures position at the floor, margined until then) and the call lapses; between, both lapse.
// - The sentences carry the expiry date, never "N days left": an AI reading of them stays the same all day.
import { addCalendarDays, isBusinessDay } from '../calendar/cme.js'

export type ExpiryWindow = 'far' | 'watch' | 'due' | 'past'
export type ExpiryAction = 'hold' | 'lapse' | 'sell' | 'exercise_or_sell' | 'assigned' | 'settle'
export const EXPIRY_ACTION_LABEL: Record<ExpiryAction, string> = {
  hold: 'Hold',
  lapse: 'Let it lapse',
  sell: 'Sell it',
  exercise_or_sell: 'Exercise at expiry, or sell',
  assigned: 'Put will be assigned',
  settle: 'Settle at expiry',
}

export interface ExpiryLeg {
  id: string
  kind: 'call' | 'put'
  side: 'buy' | 'sell'
  /** Strike and premium paid or received, in the root's quote unit. */
  strike: number
  premium: number | null
  lots: number
}

export interface ExpiryInput {
  /** One bought option, or a collar's bought call and sold put. */
  legs: readonly ExpiryLeg[]
  /** The option's last trading day. */
  expiry: string
  today: string
  /** policy options.expiryWarnDays (business days). */
  warnDays: number
  /** The covering contract's latest settle on or before today (quote unit), with its date; null when none is stored. */
  settle: { quote: number; date: string } | null
  /** Each leg's modeled value now (quote unit; Black-76 on the marks' chain); null when it cannot be priced. */
  valueQuote: Readonly<Record<string, number | null>>
  /** USD per quote unit per lot (HEDGE_ROOT_SPECS pointValue) and the PHP rate, for the peso figures. */
  pointValue: number
  usdPhp: number | null
  /** Tonnes of the protected months not priced by stock, physical or futures (the option's own cover left out). */
  openT: number
  unit: string
}

export interface ExpiryWatch {
  expiry: string
  /** Business days from today to the expiry (0 on the day, negative after). For the screen only, never a summary. */
  bizDaysLeft: number
  window: ExpiryWindow
  settle: { quote: number; date: string } | null
  /** Where the settle sits: a single option 'in' / 'out' of the money; a collar 'above_cap' / 'between' / 'below_floor'. */
  moneyness: 'in' | 'out' | 'above_cap' | 'between' | 'below_floor' | null
  /** The structure's intrinsic value and its time value now, PHP (USD when no rate); null without a settle or a model value. */
  intrinsicPhp: number | null
  timeValuePhp: number | null
  /** The structure's net value now if sold (bought legs less sold legs), PHP. */
  valuePhp: number | null
  action: ExpiryAction
  why: string
}

/** Business days from `from` to `to` on the CME calendar (0 when equal, negative when `to` is before). PURE. */
export function businessDaysBetween(from: string, to: string): number {
  if (from === to) return 0
  const sign = to > from ? 1 : -1
  let n = 0
  for (let d = from; d !== to; ) {
    d = addCalendarDays(d, sign)
    if (isBusinessDay(d)) n += sign
  }
  return n
}

const intrinsicOf = (l: ExpiryLeg, F: number) => Math.max(l.kind === 'call' ? F - l.strike : l.strike - F, 0)
const signOf = (l: ExpiryLeg) => (l.side === 'buy' ? 1 : -1)
const fmt = (x: number, d = 2) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

/** The expiry decision of an option or a collar (header). PURE. */
export function expiryWatch(i: ExpiryInput): ExpiryWatch {
  const bizDaysLeft = businessDaysBetween(i.today, i.expiry)
  const window: ExpiryWindow = i.today > i.expiry ? 'past' : i.today === i.expiry ? 'due' : bizDaysLeft <= i.warnDays ? 'watch' : 'far'
  const bought = i.legs.find((l) => l.side === 'buy') ?? i.legs[0]
  const sold = i.legs.find((l) => l.side === 'sell') ?? null
  const collar = sold != null && bought.kind === 'call' && sold.kind === 'put'
  const F = i.settle?.quote ?? null
  const toMoney = (quote: number, lots: number) => {
    const usd = quote * i.pointValue * lots
    return i.usdPhp != null ? usd * i.usdPhp : usd
  }
  const intrinsicQ = F == null ? null : i.legs.map((l) => ({ l, q: intrinsicOf(l, F) }))
  const intrinsicPhp = intrinsicQ == null ? null : intrinsicQ.reduce((s, x) => s + signOf(x.l) * toMoney(x.q, x.l.lots), 0)
  const values = i.legs.map((l) => i.valueQuote[l.id])
  const valuePhp = values.some((v) => v == null) ? null : i.legs.reduce((s, l, k) => s + signOf(l) * toMoney(values[k]!, l.lots), 0)
  const timeValuePhp = valuePhp != null && intrinsicPhp != null ? valuePhp - intrinsicPhp : null
  const money = (x: number | null) => (x == null ? 'n/a' : `${i.usdPhp != null ? '₱' : '$'}${fmt(Math.abs(x), 0)}`)
  const at = F == null ? 'no settle stored' : `${i.settle!.date} settle ${fmt(F)} ${i.unit}`
  const exp = `expires ${i.expiry}`
  const base = { expiry: i.expiry, bizDaysLeft, window, settle: i.settle, intrinsicPhp, timeValuePhp, valuePhp }

  // Past its expiry the exchange has decided, at the EXPIRY-DAY settle (the future trades on after the option expires):
  // the outcome is said and recorded with Settle at expiry.
  if (window === 'past') {
    if (F == null || i.settle!.date !== i.expiry) return { ...base, moneyness: null, action: 'settle', why: `expired on ${i.expiry}; no settle is stored for the expiry day: record the exchange's outcome with Settle at expiry, giving that day's settle` }
    const out = expiryOutcome(i.legs, F)
    const said = out.map((o) => `the ${fmt(i.legs.find((l) => l.id === o.id)!.strike)} ${i.legs.find((l) => l.id === o.id)!.kind} ${o.outcome === 'exercised' ? 'was exercised into long futures' : o.outcome === 'assigned' ? 'was assigned (long futures at the settle)' : 'lapsed'}`).join(', ')
    return { ...base, moneyness: collar ? (F >= bought.strike ? 'above_cap' : F <= sold!.strike ? 'below_floor' : 'between') : intrinsicOf(bought, F) > 0 ? 'in' : 'out', action: 'settle', why: `expired on ${i.expiry}; at the ${at}, ${said}: record it with Settle at expiry` }
  }
  if (F == null) return { ...base, moneyness: null, action: 'hold', why: `${exp}; ${at}: no decision without a price — load the contract's settles` }
  const moneyness: ExpiryWatch['moneyness'] = collar ? (F >= bought.strike ? 'above_cap' : F <= sold!.strike ? 'below_floor' : 'between') : intrinsicOf(bought, F) > 0 ? 'in' : 'out'
  const inTheMoney = moneyness === 'in' || moneyness === 'above_cap'
  const verb = exp
  if (window === 'far') {
    const state = collar ? (moneyness === 'between' ? `between its floor ${fmt(sold!.strike)} and cap ${fmt(bought.strike)}` : moneyness === 'above_cap' ? `above its cap ${fmt(bought.strike)}` : `below its floor ${fmt(sold!.strike)}`) : `${moneyness === 'in' ? 'in' : 'out of'} the money against the ${fmt(bought.strike)} strike`
    return { ...base, moneyness, action: 'hold', why: `${exp}; at the ${at} it is ${state}: hold — the decision opens ${i.warnDays} business days before expiry` }
  }
  if (moneyness === 'below_floor') {
    return { ...base, moneyness, action: 'assigned', why: `${verb}; the ${at} is below the ${fmt(sold!.strike)} floor: the sold put will be assigned — a long futures position at ${fmt(sold!.strike)} ${i.unit}, margined until then — and the call lapses; buying the put back costs about ${money(values[i.legs.indexOf(sold!)] == null ? null : toMoney(values[i.legs.indexOf(sold!)]!, sold!.lots))}` }
  }
  if (!inTheMoney) {
    const left = timeValuePhp != null && timeValuePhp > 0 ? `; its time value left (${money(timeValuePhp)}) is the most a sale would fetch` : ''
    return { ...base, moneyness, action: 'lapse', why: `${verb}; the ${at} is ${collar ? `between the ${fmt(sold!.strike)} floor and the ${fmt(bought.strike)} cap` : `out of the money against the ${fmt(bought.strike)} strike`}: let it lapse${collar ? ' (both legs)' : ''}${left}` }
  }
  const leg = `the ${fmt(bought.strike)} ${bought.kind}${collar ? ` (the put lapses)` : ''}`
  if (i.openT <= 0) {
    return { ...base, moneyness, action: 'sell', why: `${verb}; ${leg} is in the money by ${money(intrinsicPhp)} at the ${at}, and the months it protects are priced by physical or futures: sell it for about ${money(valuePhp)} — exercising would open a futures position nothing needs and give up its time value` }
  }
  return {
    ...base,
    moneyness,
    action: 'exercise_or_sell',
    why: `${verb}; ${leg} is in the money by ${money(intrinsicPhp)} at the ${at}, with ${fmt(i.openT, 0)} t of its months still open: let it exercise at expiry into a long futures position (fix it against a basis purchase), or sell it for about ${money(valuePhp)} and buy the physical — selling keeps the time value (${money(timeValuePhp)}) that exercising gives up`,
  }
}

/**
 * The exchange's outcome at expiry for each leg, at the expiry-day settle: a bought leg in the money is exercised,
 * a sold one assigned, the rest lapse; each closes at its intrinsic value (quote unit), and an exercised or assigned
 * leg becomes a long or short futures position entered at that settle — so the day's P&L is unchanged: the option's
 * realised (intrinsic − premium) plus the new future's mark (0 at the settle) equals the option's value before. PURE.
 */
export function expiryOutcome(legs: readonly ExpiryLeg[], settleQuote: number): { id: string; outcome: 'exercised' | 'assigned' | 'lapsed'; closeQuote: number; future: { side: 'buy' | 'sell'; lots: number; price: number } | null }[] {
  return legs.map((l) => {
    const q = intrinsicOf(l, settleQuote)
    if (!(q > 0)) return { id: l.id, outcome: 'lapsed' as const, closeQuote: 0, future: null }
    // A call exercised (or assigned) is long (short) futures; a put the reverse.
    const long = (l.kind === 'call') === (l.side === 'buy')
    return { id: l.id, outcome: l.side === 'buy' ? ('exercised' as const) : ('assigned' as const), closeQuote: q, future: { side: long ? ('buy' as const) : ('sell' as const), lots: l.lots, price: settleQuote } }
  })
}
