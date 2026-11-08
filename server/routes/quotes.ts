import { Router } from 'express'
import { getQuote } from '../services/yahoo-finance.service.js'
import { cashQuote, isCashSeries } from '../services/cash-series.js'
import { cacheMiddleware } from '../middleware/cache.js'

export const quotesRouter = Router()

quotesRouter.get('/:symbol', cacheMiddleware('quote'), async (req, res) => {
  try {
    const symbol = req.params.symbol as string
    // A monthly cash series (barley) has no live market: serve the latest stored point.
    if (isCashSeries(symbol)) {
      const q = cashQuote(symbol)
      if (!q) return void res.status(404).json({ error: 'No stored points yet for this cash series (run the macro refresh)' })
      return void res.json(q)
    }
    const data = await getQuote(symbol)
    res.json(data)
  } catch (err) {
    console.error('Quote error:', err)
    res.status(500).json({ error: 'Failed to fetch quote' })
  }
})
