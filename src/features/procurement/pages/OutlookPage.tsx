import { EmptyState } from '../../../ui'
import type { OutlookTab } from '../tabs'

// Stage 8 page. Until then an honest empty state: no fan, no leaderboard, no fake skill grid.

const TAB_TEXT: Record<OutlookTab, string> = {
  outlook: 'price fans in USD/t and landed PHP/t against the futures strip and the budget',
  scorecard: 'forecast skill against the futures strip per horizon, the method leaderboard and the forecast value added',
}

export default function OutlookPage({ tab }: { tab: OutlookTab }) {
  return (
    <EmptyState title="Price outlook arrives with Stage 8">
      This tab will show {TAB_TEXT[tab]}. Barley malt gets a contract cost build-up instead of a fan, and a line scores no skill until it has 24 forecast origins.
    </EmptyState>
  )
}
