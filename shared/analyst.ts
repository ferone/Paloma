// AI Analyst contracts (/api/ai/analyst/*): one "What the data says" reading per
// page state. Server: server/ai/analyst/*. Client: src/features/assistant/AiAnalyst.tsx.
import { ASSISTANT_LIMITS } from './assistant.js'
import type { AssetId } from './universe.js'

export const ANALYST_LIMITS = {
  /** Longest page summary accepted (UTF-8 bytes), shared with the assistant. */
  maxSummaryBytes: ASSISTANT_LIMITS.maxSummaryBytes,
  headlineWords: 20,
  readingWords: 45,
  maxReadings: 6,
  maxNumbersPerReading: 6,
  maxCaveats: 3,
  maxWatch: 3,
  /**
   * Completion budget of one reading (Stage 12): a live reading used 924 of 1,200 tokens before the richer page context,
   * which may lengthen it; only the tokens used are billed.
   */
  maxTokens: 1600,
  /** Glossary excerpt budget (tokens) — smaller than the assistant's: there is no question to answer. */
  glossaryTokens: 1200,
} as const

/** Bump to invalidate every cached reading (the version is part of the cache key). */
export const ANALYST_PROMPT_VERSION = 1

export type AnalystConfidence = 'high' | 'medium' | 'low'

export interface AnalystNumber {
  /** The figure as the model wrote it. */
  text: string
  /** Found (canonically) in the server blocks or the page summary. */
  onPage: boolean
}

export interface AnalystReading {
  text: string
  numbers: AnalystNumber[]
  /** Every figure in `numbers` and in the sentence itself is on the page. */
  supported: boolean
}

export interface AiAnalysis {
  id: number
  route: string
  asset: AssetId | null
  model: string
  /** The cheaper fallback model answered (budget ≥ 80 % of the cap). */
  fallback: boolean
  status: 'succeeded' | 'failed'
  error: string | null
  headline: string
  reading: AnalystReading[]
  caveats: string[]
  watch: string[]
  confidence: AnalystConfidence
  unsupportedCount: number
  /** Server blocks the reading rested on. */
  context: { name: string; present: boolean; asOf: string | null }[]
  /** Latest data date across the server blocks (null when none). */
  serverAsOf: string | null
  summaryDigest: string
  tokens: number | null
  costUsd: number | null
  createdAt: string
}

export interface AnalystReadRequest {
  route: string
  asset?: string
  page: { label: string; summary: string }
  /** Generate again even when a fresh reading exists. */
  force?: boolean
}

export type AnalystReadResponse =
  | { status: 'fresh'; analysis: AiAnalysis; cached: boolean; monthSpendUsd: number; capUsd: number }
  /** GET only: no fresh reading; `analysis` is the latest one for the route (dimmed as stale) or null. */
  | { status: 'stale'; analysis: AiAnalysis | null; estimateUsd: number | null; model: string }
  | { status: 'failed'; analysis: AiAnalysis }
  | { status: 'nothing'; message: string }

/** Pathname only — no query or hash, no trailing slash ('/' stays '/'). PURE. */
export function normalizeRoute(route: string): string {
  let p = String(route ?? '')
    .split(/[?#]/)[0]
    .trim()
  if (!p.startsWith('/')) p = `/${p}`
  p = p.replace(/\/+$/, '')
  return p || '/'
}

const FNV_OFFSET = 0xcbf29ce484222325n
const FNV_PRIME = 0x100000001b3n
const MASK64 = 0xffffffffffffffffn

/**
 * FNV-1a 64-bit hex digest of the RAW page summary (16 hex chars). Synchronous
 * and identical in the browser and on the server, so the client's free cache
 * lookup and the server's freshness check agree. PURE.
 */
export function summaryDigest(summary: string): string {
  const bytes = new TextEncoder().encode(summary ?? '')
  let h = FNV_OFFSET
  for (const b of bytes) {
    h ^= BigInt(b)
    h = (h * FNV_PRIME) & MASK64
  }
  return h.toString(16).padStart(16, '0')
}

/**
 * Rough cost of one reading from catalogue prices ($ per million tokens), assuming ~6,000 tokens in (the largest procurement
 * reading measured about 5.8k since Stage 12: an 8 KB page summary, eight 2,400-character blocks, a 4,800-character
 * glossary) and ~600 out. PURE.
 */
export function estimateReadUsd(promptPrice: number | null, completionPrice: number | null, inTokens = 6000, outTokens = 600): number | null {
  if (promptPrice == null || completionPrice == null || !Number.isFinite(promptPrice) || !Number.isFinite(completionPrice)) return null
  return (promptPrice * inTokens + completionPrice * outTokens) / 1e6
}
