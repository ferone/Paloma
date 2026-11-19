// Booking an option or a collar (options program Stage 2): the fields a hedge row gets at booking
// beyond what the desk typed — the option's last trading day, where the premium came from and, for a
// broker's quote, the implied vol solved from it — and the two legs of a collar. Decisions:
// - Every option is booked on a listed standard month: a month the root does not list (a serial or
//   weekly option) is refused with the reason, because no expiry, no T and no mark exist for it here.
// - A broker quote is inverted at the futures price at trade (the row's `price`), T to the option's
//   last trading day and the ^IRX rate on the trade date (optionPricer.ts impliedVolOfQuote); a
//   premium no σ explains is refused (422 quote_not_priceable), never stored with a made-up vol.
// - The delta at booking is the Black-76 delta on the same σ chain the marks use (deltaSource
//   'black76'); the daily mark refreshes it afterwards.
// - A collar's legs share lots, contract, linked months and trade date; the call is bought (the cap)
//   and the put sold (the floor), so its premium offsets the call's. The structure id is assigned by
//   the route in the same transaction as both inserts.
import type { z } from 'zod'
import type { CollarInput, Hedge, hedgeInputSchema } from '../../shared/procurement.js'
import { optionExpiry } from '../../shared/procurement/optionExpiry.js'
import type { OptionKind } from '../../shared/procurement/black76.js'
import { impliedVolOfQuote, optionMarketFor, priceOption } from './optionPricer.js'
import { currentPolicy } from './repo.js'

type HedgeInput = z.output<typeof hedgeInputSchema>
type OptionFields = Pick<Hedge, 'optionExpiry' | 'quoteSource' | 'quoteAt' | 'impliedVol' | 'delta' | 'deltaSource'>

export type BookingFields = { ok: true; fields: Partial<OptionFields> } | { ok: false; reason: string }

const kindOf = (instrument: Hedge['instrument']): OptionKind | null => (instrument === 'option_call' ? 'call' : instrument === 'option_put' ? 'put' : null)

/** The option fields of one leg at booking (header); {} for a future, a swap or an FX leg. */
export function optionFieldsAtBooking(h: Pick<HedgeInput, 'instrument' | 'root' | 'contractMonth' | 'commodity' | 'price' | 'strike' | 'premium' | 'tradeDate' | 'quoteSource' | 'side'> & { deltaSource?: Hedge['deltaSource']; delta?: number }): BookingFields {
  const kind = kindOf(h.instrument)
  if (kind == null || h.strike == null || h.premium == null) return { ok: true, fields: {} }
  const expiry = optionExpiry(h.root, h.contractMonth)
  if (expiry == null) return { ok: false, reason: `no listed standard option for ${h.root} ${h.contractMonth}: book options on the root's listed months` }
  let impliedVol: number | null = null
  if (h.quoteSource === 'broker') {
    const q = impliedVolOfQuote({ root: h.root, contractMonth: h.contractMonth, kind, premium: h.premium, forward: h.price, strike: h.strike, tradeDate: h.tradeDate })
    if (!q.ok) return { ok: false, reason: q.reason }
    impliedVol = q.impliedVol
  }
  const fields: Partial<OptionFields> = { optionExpiry: expiry.lastTrade, quoteSource: h.quoteSource ?? null, quoteAt: h.quoteSource ? h.tradeDate : null, impliedVol }
  // A manual delta stays the desk's; otherwise the leg is booked at its Black-76 delta on the marks' chain.
  if (h.deltaSource !== 'manual') {
    const m = optionMarketFor({ root: h.root, contractMonth: h.contractMonth, commodity: h.commodity, asOf: h.tradeDate, policy: currentPolicy().policy, impliedVol })
    if (m.ok) {
      fields.delta = priceOption(kind, h.price, h.strike, m.market).delta
      fields.deltaSource = 'black76'
    }
  }
  return { ok: true, fields }
}

export type CollarLegs = { ok: true; legs: Omit<Hedge, 'id' | 'structureId' | 'status' | 'closePrice' | 'closeDate' | 'approvalId' | 'hedgeAccounted' | 'tag'>[] } | { ok: false; reason: string }

/** The bought call and the sold put of a collar, each with its booking fields (header). */
export function collarLegs(c: CollarInput): CollarLegs {
  const common = {
    entityId: c.entityId,
    commodity: c.commodity,
    root: c.root,
    contractMonth: c.contractMonth,
    lots: c.lots,
    notionalUsd: null,
    price: c.price,
    tradeDate: c.tradeDate,
    counterparty: c.counterparty,
    linkedMonths: c.linkedMonths,
    executedVia: c.executedVia,
    docThresholdMet: null,
    ndfNoPreterminate: true,
    notes: c.notes,
    quoteSource: c.quoteSource,
    structureKind: 'collar' as const,
  }
  const call = { ...common, instrument: 'option_call' as const, side: 'buy' as const, strike: c.callStrike, premium: c.callPremium, delta: 0, deltaSource: 'black76' as const }
  const put = { ...common, instrument: 'option_put' as const, side: 'sell' as const, strike: c.putStrike, premium: c.putPremium, delta: 0, deltaSource: 'black76' as const }
  const legs = []
  for (const leg of [call, put]) {
    const f = optionFieldsAtBooking(leg)
    if (!f.ok) return { ok: false, reason: `${leg.instrument === 'option_call' ? 'call' : 'put'} leg: ${f.reason}` }
    legs.push({ ...leg, ...f.fields })
  }
  return { ok: true, legs }
}
