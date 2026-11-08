import { Router } from 'express'
import { getBatchQuotes } from '../services/yahoo-finance.service.js'
import { cashQuote, isCashSeries } from '../services/cash-series.js'
import { cacheMiddleware } from '../middleware/cache.js'

export const batchRouter = Router()

batchRouter.get('/', cacheMiddleware('quote'), async (req, res) => {
  try {
    const symbols = (req.query.symbols as string || '').split(',').filter(Boolean)
    if (symbols.length === 0) {
      res.status(400).json({ error: 'symbols query param required' })
      return
    }
    // Monthly cash series are answered from the database; everything else goes to Yahoo.
    const cash = symbols.filter(isCashSeries)
    const live = symbols.filter((s) => !isCashSeries(s))
    const data = live.length ? await getBatchQuotes(live) : []
    for (const s of cash) {
      const q = cashQuote(s)
      if (q) data.push(q)
    }
    res.json(data)
  } catch (err) {
    console.error('Batch error:', err)
    res.status(500).json({ error: 'Failed to fetch batch quotes' })
  }
})
