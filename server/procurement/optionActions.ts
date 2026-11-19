// Acting on an option at or before its expiry (options program Stage 6, write side): exercise a bought option early,
// settle an option or a collar at its expiry as the exchange does, and who may close (sell) a derivative at all.
// Decisions a reader must know:
// - Who: a derivative is closed, exercised or settled by Treasury, the CFO or the Risk Committee — the personas the
//   transition table lets execute a derivative — never by the persona that approved it (the four-eyes rule of Stage 3);
//   the nightly job settles as 'system'.
// - Exercise (early, American): a bought single option in the money at today's settle (or the one given); a collar's
//   leg is never exercised alone (it would leave the sold put naked): sell the collar or let it settle at expiry.
// - Expire: on or after the last trading day, at the EXPIRY-DAY settle (given, or the stored one dated that day: never
//   a later or an earlier price); every open leg of the structure gets the exchange's outcome (optionLifecycle.ts
//   expiryOutcome): exercised, assigned or lapsed.
// - P&L-neutral convention: an exercised or assigned leg closes at its intrinsic value and becomes a futures position
//   entered at that settle (linked to the same months and approval, its parent named); a lapsed leg is 'expired' at 0.
// - Every write is one transaction, audited per row (setHedgeStatus, the future's 'create').
import { TRANSITIONS, type Actor, type Hedge, type Persona } from '../../shared/procurement.js'
import { optionExpiry } from '../../shared/procurement/optionExpiry.js'
import { expiryOutcome, type ExpiryLeg } from '../../shared/procurement/optionLifecycle.js'
import { settleFor } from './prices.js'
import * as repo from './repo.js'

export class OptionActionError extends Error {
  constructor(
    readonly status: 403 | 404 | 409 | 422,
    readonly code: 'persona_not_allowed' | 'approver_cannot_execute' | 'not_found' | 'invalid_transition' | 'not_in_the_money' | 'no_expiry_settle',
    message: string,
  ) {
    super(message)
  }
}

/** The personas that execute a derivative (TRANSITIONS approved → execute on the derivative ladder). */
const EXECUTORS: readonly Persona[] = TRANSITIONS.approved.filter((t) => t.action === 'execute' && t.ladders?.includes('derivative')).flatMap((t) => t.personas)

/** Why `actor` may not close, exercise or settle `h` (null when it may): a derivative signatory other than its approver; 'system' always may. */
export function derivativeActorRefusal(h: Hedge, actor: Actor): OptionActionError | null {
  if (actor === 'system' || actor === 'admin') return null
  if (!EXECUTORS.includes(actor)) return new OptionActionError(403, 'persona_not_allowed', `Only Treasury, the CFO or the Risk Committee close, exercise or settle a derivative; the ${actor === 'head_procurement' ? 'Head of Procurement advises' : 'desk drafts and submits'}`)
  const approver = h.approvalId != null ? (repo.getApproval(h.approvalId)?.decidedBy ?? null) : null
  if (approver === actor) return new OptionActionError(403, 'approver_cannot_execute', `${h.id} was approved by this persona: another derivative signatory (Treasury, CFO or Risk Committee) acts on it`)
  return null
}

const isOption = (h: Hedge) => h.instrument === 'option_call' || h.instrument === 'option_put'
const legOf = (h: Hedge): ExpiryLeg => ({ id: h.id, kind: h.instrument === 'option_put' ? 'put' : 'call', side: h.side, strike: h.strike ?? 0, premium: h.premium, lots: h.lots })
export const expiryOf = (h: Hedge): string | null => h.optionExpiry ?? optionExpiry(h.root, h.contractMonth)?.lastTrade ?? null

export interface OptionActionResult {
  closed: Hedge[]
  futures: Hedge[]
  settle: { quote: number; date: string }
}

/** The open option `id` (404 / 409 otherwise) and the open legs of its structure, the bought leg first. */
function openStructure(id: string): { h: Hedge; legs: Hedge[] } {
  const h = repo.getHedge(id)
  if (!h) throw new OptionActionError(404, 'not_found', `hedge ${id} not found`)
  if (!isOption(h)) throw new OptionActionError(409, 'invalid_transition', `${id} is ${h.instrument}, not an option`)
  if (h.status !== 'open') throw new OptionActionError(409, 'invalid_transition', `${id} is ${h.status}; only an open (executed) option can be exercised or settled`)
  if (h.strike == null) throw new OptionActionError(409, 'invalid_transition', `${id} has no strike`)
  const legs = h.structureId ? repo.listHedges({ commodity: h.commodity }).filter((x) => x.structureId === h.structureId && x.status === 'open') : [h]
  return { h, legs: [...legs].sort((a, b) => (a.side === b.side ? 0 : a.side === 'buy' ? -1 : 1)) }
}

