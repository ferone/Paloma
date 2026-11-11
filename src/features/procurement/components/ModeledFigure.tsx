import clsx from 'clsx'
import type { ReactNode } from 'react'
import { FIGURE_STATE_LABEL, type FigureState } from '@shared/procurement'
import { Chip, type ChipTone } from '../../../ui'
import { useDerivation } from './derivation-context'

// A figure with its provenance chip (Modeled · Client figure · Actual). When the figure owns a
// derivation the value is a real <button> (keyboard-reachable, aria-haspopup) that opens the
// one DerivationDrawer; a figure without one (an aggregate, an actual) renders as plain text.

const TONE: Record<FigureState, ChipTone> = { modeled: 'modeled', client: 'brand', actual: 'neutral' }

export function FigureChip({ state, className }: { state: FigureState; className?: string }) {
  return (
    <Chip tone={TONE[state]} className={className}>
      {FIGURE_STATE_LABEL[state]}
    </Chip>
  )
}

export function ModeledFigure({ value, state, derivationId, className }: { value: ReactNode; state: FigureState; derivationId: string | null; className?: string }) {
  const { open } = useDerivation()
  return (
    <span className={clsx('inline-flex flex-wrap items-baseline gap-1.5', className)}>
      {derivationId ? (
        <button
          type="button"
          aria-haspopup="dialog"
          title="Show derivation"
          onClick={() => open(derivationId)}
          className="num rounded-sm underline decoration-faint decoration-dotted underline-offset-2 hover:decoration-brand focus-visible:decoration-brand"
        >
          {value}
        </button>
      ) : (
        <span className="num">{value}</span>
      )}
      <FigureChip state={state} />
    </span>
  )
}
