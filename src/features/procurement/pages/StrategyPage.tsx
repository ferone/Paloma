import { EmptyState } from '../../../ui'
import type { StrategyTab } from '../tabs'

// Stage 9 page. Until then an honest empty state: no recommendation card is rendered from nothing.

const TAB_TEXT: Record<StrategyTab, string> = {
  windows: 'the buy-window calendar, the recommendations with their evidence and counter-argument, and the coverage gap per month',
  'landed-cost': 'the landed-cost waterfall per origin at the chosen FX rate, with the modeled legs hatched',
  evidence: 'the strategy backtest, cost-at-risk before and after the recommendations and the substitution read',
}

export default function StrategyPage({ tab }: { tab: StrategyTab }) {
  return <EmptyState title="Strategy arrives with Stage 9">This tab will show {TAB_TEXT[tab]}. Every recommendation is sized by the policy engine and routed to the persona whose authority covers it.</EmptyState>
}
