import type { AiAnalysis } from '../../../shared/analyst.js'
import { isAssetId } from '../../../shared/universe.js'
import { getDb } from '../../db/client.js'
import type { AnalysisBody } from './normalize.js'

// Persistence of page readings (table ai_analyses, migration 044). Every
// generation is a new row — succeeded or failed, both billed — so the monthly
// spend never undercounts; the freshness lookup is model-agnostic.

export interface InsertAnalysis {
  cacheKey: string
  route: string
  asset: string | null
  model: string
  fallback: boolean
  summaryDigest: string
  serverAsOf: string | null
  status: 'succeeded' | 'failed'
  body: AnalysisBody | null
  context: AiAnalysis['context']
  rawText: string | null
  error: string | null
  tokens: number | null
  costUsd: number | null
  unsupportedCount: number
}

interface Row {
  id: number
  route: string
  asset: string | null
  model: string
  fallback: number
  summary_digest: string
  server_as_of: string | null
  status: 'succeeded' | 'failed'
  response: string | null
  context: string
  error: string | null
  tokens: number | null
  cost_usd: number | null
  unsupported_count: number
  created_at: string
}

const COLS = 'id, route, asset, model, fallback, summary_digest, server_as_of, status, response, context, error, tokens, cost_usd, unsupported_count, created_at'

function toAnalysis(r: Row): AiAnalysis {
  let body: AnalysisBody | null = null
  try {
    body = r.response ? (JSON.parse(r.response) as AnalysisBody) : null
  } catch {
    body = null
  }
  let context: AiAnalysis['context'] = []
  try {
    context = JSON.parse(r.context || '[]') as AiAnalysis['context']
  } catch {
    context = []
  }
  return {
    id: r.id,
    route: r.route,
    asset: isAssetId(r.asset) ? r.asset : null,
    model: r.model,
    fallback: r.fallback === 1,
    status: r.status,
    error: r.error,
    headline: body?.headline ?? '',
    reading: body?.reading ?? [],
    caveats: body?.caveats ?? [],
    watch: body?.watch ?? [],
    confidence: body?.confidence ?? 'low',
    unsupportedCount: r.unsupported_count,
    context,
    serverAsOf: r.server_as_of,
    summaryDigest: r.summary_digest,
    tokens: r.tokens,
    costUsd: r.cost_usd,
    createdAt: r.created_at,
  }
}

/** Always a new row (a regenerate never overwrites a billed one). */
export function insertAnalysis(p: InsertAnalysis): number {
  const r = getDb()
    .prepare(
      `INSERT INTO ai_analyses (cache_key, route, asset, model, fallback, summary_digest, server_as_of, status, response, context, raw_text, error, tokens, cost_usd, unsupported_count)
       VALUES (@cacheKey, @route, @asset, @model, @fallback, @summaryDigest, @serverAsOf, @status, @response, @context, @rawText, @error, @tokens, @costUsd, @unsupportedCount)`,
    )
    .run({
      cacheKey: p.cacheKey,
      route: p.route,
      asset: p.asset,
      model: p.model,
      fallback: p.fallback ? 1 : 0,
      summaryDigest: p.summaryDigest,
      serverAsOf: p.serverAsOf,
      status: p.status,
      response: p.body ? JSON.stringify(p.body) : null,
      context: JSON.stringify(p.context ?? []),
      rawText: p.rawText,
      error: p.error,
      tokens: p.tokens,
      costUsd: p.costUsd,
      unsupportedCount: p.unsupportedCount,
    })
  return Number(r.lastInsertRowid)
}

export function getAnalysis(id: number): AiAnalysis | null {
  const r = getDb().prepare(`SELECT ${COLS} FROM ai_analyses WHERE id = ?`).get(id) as Row | undefined
  return r ? toAnalysis(r) : null
}

/** Newest succeeded reading for exactly this page state — the freshness lookup (model-agnostic). */
export function findFresh(q: { route: string; asset: string | null; summaryDigest: string; serverAsOf: string | null }): AiAnalysis | null {
  const r = getDb()
    .prepare(
      `SELECT ${COLS} FROM ai_analyses
       WHERE route = ? AND asset IS ? AND summary_digest = ? AND server_as_of IS ? AND status = 'succeeded'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(q.route, q.asset, q.summaryDigest, q.serverAsOf) as Row | undefined
  return r ? toAnalysis(r) : null
}

/** Newest succeeded reading for the route and asset regardless of freshness (shown dimmed as stale). */
export function findLatest(route: string, asset: string | null): AiAnalysis | null {
  const r = getDb()
    .prepare(`SELECT ${COLS} FROM ai_analyses WHERE route = ? AND asset IS ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1`)
    .get(route, asset) as Row | undefined
  return r ? toAnalysis(r) : null
}

export function listAnalyses(f: { route?: string; asset?: string | null; limit?: number } = {}): AiAnalysis[] {
  const where: string[] = []
  const params: unknown[] = []
  if (f.route) {
    where.push('route = ?')
    params.push(f.route)
  }
  if (f.asset !== undefined) {
    where.push('asset IS ?')
    params.push(f.asset)
  }
  const rows = getDb()
    .prepare(`SELECT ${COLS} FROM ai_analyses ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`)
    .all(...params, Math.min(Math.max(f.limit ?? 50, 1), 500)) as Row[]
  return rows.map(toAnalysis)
}
