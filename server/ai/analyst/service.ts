import { createHash } from 'node:crypto'
import { ANALYST_LIMITS, ANALYST_PROMPT_VERSION, normalizeRoute, summaryDigest, type AiAnalysis, type AnalystReadRequest } from '../../../shared/analyst.js'
import { isAssetId, parseAssetId, type AssetId } from '../../../shared/universe.js'
import { env } from '../../lib/env.js'
import { capBytes, pageBlock, sanitize, serverBlocks } from '../assistant/context.js'
import { retrieve } from '../assistant/retrieve.js'
import type { ContextBlock } from '../context.js'
import { chat, extractJson } from '../openrouter.js'
import { normalizeAnalysis } from './normalize.js'
import { corpusKeys } from './numbers.js'
import { buildAnalystMessages } from './prompt.js'
import { findFresh, findLatest, getAnalysis, insertAnalysis } from './repo.js'

// Page readings: validation, scope (trusted blocks + digest of the client's
// summary), cache key, generation with an in-flight guard. Failures after
// validation become 'failed' rows (still billed), never thrown.

export class BadRead extends Error {}

/** Validate and normalise the body of POST /read. Throws BadRead. PURE. */
export function parseRead(body: unknown): AnalystReadRequest {
  const b = (body ?? {}) as Record<string, unknown>
  if (typeof b.route !== 'string' || !b.route.startsWith('/')) throw new BadRead('route must be a path starting with "/"')
  let asset: string | undefined
  if (b.asset !== undefined && b.asset !== null && b.asset !== '') {
    if (!isAssetId(b.asset)) throw new BadRead('asset must be a known asset id')
    asset = b.asset
  }
  const p = (b.page ?? {}) as Record<string, unknown>
  const label = typeof p.label === 'string' ? p.label.slice(0, 200) : ''
  const summary = typeof p.summary === 'string' ? capBytes(p.summary, ANALYST_LIMITS.maxSummaryBytes) : ''
  return { route: normalizeRoute(b.route.slice(0, 200)), asset, page: { label, summary }, force: b.force === true }
}

export interface Scope {
  route: string
  asset: AssetId | null
  blocks: ContextBlock[]
  /** Latest data date over the blocks (the same formula AI reports use). */
  serverAsOf: string | null
  digest: string
}

/** Route → pathname; trusted blocks for it; digest over the RAW summary (never trusted from the client). */
export function scopeFor(route: string, assetRaw: unknown, summary: string): Scope {
  const normalized = normalizeRoute(route)
  const asset: AssetId | null = isAssetId(assetRaw) ? assetRaw : null
  const blocks = serverBlocks(normalized, asset ?? parseAssetId(null))
  const serverAsOf = blocks.map((b) => b.asOf).filter((d): d is string => !!d).sort().at(-1) ?? null
  return { route: normalized, asset, blocks, serverAsOf, digest: summaryDigest(summary) }
}

/** Stable per (prompt version, route, asset, model, digest, server as-of). PURE. */
export function cacheKey(s: Scope, model: string): string {
  return createHash('sha256')
    .update(JSON.stringify({ v: ANALYST_PROMPT_VERSION, route: s.route, asset: s.asset, model, digest: s.digest, serverAsOf: s.serverAsOf }))
    .digest('hex')
    .slice(0, 16)
}

/** True when no block is present and the summary carries no figure at all (the route-only fallback shape). PURE. */
export function nothingToRead(s: Scope, summary: string): boolean {
  return !s.blocks.some((b) => b.present) && !/\d/.test(summary)
}

export interface GenerateDeps {
  fetchImpl?: typeof fetch
  now?: () => Date
}

const inflight = new Map<string, Promise<AiAnalysis>>()

/** Generate a reading, or join the generation already running for the same key. Never throws after validation. */
export function generate(req: AnalystReadRequest, s: Scope, model: string, fallback: boolean, deps: GenerateDeps = {}): Promise<AiAnalysis> {
  const key = cacheKey(s, model)
  const running = inflight.get(key)
  if (running) return running
  const p = (async (): Promise<AiAnalysis> => {
    const glossary = retrieve(`${req.page.summary} ${req.page.label}`, s.route, { budgetTokens: ANALYST_LIMITS.glossaryTokens, maxQuestionMatches: 3 })
    const page = pageBlock({ route: s.route, title: req.page.label, asset: s.asset ?? undefined, summary: req.page.summary })
    // The request's instant reaches the prompt only (the Manila date, the pages' UTC as-of; Stage 12, G4): the cache key
    // (cacheKey) and the summary digest never read the clock, so a reading stays fresh across the date line.
    const now = deps.now?.() ?? new Date()
    const messages = buildAnalystMessages({ blocks: s.blocks, page, glossary: glossary.text, today: now.toISOString().slice(0, 10), now })
    let error = 'OpenRouter request failed'
    const r = await chat(messages, {
      apiKey: env.openrouterKey,
      model,
      maxTokens: ANALYST_LIMITS.maxTokens,
      temperature: 0.1,
      timeoutMs: 90_000,
      retries: 1,
      fetchImpl: deps.fetchImpl,
      onError: (m) => (error = m),
    })
    const context = s.blocks.map((b) => ({ name: b.name, present: b.present, asOf: b.asOf }))
    const base = { cacheKey: key, route: s.route, asset: s.asset, model, fallback, summaryDigest: s.digest, serverAsOf: s.serverAsOf, context }
    if (!r) return getAnalysis(insertAnalysis({ ...base, status: 'failed', body: null, rawText: null, error, tokens: null, costUsd: null, unsupportedCount: 0 }))!
    const corpus = corpusKeys(
      s.blocks.map((b) => b.text),
      sanitize(req.page.summary, ANALYST_LIMITS.maxSummaryBytes),
    )
    const norm = normalizeAnalysis(extractJson<Record<string, unknown>>(r.text), corpus)
    if (!norm) {
      const why =
        r.finishReason === 'length'
          ? 'The reply was cut off at the token limit before the JSON was complete. Regenerate, or pick a non-reasoning model in Settings → Assistant.'
          : 'The model did not return a valid JSON reading.'
      return getAnalysis(insertAnalysis({ ...base, status: 'failed', body: null, rawText: r.text, error: why, tokens: r.tokens, costUsd: r.costUsd, unsupportedCount: 0 }))!
    }
    return getAnalysis(insertAnalysis({ ...base, status: 'succeeded', body: norm.body, rawText: r.text, error: null, tokens: r.tokens, costUsd: r.costUsd, unsupportedCount: norm.unsupportedCount }))!
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

export { findFresh, findLatest }
