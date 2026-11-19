import clsx from 'clsx'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
import { DeskPanel } from '../components/DeskPanel'
import { AlertsPanel, FxPanel, RegimePanel } from './overview-panels'

// The CFO cockpit: one table row per commodity asset (its requirement lines as sub-rows when it
// has several), then the FX tile, the regime strip and the open alerts (overview-panels.tsx). A
// pure function of the overview view: every figure is served, every modeled one opens its
// derivation, and every caveat (why a line has no figure, a binding cap, what its price basis and
// proxy allow) is visible text under the line, not only a tooltip. Two decisions: the page renders
// no PageHeader of its own (the layout owns the header, the commodity switch and the section
// tabs), and every link into an asset-scoped page (next action, alert) first puts that commodity
// in focus, because those pages read the global asset setting. Layout: the table shows all eight
// columns on a 1366 px screen (long heads on two lines, a budget-to-landed pair breaking only after
// its arrow, the next-action sentence wrapping); in a panel too narrow for them each row reads as a
// card — the same cells as label–value pairs, inside the same captioned table — so a phone shows
// every figure without a sideways scroll. The panels under the cockpit each take their own height:
// FX over the regime strip in one column, the alerts beside them.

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
      <DeskPanel />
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
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="grid min-w-0 gap-6">
          <FxPanel fx={view.fx} />
          <RegimePanel regime={view.regime} />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <AlertsPanel view={view} />
        </div>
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

/** A figure and its chip in a number column: right-aligned when the chip wraps under the figure, the figure never broken. */
const FIGURE = 'justify-end whitespace-nowrap'

