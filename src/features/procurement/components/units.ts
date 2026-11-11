import type { ConfidenceTier, Derivation, Persona, ProcAction } from '@shared/procurement'
import type { EvidenceChip, EvidenceStance } from '@shared/procurement/strategy'
import type { OverrideBody } from '@shared/procurement-views'
import type { ChipTone } from '../../../ui'
import { fmtNum, fmtPerTonne, fmtTonnes } from '../../../design/format'

// PURE wording and formatting shared by the procurement components. The override gate mirrors
// the server's OVERRIDE_PERSONAS (server/procurement/requirements.ts): the server is the
// authority and answers persona_not_allowed regardless; the client copy only decides whether
// the form is enabled and what sentence explains a disabled one. Likewise `overrideKind` mirrors
// the server's target rule (a `req:` anchor or a `coef:` id): a derivation served under any other
// id (the budget FX rate derived from the strip, a fixture aggregate) takes no client figure.

export const OVERRIDE_PERSONAS: readonly Persona[] = ['head_procurement', 'cfo']

export const overrideAllowed = (persona: Persona): boolean => OVERRIDE_PERSONAS.includes(persona)

/** The override body's `kind` for a derivation id; null when the id names a derived figure the server cannot override. */
export function overrideKind(id: string): OverrideBody['kind'] | null {
  if (id.startsWith('req:')) return 'requirement'
  if (id.startsWith('coef:')) return 'coefficient'
  return null
}

const PHP_PER_T = /^(PHP|₱)\s*\/\s*t$/
const USD_PER_T = /^(USD|\$)\s*\/\s*t$/

/** Decimals a value shows in its unit: whole tonnes and pesos per tonne, one for dollars per tonne, else by magnitude. */
function digitsFor(value: number, unit: string): number {
  if (unit === 't' || PHP_PER_T.test(unit)) return 0
  if (USD_PER_T.test(unit)) return 1
  return Number.isInteger(value) ? 0 : Math.abs(value) >= 100 ? 1 : Math.abs(value) >= 1 ? 2 : 3
}

/** A derivation value in its own unit: tonnes, pesos or dollars per tonne, else the number with the unit appended. */
export function fmtByUnit(value: number | null | undefined, unit: string): string {
  if (unit === 't') return fmtTonnes(value)
  if (PHP_PER_T.test(unit)) return fmtPerTonne(value, 'PHP')
  if (USD_PER_T.test(unit)) return fmtPerTonne(value, 'USD')
  if (value == null || !Number.isFinite(value)) return '—'
  return `${fmtNum(value, digitsFor(value, unit))} ${unit}`.trim()
}

/** The bare number of a figure at its unit's precision (an input placeholder: '63.65', '2.70', '1,080,000'). */
export function placeholderFor(value: number | null | undefined, unit: string): string {
  if (value == null || !Number.isFinite(value)) return ''
  return fmtNum(value, digitsFor(value, unit))
}

/** A 200 body that is a Derivation (inputs and sources present); anything else is shown as a refusal, never rendered. */
export function isDerivation(x: unknown): x is Derivation {
  const d = x as Partial<Derivation> | null
  return typeof d === 'object' && d !== null && typeof d.id === 'string' && typeof d.formula === 'string' && Array.isArray(d.inputs) && Array.isArray(d.sources)
}

export const TIER_TONE: Record<ConfidenceTier, ChipTone> = { A: 'strong', B: 'moderate', C: 'watch' }

/** Button wording per governance action. */
export const ACTION_LABEL: Record<ProcAction, string> = {
  submit: 'Send to committee',
  approve: 'Approve',
  reject: 'Reject',
  escalate: 'Escalate',
  withdraw: 'Withdraw',
  execute: 'Execute',
  supersede: 'Supersede',
}

export const STANCE_TONE: Record<EvidenceStance, ChipTone> = { supports: 'strong', contradicts: 'avoid', neutral: 'neutral', absent: 'neutral' }

const MAX_EVIDENCE_CHIPS = 3

/** The three evidence items a card shows: contradicting ones first (never dropped), then the rest in the server's order. */
export function pickEvidence(items: EvidenceChip[]): { shown: EvidenceChip[]; hidden: EvidenceChip[] } {
  const ranked = [...items.filter((e) => e.stance === 'contradicts'), ...items.filter((e) => e.stance !== 'contradicts')]
  return { shown: ranked.slice(0, MAX_EVIDENCE_CHIPS), hidden: ranked.slice(MAX_EVIDENCE_CHIPS) }
}

/** Agreement among the signals, 0..1 → chip tone and wording. */
export function agreementTone(score: number): { tone: ChipTone; label: string } {
  const pct = score * 100
  return pct >= 70 ? { tone: 'strong', label: 'strong agreement' } : pct >= 40 ? { tone: 'moderate', label: 'mixed signals' } : { tone: 'watch', label: 'weak agreement' }
}
