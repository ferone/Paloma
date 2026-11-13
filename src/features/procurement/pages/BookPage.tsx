import { useMemo, useState, type ReactNode } from 'react'
import { isModuleDisabled } from '@shared/api'
import { commoditiesForAsset } from '@shared/procurement'
import type { AssetId, BookView } from '@shared/procurement-views'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { fmtDate } from '../../../design/format'
import { Chip, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, isNotConfigured } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { bookSummary, type BookScreen } from '../../assistant/summaries-procurement'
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
// Coverage & MTM and its policy on Audit & policy; and the assistant context is rebuilt when the
// view, the tab or what the tab shows changes (Coverage & MTM: the line of its switch and the month
// drilled into, which follow the commodity in focus — that tab's reading is keyed by the asset;
// Approvals: the filter and the rows kept in view), never from the asset in focus on the other
// tabs, so the book's shared AI reading is not marked stale by a commodity switch there. The tabs
// report what they show (onScreen); the page keeps one context entry.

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

/**
 * What a tab shows as it opens (N13): Coverage & MTM the asset's first line with no month drilled into, Approvals the Open
 * filter with no row kept in view — the state the tab reports once mounted, so the page's first context is already the
 * final one (one lookup, one digest). Positions and Audit & policy report nothing.
 */
function openingScreen(tab: BookTab, asset: AssetId): BookScreen | undefined {
  if (tab === 'coverage') return { tab: 'coverage', line: commoditiesForAsset(asset)[0], month: null }
  if (tab === 'approvals') return { tab: 'approvals', filter: 'open', kept: [] }
  return undefined
}

export default function BookPage({ tab }: { tab: BookTab }) {
  const q = useBook()
  const persona = usePersona()
  const asset = useProcurementAsset()
  const view = q.data && !isNotConfigured(q.data) ? q.data : null
  // What the tab on screen shows (reported by the tab); a report from another tab, or of a line the asset in focus does
  // not own (the commodity switched), is not read: the tab's opening state stands in until it reports.
  const [screen, setScreen] = useState<BookScreen | null>(null)
  const opening = useMemo(() => openingScreen(tab, asset), [tab, asset])
  const reported = screen?.tab === tab && (screen.tab !== 'coverage' || commoditiesForAsset(asset).includes(screen.line)) ? screen : undefined
  const shown = reported ?? opening
  useAssistantContext(() => (view ? bookSummary(view, tab, shown) : null), [view, tab, shown])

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
  else if (tab === 'coverage') body = <CoverageTab view={q.data} asset={asset} onScreen={setScreen} />
  else if (tab === 'approvals') body = <ApprovalsTab view={q.data} persona={persona} onScreen={setScreen} />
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
