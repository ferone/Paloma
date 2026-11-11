import { createContext, createElement, useContext, useMemo, useState, type ReactNode } from 'react'

// Which derivation the drawer shows, for the whole procurement section: a ModeledFigure (or a
// waterfall leg) calls `open(id)`, the one DerivationDrawer mounted by the layout reads
// `current`. A .ts file on purpose: the provider renders through createElement so the
// react-refresh rule never sees a component and a hook exported from one .tsx module.

export interface DerivationContext {
  open(id: string): void
  close(): void
  current: string | null
}

const Ctx = createContext<DerivationContext | null>(null)

export function DerivationProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<string | null>(null)
  const value = useMemo<DerivationContext>(() => ({ current, open: (id) => setCurrent(id), close: () => setCurrent(null) }), [current])
  return createElement(Ctx.Provider, { value }, children)
}

/** The drawer controls; throws outside the provider so a page mounted without one fails loudly. */
export function useDerivation(): DerivationContext {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useDerivation must be used inside <DerivationProvider>')
  return ctx
}
