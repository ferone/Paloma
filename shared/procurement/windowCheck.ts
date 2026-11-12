// AI window check contract (Stage 10, S10-2): the advisory "Is this window aligned?" check on a
// strategy card. Server: server/procurement/ai/windowCheck.ts behind GET / POST
// /api/procurement/strategy/recommendations/:id/window-check (strategy/router.ts); client:
// src/features/procurement/components/WindowCheck.tsx. Decisions a reader must know:
// - ADVISORY. A check never changes a recommendation's action, tonnes, confidence, validation, clips,
//   sizing or approval; it is not a lens of the rule engine, the decision backtest never contains one
//   and it never enters the page's AI summary.
// - Offered only on a buy-now, layer or wait card of its line's latest succeeded recommend run, made on
//   the book as it now stands (DEMO or live), of a line the market prices (never an SRA-regulated one),
//   whose delivery month has not passed; otherwise the server answers `ineligible` with the reason
//   (each reason starts with one of WINDOW_CHECK_INELIGIBLE).
// - The GET never bills; the POST runs one paid OpenRouter call unless a fresh check of the same card
//   on the same data exists (and `force` is not set), shares the assistant's monthly cap (402 when it
//   is used up; the card then shows windowCheckCappedMessage in place of every paid button) and stores
//   failed attempts too, with their cost — a demo clear keeps them (the cap sums their cost).
// PURE: types and constants only (the client imports this file: no node module here).
import type { NotConfigured } from '../api.js'
import type { ProcCommodityId } from '../procurement.js'
import type { RecommendationAction } from './strategy.js'

/** Bump to invalidate every cached check (the version is part of the cache key). */
export const WINDOW_CHECK_PROMPT_VERSION = 1

/** The reply's limits (words per field, items per list) and the generation's settings. */
export const WINDOW_CHECK_LIMITS = {
  thesisWords: 90,
  maxSupporting: 5,
  supportingWords: 40,
  maxRisks: 3,
  riskWords: 30,
  dissentWords: 120,
  maxWatch: 3,
  /** Completion budget of one check. */
  maxTokens: 1400,
  temperature: 0.1,
  /** Per attempt; one retry. */
  timeoutMs: 90_000,
  retries: 1,
  /** Glossary excerpt: the procurement core in full plus at most two of the card's own matches. */
  glossaryTokens: 1500,
  maxQuestionMatches: 2,
  /** The tokens one check costs, roughly (the estimate on the button). */
  estimatePromptTokens: 7000,
  estimateCompletionTokens: 900,
} as const

/** How well the card's own action fits the data. */
export const WINDOW_CHECK_VERDICTS = ['aligned', 'partly', 'not_aligned'] as const
export type WindowCheckVerdict = (typeof WINDOW_CHECK_VERDICTS)[number]
export const WINDOW_CHECK_VERDICT_LABEL: Record<WindowCheckVerdict, string> = { aligned: 'Aligned', partly: 'Partly aligned', not_aligned: 'Not aligned' }

/** The card actions a check is offered for, and the stances the AI may take: never a hold-minimum (restrict). */
export const WINDOW_CHECK_STANCES = ['buy_now', 'layer', 'wait'] as const satisfies readonly RecommendationAction[]
export type WindowCheckStance = (typeof WINDOW_CHECK_STANCES)[number]
/** "AI would <phrase>". */
export const WINDOW_CHECK_STANCE_PHRASE: Record<WindowCheckStance, string> = { buy_now: 'buy now', layer: 'layer in', wait: 'wait' }

export const WINDOW_CHECK_CONFIDENCES = ['high', 'moderate', 'low'] as const
export type WindowCheckConfidence = (typeof WINDOW_CHECK_CONFIDENCES)[number]

/** The start of every `ineligible` reason (decision 23); the server adds the card's own details after it. */
export const WINDOW_CHECK_INELIGIBLE = {
  /** A newer succeeded recommend run of the line exists. */
  replaced: 'a newer strategy run replaced this card',
  /** The card's run is not a succeeded run of its line (it is still running or failed). */
  notSucceeded: 'this card is not from a succeeded strategy run',
  /** The card's tag is not the book's (bookTag): a demo book cleared, a live one entered, or the reverse. */
  bookChanged: 'the book changed',
  /** A hold-minimum card. */
  action: 'a hold-minimum card is not checked: only buy-now, layer and wait windows are',
  /** Sugar and molasses (priceBasis 'regulated'). */
  regulated: "the SRA regime sets this line's cover, not the market",
  /** The delivery month is before the current month. */
  past: 'its delivery month has passed',
} as const