/** The 12-month P50 with its chip; an asset whose lines carry no figure is an em dash, never the BFF's zero sum. */
function RequirementCell({ r }: { r: h.CockpitRow }) {
  if (r.kind === 'line') return r.line.p50T == null ? '—' : <ModeledFigure value={fmtKt(r.line.p50T)} state={r.line.state} derivationId={r.line.derivationId} className={FIGURE} />
  if (!h.hasFigure(r.row.lines)) return '—'
  const q = r.row.requirement12m
  return <Stacked main={<ModeledFigure value={fmtKt(q.p50)} state={q.state} derivationId={q.derivationId} className={FIGURE} />} hint={`P10–P90 ${h.unbroken(fmtKt(q.p10))} – ${h.unbroken(fmtKt(q.p90))}`} />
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
  // The pair may break onto two lines after its arrow, never inside a figure.
  const text = <span>{`${h.unbroken(fmtPerTonne(line.budgetPhpT, 'PHP'))} → ${h.unbroken(fmtPerTonne(line.landed?.value, 'PHP'))}`}</span>
  const legs = line.landed?.modeledLegs ?? []
  const legsText = h.modeledLegsText(legs)
  const variance = h.landedVariance(line)
  return (
    <Stacked
      main={
        <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5">
          {legs.length ? <ModeledFigure value={text} state="modeled" derivationId={null} className="justify-end" /> : <span className="num">{text}</span>}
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
const NUM = `num ${PAD} whitespace-nowrap text-right`

/** A figure column of the cockpit: its head (one or two lines in the table), its cell and whether it is a number. */
interface Figure {
  key: string
  head: readonly string[]
  numeric: boolean
  cell: (r: h.CockpitRow) => ReactNode
}

/** The heads of the figure columns; the long ones break onto two lines in the table, and a card label breaks only there. */
const HEAD = {
  req: ['Requirement', '12 m'],
  cover: ['Price-protected', '3 m · 12 m'],
  policy: ['Policy'],
  landed: ['Budget → landed', '₱/t'],
  ppv: ['PPV YTD'],
  cfar: ['CFaR 95'],
} as const

/** A column head on its lines; the space before the break keeps the head's text whole ("Price-protected 3 m · 12 m"). */
function Head({ lines }: { lines: readonly string[] }) {
  return lines.map((l, i) => (
    <span key={l}>
      {i > 0 && (
        <>
          {' '}
          <br />
        </>
      )}
      {l}
    </span>
  ))
}

/**
 * A column head as a card label: it breaks only where the table's head does, between its lines, never inside one — so a
 * unit stays whole ('12 m', '3 m · 12 m', '₱/t') and 'Price-protected' never splits at its hyphen. The text reads as the head.
 */
function CardLabel({ lines }: { lines: readonly string[] }) {
  return lines.map((l, i) => (
    <span key={l}>
      {i > 0 && ' '}
      <span className="whitespace-nowrap">{l}</span>
    </span>
  ))
}

/** One label–value pair of a cockpit card: the column head beside the cell it heads. */
function Pair({ label: text, numeric, children }: { label: ReactNode; numeric: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <dt className="label">{text}</dt>
      <dd className={clsx('min-w-0 text-right', numeric && 'num')}>{children}</dd>
    </div>
  )
}

/** The pairs of a card: one column on a phone, two once the panel (the container) is 32rem wide; a third would wrap the heads. */
const PAIRS = 'grid gap-x-8 gap-y-1.5 @lg:grid-cols-2'

/**
 * A cockpit row as a card, for a panel too narrow for the eight columns: the commodity cell, the figures the row carries,
 * then its next action. The card wraps its text (index.css keeps phone table cells on one line); the figures never break inside.
 */
function CockpitCard({ r, figures, next }: { r: h.CockpitRow; figures: readonly Figure[]; next: ReactNode }) {
  const pairs = figures.map((f) => ({ f, node: f.cell(r) })).filter((p) => p.node != null && p.node !== false)
  return (
    <div className="space-y-2 whitespace-normal">
      <CommodityCell r={r} />
      <div className={clsx('space-y-2', r.kind === 'line' && 'pl-4')}>
        <dl className={PAIRS}>
          {pairs.map(({ f, node }) => (
            <Pair key={f.key} label={<CardLabel lines={f.head} />} numeric={f.numeric}>
              {node}
            </Pair>
          ))}
        </dl>
        {next && (
          <p className="text-xs">
            <span className="label mr-1.5">Next action</span>
            {next}
          </p>
        )}
      </div>
    </div>
  )
}

/** The group totals as a card (the footer of the narrow cockpit). */
function GroupCard({ view }: { view: ProcOverview }) {
  const t = view.totals
  return (
    <div className="space-y-2 whitespace-normal">
      <div className="font-medium text-foreground">Group</div>
      <dl className={PAIRS}>
        <Pair label={<CardLabel lines={HEAD.req} />} numeric>
          <span className="whitespace-nowrap">{h.anyFigure(view) ? fmtKt(t.requirementT) : '—'}</span>
        </Pair>
        <Pair label={<CardLabel lines={HEAD.ppv} />} numeric>
          <span className={clsx('whitespace-nowrap', signColor(h.ppvSign(t.ppvYtdPhp)))}>{fmtPhpCompactSigned(t.ppvYtdPhp)}</span>
        </Pair>
        <Pair label={<CardLabel lines={HEAD.cfar} />} numeric>
          <span className="whitespace-nowrap">{fmtPhpCompact(t.cfar95Php)}</span>
        </Pair>
      </dl>
      <p className="text-xs text-muted">{h.groupNote(t)}</p>
    </div>
  )
}

/**
 * The cockpit's layout for the width of its panel (h.cockpitLayout), measured before the first paint so a phone never
 * flashes the table, and again whenever the panel resizes. Without a layout (jsdom) the width reads 0 and the table stays.
 */
function useCockpitLayout() {
  const ref = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<'table' | 'cards'>('table')
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setLayout(h.cockpitLayout(el.clientWidth))
    if (typeof ResizeObserver === 'undefined') return
    let frame = 0
    // A frame later: the switch reflows the table, never the observed box, but deferring keeps the observer out of its own loop.
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setLayout(h.cockpitLayout(el.clientWidth)))
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [])
  return [ref, layout] as const
}

function Cockpit({ view }: { view: ProcOverview }) {
  const { setAsset } = useSettings()
  const [ref, layout] = useCockpitLayout()
  const t = view.totals
  const policy = (r: h.CockpitRow) => h.policyChip(r.kind === 'line' ? r.line.policyStatus : r.row.policyStatus)
  const figures: Figure[] = [
    { key: 'req', head: HEAD.req, numeric: true, cell: (r) => <RequirementCell r={r} /> },
    { key: 'cover', head: HEAD.cover, numeric: true, cell: (r) => r.line && <Stacked main={h.coverageText(r.line.coverage)} hint={h.stockText(r.line.coverage)} /> },
    { key: 'policy', head: HEAD.policy, numeric: false, cell: (r) => <Chip tone={policy(r).tone} title={r.line ? h.policyTitle(r.line) : undefined}>{policy(r).label}</Chip> },
    { key: 'landed', head: HEAD.landed, numeric: true, cell: (r) => r.line && <LandedCell line={r.line} /> },
    // A signed compact figure may break after its sign ('+' / '₱12.5M') once the table is tight: never inside a figure.
    { key: 'ppv', head: HEAD.ppv, numeric: true, cell: (r) => r.kind === 'asset' && <span className={clsx('whitespace-nowrap', signColor(h.ppvSign(r.row.ppvYtdPhp)))}>{fmtPhpCompactSigned(r.row.ppvYtdPhp)}</span> },
    { key: 'cfar', head: HEAD.cfar, numeric: true, cell: (r) => r.kind === 'asset' && <span className="whitespace-nowrap">{fmtPhpCompact(r.row.cfar95Php)}</span> },
  ]
  const next = (r: h.CockpitRow) => r.kind === 'asset' && <NextActionCell row={r.row} onOpen={() => setAsset(r.asset)} />
  const cards = layout === 'cards'
  const columns: Column<h.CockpitRow>[] = cards
    ? [{ key: 'commodity', header: 'Commodity', cell: (r) => <CockpitCard r={r} figures={figures} next={next(r)} /> }]
    : [
        { key: 'commodity', header: 'Commodity', cell: (r) => <CommodityCell r={r} /> },
        ...figures.map((f): Column<h.CockpitRow> => ({ key: f.key, header: <Head lines={f.head} />, numeric: f.numeric, cell: f.cell })),
        { key: 'next', header: 'Next action', className: 'min-w-[12rem] text-xs', cell: next },
      ]
  return (
    <Panel
      density="dense"
      eyebrow="CFO cockpit · one row per strategic input · next 12 months"
      title="Procurement overview"
      // The CFO's surface: an operator remedy in the notes is said as where the fix lives (the Data Center keeps the command),
      // and the alert-set sentence names its job in words, as the alerts panel does.
      provenance={view.provenance.note ? { ...view.provenance, note: h.cockpitNote(view.provenance.note) } : view.provenance}
    >
      <div ref={ref}>
        <DataTable
          dense
          columns={columns}
          rows={h.cockpitRows(view)}
          rowKey={(r) => r.key}
          caption="Procurement cockpit: twelve-month requirement, price-protected cover, policy status, budget against landed cost, purchase-price variance, cost at risk and next action per commodity"
          footer={
            cards ? (
              <tr>
                <td className={PAD}>
                  <GroupCard view={view} />
                </td>
              </tr>
            ) : (
              <tr className="text-xs">
                <th scope="row" className={`${PAD} text-left font-medium text-foreground`}>Group</th>
                <td className={NUM}>{h.anyFigure(view) ? fmtKt(t.requirementT) : '—'}</td>
                <td colSpan={3} />
                <td className={`${NUM} ${signColor(h.ppvSign(t.ppvYtdPhp))}`}>{fmtPhpCompactSigned(t.ppvYtdPhp)}</td>
                <td className={NUM}>{fmtPhpCompact(t.cfar95Php)}</td>
                <td className={`${PAD} text-muted`}>{h.groupNote(t)}</td>
              </tr>
            )
          }
        />
      </div>
    </Panel>
  )
}
