import type { ReactNode } from 'react'
import type { FigureState } from '@shared/procurement'
import { ModeledFigure } from '../components/ModeledFigure'

// A sum of months (a row total, the footer, a line's central): the state chip through
// ModeledFigure and NO derivation of its own — a stored anchor is one business unit and one
// month, so a sum opening it would tie the drawer to a number that is not the one clicked — with
// the way in named in its title (hover) and in sr text (read in place).

export function SumFigure({ value, state, note }: { value: ReactNode; state: FigureState; note: string }) {
  return (
    <span title={note}>
      <ModeledFigure value={value} state={state} derivationId={null} />
      <span className="sr-only">{`, ${note}`}</span>
    </span>
  )
}