/** Write the outcome of each leg and the futures it opens, in one transaction. */
function apply(legs: readonly Hedge[], outcome: ReturnType<typeof expiryOutcome>, settle: { quote: number; date: string }, actor: Actor, reason: string | null): OptionActionResult {
  return repo.withTransaction(() => {
    const closed: Hedge[] = []
    const futures: Hedge[] = []
    const taken = new Set(repo.listHedges().map((x) => x.id))
    for (const o of outcome) {
      const leg = legs.find((l) => l.id === o.id)!
      closed.push(repo.setHedgeStatus(leg.id, o.outcome === 'lapsed' ? 'expired' : 'closed', actor, { closePrice: o.closeQuote, closeDate: settle.date, closeReason: o.outcome }, reason))
      if (o.future == null) continue
      const id = repo.nextBookId('HG', taken)
      taken.add(id)
      const created = repo.upsertHedge({
        id,
        entityId: leg.entityId,
        commodity: leg.commodity,
        instrument: 'futures',
        root: leg.root,
        contractMonth: leg.contractMonth,
        side: o.future.side,
        lots: o.future.lots,
        notionalUsd: null,
        price: o.future.price,
        strike: null,
        premium: null,
        delta: 1,
        deltaSource: 'linear',
        tradeDate: settle.date,
        counterparty: leg.counterparty,
        linkedMonths: leg.linkedMonths,
        status: 'open',
        closePrice: null,
        closeDate: null,
        approvalId: leg.approvalId,
        executedVia: leg.executedVia,
        hedgeAccounted: false,
        docThresholdMet: leg.docThresholdMet,
        ndfNoPreterminate: leg.ndfNoPreterminate,
        notes: `${o.outcome === 'exercised' ? 'Exercise' : 'Assignment'} of ${leg.id} (${leg.instrument === 'option_call' ? 'call' : 'put'} ${leg.strike}) at the ${settle.date} settle ${settle.quote}`,
        parentHedgeId: leg.id,
        tag: leg.tag,
      })
      repo.auditProc({ entity: 'hedge', entityId: id, action: 'create', actorPersona: actor, reason, before: null, after: created, tag: leg.tag })
      futures.push(created)
    }
    return { closed, futures, settle }
  })
}

/**
 * Exercise a bought single option before or on its expiry (header), at `settle` (else the contract's latest settle on
 * or before `today`); refused out of the money, for a collar's leg, or after the expiry (settle it instead).
 */
export function exerciseOption(id: string, actor: Actor, opts: { today: string; settle?: { quote: number; date: string } | null; reason?: string | null }): OptionActionResult {
  const { h, legs } = openStructure(id)
  const refused = derivativeActorRefusal(h, actor)
  if (refused) throw refused
  if (h.side !== 'buy') throw new OptionActionError(409, 'invalid_transition', `${id} is a sold option: it is assigned, never exercised by us`)
  // Every LIVE sold leg of the structure counts (open or approved), not only the open legs settled below.
  const liveSold = h.structureId ? repo.listHedges({ commodity: h.commodity }).some((x) => x.structureId === h.structureId && x.side === 'sell' && (x.status === 'open' || x.status === 'approved')) : false
  if (liveSold) throw new OptionActionError(409, 'invalid_transition', `${id} is a leg of ${h.structureKind ?? 'structure'} ${h.structureId}: exercising it alone would leave the sold leg naked — sell the collar or settle it at expiry`)
  const expiry = expiryOf(h)
  if (expiry != null && opts.today > expiry) throw new OptionActionError(409, 'invalid_transition', `${id} expired on ${expiry}: settle it at the expiry settle instead`)
  const s = opts.settle ?? (() => {
    const p = settleFor(h.root, h.contractMonth, opts.today)
    return p ? { quote: p.price, date: p.asOf } : null
  })()
  if (s == null) throw new OptionActionError(422, 'no_expiry_settle', `no ${h.root} ${h.contractMonth} settle on or before ${opts.today}: give the price to exercise at`)
  const outcome = expiryOutcome([legOf(h)], s.quote)
  if (outcome[0].outcome === 'lapsed') throw new OptionActionError(409, 'not_in_the_money', `${id} (strike ${h.strike}) is not in the money at ${s.quote}: nothing to exercise — sell its time value or let it lapse`)
  return apply(legs, outcome, s, actor, opts.reason ?? null)
}

/**
 * Settle an option or a collar at its expiry as the exchange does (header): on or after its last trading day, at the
 * expiry-day settle (`settle`, else the stored one dated that day — refused when none is), every open leg exercised,
 * assigned or lapsed.
 */
export function expireOption(id: string, actor: Actor, opts: { today: string; settle?: { quote: number; date: string } | null; reason?: string | null }): OptionActionResult {
  const { h, legs } = openStructure(id)
  const refused = derivativeActorRefusal(h, actor)
  if (refused) throw refused
  const expiry = expiryOf(h)
  if (expiry == null) throw new OptionActionError(409, 'invalid_transition', `${id}: no expiry known for ${h.root} ${h.contractMonth}`)
  if (opts.today < expiry) throw new OptionActionError(409, 'invalid_transition', `${id} expires on ${expiry}: before then exercise or sell it`)
  const stored = settleFor(h.root, h.contractMonth, expiry)
  const s = opts.settle ?? (stored && stored.asOf === expiry ? { quote: stored.price, date: stored.asOf } : null)
  if (s == null) throw new OptionActionError(422, 'no_expiry_settle', `no ${h.root} ${h.contractMonth} settle stored for the expiry day ${expiry}: give the expiry settle`)
  if (s.date !== expiry) throw new OptionActionError(422, 'no_expiry_settle', `the settle given is dated ${s.date}, not the expiry day ${expiry}`)
  return apply(legs, expiryOutcome(legs.map(legOf), s.quote), s, actor, opts.reason ?? null)
}

/**
 * The nightly settlement (live marks only): every open option past its expiry whose expiry-day settle is stored is
 * settled as the exchange did, by 'system'; one without that settle is left to the people (its alert says so). A
 * collar is settled once, by its bought leg.
 */
export function settleExpiredOptions(today: string): { settled: string[]; waiting: string[] } {
  const settled: string[] = []
  const waiting: string[] = []
  for (const h of repo.listHedges({ status: ['open'] })) {
    if (!isOption(h) || (h.structureId != null && h.side !== 'buy')) continue
    const expiry = expiryOf(h)
    if (expiry == null || today <= expiry) continue
    try {
      expireOption(h.id, 'system', { today })
      settled.push(h.id)
    } catch (err) {
      if (err instanceof OptionActionError && err.code === 'no_expiry_settle') waiting.push(h.id)
      else throw err
    }
  }
  return { settled, waiting }
}
