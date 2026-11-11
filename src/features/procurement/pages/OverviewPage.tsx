import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isModuleDisabled } from '@shared/api'
import { PRICE_BASIS_LABEL } from '@shared/procurement'
import type { ProcOverview, ProcOverviewLine, ProcOverviewRow } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { fmtDate, fmtKt, fmtPctSigned, fmtPerTonne, fmtPhpCompact, fmtPhpCompactSigned } from '../../../design/format'
import { signColor } from '../../../design/tokens'
import { useSettings } from '../../../store/settings-context'
import { Chip, DataTable, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, isNotConfigured, type Column } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { procurementOverviewSummary } from '../../assistant/summaries-procurement'
import { procErrorMessage, useProcOverview } from '../api'
import { ModeledFigure } from '../components/ModeledFigure'
import * as h from './overview-helpers'
import { AlertsPanel, FxPanel, RegimePanel } from './overview-panels'

// The CFO cockpit: one table row per commodity asset (its requirement lines as sub-rows when it
// has several), then the FX tile, the regime strip and the open alerts (overview-panels.tsx). A
// pure function of the overview view: every figure is served, every modeled one opens its
// derivation, and every caveat (why a line has no figure, a binding cap, what its price basis and
// proxy allow) is visible text under the line, not only a tooltip. Two decisions: the page renders
// no PageHeader of its own (the layout owns the header, the commodity switch and the section
// tabs), and every link into an asset-scoped page (next action, alert) first puts that commodity
// in focus, because those pages read the global asset setting.

