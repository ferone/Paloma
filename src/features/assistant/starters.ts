import { UNIVERSE, type AssetId } from '@shared/universe'
import { NAV } from '../../app/nav'
import type { PageContextValue } from './context'

// Route-derived defaults: the page name from the navigation, a generic
// context when a page registers none, and starter questions per page type.

/** Navigation label of the section a route belongs to ("Quant Lab"). PURE. */
export function sectionLabel(pathname: string): string {
  const items = NAV.flatMap((g) => g.items)
  const hit = items.filter((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`))).sort((a, b) => b.to.length - a.to.length)[0]
  return hit?.label ?? 'Real Assets Dashboard'
}

/** Context from the route alone: section, sub-page, asset in focus and URL parameters. PURE. */
export function fallbackContext(pathname: string, search: string, asset: AssetId): PageContextValue {
  const section = sectionLabel(pathname)
  const sub = pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent).join(' / ')
  const params = [...new URLSearchParams(search).entries()].map(([k, v]) => `${k}=${v}`).join(', ')
  return {
    label: sub ? `${section} · ${sub}` : section,
    summary: [`Section: ${section}${sub ? ` (${sub})` : ''}`, `Asset in focus: ${UNIVERSE[asset].label}`, params ? `URL parameters: ${params}` : ''].filter(Boolean).join('\n'),
  }
}

/**
 * Starter questions about the procurement page on screen (A16), by route and tab: each asks about figures that page
 * shows; the commodity in focus comes with the page context, so no question names one. PURE.
 */
function procurementStarters(pathname: string): string[] {
  const p = pathname.replace(/\/+$/, '')
  if (p === '/procurement/report') return ['Which decisions does this report put to the committee, and why?', 'How sure are the six numbers, and which of them are modeled?', 'What drives the cost at risk and P(cost > budget)?']
  if (p.startsWith('/procurement/requirements/drivers')) return ['Which drivers move this demand right now?', 'Which coefficients are tier C, and which should the client confirm?', 'Why is the demand scorecard still building?']
  if (p.startsWith('/procurement/requirements')) return ['Why is the 12-month requirement what it is, and how sure are we?', 'Which months carry the most tonnage, and how wide is the P10–P90 band?', 'Is the national share plausible for a buyer of this size?']
  if (p.startsWith('/procurement/outlook/scorecard')) return ['Does any model beat the futures benchmark?', 'How do I read the rRMSE, the DM p-value and the cover rates?', 'What does the forecast value added say?']
  if (p.startsWith('/procurement/outlook')) return ['Where does the price fan go over the next 3 to 6 months?', 'How does the latest settle compare with the fan?', 'Why is the fan the futures benchmark rather than a model?']
  if (p.startsWith('/procurement/strategy/landed-cost')) return ['Why is the landed cost where it is against the budget?', 'Which origin is cheapest landed, and by how much?', 'Which legs are modeled, and how much does the FX rate move the total?']
  if (p.startsWith('/procurement/strategy/plan')) return ['What do I have to do this month, and who acts on each item?', 'How is each month covered between physical, futures and options?', 'Why a lock rather than a call or a collar, and what would each cost?']
  if (p.startsWith('/procurement/strategy/evidence')) return ['Is the strategy backtest statistically significant?', 'How does the signal tilt compare with the plain ladder on saving and risk?', 'What does the cost at risk look like before and after the proposed actions?']
  if (p.startsWith('/procurement/strategy')) return ['Which month needs a purchase first, and why?', 'What argues against the nearest recommendation?', 'Which signals are gated, and why?']
  if (p.startsWith('/procurement/book/coverage')) return ['Why is this line below its minimum in these months?', 'What do the MTM and the variance split say about cost against budget?', 'What does the P10 cap do to the corridor?']
  if (p.startsWith('/procurement/book/approvals')) return ['What can this persona do with the items on screen?', 'Why does this item need that approver?', 'Which items are closed, and how did they end?']
  if (p.startsWith('/procurement/book/governance')) return ['What does the policy say about hedging limits?', 'What happened most recently on the audit trail?', 'Which hard rules can never be overridden?']
  if (p.startsWith('/procurement/book')) return ['What do we hold, and what is it worth?', 'Which hedges are open, and how are they marked?', 'Which origin or supplier is too concentrated?']
  return ['Which commodity needs a decision first, and why?', 'What do the open alerts say?', 'How do cover, landed cost and cost at risk compare across the commodities?']
}

/** 3–4 starter questions for the page type. PURE. */
export function startersFor(pathname: string): string[] {
  if (pathname === '/procurement' || pathname.startsWith('/procurement/')) return procurementStarters(pathname)
  const inst = pathname.match(/^\/quant\/i\/([^/]+)/)
  if (inst) {
    const id = decodeURIComponent(inst[1])
    if (id.includes('.fly.'))
      return ['What does OU fail mean here?', 'How would I trade this butterfly?', 'What do the letters and numbers in these contract names mean?', 'Why is the verdict what it is in this mode?']
    if (id.includes('.cal.')) return ['Is the carry gate blocking this calendar?', 'How would I trade this calendar spread?', 'What do the contract codes in the legs mean?', 'Why is the verdict what it is in this mode?']
    if (id.includes('.seas.')) return ['Is this seasonal window validated out-of-sample?', 'When would I enter and exit this trade?', 'What do the month letters in the name mean?']
    if (id.endsWith('.basis')) return ['How does this cash-and-carry trade make money?', 'Is the excess carry rich or cheap right now?', 'What are the risks of this basis trade?']
    if (id.includes('.ratio') || id.includes('.spread')) return ['How would I size this pair dollar-neutral?', 'Why is the half-life flagged?', 'What is the verdict and why?']
    return ['Explain the verdict on this instrument.', 'What does the OU half-life tell me here?', 'How is the QT rank built for this one?']
  }
  if (pathname === '/quant' || pathname === '/quant/') return ['Which of these is the most actionable, and why?', 'How is the QT rank calculated?', 'What is the difference between conservative and aggressive?', 'What does OU fail mean?']
  if (pathname.startsWith('/quant/relative-value')) return ['How would I size this ratio trade dollar-neutral?', 'Why is the ratio’s half-life flagged?', 'What drives this ratio?']
  if (pathname.startsWith('/quant/seasonality')) return ['What do the green bands on this chart mean?', 'Is the shaded window trustworthy (out-of-sample)?', 'How do I read this seasonal envelope?', 'What do the month letters mean?']
  if (pathname.startsWith('/quant')) return ['How does a butterfly differ from a calendar spread?', 'What is the structural-move gate?', 'How are spreads executed on CME?']
  if (pathname.startsWith('/markets/curve')) return ['Is the curve in contango or backwardation, and what does it imply?', 'What does Z26 mean in these contract names?', 'Why compare term carry with the T-bill?']
  if (pathname.startsWith('/markets/etfs')) return ['Which ETF trades at a premium or discount?', 'How is the premium calculated for closed-end trusts?', 'What does tracking difference include?']
  if (pathname.startsWith('/markets')) return ['What stands out on this page?', 'How do the futures month codes work?', 'How do ETF premiums work?']
  if (pathname.startsWith('/portfolio/performance')) return ['How has the fund performed vs the benchmark?', 'What is the difference between TWR and IRR?', 'How should I read VaR and CVaR here?']
  if (pathname.startsWith('/portfolio')) return ['Summarise my holdings and exposure.', 'How is NAV per unit computed?', 'What does the physical haircut do?']
  if (pathname.startsWith('/macro')) return ['Which drivers are tailwinds right now?', 'How should I read managed-money positioning?', 'What would change this regime?']
  if (pathname.startsWith('/intelligence')) return ['Is the ML signal validated, and what does that mean?', 'What do AUC and the permutation p-value mean?', 'Why is the probability shown muted?']
  if (pathname.startsWith('/settings')) return ['What does each API key enable?', 'How does the assistant budget work?', 'What is the admin PIN for?']
  return ['What can I do on this page?', 'How does the Quant Lab decide BUY or SELL?', 'What do futures month codes like Z26 mean?']
}
