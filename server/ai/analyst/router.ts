import { Router } from 'express'
import { estimateReadUsd, normalizeRoute, type AnalystReadResponse } from '../../../shared/analyst.js'
import type { AiModelsResponse } from '../../../shared/ai.js'
import { readArtifact } from '../../db/repo.js'
import { env } from '../../lib/env.js'
import { decideBudget, getAssistantSettings, monthSpendUsd } from '../assistant/budget.js'
import { NOT_CONFIGURED } from '../service.js'
import { BadRead, findFresh, findLatest, generate, nothingToRead, parseRead, scopeFor, type GenerateDeps } from './service.js'

// /api/ai/analyst — page readings.
//   GET  /read?route=&asset=&digest=   → the fresh cached reading, or {status:'stale', analysis: latest|null, estimateUsd, model}
//                                        (never bills; keeps working when the cap is hit)
//   POST /read {route, asset?, page:{label, summary}, force?}
//                                      → the cached fresh reading unless `force`, else a new generation (402 when capped)
export const analystRouter = Router()

let deps: GenerateDeps = {}
/** Test hook: inject the OpenRouter fetch and the clock. */
export function __setAnalystDeps(d: GenerateDeps): void {
  deps = d
}

function estimate(model: string): number | null {
  const m = readArtifact<AiModelsResponse>('ai:models')?.data.models.find((x) => x.id === model)
  return m ? estimateReadUsd(m.promptPrice, m.completionPrice) : null
}

analystRouter.get('/read', (req, res) => {
  if (!env.openrouterKey) {
    res.json(NOT_CONFIGURED)
    return
  }
  const digest = String(req.query.digest ?? '')
  if (!/^[0-9a-f]{16}$/.test(digest)) {
    res.status(400).json({ error: 'digest must be the 16-hex summary digest' })
    return
  }
  const now = deps.now?.() ?? new Date()
  const s = scopeFor(normalizeRoute(String(req.query.route ?? '/')), req.query.asset, '')
  s.digest = digest // the client's digest is only a lookup key; blocks and as-of come from the server
  const fresh = findFresh({ route: s.route, asset: s.asset, summaryDigest: digest, serverAsOf: s.serverAsOf })
  const settings = getAssistantSettings()
  const spend = monthSpendUsd(now)
  const out: AnalystReadResponse = fresh
    ? { status: 'fresh', analysis: fresh, cached: true, monthSpendUsd: spend, capUsd: settings.monthlyCapUsd }
    : { status: 'stale', analysis: findLatest(s.route, s.asset), estimateUsd: estimate(decideBudget(spend, settings).model), model: decideBudget(spend, settings).model }
  res.json(out)
})

analystRouter.post('/read', async (req, res) => {
  if (!env.openrouterKey) {
    res.json(NOT_CONFIGURED)
    return
  }
  let r
  try {
    r = parseRead(req.body)
  } catch (err) {
    if (err instanceof BadRead) {
      res.status(400).json({ error: err.message })
      return
    }
    throw err
  }
  const s = scopeFor(r.route, r.asset, r.page.summary)
  const settings = getAssistantSettings()
  const now = deps.now?.() ?? new Date()
  const spend = monthSpendUsd(now)
  if (!r.force) {
    const fresh = findFresh({ route: s.route, asset: s.asset, summaryDigest: s.digest, serverAsOf: s.serverAsOf })
    if (fresh) {
      res.json({ status: 'fresh', analysis: fresh, cached: true, monthSpendUsd: spend, capUsd: settings.monthlyCapUsd } satisfies AnalystReadResponse)
      return
    }
  }
  if (nothingToRead(s, r.page.summary)) {
    res.json({ status: 'nothing', message: 'Nothing to read yet: the page shows no figures and the server holds no data for this view.' } satisfies AnalystReadResponse)
    return
  }
  const budget = decideBudget(spend, settings)
  if (budget.state === 'capped') {
    res.status(402).json({
      status: 'capped',
      error: 'budget_exhausted',
      message: `The AI budget is used up ($${spend.toFixed(2)} of $${settings.monthlyCapUsd.toFixed(2)}). It resets on the 1st (UTC), or raise the cap in Settings → Assistant.`,
      monthSpendUsd: spend,
      capUsd: settings.monthlyCapUsd,
    })
    return
  }
  const a = await generate(r, s, budget.model, budget.fallback, deps)
  const out: AnalystReadResponse =
    a.status === 'succeeded' ? { status: 'fresh', analysis: a, cached: false, monthSpendUsd: monthSpendUsd(now), capUsd: settings.monthlyCapUsd } : { status: 'failed', analysis: a }
  res.json(out)
})