/** What the card says without an OpenRouter key (no paid button). */
export const WINDOW_CHECK_NOT_CONFIGURED_TEXT = 'AI not configured: add an OpenRouter key in Settings → API keys'
/** The footnote of every check. */
export const WINDOW_CHECK_ADVISORY_TEXT = 'Advisory: it never changes the recommendation, its sizing or its approval'

/**
 * The capped line: the message of the POST's 402 answer, and what a card says in place of a paid
 * button once the assistant's usage reads 'capped' (before any click). PURE.
 */
export function windowCheckCappedMessage(monthSpendUsd: number, capUsd: number): string {
  return `The AI budget is used up ($${monthSpendUsd.toFixed(2)} of $${capUsd.toFixed(2)}). It resets on the 1st (UTC), or raise the cap in Settings → Assistant.`
}

/** One supporting point of a check. */
export interface WindowCheckPoint {
  text: string
  /** '<block name> · <exact figure>', as the model wrote it. */
  evidence: string
  /** Every figure in the text and the evidence appears in the server blocks or in the proposed window. */
  onData: boolean
}

/** A stored check (proc_window_checks), succeeded or failed. */
export interface WindowCheck {
  id: number
  /** The card it judged; null once a demo clear deleted the card. */
  recommendationId: number | null
  commodity: ProcCommodityId
  /** `<deliveryMonth>:<action>` of the card judged. */
  windowId: string
  model: string
  /** The cheaper fallback model answered (the month's AI spend was at or above 80 % of the cap). */
  fallback: boolean
  status: 'succeeded' | 'failed'
  /** Null on a failed check, as are stance, agrees and confidence. */
  verdict: WindowCheckVerdict | null
  stance: WindowCheckStance | null
  /** The stance equals the card's action (computed by the server, never by the model). */
  agrees: boolean | null
  thesis: string
  supporting: WindowCheckPoint[]
  risks: string[]
  /** The strongest case against the stance. */
  dissent: string
  /** What would change the call. */
  watch: string[]
  confidence: WindowCheckConfidence | null
  /** Supporting points resting on a figure not in the data, plus one each for a thesis and a dissent that do. */
  unsupportedCount: number
  /** The server blocks the check read. */
  context: { name: string; present: boolean; asOf: string | null }[]
  /** The newest data date of those blocks. */
  serverAsOf: string | null
  tokens: number | null
  costUsd: number | null
  createdAt: string
  /** Why a failed check failed; null when it succeeded. */
  error: string | null
}

/** POST body. */
export interface WindowCheckRequest {
  /** Generate again even when a fresh check of this card on these data exists. */
  force?: boolean
}

export type WindowCheckResponse =
  /** A check of this card on the current data: `cached` when it was stored before this request. */
  | { status: 'fresh'; check: WindowCheck; cached: boolean; monthSpendUsd: number; capUsd: number }
  /** GET only: no fresh check; `check` is the card's latest succeeded one (shown dimmed) or null. */
  | { status: 'stale'; check: WindowCheck | null; estimateUsd: number | null; model: string }
  | { status: 'ineligible'; reason: string }
  /** POST only: the attempt failed (stored and billed). */
  | { status: 'failed'; check: WindowCheck }
  /** POST only, HTTP 402: the monthly AI cap is used up; no request was made. */
  | { status: 'capped'; message: string; monthSpendUsd: number; capUsd: number }
  | NotConfigured

/** Rough cost of one check from catalogue prices ($ per million tokens), ≈ 7,000 tokens in and 900 out; null without both prices. PURE. */
export function estimateWindowCheckUsd(
  promptPrice: number | null,
  completionPrice: number | null,
  inTokens: number = WINDOW_CHECK_LIMITS.estimatePromptTokens,
  outTokens: number = WINDOW_CHECK_LIMITS.estimateCompletionTokens,
): number | null {
  if (promptPrice == null || completionPrice == null || !Number.isFinite(promptPrice) || !Number.isFinite(completionPrice)) return null
  return (promptPrice * inTokens + completionPrice * outTokens) / 1e6
}
