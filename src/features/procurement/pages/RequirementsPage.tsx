import { useState } from 'react'
import { isModuleDisabled } from '@shared/api'
import { BUSINESS_UNIT_LABEL, FIGURE_STATE_LABEL, PERSONA_LABEL, PROC_COMMODITIES, type ProcCommodityId } from '@shared/procurement'
import type { OverrideLogRow, RequirementCell, RequirementsView } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { monthLabel } from '../../../charts'
import { fmtDateTime, fmtNum, fmtPctPoints } from '../../../design/format'
import { DataTable, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, Segmented, isNotConfigured, type Column } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { requirementsSummary } from '../../assistant/summaries-procurement'
import { procErrorMessage, useRequirementsView } from '../api'
import { useDerivation } from '../components/derivation-context'
import { FigureChip } from '../components/ModeledFigure'
import { fmtByUnit } from '../components/units'
import { useProcurementAsset } from '../hooks'
import { ScrollTabs } from '../ProcurementLayout'
import { REQUIREMENTS_TABS, tabItems, type RequirementsTab } from '../tabs'
import { NationalSharePanel } from './NationalSharePanel'
import { RequirementsDrivers } from './RequirementsDrivers'
import { SumFigure } from './SumFigure'
import {
  MATRIX_UNITS,
  PLAN_MONTHS,
  SEED_FIX,
  bandText,
  emptyLineReason,
  entryTarget,
  fmtUnit,
  footerNote,
  heatTint,
  isRequirementsView,
  linesWithoutRows,
  matrixRows,
  monthTotals,
  rowState,
  type MatrixRow,
  type MatrixUnit,
} from './requirements-helpers'

// The Requirements page: Plan (business unit × line heat matrix over the next twelve months, the
// national-share sanity check in NationalSharePanel.tsx, the override log) and Drivers
// (RequirementsDrivers.tsx). The layout owns the header, the commodity switch and the drawer; this
// page is a pure function of its hook data. Three decisions: a matrix cell's P50 is a derivation
// button like ModeledFigure's but carries the state chip only when it is a client figure or an
// actual (the panel's Modeled provenance and the legend cover the rest; ModeledFigure has no
// chip-less mode yet), while every sum — row totals, the footer, the central — is a SumFigure
// with no anchor; a client cell without a derivation is a focusable role="note", so its band is
// read out on focus like a modeled cell's without claiming to be a button; and the band read-out
// under the table is a role="status" region holding ONLY the active band (empty otherwise), the
// hint being static text beside it, so a screen reader never re-hears the instructions per cell.

type Active = { row: MatrixRow; cell: RequirementCell } | null

function HeatCell({ row, cell, unit, max, onOpen, onActive }: { row: MatrixRow; cell: RequirementCell | null; unit: MatrixUnit; max: number; onOpen: (id: string) => void; onActive: (a: Active) => void }) {
  if (!cell) return <td className="num px-1 py-0.5 text-right text-faint">—</td>
  const band = bandText(cell, unit)
  const figure = fmtUnit(cell.p50, unit)
  const id = cell.derivationId
  const hover = { onMouseEnter: () => onActive({ row, cell }), onFocus: () => onActive({ row, cell }), onMouseLeave: () => onActive(null), onBlur: () => onActive(null) }
  return (
    <td className="num whitespace-nowrap px-1 py-0.5 text-right text-foreground" style={{ background: heatTint(cell.p50, max) }}>
      {id ? (
        <button type="button" aria-haspopup="dialog" title={band} onClick={() => onOpen(id)} className="rounded-sm underline decoration-faint decoration-dotted underline-offset-2 hover:decoration-brand focus-visible:decoration-brand" {...hover}>
          {figure}
          <span className="sr-only">{`, ${band}`}</span>
        </button>
      ) : (
        <span role="note" tabIndex={0} title={band} aria-label={`${figure}, ${band}`} className="rounded-sm" {...hover}>
          {figure}
        </span>
      )}
      {cell.state !== 'modeled' && <FigureChip state={cell.state} className="ml-1" />}
    </td>
  )
}

