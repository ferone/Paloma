import { PERSONA_LABEL, PROC_COMMODITIES, type ProcCommodityId } from '@shared/procurement'
import type { NationalShareRow, RequirementsView } from '@shared/procurement-views'
import { fmtKt, fmtPct } from '../../../design/format'
import { Button, Chip, DataTable, Panel, type Column } from '../../../ui'
import { useDerivation } from '../components/derivation-context'
import { SourceLine } from './RequirementsDrivers'
import { SumFigure } from './SumFigure'
import { PLAN_MONTHS, SHARE_BAND, centralNote, entryWording, lineState, shareOutside, type EntryTarget } from './requirements-helpers'

// The national-share sanity panel of the Plan tab: each line's 12-month central beside the
// national balance, the scale prior, the share and the server's caveat, with the one action that
// starts a client figure. Two decisions: the central is a sum, so it renders without an anchor —
// its chip is the weakest state over the plan window and the panel's Modeled chip follows the
// same window, never the 24 served months — and names the matrix as the way in; and the action
// opens the first modeled cell the server can override, worded for that month and unit, or
// stands disabled beside the sentence saying why, never opening a drawer that refuses the entry.

export function NationalSharePanel({ view, months, entry }: { view: RequirementsView; months: readonly string[]; entry: EntryTarget }) {
  const { open } = useDerivation()
  const stateOf = (line: ProcCommodityId) => lineState(view.cells, line, months)
  const modeled = view.nationalShare.some((r) => stateOf(r.line) === 'modeled')
  const wording = entryWording(entry)
  const target = entry.kind === 'cell' ? entry.derivationId : null
  const columns: Column<NationalShareRow>[] = [
    { key: 'line', header: 'Line', cell: (r) => <span className="font-medium text-foreground">{PROC_COMMODITIES[r.line].label}</span> },
    { key: 'central', header: 'SMC central · 12 months', numeric: true, cell: (r) => <SumFigure value={fmtKt(r.smcCentralT)} state={stateOf(r.line)} note={centralNote(stateOf(r.line), PLAN_MONTHS)} /> },
    {
      key: 'prior',
      header: 'Scale prior · a year',
      numeric: true,
      // One line: a range never breaks inside a figure ('kt' alone on a line).
      cell: (r) => (r.scalePrior ? <span title={r.scalePrior.note} className="whitespace-nowrap">{`${fmtKt(r.scalePrior.low)} – ${fmtKt(r.scalePrior.high)}`}</span> : '—'),
    },
    {
      key: 'national',
      header: 'National balance',
      cell: (r) => (
        <div>
          <span className="num text-foreground">{fmtKt(r.nationalT)}</span>
          <span className="block text-2xs text-muted">{r.nationalLabel}</span>
          <SourceLine s={r.nationalSource} />
        </div>
      ),
    },
    {
      key: 'share',
      header: 'Share',
      numeric: true,
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {fmtPct(r.sharePct / 100, 1)}
          {shareOutside(r.sharePct) && (
            <Chip tone="watch" title={`Outside the ${SHARE_BAND.lowPct}–${SHARE_BAND.highPct}% of the national balance a buyer of this size plausibly holds`}>
              Check scale
            </Chip>
          )}
        </span>
      ),
      sortValue: (r) => r.sharePct,
    },
    { key: 'note', header: 'Caveat', cell: (r) => (r.note ? <span className="text-2xs text-muted">{r.note}</span> : '') },
  ]
  return (
    <Panel
      density="dense"
      title="National share sanity"
      eyebrow="The 12-month central against the national balance"
      actions={
        <>
          <Button
            size="sm"
            disabled={!target}
            onClick={() => {
              if (target) open(target)
            }}
          >
            {wording.label}
          </Button>
          {wording.reason && <span className="max-w-md text-2xs text-muted">{wording.reason}</span>}
          {!view.override.allowed && <span className="text-2xs text-muted">{view.override.blockedReason ?? `Only the CFO or the Head of Procurement may enter a client figure (demo persona: ${PERSONA_LABEL[view.persona]})`}</span>}
        </>
      }
      provenance={{ source: 'USDA FAS PSD / GAIN national balances · requirements model', asOf: view.asOf, modeled, note: `A central outside ${SHARE_BAND.lowPct}–${SHARE_BAND.highPct}% of the national balance is flagged; the scale prior is the annual low–high our ignorance of the client's scale spans, not demand uncertainty` }}
    >
      <p className="mb-2 text-xs text-muted">
        A sanity check on scale, not a forecast. The central is a sum and takes no client figure itself: if you know the real tonnage, enter it month by month and unit by unit — open a modeled cell in the matrix, or start with the first — and coverage, budgets and cost-at-risk recompute.
      </p>
      <DataTable dense columns={columns} rows={view.nationalShare} rowKey={(r) => r.line} caption="National share sanity check" empty="No national balance is stored for this commodity's lines." />
    </Panel>
  )
}
