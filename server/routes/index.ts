import type { Express } from 'express'
import { quotesRouter } from './quotes.js'
import { batchRouter } from './batch.js'
import { historicalRouter } from './historical.js'
import { goldPriceRouter } from './gold-price.js'
import { router as portfolioRouter } from '../portfolio/router.js'
import { router as quantRouter } from '../quant/router.js'
import { router as marketdataRouter } from '../marketdata/router.js'
import { router as macroRouter } from '../macro/router.js'
import { router as aiRouter } from '../ai/router.js'
import { router as mlRouter } from '../ml/router.js'
import { router as jobsRouter } from '../jobs/router.js'
import { router as overviewRouter } from '../overview/router.js'
import { router as marketsRouter } from '../markets/router.js'
import { router as settingsRouter, adminRouter } from '../settings/router.js'
import { router as procurementRouter } from '../procurement/router.js'
import { integrationStatus } from '../lib/env.js'
import { requireAdmin } from '../lib/admin.js'
import { requireModule } from '../lib/modules.js'

// Single place where every API surface is mounted. Each domain owns its router
// file; adding a domain = one import + one line here.
export function mountRoutes(app: Express): void {
  // Live market proxies (Yahoo Finance)
  app.use('/api/quotes', quotesRouter)
  app.use('/api/batch', batchRouter)
  app.use('/api/historical', historicalRouter)
  app.use('/api/gold-price', goldPriceRouter)

  // Configuration writes owned by other domains need the admin PIN. Registered
  // before the domain routers so those routers (and their tests) stay unaware.
  app.put('/api/ai/settings', requireAdmin)
  app.put('/api/marketdata/schedule', requireAdmin)
  app.put('/api/portfolio/settings', requireAdmin)

  // Procurement: module gate first (403 module_disabled beats 401), then the PIN-gated config
  // writes, then the domain router (mounted below with the other domains).
  app.use('/api/procurement', requireModule('procurement'))
  app.put('/api/procurement/policy', requireAdmin)
  app.put('/api/procurement/budgets', requireAdmin)
  app.post('/api/procurement/budgets/from-strip', requireAdmin)
  app.put('/api/procurement/coefficients/:id', requireAdmin)
  app.put('/api/procurement/landed-params', requireAdmin)
  app.put('/api/procurement/tariffs', requireAdmin)
  app.put('/api/procurement/freight-routes', requireAdmin)
  app.put('/api/procurement/requirements/plan', requireAdmin)
  // The data layer's release-calendar edits (data/router.ts): the verified schedule in, its placeholders out.
  app.put('/api/procurement/data/calendar', requireAdmin)
  app.delete('/api/procurement/data/calendar', requireAdmin)

  app.use('/api/settings', settingsRouter)
  app.use('/api/admin', adminRouter)

  // Domains. Module-owned domains sit behind their module gate (403 module_disabled
  // when switched off in Settings → Modules); Markets, Quant, Macro, ML, market data
  // and the overview are shared by every module.
  app.use('/api/portfolio', requireModule('fund'), portfolioRouter)
  app.use('/api/quant', quantRouter)
  app.use('/api/marketdata', marketdataRouter)
  app.use('/api/macro', macroRouter)
  app.use('/api/ai', aiRouter)
  app.use('/api/ml', mlRouter)
  app.use('/api/jobs', jobsRouter)
  app.use('/api/overview', overviewRouter)
  app.use('/api/markets', marketsRouter)
  app.use('/api/procurement', procurementRouter)

  app.get('/api/status', (_req, res) => {
    res.json(integrationStatus())
  })

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() })
  })
}
