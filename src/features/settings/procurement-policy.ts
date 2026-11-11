import { LADDER_LABEL, PERSONAS, PERSONA_LABEL, PROC_COMMODITIES, type ApprovalLadder, type HardRules, type Persona, type ProcCommodityId, type ProcPolicy } from '@shared/procurement'
import type { PolicyView } from '@shared/procurement-views'

// Draft ↔ policy mapping of Settings → Procurement policy (PURE). The form edits strings (an
// input can be empty or mid-edit), the server gets numbers: a limit left empty is null
// (unlimited) and 0 is "no authority"; the fractional hard rules are edited as whole percentages
// (two decimals). Everything the panel does not edit (bands, substitution, FX rules, carry,
// options, margins, default basis) round-trips untouched, because policyInputSchema validates the
// whole policy. Dirtiness is decided on the numbers, not the text ('60.0' for a stored 60 is
// clean), so a cosmetic edit never appends a policy version; a validation message names the field
// by the accessible name its input carries.

export const LADDERS: readonly ApprovalLadder[] = ['physical', 'derivative']

export type RuleKey = Exclude<keyof HardRules, 'capAtP10' | 'cfar95MaxPctOfSpend'>

export interface RuleSpec {
  key: RuleKey
  label: string
  /** Stored as a 0..1 fraction, edited as a percentage. */
  fraction: boolean
  /** Whole numbers only (the hub schema says z.number().int()). */
  integer: boolean
  hint: string
}

export const RULES: readonly RuleSpec[] = [
  { key: 'timeTriggerBizDays', label: 'Time trigger (business days)', fraction: false, integer: true, hint: 'Top up to the band minimum this many business days before month end' },
  { key: 'valuePctBuy', label: 'Value percentile · buy', fraction: false, integer: false, hint: 'Price percentile (4-year, inflation-adjusted) at or below which cover may go to the maximum' },
  { key: 'valuePctRestrict', label: 'Value percentile · restrict', fraction: false, integer: false, hint: 'At or above it cover holds the minimum and prefers calls and collars' },
  { key: 'programmaticShare', label: 'Programmatic share (%)', fraction: true, integer: false, hint: 'Share of cover bought ratably; the rest is discretionary' },
  { key: 'originMaxShare', label: 'Origin max share (%)', fraction: true, integer: false, hint: 'Largest share of a delivery bucket from one origin' },
  { key: 'marginStressMaxOfFacility', label: 'Margin stress max (% of facility)', fraction: true, integer: false, hint: 'Derivative-book margin stress as a share of the facility' },
  { key: 'budgetAtRiskMax', label: 'Budget-at-risk max (%)', fraction: true, integer: false, hint: 'Maximum probability of the 12-month cost exceeding budget' },
]

export interface PolicyDraft {
  limits: Record<ApprovalLadder, Record<Persona, string>>
  ceilings: Partial<Record<ProcCommodityId, string>>
  rules: Record<RuleKey, string>
  note: string
}

/** Accessible name of a limit input, reused by its validation message. */
export const limitLabel = (ladder: ApprovalLadder, persona: Persona): string => `${PERSONA_LABEL[persona]} · ${LADDER_LABEL[ladder]} (PHP)`

/** Accessible name of a hedge-ceiling input, reused by its validation message. */
export const ceilingLabel = (line: ProcCommodityId): string => `${PROC_COMMODITIES[line].label} hedge ceiling (%)`

const pctText = (fraction: number): string => String(Math.round(fraction * 10_000) / 100)

export function draftOf(policy: ProcPolicy): PolicyDraft {
  const limits = (ladder: ApprovalLadder) =>
    Object.fromEntries(PERSONAS.map((p) => [p, (ladder === 'physical' ? policy.doa.physicalPhp : policy.doa.derivativePhp)[p]?.toString() ?? ''])) as Record<Persona, string>
  return {
    limits: { physical: limits('physical'), derivative: limits('derivative') },
    ceilings: Object.fromEntries(Object.entries(policy.hedgeCeilingPct).map(([line, c]) => [line, String(c.pct)])),
    rules: Object.fromEntries(RULES.map((r) => [r.key, r.fraction ? pctText(policy.hardRules[r.key]) : String(policy.hardRules[r.key])])) as Record<RuleKey, string>,
    note: '',
  }
}

/** The lines with a ceiling, in hub order. */
export function ceilingLines(policy: ProcPolicy): ProcCommodityId[] {
  return Object.keys(policy.hedgeCeilingPct) as ProcCommodityId[]
}

/** A 200 body that is a policy view (version, limits and the stored policy present); anything else is shown as a refusal, never handed to the form. */
export function isPolicyView(x: unknown): x is PolicyView {
  const v = x as Partial<PolicyView> | null
  return typeof v === 'object' && v !== null && typeof v.version === 'number' && Array.isArray(v.limits) && typeof v.policy === 'object' && v.policy !== null && typeof v.policy.doa === 'object' && v.policy.doa !== null
}

class DraftError extends Error {}

const number = (text: string, label: string, integer = false): number => {
  const n = Number(text.trim())
  if (text.trim() === '' || !Number.isFinite(n)) throw new DraftError(`${label}: enter a number`)
  if (integer && !Number.isInteger(n)) throw new DraftError(`${label}: enter a whole number`)
  return n
}

/** The policy to save: the stored one with the draft's limits, ceilings and hard rules; a field that is not a number (or not whole where the rule needs one) is named instead. */
export function policyOf(policy: ProcPolicy, draft: PolicyDraft): { ok: true; policy: ProcPolicy } | { ok: false; error: string } {
  try {
    const limits = (ladder: ApprovalLadder) =>
      Object.fromEntries(PERSONAS.map((p) => [p, draft.limits[ladder][p].trim() === '' ? null : number(draft.limits[ladder][p], limitLabel(ladder, p))])) as Record<Persona, number | null>
    const hedgeCeilingPct: ProcPolicy['hedgeCeilingPct'] = {}
    for (const line of ceilingLines(policy)) hedgeCeilingPct[line] = { ...policy.hedgeCeilingPct[line]!, pct: number(draft.ceilings[line] ?? '', ceilingLabel(line)) }
    const hardRules: HardRules = { ...policy.hardRules }
    for (const r of RULES) {
      const n = number(draft.rules[r.key], r.label, r.integer)
      hardRules[r.key] = r.fraction ? n / 100 : n
    }
    return { ok: true, policy: { ...policy, doa: { ...policy.doa, physicalPhp: limits('physical'), derivativePhp: limits('derivative') }, hedgeCeilingPct, hardRules } }
  } catch (e) {
    if (e instanceof DraftError) return { ok: false, error: e.message }
    throw e
  }
}

/**
 * True when the draft would save a different policy (the note alone never makes it dirty). Both
 * sides pass through draftOf, so a cosmetic edit ('60.0' for 60) is clean; a draft that cannot be
 * read as numbers is dirty, so the submit can name the field.
 */
export function isDirty(policy: ProcPolicy, draft: PolicyDraft): boolean {
  const r = policyOf(policy, draft)
  return !r.ok || JSON.stringify(draftOf(r.policy)) !== JSON.stringify(draftOf(policy))
}
