import type { ReactNode } from 'react'
import { isModuleDisabled } from '@shared/api'
import type { BookView } from '@shared/procurement-views'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { fmtDate } from '../../../design/format'
import { Chip, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, isNotConfigured } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { bookSummary } from '../../assistant/summaries-procurement'
import { ScrollTabs } from '../ProcurementLayout'
import { procErrorMessage, useBook } from '../api'
import { usePersona, useProcurementAsset } from '../hooks'
import { BOOK_TABS, tabItems, type BookTab } from '../tabs'
import { SEED_COMMAND, hasDemoRows, provenanceNotes, showsSeedState } from './book-helpers'
import { ApprovalsTab, CoverageTab, GovernanceTab, PositionsTab } from './book-tabs'

// The Book page: one query (GET /views/book), four tabs from the route, and the states around
// them. The layout above renders the section header, the commodity switch, the derivation drawer
// and the AI analyst, so this page adds only its own sub-tabs, a strip (as-of date, the Demo-book
// chip on every tab, the Modeled chip with the server's notes that explain it — why a mark was
// withheld, which basis series is missing and the job that fills it — and the database name) and
// the tab body. Two decisions: the seed-command state is scoped per tab (showsSeedState), so a
// book with plan volumes and stock counts but no contract yet still shows its ladders on
// Coverage & MTM and its policy on Audit & policy; and the assistant context is rebuilt only when
// the view or the tab changes, never from the asset in focus, so the book's shared AI reading is
// not marked stale by a commodity switch.

/** The server's provenance notes: one reads inline, several fold into a disclosure so the strip stays short. */
function ServerNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  if (notes.length === 1) return <span className="basis-full text-2xs sm:basis-auto">{notes[0]}</span>
  return (
    <details className="basis-full text-2xs">
      <summary className="cursor-pointer hover:text-foreground">Server notes ({notes.length})</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  )
}

function BookStrip({ view }: { view: BookView }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span className="label">Book as of {fmtDate(view.asOf)}</span>
      {hasDemoRows(view) && (
        <Chip tone="watch" title="A fictional book seeded for the demo, never a statement about the client's positions">
          Demo book
        </Chip>
      )}
      {view.provenance.modeled && <Chip tone="modeled">Modeled</Chip>}
      <span className="num">{view.demo.db}</span>
      <ServerNotes notes={provenanceNotes(view.provenance.note)} />
    </div>
  )
}

export default function BookPage({ tab }: { tab: BookTab }) {
  const q = useBook()
  const persona = usePersona()
  const asset = useProcurementAsset()
  const view = q.data && !isNotConfigured(q.data) ? q.data : null
  useAssistantContext(() => (view ? bookSummary(view, tab) : null), [view, tab])

  let body: ReactNode
  if (q.isPending) {
    body = (
      <Panel>
        <PanelSkeleton rows={8} />
      </Panel>
    )
  } else if (q.isError) {
    const data = (q.error as { response?: { data?: unknown } } | null)?.response?.data
    body = isModuleDisabled(data) ? <ModuleDisabledState module="procurement" /> : <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
  } else if (isNotConfigured(q.data)) {
    body = <NotConfiguredState info={q.data} />
  } else if (showsSeedState(q.data, tab)) {
    body = (
      <EmptyState title="No book yet">
        <p>No contracts, hedges or approvals are recorded in {q.data.demo.db}.</p>
        <p className="mt-2">
          Seed the demo book with <code className="num rounded bg-surface-2 px-1 py-px text-foreground">{SEED_COMMAND}</code>, or enter contracts and hedges through the API.
        </p>
      </EmptyState>
    )
  } else if (tab === 'positions') body = <PositionsTab view={q.data} />
  else if (tab === 'coverage') body = <CoverageTab view={q.data} asset={asset} />
  else if (tab === 'approvals') body = <ApprovalsTab view={q.data} persona={persona} />
  else body = <GovernanceTab view={q.data} asset={asset} />

  return (
    <>
      {/* Four tabs overflow a 320 px phone: the bar fades and shows a chevron where a tab is hidden, and keeps the active one in view. */}
      <ScrollTabs items={tabItems('/procurement/book', BOOK_TABS)} tight />
      {view && <BookStrip view={view} />}
      {body}
    </>
  )
}