function Matrix({ rows, months, unit, missing }: { rows: MatrixRow[]; months: string[]; unit: MatrixUnit; missing: ProcCommodityId[] }) {
  const { open } = useDerivation()
  const [active, setActive] = useState<Active>(null)
  const max = Math.max(0, ...rows.flatMap((r) => r.cells.map((c) => c?.p50 ?? 0)))
  const totals = monthTotals(rows, months)
  const grand = rows.reduce((s, r) => s + r.total.p50, 0)
  const grandState = rowState(rows.map((r) => r.state))
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-px text-2xs">
        <caption className="sr-only">Monthly P50 requirement per business unit and line; each modeled figure opens its derivation and every figure names its P10–P90 band</caption>
        <thead>
          <tr>
            <th scope="col" className="label px-1.5 py-1 text-left font-medium">
              Unit · line
            </th>
            {months.map((m) => (
              <th key={m} scope="col" className="label whitespace-nowrap px-1 py-1 text-right font-medium">
                {monthLabel(m)}
              </th>
            ))}
            <th scope="col" className="label whitespace-nowrap px-1.5 py-1 text-right font-medium">
              {`${months.length} months`}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="whitespace-nowrap px-1.5 py-0.5 text-left font-normal text-muted" title={`${BUSINESS_UNIT_LABEL[r.bu]} · ${PROC_COMMODITIES[r.line].label}`}>
                {r.label}
              </th>
              {r.cells.map((c, i) => (
                <HeatCell key={months[i]} row={r} cell={c} unit={unit} max={max} onOpen={open} onActive={setActive} />
              ))}
              <td className="num whitespace-nowrap px-1.5 py-0.5 text-right">
                <SumFigure value={fmtUnit(r.total.p50, unit)} state={r.state} note={r.note} />
              </td>
            </tr>
          ))}
          {missing.map((line) => (
            <tr key={line}>
              <th scope="row" className="whitespace-nowrap px-1.5 py-0.5 text-left font-normal text-muted">
                {PROC_COMMODITIES[line].short}
              </th>
              <td colSpan={months.length + 1} className="px-1.5 py-0.5 text-left text-faint">
                No rows: {emptyLineReason(line)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="label px-1.5 pt-2 text-left font-medium text-foreground">
              All units
            </th>
            {totals.map((t, i) => (
              <td key={months[i]} className="num whitespace-nowrap px-1 pt-2 text-right text-foreground" title={t ? `${FIGURE_STATE_LABEL[t.state]} sum of the rows above` : undefined}>
                {fmtUnit(t?.p50, unit)}
              </td>
            ))}
            <td className="num whitespace-nowrap px-1.5 pt-2 text-right font-medium text-foreground">
              <SumFigure value={fmtUnit(grand, unit)} state={grandState} note={footerNote(grandState)} />
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-1.5 text-2xs text-muted">Hover or focus a cell for its P10–P90 band. A darker cell is a larger tonnage and the figure is always printed; client figures and actuals carry their chip, the rest is modeled.</p>
      <p role="status" className="min-h-4 text-2xs text-foreground">
        {active ? `${monthLabel(active.cell.month)} · ${active.row.label}: ${bandText(active.cell, unit)}` : ''}
      </p>
    </div>
  )
}

const OVERRIDE_COLUMNS: Column<OverrideLogRow>[] = [
  { key: 'at', header: 'When', cell: (r) => <span className="num whitespace-nowrap">{fmtDateTime(r.at)}</span>, sortValue: (r) => r.at },
  { key: 'persona', header: 'Persona', cell: (r) => PERSONA_LABEL[r.persona] ?? r.persona, sortValue: (r) => r.persona },
  {
    key: 'anchor',
    header: 'Anchor',
    cell: (r) => (
      <div>
        <div className="text-foreground">{r.label}</div>
        <div className="num text-2xs text-faint">
          {r.kind} · {r.anchorId}
        </div>
      </div>
    ),
  },
  { key: 'change', header: 'Before → after', numeric: true, cell: (r) => <span className="whitespace-nowrap">{`${fmtByUnit(r.before, r.unit)} → ${fmtByUnit(r.after, r.unit)}`}</span>, sortValue: (r) => r.after - r.before },
  { key: 'note', header: 'Note', cell: (r) => <span className="text-xs text-muted">{r.note ?? ''}</span> },
  { key: 'fva', header: 'FVA', numeric: true, cell: (r) => (r.fvaPp == null ? <span className="text-faint">— pending actuals</span> : fmtPctPoints(r.fvaPp)), sortValue: (r) => r.fvaPp },
]

/**
 * The empty override log in a sentence the matrix above never contradicts: no override has been entered, and the cells
 * the matrix marks Client figure or Actual are named for what they are. With the log empty, a Client figure cell is a plan
 * row (an override writes a plan row too, and the log would list it); who supplied it is not said — on the demo database
 * the plan rows are the fictional Demo book's.
 */
function noOverrideText(rows: readonly MatrixRow[]): string {
  const cells = rows.flatMap((r) => r.cells).filter((c): c is RequirementCell => c != null)
  const client = cells.filter((c) => c.state === 'client').length
  const actual = cells.filter((c) => c.state === 'actual').length
  if (cells.length === 0) return 'No override entered yet.'
  if (client + actual === 0) return 'No override entered yet — every figure in the matrix is modeled.'
  // 'the cell' / 'the 2 cells'; the second clause drops the noun and the place the first one named
  const the = (n: number, noun: boolean) => (n === 1 ? (noun ? 'the cell' : 'the one') : `the ${fmtNum(n, 0)}${noun ? ' cells' : ''}`)
  const clauses: string[] = []
  if (client > 0) clauses.push(`${the(client, true)} marked Client figure in the matrix ${client === 1 ? 'is a plan row' : 'are plan rows'}`)
  if (actual > 0) clauses.push(`${the(actual, client === 0)} marked Actual${client === 0 ? ' in the matrix' : ''} ${actual === 1 ? 'is' : 'are'} observed offtake`)
  const said = clauses.join(' and ')
  return `No override entered yet. ${said.charAt(0).toUpperCase()}${said.slice(1)}, not overrides.`
}

function PlanTab({ view }: { view: RequirementsView }) {
  const [unit, setUnit] = useState<MatrixUnit>('kt')
  const months = view.months.slice(0, PLAN_MONTHS)
  const rows = matrixRows(view, months)
  const lines = view.lines.map((l) => PROC_COMMODITIES[l].label).join(' · ')
  return (
    <>
      <Panel density="dense" title="Twelve-month requirement by business unit" eyebrow={`${lines} · P50 per month, next ${months.length} of ${view.months.length} served months`} actions={<Segmented ariaLabel="Matrix unit" value={unit} onChange={setUnit} options={MATRIX_UNITS} />} provenance={view.provenance}>
        {rows.length === 0 ? (
          <EmptyState title={`No requirement rows for ${UNIVERSE[view.asset].label}`}>
            Seed the demo book with <code className="num rounded bg-surface-2 px-1 py-px text-foreground">{SEED_FIX}</code> and start the server with the same DB_PATH, or enter the client's plan volumes in Settings → Procurement policy.
          </EmptyState>
        ) : (
          <Matrix rows={rows} months={months} unit={unit} missing={linesWithoutRows(view.lines, rows)} />
        )}
      </Panel>
      <NationalSharePanel view={view} months={months} entry={entryTarget(rows, months)} />
      <Panel density="dense" title="Override log" eyebrow="Client figures entered over the model" provenance={{ source: 'proc_audit_log · persona-stamped overrides, no PIN', asOf: view.asOf, note: 'Personas are demo roles asserted by the X-Persona header, never authenticated; FVA is scored once actuals arrive' }}>
        {/* An empty log is a sentence in the panel, never a message centred across a table that scrolls sideways on a phone. */}
        {view.overrides.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{noOverrideText(rows)}</p>
        ) : (
          <DataTable dense columns={OVERRIDE_COLUMNS} rows={view.overrides} rowKey={(r) => String(r.id)} initialSort={{ key: 'at', dir: 'desc' }} caption="Override log" />
        )}
      </Panel>
    </>
  )
}

export default function RequirementsPage({ tab }: { tab: RequirementsTab }) {
  const asset = useProcurementAsset()
  const q = useRequirementsView(asset)
  const view = isRequirementsView(q.data) ? q.data : null
  // The tab on screen picks the summary's detail: the Plan tab adds the matrix month by month (the AI reads what is shown).
  useAssistantContext(() => (view ? requirementsSummary(view, tab) : null), [view, tab])

  let body
  if (q.isPending) body = <PanelSkeleton rows={8} />
  else if (q.isError) {
    const data = (q.error as { response?: { data?: unknown } }).response?.data
    body = isModuleDisabled(data) ? <ModuleDisabledState module="procurement" /> : <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
  } else if (isNotConfigured(q.data)) body = <NotConfiguredState info={q.data} />
  else if (!view) body = <ErrorNote error={new Error('The server answered without a requirements view')} onRetry={() => q.refetch()} />
  else body = tab === 'plan' ? <PlanTab view={view} /> : <RequirementsDrivers view={view} />

  return (
    <div className="space-y-4">
      <ScrollTabs items={tabItems('/procurement/requirements', REQUIREMENTS_TABS)} tight />
      {body}
    </div>
  )
}