export default function OverviewPage() {
  const q = useProcOverview()
  const view = q.data && !isNotConfigured(q.data) ? q.data : null
  useAssistantContext(() => (view ? procurementOverviewSummary(view) : null), [view])

  // isPending, not isLoading: a request paused offline is pending without fetching and must show the skeleton, never a blank page.
  if (q.isPending) return <PanelSkeleton rows={8} />
  if (q.isError) {
    const data = (q.error as { response?: { data?: unknown } } | null)?.response?.data
    if (isModuleDisabled(data)) return <ModuleDisabledState module="procurement" />
    return <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
  }
  if (isNotConfigured(q.data)) return <NotConfiguredState info={q.data} />
  if (!view) return <ErrorNote error={new Error('The server answered without an overview view')} onRetry={() => q.refetch()} />

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
        <span>
          Data through <span className="num text-foreground">{fmtDate(view.asOf)}</span>
        </span>
        {h.volumesModeled(view) && <Chip tone="modeled" title="Client volumes are modeled from public sources; open any figure for its derivation">Volumes modeled</Chip>}
        {view.demo.seeded && (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Chip tone="watch">Demo book</Chip>
            <span>{h.DEMO_CAVEAT}</span>
          </span>
        )}
        <Link to="/procurement/report" className="ml-auto text-foreground hover:text-brand">Committee report →</Link>
      </div>
      {view.rows.length === 0 ? (
        <Panel provenance={view.provenance}>
          <EmptyState title="No procurement requirements are loaded">
            Run <code className="num rounded bg-surface-2 px-1 py-px text-foreground">{h.SEED_COMMAND}</code> and start the server with the same DB_PATH, or enter the client’s actual
            tonnage in Requirements.
          </EmptyState>
        </Panel>
      ) : (
        <Cockpit view={view} />
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <FxPanel fx={view.fx} />
        <RegimePanel regime={view.regime} />
        <AlertsPanel view={view} />
      </div>
    </div>
  )
}

/** The asset (or line) label, its price-source chip and, beneath, the line's caveats as visible text. */
function CommodityCell({ r }: { r: h.CockpitRow }) {
  const asset = UNIVERSE[r.asset].label
  const head = r.kind === 'asset'
  const notes = r.line ? h.lineNotes(r.line).join(' · ') : ''
  return (
    <div className={head ? undefined : 'pl-4'}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {head && <span className="font-medium text-foreground">{asset}</span>}
        {r.line && (!head || r.line.label !== asset) && <span className={head ? 'text-muted' : 'text-foreground'}>{r.line.label}</span>}
        {r.line && <Chip tone="neutral" title={h.priceSourceTitle(r.line.line)}>{PRICE_BASIS_LABEL[r.line.priceBasis]}</Chip>}
        {r.kind === 'asset' && !r.line && <span className="text-2xs text-muted">{r.row.lines.length} requirement lines</span>}
      </div>
      {notes && <div className="mt-0.5 max-w-[22rem] whitespace-normal text-2xs text-muted">{notes}</div>}
    </div>
  )
}

/** The 12-month P50 with its chip; an asset whose lines carry no figure is an em dash, never the BFF's zero sum. */
function RequirementCell({ r }: { r: h.CockpitRow }) {
  if (r.kind === 'line') return r.line.p50T == null ? '—' : <ModeledFigure value={fmtKt(r.line.p50T)} state={r.line.state} derivationId={r.line.derivationId} />
  if (!h.hasFigure(r.row.lines)) return '—'
  const q = r.row.requirement12m
  return <Stacked main={<ModeledFigure value={fmtKt(q.p50)} state={q.state} derivationId={q.derivationId} />} hint={`P10–P90 ${fmtKt(q.p10)} – ${fmtKt(q.p90)}`} />
}

/** A right-aligned figure with a small caption under it (a range, days of stock, the modeled legs). */
function Stacked({ main, hint }: { main: ReactNode; hint: ReactNode }) {
  return (
    <div className="flex flex-col items-end">
      <span>{main}</span>
      {hint && <span className="text-2xs text-muted">{hint}</span>}
    </div>
  )
}

function LandedCell({ line }: { line: ProcOverviewLine }) {
  if (line.budgetPhpT == null && !line.landed) return '—'
  const text = <span className="whitespace-nowrap">{`${fmtPerTonne(line.budgetPhpT, 'PHP')} → ${fmtPerTonne(line.landed?.value, 'PHP')}`}</span>
  const legs = line.landed?.modeledLegs ?? []
  const legsText = h.modeledLegsText(legs)
  const variance = h.landedVariance(line)
  return (
    <Stacked
      main={
        <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5">
          {legs.length ? <ModeledFigure value={text} state="modeled" derivationId={null} /> : <span className="num">{text}</span>}
          {variance != null && <span className={signColor(-variance)}>{fmtPctSigned(variance, 1)}</span>}
        </span>
      }
      hint={legsText && <span title={h.modeledLegsTitle(legs)}>{legsText}</span>}
    />
  )
}

function NextActionCell({ row, onOpen }: { row: ProcOverviewRow; onOpen: () => void }) {
  if (!row.nextAction) return <span className="text-muted">{h.NEXT_ACTION_PENDING}</span>
  const { text, recommendationId } = row.nextAction
  return (
    <span className="text-foreground">
      {text}
      {recommendationId != null && (
        <Link to={`/procurement/strategy#rec-${recommendationId}`} onClick={onOpen} aria-label={`Open ${text}`} className="ml-1 whitespace-nowrap text-brand underline underline-offset-2">
          Open
        </Link>
      )}
    </span>
  )
}

const PAD = 'px-2 py-1.5'
const NUM = `num ${PAD} text-right`

function Cockpit({ view }: { view: ProcOverview }) {
  const { setAsset } = useSettings()
  const t = view.totals
  const policy = (r: h.CockpitRow) => h.policyChip(r.kind === 'line' ? r.line.policyStatus : r.row.policyStatus)
  const columns: Column<h.CockpitRow>[] = [
    { key: 'commodity', header: 'Commodity', cell: (r) => <CommodityCell r={r} /> },
    { key: 'req', header: 'Requirement 12 m', numeric: true, cell: (r) => <RequirementCell r={r} /> },
    {
      key: 'cover',
      header: 'Price-protected 3 m · 12 m',
      numeric: true,
      cell: (r) => r.line && <Stacked main={h.coverageText(r.line.coverage)} hint={h.stockText(r.line.coverage)} />,
    },
    { key: 'policy', header: 'Policy', cell: (r) => <Chip tone={policy(r).tone} title={r.line ? h.policyTitle(r.line) : undefined}>{policy(r).label}</Chip> },
    { key: 'landed', header: 'Budget → landed ₱/t', numeric: true, cell: (r) => r.line && <LandedCell line={r.line} /> },
    { key: 'ppv', header: 'PPV YTD', numeric: true, cell: (r) => r.kind === 'asset' && <span className={signColor(h.ppvSign(r.row.ppvYtdPhp))}>{fmtPhpCompactSigned(r.row.ppvYtdPhp)}</span> },
    { key: 'cfar', header: 'CFaR 95', numeric: true, cell: (r) => r.kind === 'asset' && fmtPhpCompact(r.row.cfar95Php) },
    { key: 'next', header: 'Next action', className: 'min-w-[16rem] max-w-[26rem] text-xs', cell: (r) => r.kind === 'asset' && <NextActionCell row={r.row} onOpen={() => setAsset(r.asset)} /> },
  ]
  return (
    <Panel density="dense" eyebrow="CFO cockpit · one row per strategic input · next 12 months" title="Procurement overview" provenance={view.provenance}>
      <DataTable
        dense
        columns={columns}
        rows={h.cockpitRows(view)}
        rowKey={(r) => r.key}
        caption="Procurement cockpit: twelve-month requirement, price-protected cover, policy status, budget against landed cost, purchase-price variance, cost at risk and next action per commodity"
        footer={
          <tr className="text-xs">
            <th scope="row" className={`${PAD} text-left font-medium text-foreground`}>Group</th>
            <td className={NUM}>{h.anyFigure(view) ? fmtKt(t.requirementT) : '—'}</td>
            <td colSpan={3} />
            <td className={`${NUM} ${signColor(h.ppvSign(t.ppvYtdPhp))}`}>{fmtPhpCompactSigned(t.ppvYtdPhp)}</td>
            <td className={NUM}>{fmtPhpCompact(t.cfar95Php)}</td>
            <td className={`${PAD} text-muted`}>{h.groupNote(t)}</td>
          </tr>
        }
      />
    </Panel>
  )
}
