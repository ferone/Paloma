import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PERSONAS, PERSONA_LABEL, PERSONA_SHORT, PRICE_BASIS_LABEL, PROC_COMMODITIES, PROC_COMMODITY_IDS, businessUnit, commoditiesForAsset, type Advice, type AdviceStance, type Persona, type ProcAction, type ProcCommodityId } from '@shared/procurement'
import type { ApprovalRow, AssetId, AuditRow, BasisSeries, BookView, ContractRow, CoverageCell, HedgePositionAction, HedgeRow, MtmRow, PolicyView, PoolCoverage, SupplierRow } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { PersonaPicker } from '../../../app/PersonaPicker'
import { ChartLegend, CoverageLadder, TimeSeriesChart, Waterfall, monthLabel } from '../../../charts'
import { fmtDate, fmtDateTime, fmtKt, fmtNum, fmtPct, fmtPhpCompact, fmtPhpCompactSigned, fmtTonnes, fmtUsdCompact } from '../../../design/format'
import { PALETTE, signColor } from '../../../design/tokens'
import { Button, Chip, DataTable, EmptyState, ErrorNote, Field, HelpTip, Panel, Segmented, Select, Stat, Textarea, type ChipTone, type Column } from '../../../ui'
import type { BookScreen } from '../../assistant/summaries-procurement'
import { RULES, ceilingLines } from '../../settings/procurement-policy'
import { procErrorMessage, useAdvise, usePositionAction, useTransition as useApprovalTransition } from '../api'
import { FigureChip, ModeledFigure } from '../components/ModeledFigure'
import {
  APPROVAL_ACTION_LABEL,
  APPROVAL_FILTERS,
  APPROVAL_STATE_TONE,
  CONTRACT_STATUS_TONE,
  EXECUTED_VIA_TITLE,
  FX_BUDGET_DERIVATION_ID,
  HEDGE_STATUS_TONE,
  INSTRUMENT_LABEL,
  LADDER_SHORT,
  POLICY_INSTRUMENT_LABEL,
  SUBJECT_LABEL,
  actionNote,
  actorLabel,
  auditEntities,
  bandRows,
  basisDates,
  basisFormatter,
  canEverApprove,
  chainChip,
  concentration,
  contractSymbol,
  coverageChipTone,
  evidenceEntries,
  figureStateOfSource,
  filterApprovals,
  fmtHedgePrice,
  fmtUsdCompactSigned,
  hashPrefix,
  hedgeSizeText,
  isOpenState,
  ladderModeled,
  ladderStatusLine,
  limitText,
  linkedMonthsText,
  linkedRows,
  markedTotalLabel,
  mtmTotals,
  originName,
  originShares,
  ruleText,
  splitTotal,
  unmarkedLines,
  varianceLegs,
  windowText,
  type ApprovalFilter,
} from './book-helpers'
import { unbroken } from './overview-helpers'

// The four tabs of the Book page, each a pure function of the book view (and the asset in focus
// or the persona where the tab needs it). Decisions a reader should know: the coverage ladder is
// drawn per requirement line (the view serves one ladder per line, nothing is summed chart-side),
// defaulting to the first line of the asset in focus with a switch for assets that own several,
// and the month drill-down is state of the tab keyed by line, so a line switch clears it without
// remounting the panel (the pressed Segmented button keeps focus); the MTM table draws ONE
// variance-split waterfall for the selected line rather than six charts and names the ladder
// lines the server left unmarked; the approvals tab renders only the actions the server computed
// for the asserted persona and never derives its own, a row the persona acted on stays in view
// under the filter with its new state ('no longer open') until the filter changes or the page
// reloads, and keyboard focus follows the flow (the reason box on open, the opener on cancel, the
// permanent status line on success); the breach tile counts months off policy over the whole
// ladder, its first twelve and the P10-cap (hard rule) months named beside; and the policy panel is
// read-only — the admin-PIN editor lives in Settings → Procurement policy, linked from the panel.

const pctText = (v: number | null) => fmtPct(v == null ? null : v / 100, 0)
const demoNote = (view: Pick<BookView, 'demo'>) => (view.demo.seeded ? 'Demo rows (tag DEMO): a fictional book' : undefined)

/** A long column head on two lines, left-aligned (a sort button centres its text); the space before the break keeps the head's text whole. */
function TwoLine({ top, bottom }: { top: string; bottom: string }) {
  return (
    <span className="inline-block text-left">
      {top} <br />
      {bottom}
    </span>
  )
}

/** A list of figures joined by `separator`, each kept whole: a line breaks only between them ('150 lots · 19.1 kt', 'Apr ’27 50%, May ’27 50%'). */
const unbrokenList = (text: string, separator: string) => text.split(separator).map(unbroken).join(separator)

/**
 * A size with each number kept beside the word after it and the separator at the end of its line ('150 lots ·' / '19.1 kt');
 * a line may still break before a figure ('notional' / '$10M').
 */
const sizeText = (h: HedgeRow) => hedgeSizeText(h).replace(/(\d) (?=\S)/g, '$1 ').replace(/ · /g, ' · ')

/** The server's price terms with each number kept beside its unit ('100 %', '455.25 ¢/bu'); the wording is untouched. */
const keepUnits = (text: string) => text.replace(/(\d) (?=[%¢])/g, '$1 ')

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

// Ids, business-unit codes and chips never break; both registers fit a 1280 px screen (958 px of table width in its 950 px
// panel: the contracts need 952 px, the hedges 936 px). The hedge register folds the instrument and side under the contract and the treatment under
// the status, so its chips are never cut at the panel edge; long heads sit on two lines and ids are set a size smaller.

const CONTRACT_COLUMNS: Column<ContractRow>[] = [
  { key: 'id', header: 'Id', cell: (c) => <span className="num whitespace-nowrap text-xs text-foreground">{c.id}</span>, sortValue: (c) => c.id },
  {
    key: 'line',
    header: <TwoLine top="Line ·" bottom="unit" />,
    cell: (c) => (
      <span>
        {PROC_COMMODITIES[c.line].short}{' '}
        <span className="whitespace-nowrap text-muted">· {businessUnit(c.entityId).short}</span>
      </span>
    ),
    sortValue: (c) => c.line,
  },
  { key: 'supplier', header: 'Supplier', cell: (c) => c.supplier ?? '—', sortValue: (c) => c.supplier },
  { key: 'origin', header: 'Origin', cell: (c) => <span title={originName(c.origin)}>{c.origin}</span>, sortValue: (c) => c.origin },
  { key: 'incoterm', header: 'Incoterm', cell: (c) => c.incoterm, sortValue: (c) => c.incoterm },
  {
    key: 'price',
    header: 'Price',
    cell: (c) => (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Chip tone="neutral">{c.priceType}</Chip>
        <span className="num text-xs">{keepUnits(c.priceDetail)}</span>
      </span>
    ),
  },
  { key: 'volume', header: 'Volume', numeric: true, className: 'whitespace-nowrap', cell: (c) => fmtKt(c.volumeT), sortValue: (c) => c.volumeT },
  {
    key: 'ship',
    header: <TwoLine top="Shipment →" bottom="delivery" />,
    cell: (c) => (
      <span className="num text-xs">
        <span className="whitespace-nowrap">{fmtDate(c.shipFrom)} →</span> <span className="whitespace-nowrap">{fmtDate(c.shipTo)}</span>{' '}
        <span className="whitespace-nowrap text-muted">· {monthLabel(c.deliveryMonth)}</span>
      </span>
    ),
    sortValue: (c) => c.shipFrom,
  },
  { key: 'status', header: 'Status', cell: (c) => <Chip tone={CONTRACT_STATUS_TONE[c.status]}>{c.status}</Chip>, sortValue: (c) => c.status },
  { key: 'fixed', header: 'Fixed', numeric: true, cell: (c) => fmtPct(c.fixedPct, 0), sortValue: (c) => c.fixedPct },
  {
    key: 'value',
    header: 'Value',
    numeric: true,
    cell: (c) => (
      <span className="block">
        <span className="block">{fmtPhpCompact(c.valuePhp)}</span>
        <span className="block text-2xs text-muted">
          {fmtUsdCompact(c.valueUsd)}
          {c.fxRateLocked != null && ` · FX locked ${fmtNum(c.fxRateLocked, 2)}`}
        </span>
      </span>
    ),
    sortValue: (c) => c.valuePhp,
  },
]

function ContractsPanel({ view }: { view: BookView }) {
  return (
    <Panel
      density="dense"
      title="Physical contracts"
      eyebrow={`${fmtNum(view.contracts.length, 0)} contracts · value at the locked FX or the as-of spot`}
      provenance={{ source: 'Contract register · proc_contracts, proc_fixations', asOf: view.asOf, note: demoNote(view) }}
    >
      <DataTable
        dense
        columns={CONTRACT_COLUMNS}
        rows={view.contracts}
        rowKey={(c) => c.id}
        initialSort={{ key: 'ship', dir: 'asc' }}
        caption="Physical contracts"
        empty="No contracts recorded. Import a CSV or add one in a pilot (ERP connector on the roadmap)."
      />
    </Panel>
  )
}

const HEDGE_COLUMNS: Column<HedgeRow>[] = [
  { key: 'id', header: 'Id', cell: (h) => <span className="num whitespace-nowrap text-xs text-foreground">{h.id}</span>, sortValue: (h) => h.id },
  { key: 'line', header: 'Line', cell: (h) => PROC_COMMODITIES[h.line].short, sortValue: (h) => h.line },
  {
    key: 'contract',
    header: 'Contract',
    cell: (h) => (
      <span className="block">
        <span className="num block text-foreground">{contractSymbol(h.root, h.contractMonth)}</span>
        <span className="block text-2xs text-muted">
          {INSTRUMENT_LABEL[h.instrument]} · {h.side}
        </span>
      </span>
    ),
    sortValue: (h) => `${h.root}-${h.contractMonth}`,
  },
  { key: 'size', header: 'Size', numeric: true, cell: (h) => sizeText(h), sortValue: (h) => h.tonnes ?? h.notionalUsd },
  { key: 'strike', header: 'Strike', numeric: true, cell: (h) => (h.strike == null ? '—' : unbroken(fmtHedgePrice(h.strike, h.root))), sortValue: (h) => h.strike },
  {
    key: 'mark',
    header: <TwoLine top="Entry →" bottom="mark" />,
    numeric: true,
    cell: (h) => (
      <span>
        {/* The arrow stays with the entry (never alone on a line); a line breaks only after it. */}
        {`${unbroken(fmtHedgePrice(h.entry, h.root))}\u00a0→ ${unbroken(fmtHedgePrice(h.mark, h.root))}`}
        {h.premium != null && <span className="block text-2xs text-muted">premium basis</span>}
      </span>
    ),
    sortValue: (h) => h.mark,
  },
  {
    key: 'mtm',
    header: 'MTM',
    numeric: true,
    cell: (h) => (
      <span className="block">
        <span className={signColor(h.mtmUsd)}>{fmtUsdCompactSigned(h.mtmUsd)}</span>
        <span className="block text-2xs text-muted">{h.mtmPhp == null ? 'no mark' : fmtPhpCompactSigned(h.mtmPhp)}</span>
      </span>
    ),
    sortValue: (h) => h.mtmUsd,
  },
  { key: 'delta', header: 'Δ', numeric: true, cell: (h) => <span title={`delta source: ${h.deltaSource}`}>{fmtNum(h.delta, 2)}</span>, sortValue: (h) => h.delta },
  { key: 'linked', header: <TwoLine top="Linked" bottom="months" />, cell: (h) => <span className="num text-xs">{unbrokenList(linkedMonthsText(h.linkedMonths), ', ')}</span> },
  {
    key: 'status',
    header: <TwoLine top="Status ·" bottom="treatment" />,
    cell: (h) => (
      <span className="flex flex-col items-start gap-1">
        <Chip tone={HEDGE_STATUS_TONE[h.status]}>{h.status}</Chip>
        <Chip tone="neutral" title={EXECUTED_VIA_TITLE[h.executedVia]}>
          via {h.executedVia}
        </Chip>
        {h.hedgeAccounted ? <Chip tone="neutral">Hedge-accounted</Chip> : <Chip tone="watch">Not hedge-accounted</Chip>}
      </span>
    ),
    sortValue: (h) => h.status,
  },
]

const POSITION_ACTION_LABEL: Record<HedgePositionAction, string> = { close: 'Sell', exercise: 'Exercise', expire: 'Settle at expiry' }
/** The refusal in a few words for the column (the full sentence is the title): the approver, or a persona off the derivative chain. */
const blockedShort = (why: string): string => (/approved by this persona/.test(why) ? 'You approved it: another signatory acts' : /^Only Treasury/.test(why) ? 'Treasury, CFO or Risk Committee only' : why)

/**
 * Options program Stage 6: the actions the server allows this persona on an open position (positionActions) — sell it at a
 * price, exercise it, or settle it at its expiry — each behind a short form; the refusal sentence when it allows none.
 */
function PositionActions({ h }: { h: HedgeRow }) {
  const m = usePositionAction()
  const [open, setOpen] = useState<HedgePositionAction | null>(null)
  const [price, setPrice] = useState('')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [reason, setReason] = useState('')
  const actions = h.positionActions ?? []
  if (h.status !== 'open') return h.closeReason ? <Chip tone="neutral">{h.closeReason}</Chip> : null
  if (actions.length === 0) return h.positionBlocked ? <span className="text-2xs text-muted" title={h.positionBlocked}>{blockedShort(h.positionBlocked)}</span> : null
  const start = (a: HedgePositionAction) => {
    setOpen(a)
    setPrice(a === 'close' && h.mark != null ? String(h.mark) : '')
    // Settling at expiry takes the expiry day's settle: the date starts there.
    setDate(a === 'expire' && h.optionExpiry ? h.optionExpiry : new Date().toISOString().slice(0, 10))
    m.reset()
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (open == null) return
    const q = Number(price)
    const note = reason.trim() || null
    if (open === 'close') m.mutate({ id: h.id, action: 'close', closePrice: q, closeDate: date, reason: note }, { onSuccess: () => setOpen(null) })
    else m.mutate({ id: h.id, action: open, settle: price.trim() ? { quote: q, date } : null, reason: note }, { onSuccess: () => setOpen(null) })
  }
  return (
    <div className="min-w-[9rem] space-y-1">
      <div className="flex flex-wrap gap-1">
        {actions.map((a) => (
          <Button key={a} size="sm" variant={open === a ? 'primary' : 'secondary'} onClick={() => start(a)}>
            {POSITION_ACTION_LABEL[a]}
          </Button>
        ))}
      </div>
      {open && (
        <form onSubmit={submit} className="space-y-1 text-2xs" aria-label={`${POSITION_ACTION_LABEL[open]} ${h.id}`}>
          <label className="block">
            <span className="label">{open === 'close' ? 'Sale price (premium basis)' : 'Futures settle (blank: the stored one)'}</span>
            <input className="num mt-0.5 w-full rounded border border-border bg-surface px-1.5 py-0.5 text-xs" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required={open === 'close'} />
          </label>
          <label className="block">
            <span className="label">{open === 'close' ? 'Trade date' : 'Settle date'}</span>
            <input className="num mt-0.5 w-full rounded border border-border bg-surface px-1.5 py-0.5 text-xs" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="block">
            <span className="label">Reason</span>
            <input className="mt-0.5 w-full rounded border border-border bg-surface px-1.5 py-0.5 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-1">
            <Button size="sm" variant="primary" type="submit" disabled={m.isPending}>
              Confirm
            </Button>
            <Button size="sm" variant="secondary" type="button" onClick={() => setOpen(null)}>
              Cancel
            </Button>
          </div>
          {m.isError && <p className="text-neg-text">{procErrorMessage(m.error)}</p>}
        </form>
      )}
    </div>
  )
}

const ACTIONS_COLUMN: Column<HedgeRow> = { key: 'act', header: 'Position', cell: (h) => <PositionActions h={h} /> }

function HedgesPanel({ view }: { view: BookView }) {
  const realised = view.hedges.some((h) => h.status === 'closed' || h.status === 'expired')
  return (
    <Panel
      density="dense"
      title="Hedges"
      eyebrow={`${fmtNum(view.hedges.length, 0)} legs · marked at the as-of settle and spot`}
      provenance={{ source: 'Hedge register · proc_hedges; marks from the stored settles and the as-of spot', asOf: view.asOf, note: demoNote(view) }}
    >
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
        <Chip tone="watch">Not hedge-accounted</Chip>
        <span>MTM goes through P&L (PFRS 9) — read it with the physical variance in Coverage & MTM, never alone.</span>
      </p>
      <DataTable dense columns={[...HEDGE_COLUMNS, ACTIONS_COLUMN]} rows={view.hedges} rowKey={(h) => h.id} initialSort={{ key: 'contract', dir: 'asc' }} caption="Hedges" empty="No hedges on the book." />
      {realised && <p className="mt-2 text-2xs text-muted">Closed and expired legs are marked at the close (0 for an option expired worthless); their realised P&L converts at the as-of spot.</p>}
    </Panel>
  )
}

function ShareBar({ share }: { share: number | null }) {
  if (share == null) return <span className="text-muted">—</span>
  const pct = Math.max(0, Math.min(100, share * 100))
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-block h-1.5 w-20 overflow-hidden rounded-sm bg-surface-2">
        <span className="block h-full rounded-sm" style={{ width: `${pct}%`, background: PALETTE.muted }} />
      </span>
      <span className="num">{fmtPct(share, 0)}</span>
    </span>
  )
}

const SUPPLIER_COLUMNS: Column<SupplierRow>[] = [
  {
    key: 'name',
    header: 'Supplier',
    cell: (s) => (
      <span>
        <span className="text-foreground">{s.name}</span>
        {s.accredited && <span className="ml-1.5 text-2xs text-muted">accredited</span>}
      </span>
    ),
    sortValue: (s) => s.name,
  },
  { key: 'kind', header: 'Kind', cell: (s) => s.kind, sortValue: (s) => s.kind },
  { key: 'lines', header: 'Lines', cell: (s) => s.commodities.map((c) => PROC_COMMODITIES[c].short).join(', ') },
  { key: 'origins', header: 'Origins', cell: (s) => <span title={s.origins.map(originName).join(', ')}>{s.origins.join(', ') || '—'}</span> },
  { key: 'share', header: '12-m share', numeric: true, cell: (s) => <ShareBar share={s.volumeShare12m} />, sortValue: (s) => s.volumeShare12m },
  { key: 'contracts', header: 'Contracts', numeric: true, cell: (s) => fmtNum(s.contracts, 0), sortValue: (s) => s.contracts },
  { key: 'otif', header: 'OTIF', numeric: true, cell: (s) => fmtPct(s.otif, 0), sortValue: (s) => s.otif },
]

function SuppliersPanel({ view }: { view: BookView }) {
  const limit = view.policy.policy.hardRules.originMaxShare
  const c = concentration(view.suppliers, originShares(view.contracts, view.asOf), limit)
  const notes = [...new Set(view.suppliers.map((s) => s.sourceNote).filter((n): n is string => !!n))]
  return (
    <Panel
      density="dense"
      title="Suppliers"
      eyebrow={`${fmtNum(view.suppliers.length, 0)} suppliers · share of the next 12 months' contracted tonnes`}
      provenance={{ source: 'Supplier register · proc_suppliers; shares from proc_contracts', asOf: view.asOf, note: notes.length ? notes.join(' · ') : demoNote(view) }}
    >
      <DataTable dense columns={SUPPLIER_COLUMNS} rows={view.suppliers} rowKey={(s) => s.id} initialSort={{ key: 'share', dir: 'desc' }} caption="Suppliers" empty="No suppliers recorded." />
      <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>
          Top supplier {c.topSupplier ? `${c.topSupplier.name} ${fmtPct(c.topSupplier.share, 0)}` : '—'} · top origin {c.topOrigin ? `${originName(c.topOrigin.origin)} ${fmtPct(c.topOrigin.share, 0)}` : '—'}
        </span>
        {c.topOrigin && (c.originBreach ? <Chip tone="watch">above the {fmtPct(limit, 0)} origin limit</Chip> : <Chip tone="neutral">within the {fmtPct(limit, 0)} origin limit</Chip>)}
        <span className="text-2xs">
          Hard rule originMaxShare. Supplier shares as served by the register; the origin share is computed on this page from the contract rows above (approved, open, shipped and delivered, delivering in the twelve months from the as-of month).
        </span>
      </p>
    </Panel>
  )
}

export function PositionsTab({ view }: { view: BookView }) {
  return (
    <div className="space-y-6">
      <ContractsPanel view={view} />
      <HedgesPanel view={view} />
      <SuppliersPanel view={view} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Coverage & MTM
// ---------------------------------------------------------------------------

const UNIT_OPTIONS = [
  { value: 'tonnes', label: 'Tonnes' },
  { value: 'pct', label: '% of P50' },
] as const

function MonthDrill({ cell, view, onClose }: { cell: CoverageCell; view: BookView; onClose: () => void }) {
  const rows = linkedRows(cell, view)
  const none = rows.contracts.length + rows.hedges.length + rows.inventory.length === 0
  return (
    <div role="region" aria-label={`Rows linked to ${monthLabel(cell.month)}`} className="mt-3 rounded-md border border-border bg-surface-2/50 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{monthLabel(cell.month)}</span>
          {cell.bucket && <span className="num text-muted">{cell.bucket}</span>}
          <Chip tone={coverageChipTone(cell.status)}>{cell.status.replace('_', ' ')}</Chip>
          <span className="num">P50 {fmtTonnes(cell.r50)}</span>
          <FigureChip state={figureStateOfSource(cell.sourceUsed)} />
          <span className="num text-muted">
            price-protected {pctText(cell.pct.priceProtected)} · volume secured {pctText(cell.pct.volumeSecured)} · corridor{' '}
            {cell.effectiveMinPct != null && cell.effectiveMaxPct != null ? `${fmtNum(cell.effectiveMinPct, 0)}–${fmtNum(cell.effectiveMaxPct, 0)}%` : '—'}
          </span>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {none ? (
        <p className="mt-2 text-muted">No contracts, hedges or stock counts are linked to this month — the cover shown is open to P50.</p>
      ) : (
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <div>
            <h4 className="label mb-1">Contracts</h4>
            {rows.contracts.length === 0 ? (
              <p className="text-muted">none</p>
            ) : (
              <ul className="space-y-0.5">
                {rows.contracts.map((c) => (
                  <li key={c.id} className="num">
                    {c.id} · {c.supplier ?? c.origin} · {fmtKt(c.volumeT)} · {c.status}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h4 className="label mb-1">Hedges</h4>
            {rows.hedges.length === 0 ? (
              <p className="text-muted">none</p>
            ) : (
              <ul className="space-y-0.5">
                {rows.hedges.map((h) => (
                  <li key={h.id} className="num">
                    {h.id} · {contractSymbol(h.root, h.contractMonth)} · {hedgeSizeText(h)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h4 className="label mb-1">Stock counts</h4>
            {rows.inventory.length === 0 ? (
              <p className="text-muted">none</p>
            ) : (
              <ul className="space-y-0.5">
                {rows.inventory.map((i) => (
                  <li key={i.id} className="num">
                    {i.location} · {fmtTonnes(i.tonnes)} · {fmtDate(i.asOf)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** The months the committee report's ladder reads: the breach tile names its count beside the whole ladder's. */
const REPORT_MONTHS = 12

/**
 * What the breach tile counts and over what: summary.breaches is each month with any breach, once — cover below the
 * corridor's floor or above its maximum (policy limits), derivatives over the hedge ceiling, or cover over the P10 cap,
 * the hard rule, counted apart — over every month of the ladder, with its first twelve (the report's window) beside them.
 */
function breachHint(cells: readonly Pick<CoverageCell, 'month' | 'breaches'>[]): string {
  if (cells.length === 0) return 'no month on the ladder'
  const breached = (c: Pick<CoverageCell, 'breaches'>) => c.breaches.length > 0
  const first = cells.length > REPORT_MONTHS ? ` (${fmtNum(cells.slice(0, REPORT_MONTHS).filter(breached).length, 0)} in the first ${REPORT_MONTHS})` : ''
  const hard = cells.filter((c) => c.breaches.includes('p10_cap')).length
  return `off policy, of ${fmtNum(cells.length, 0)} months from ${unbroken(monthLabel(cells[0].month))}${first} · ${hard === 0 ? 'none' : fmtNum(hard, 0)} over the P10 cap (hard rule)`
}

interface LadderPanelProps {
  view: BookView
  asset: AssetId
  line: ProcCommodityId
  lines: ProcCommodityId[]
  onLine: (l: ProcCommodityId) => void
  unit: 'tonnes' | 'pct'
  onUnit: (u: 'tonnes' | 'pct') => void
  /** The month drilled into (state of the tab, cleared on a line switch). */
  month: string | null
  onMonth: (m: string | null) => void
}

function LadderPanel({ view, asset, line, lines, onLine, unit, onUnit, month, onMonth }: LadderPanelProps) {
  const chartRef = useRef<HTMLDivElement>(null)
  const spec = PROC_COMMODITIES[line]
  const ladder = view.ladders.find((l) => l.commodity === line) ?? null
  const cell = ladder?.cells.find((c) => c.month === month) ?? null
  const modeled = ladder ? ladderModeled(ladder.cells) : false
  const eyebrow = [UNIVERSE[asset].label, spec.label, spec.hedgeable ? null : spec.hedgeNote].filter(Boolean).join(' · ')
  const lineOptions = lines.map((l) => ({ value: l, label: PROC_COMMODITIES[l].short }))
  // Closing the drill-down unmounts its own Close button, so focus goes back to the month that opened it.
  const closeDrill = () => {
    const buttons = chartRef.current ? Array.from(chartRef.current.querySelectorAll<SVGElement>('[role="button"]')) : []
    const opener = month ? buttons.find((b) => b.getAttribute('aria-label')?.startsWith(`${monthLabel(month)}:`)) : undefined
    onMonth(null)
    opener?.focus()
  }
  return (
    <Panel
      title="Coverage ladder"
      eyebrow={eyebrow}
      actions={
        <>
          {lines.length > 1 && <Segmented ariaLabel="Requirement line" value={line} options={lineOptions} onChange={onLine} />}
          <Segmented ariaLabel="Unit" value={unit} options={UNIT_OPTIONS} onChange={onUnit} />
        </>
      }
      provenance={{
        source: ladder ? `Coverage engine over the book · policy v${ladder.policyVersion}` : 'Coverage engine over the book',
        asOf: ladder?.asOf ?? view.asOf,
        modeled,
        note: modeled ? 'P50 requirement modeled unless a month is marked Client figure or Actual; the corridor is the policy band capped at P10' : 'P50 requirement from client plan rows and actuals (no modeled month); the corridor is the policy band capped at P10',
      }}
    >
      {!ladder ? (
        <EmptyState compact title={`No coverage ladder for ${spec.label}`}>
          {spec.priceBasis === 'none' ? 'No reference price: volume cover only (bought-in contracts), so there is nothing to ladder against a price policy.' : 'No requirement rows for this line yet — seed the demo book or enter plan volumes in Settings → Procurement policy.'}
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat size="sm" label="Price-protected · 3 m" value={pctText(ladder.summary.next3mPriceProtectedPct)} />
            <Stat size="sm" label="Price-protected · 12 m" value={pctText(ladder.summary.next12mPriceProtectedPct)} />
            <Stat size="sm" label="Volume secured · 12 m" value={pctText(ladder.summary.next12mVolumeSecuredPct)} />
            <Stat size="sm" label="Derivative share" value={pctText(ladder.summary.derivativeSharePct)} hint={spec.hedgeable ? undefined : 'no listed futures'} />
            <Stat size="sm" label="Days of cover" value={ladder.summary.daysOfCover == null ? '—' : `${fmtNum(ladder.summary.daysOfCover, 0)} d`} hint="stock over the next 3 months' daily P50" />
            <Stat size="sm" label="Breach months" value={fmtNum(ladder.summary.breaches, 0)} hint={breachHint(ladder.cells)} />
          </div>
          <div ref={chartRef}>
            <CoverageLadder months={ladder.cells} unit={unit} onSelect={onMonth} />
          </div>
          <p className="mt-2 text-xs text-muted">{`${ladderStatusLine(ladder.cells)} · ${fmtNum(ladder.cells.length, 0)} months from ${monthLabel(ladder.cells[0]?.month ?? ladder.asOf)}. Select a month (click or Enter) for the rows linked to it.`}</p>
          {cell && <MonthDrill cell={cell} view={view} onClose={closeDrill} />}
        </>
      )}
    </Panel>
  )
}

const POOL_COLUMNS: Column<PoolCoverage['cells'][number]>[] = [
  { key: 'month', header: 'Month', cell: (c) => <span className="num">{monthLabel(c.month)}</span>, sortValue: (c) => c.month },
  { key: 'req', header: 'Corn-eq requirement', numeric: true, cell: (c) => fmtKt(c.cornEquivalentReqT), sortValue: (c) => c.cornEquivalentReqT },
  { key: 'covered', header: 'Corn-eq covered', numeric: true, cell: (c) => fmtKt(c.cornEquivalentCoveredT), sortValue: (c) => c.cornEquivalentCoveredT },
  { key: 'pct', header: 'Covered', numeric: true, cell: (c) => pctText(c.pct), sortValue: (c) => c.pct },
  {
    key: 'lines',
    header: 'By line (covered / requirement)',
    cell: (c) => (
      <span className="num text-xs text-muted">
        {Object.entries(c.byLine)
          .map(([line, v]) => `${PROC_COMMODITIES[line as ProcCommodityId]?.short ?? line} ${fmtKt(v.coveredT)} / ${fmtKt(v.reqT)}`)
          .join(' · ')}
      </span>
    ),
  },
]

function PoolPanel({ pool, meRatio }: { pool: PoolCoverage; meRatio: { poultry: number; swine: number } }) {
  return (
    <Panel
      density="dense"
      title="Feed-energy pool (corn-equivalent)"
      eyebrow={pool.lines.map((l) => PROC_COMMODITIES[l].label).join(' + ')}
      provenance={{ source: 'Pool view: corn + Σ species share × ME ratio × feed wheat', asOf: pool.asOf, modeled: true, note: `ME ratios ${fmtNum(meRatio.poultry, 3)} poultry / ${fmtNum(meRatio.swine, 3)} swine (policy substitution rule)` }}
    >
      <DataTable dense columns={POOL_COLUMNS} rows={pool.cells} rowKey={(c) => c.month} caption="Feed-energy pool coverage" empty="No pool months to show." />
    </Panel>
  )
}

const SIGN_NOTE = 'Positive = cost above budget (adverse). The hedge columns are the register’s P&L with the sign flipped: a gain lowers the cost and reads negative, so the columns add up to the net.'

function MtmPanel({ view }: { view: BookView }) {
  const rows = view.mtm
  const [picked, setPicked] = useState<ProcCommodityId | null>(null)
  const selected = rows.find((r) => r.line === picked) ?? rows[0] ?? null
  const t = mtmTotals(rows)
  const unmarked = unmarkedLines(view)
  const signed = (v: number) => <span className={signColor(-v)}>{fmtPhpCompactSigned(v)}</span>
  const columns: Column<MtmRow>[] = [
    { key: 'line', header: 'Line', cell: (r) => PROC_COMMODITIES[r.line].label, sortValue: (r) => r.line },
    { key: 'budget', header: 'Physical budget', numeric: true, cell: (r) => fmtPhpCompact(r.physicalBudgetPhp), sortValue: (r) => r.physicalBudgetPhp },
    { key: 'current', header: 'Physical current', numeric: true, cell: (r) => fmtPhpCompact(r.physicalCurrentPhp), sortValue: (r) => r.physicalCurrentPhp },
    { key: 'variance', header: 'Variance', numeric: true, cell: (r) => signed(r.physicalVariancePhp), sortValue: (r) => r.physicalVariancePhp },
    {
      key: 'realised',
      header: <HelpTip term="Hedge realised">Realised P&L of the closed and expired legs this fiscal year, sign flipped: a realised gain lowers the cost and reads negative. Converted at the as-of spot.</HelpTip>,
      numeric: true,
      cell: (r) => signed(r.hedgeRealisedPhp),
    },
    {
      key: 'mtm',
      header: <HelpTip term="Hedge MTM">Open legs marked at the as-of settle, sign flipped: an unrealised gain reads negative. Nothing is hedge-accounted, so this swing goes through P&L.</HelpTip>,
      numeric: true,
      cell: (r) => signed(r.hedgeMtmPhp),
    },
    { key: 'net', header: 'Net', numeric: true, cell: (r) => <span className="font-medium">{signed(r.netPhp)}</span>, sortValue: (r) => r.netPhp },
    {
      key: 'split',
      header: <span className="sr-only">Variance split</span>,
      cell: (r) => {
        const pressed = selected?.line === r.line
        return (
          <Button size="sm" variant={pressed ? 'secondary' : 'ghost'} aria-pressed={pressed} onClick={() => setPicked(r.line)}>
            Split
          </Button>
        )
      },
    },
  ]
  return (
    <Panel
      density="dense"
      title="MTM and P&L attribution"
      eyebrow="Open book: contracted and hedged tonnes not yet delivered, at budget vs the current landed cost"
      provenance={{ source: 'Marks of the open book · proc_marks, proc_price_snapshots, budgets', asOf: view.asOf, modeled: true, note: 'Hedge P&L is shown next to the physical cost it offsets, never alone' }}
    >
      <p className="mb-2 text-xs text-muted">
        <FigureChip state="modeled" className="mr-1.5" />
        {SIGN_NOTE}
      </p>
      {rows.length === 0 ? (
        <EmptyState compact title="No marks to attribute">
          A line is marked once it has a budget row, a landed cost and a USD/PHP spot on or before the as-of date; the server notes at the top of the page name what is missing.
        </EmptyState>
      ) : (
        <>
          <DataTable
            dense
            columns={columns}
            rows={rows}
            rowKey={(r) => r.line}
            caption="Mark-to-market attribution per line"
            footer={
              <tr className="text-xs">
                <td className="px-2 py-1.5 font-medium">{markedTotalLabel(rows.length)}</td>
                <td className="num px-2 py-1.5 text-right">{fmtPhpCompact(t.physicalBudgetPhp)}</td>
                <td className="num px-2 py-1.5 text-right">{fmtPhpCompact(t.physicalCurrentPhp)}</td>
                <td className="num px-2 py-1.5 text-right">{signed(t.physicalVariancePhp)}</td>
                <td className="num px-2 py-1.5 text-right">{signed(t.hedgeRealisedPhp)}</td>
                <td className="num px-2 py-1.5 text-right">{signed(t.hedgeMtmPhp)}</td>
                <td className="num px-2 py-1.5 text-right font-medium">{signed(t.netPhp)}</td>
                <td />
              </tr>
            }
          />
          {unmarked.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-muted" aria-label="Lines not marked">
              {unmarked.map((u) => (
                <li key={u.line}>
                  <span className="text-foreground">{PROC_COMMODITIES[u.line].label}</span>: not marked — {u.reason}
                </li>
              ))}
            </ul>
          )}
          {selected && (
            <div className="mt-4">
              <h3 className="label mb-1 flex flex-wrap items-center gap-2">
                Variance split · {PROC_COMMODITIES[selected.line].label}
                <Chip tone="modeled">Modeled</Chip>
                <span className="normal-case tracking-normal">attributed from the price, basis, freight, FX and volume factors</span>
              </h3>
              {selected.varianceSplit ? (
                <Waterfall legs={varianceLegs(selected)} total={splitTotal(selected)} currency="PHP" signed totalLabel="Physical variance" height={220} ariaLabel={`Variance split of ${PROC_COMMODITIES[selected.line].label}`} />
              ) : (
                <p className="text-xs text-muted">No factor split for this line (an all-in landed figure without components).</p>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

function BasisBlock({ s }: { s: BasisSeries }) {
  const fmt = basisFormatter(s.unit)
  const spread = (i: number) => {
    const a = s.local[i]
    const b = s.reference[i]
    return a != null && b != null ? [{ label: 'Spread', value: fmt(a - b) }] : []
  }
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-foreground">{s.label}</span>
        {s.modeled && <Chip tone="modeled">Modeled</Chip>}
        <span className="num text-muted">{s.unit}</span>
      </div>
      <TimeSeriesChart
        dates={basisDates(s.dates)}
        series={[
          { key: 'local', label: s.localLabel, values: s.local, color: PALETTE.series[0] },
          { key: 'reference', label: s.referenceLabel, values: s.reference, color: PALETTE.muted, dash: '2 3' },
        ]}
        height={200}
        yFormat={fmt}
        tooltipExtra={spread}
        ariaLabel={`${s.label}: ${s.localLabel} against ${s.referenceLabel}, ${s.unit}, ${s.dates.length} months`}
      />
      <ChartLegend
        items={[
          { label: s.localLabel, color: PALETTE.series[0] },
          { label: s.referenceLabel, color: PALETTE.muted, dash: true },
        ]}
      />
      <p className="text-2xs text-muted">{s.note}</p>
      <p className="text-2xs text-muted">
        Sources:{' '}
        {s.sources.map((src, i) => (
          <span key={`${src.name}-${i}`}>
            {i > 0 && ' · '}
            {src.url ? (
              <a href={src.url} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-brand">
                {src.name}
              </a>
            ) : (
              src.name
            )}
            {src.date && ` (${fmtDate(src.date)})`}
          </span>
        ))}
      </p>
    </section>
  )
}

function BasisPanel({ view }: { view: BookView }) {
  const latest = view.basis.flatMap((s) => s.sources.map((x) => x.date)).filter((d): d is string => !!d).sort().at(-1) ?? null
  return (
    <Panel
      title="Basis monitor"
      eyebrow="Local price against its exchange reference"
      provenance={{ source: 'Basis series · IMF via FRED, Yahoo monthly averages, stored settles', asOf: latest ?? view.asOf, modeled: view.basis.some((s) => s.modeled) }}
    >
      {view.basis.length === 0 ? (
        <EmptyState compact title="No basis series stored">
          Run <code className="num rounded bg-surface-2 px-1 py-px text-foreground">npm run macro:refresh</code> (IMF Gulf FOB) and <code className="num rounded bg-surface-2 px-1 py-px text-foreground">npm run data:yahoo</code> (ZC, KE and ZW histories) on the server, then reload.
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {view.basis.map((s) => (
            <BasisBlock key={s.id} s={s} />
          ))}
        </div>
      )}
    </Panel>
  )
}

export function CoverageTab({ view, asset, onScreen }: { view: BookView; asset: AssetId; onScreen?: (s: BookScreen) => void }) {
  const lines = commoditiesForAsset(asset)
  const [pickedLine, setPickedLine] = useState<ProcCommodityId | null>(null)
  const line = pickedLine && lines.includes(pickedLine) ? pickedLine : lines[0]
  const [unit, setUnit] = useState<'tonnes' | 'pct'>('tonnes')
  // The drill-down remembers its line: a ladder of another line (switch or commodity change) shows no stale month.
  const [drill, setDrill] = useState<{ line: ProcCommodityId; month: string } | null>(null)
  const month = drill?.line === line ? drill.month : null
  const pool = view.pool && view.pool.lines.includes(line) ? view.pool : null
  // The page publishes what the tab shows to the assistant (A6): the line of its switch and the month drilled into.
  useEffect(() => {
    onScreen?.({ tab: 'coverage', line, month })
  }, [onScreen, line, month])
  return (
    <div className="space-y-6">
      <LadderPanel
        view={view}
        asset={asset}
        line={line}
        lines={lines}
        onLine={(l) => {
          setPickedLine(l)
          setDrill(null)
        }}
        unit={unit}
        onUnit={setUnit}
        month={month}
        onMonth={(m) => setDrill(m ? { line, month: m } : null)}
      />
      {pool && <PoolPanel pool={pool} meRatio={view.policy.policy.substitution.meRatio} />}
      <MtmPanel view={view} />
      <BasisPanel view={view} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

function EvidenceDetails({ row }: { row: ApprovalRow }) {
  const entries = evidenceEntries(row.evidence)
  if (entries.length === 0) return null
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-2xs text-muted hover:text-foreground">Evidence ({fmtNum(entries.length, 0)})</summary>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2xs">
        {entries.map((e) => (
          <Fragment key={e.key}>
            <dt className="text-muted">{e.key}</dt>
            <dd className="num break-all text-foreground">{e.value}</dd>
          </Fragment>
        ))}
      </dl>
    </details>
  )
}

function PendingForm({ row, action, persona, onDone, onCancel }: { row: ApprovalRow; action: ProcAction; persona: Persona; onDone: (text: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const transition = useApprovalTransition()
  const label = APPROVAL_ACTION_LABEL[action]
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!reason.trim() || transition.isPending) return
    transition.mutate(
      { id: row.id, action, body: { reason: reason.trim() } },
      { onSuccess: () => onDone(`${label} recorded for #${row.id} as ${PERSONA_LABEL[persona]} — the row stays in view with its new state until the filter changes; the queue and the audit trail refresh from the server.`) },
    )
  }
  return (
    <form onSubmit={submit} aria-label={`${label} approval #${row.id}`} className="mt-4 space-y-3 rounded-md border border-border bg-surface-2/50 p-3">
      <p className="text-xs">
        <span className="font-medium text-foreground">
          {label} #{row.id}
        </span>
        <span className="text-muted"> · {row.title} · as {PERSONA_LABEL[persona]}</span>
      </p>
      <Field label="Reason" hint="Required: recorded on the hash-chained audit trail with the persona">
        {/* The form opens from a button the user pressed, so focus moves to the one input it needs. */}
        <Textarea aria-label="Reason" autoFocus rows={2} className="min-h-0" value={reason} onChange={(e) => setReason(e.target.value)} disabled={transition.isPending} placeholder={`Why ${label.toLowerCase()} this item`} />
      </Field>
      {transition.error != null && <ErrorNote error={new Error(procErrorMessage(transition.error))} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={!reason.trim() || transition.isPending}>
          Confirm
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={transition.isPending}>
          Cancel
        </Button>
        <span className="text-2xs text-muted">The server re-checks the transition, the DOA ladder and maker-checker before writing.</span>
      </div>
    </form>
  )
}

const STANCE_OPTIONS: readonly { value: AdviceStance; label: string }[] = [
  { value: 'support', label: 'Support' },
  { value: 'oppose', label: 'Oppose' },
  { value: 'note', label: 'Note' },
]

const STANCE_TONE: Record<AdviceStance, ChipTone> = { support: 'strong', oppose: 'avoid', note: 'neutral' }

/** The Head of Procurement's advice on an open derivative: a stance and a note, stored and audited; the approval does not move. */
function AdviseForm({ row, persona, onDone, onCancel }: { row: ApprovalRow; persona: Persona; onDone: (text: string) => void; onCancel: () => void }) {
  const [stance, setStance] = useState<AdviceStance>('support')
  const [note, setNote] = useState('')
  const advise = useAdvise()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!note.trim() || advise.isPending) return
    advise.mutate({ id: row.id, stance, note: note.trim() }, { onSuccess: () => onDone(`Advice (${stance}) recorded on #${row.id} as ${PERSONA_LABEL[persona]}: the decision stays with the derivative signatories.`) })
  }
  return (
    <form onSubmit={submit} aria-label={`Advise on approval #${row.id}`} className="mt-4 space-y-3 rounded-md border border-border bg-surface-2/50 p-3">
      <p className="text-xs">
        <span className="font-medium text-foreground">Advise on #{row.id}</span>
        <span className="text-muted"> · {row.title} · as {PERSONA_LABEL[persona]} (no derivative authority: advice only)</span>
      </p>
      <Segmented ariaLabel="Stance" value={stance} options={STANCE_OPTIONS} onChange={setStance} />
      <Field label="Note" hint="Required: shown to the approvers and recorded on the audit trail">
        <Textarea aria-label="Note" autoFocus rows={2} className="min-h-0" value={note} onChange={(e) => setNote(e.target.value)} disabled={advise.isPending} placeholder="What the physical side knows: cover already fixed, timing, supplier terms" />
      </Field>
      {advise.error != null && <ErrorNote error={new Error(procErrorMessage(advise.error))} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={!note.trim() || advise.isPending}>
          Record advice
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={advise.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

/** The advice given on an approval, oldest first: persona, stance and note. */
function AdviceList({ advice }: { advice: readonly Advice[] }) {
  if (!advice.length) return null
  return (
    <ul className="mt-1 space-y-0.5 text-2xs text-muted">
      {advice.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-1.5">
          <Chip tone={STANCE_TONE[a.stance]}>{`${PERSONA_SHORT[a.persona]} · ${a.stance}`}</Chip>
          <span>{a.note}</span>
        </li>
      ))}
    </ul>
  )
}

export function ApprovalsTab({ view, persona, onScreen }: { view: BookView; persona: Persona; onScreen?: (s: BookScreen) => void }) {
  // ?filter=mine (the Overview's "Waiting on you" link) opens the queue on what waits on the persona.
  const [params] = useSearchParams()
  const [filter, setFilter] = useState<ApprovalFilter>(() => (APPROVAL_FILTERS.some((f) => f.value === params.get('filter')) ? (params.get('filter') as ApprovalFilter) : 'open'))
  const [pending, setPending] = useState<{ row: ApprovalRow; action: ProcAction | 'advise' } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  // The rows the persona acted on stay in view under the filter, with the state the server now serves, until the filter
  // changes or the page reloads. `acting` is the row of a form opened under this filter: it stays too (the refetch can
  // land before the confirmation runs) and is kept on success; another filter lets both go, so a row never shows under a
  // filter it was not acted on in. One state, so every update reads the latest of both.
  const [stick, setStick] = useState<{ kept: ReadonlySet<number>; acting: number | null }>(() => ({ kept: new Set(), acting: null }))
  const openerRef = useRef<HTMLElement | null>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const inFilter = new Set(filterApprovals(view.approvals, filter, view.persona).map((r) => r.id))
  const rows = view.approvals.filter((r) => inFilter.has(r.id) || stick.kept.has(r.id) || stick.acting === r.id)
  // The page publishes what the queue shows to the assistant (A7): the filter and the rows kept in view beside it.
  const keptKey = [...stick.kept, ...(stick.acting != null ? [stick.acting] : [])].sort((a, b) => a - b).join(',')
  useEffect(() => {
    onScreen?.({ tab: 'approvals', filter, kept: keptKey ? keptKey.split(',').map(Number) : [] })
  }, [onScreen, filter, keptKey])
  const filterWord = (APPROVAL_FILTERS.find((f) => f.value === filter)?.label ?? filter).toLowerCase()
  const open = view.approvals.filter((r) => isOpenState(r.state)).length
  const chains = view.policy.policy.doa.chains
  // A press on the filter already shown changes nothing; another filter lets the kept rows go.
  const pickFilter = (f: ApprovalFilter) => {
    if (f === filter) return
    setFilter(f)
    setStick({ kept: new Set(), acting: null })
  }
  const start = (row: ApprovalRow, action: ProcAction | 'advise', opener: HTMLElement) => {
    openerRef.current = opener
    setDone(null)
    setPending({ row, action })
    setStick((s) => ({ ...s, acting: row.id }))
  }
  const cancel = () => {
    setPending(null)
    setStick((s) => ({ ...s, acting: null }))
    const opener = openerRef.current
    if (opener?.isConnected) opener.focus()
    else statusRef.current?.focus()
  }
  const finish = (id: number, text: string) => {
    setPending(null)
    setStick((s) => ({ kept: s.acting === id ? new Set(s.kept).add(id) : s.kept, acting: null }))
    setDone(text)
    statusRef.current?.focus()
  }
  const columns: Column<ApprovalRow>[] = [
    { key: 'id', header: 'Id', cell: (r) => <span className="num text-foreground">#{r.id}</span>, sortValue: (r) => r.id },
    {
      key: 'item',
      header: 'Item',
      className: 'min-w-[16rem]',
      cell: (r) => (
        <div>
          <div className="text-foreground">{r.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted">
            <Chip tone="neutral">{SUBJECT_LABEL[r.subjectType]}</Chip>
            <span>{PROC_COMMODITIES[r.line].short}</span>
            <span>· {LADDER_SHORT[r.ladder]} ladder</span>
            {r.policyBreach && <Chip tone="avoid">Policy breach</Chip>}
          </div>
          {r.decisionNote && (
            <p className="mt-1 text-2xs text-muted">
              {r.decidedBy ? `${PERSONA_SHORT[r.decidedBy]}: ` : ''}
              {r.decisionNote}
            </p>
          )}
          <AdviceList advice={r.advice ?? []} />
          <EvidenceDetails row={r} />
        </div>
      ),
      sortValue: (r) => r.title,
    },
    {
      key: 'notional',
      header: 'Notional',
      numeric: true,
      cell: (r) => (
        <span className="block">
          <span className="block">{fmtPhpCompact(r.notionalPhp)}</span>
          {r.notionalUsd != null && <span className="block text-2xs text-muted">{fmtUsdCompact(r.notionalUsd)}</span>}
        </span>
      ),
      sortValue: (r) => r.notionalPhp,
    },
    { key: 'volume', header: 'Volume', numeric: true, cell: (r) => fmtKt(r.volumeT), sortValue: (r) => r.volumeT },
    { key: 'window', header: 'Window', cell: (r) => <span className="num text-xs">{windowText(r.window)}</span>, sortValue: (r) => r.window.from },
    {
      key: 'state',
      header: 'State',
      cell: (r) => (
        <span className="block">
          <Chip tone={APPROVAL_STATE_TONE[r.state]}>{r.state}</Chip>
          {/* a row kept in view after the persona's action, now outside the filter */}
          {!inFilter.has(r.id) && <span className="mt-1 block text-2xs text-muted">no longer {filterWord}</span>}
        </span>
      ),
      sortValue: (r) => r.state,
    },
    { key: 'tier', header: 'Requires', cell: (r) => PERSONA_SHORT[r.requiredTier], sortValue: (r) => r.requiredTier },
    { key: 'maker', header: 'Maker', cell: (r) => PERSONA_SHORT[r.makerPersona], sortValue: (r) => r.makerPersona },
    {
      key: 'actions',
      header: 'Actions',
      cell: (r) => {
        // Gated on the persona the server answered for (view.persona): the blocked map was computed for it, not for a picker value still refreshing.
        const canAdvise = r.canAdvise === true
        const advised = (r.advice ?? []).some((x) => x.persona === view.persona)
        const note = canAdvise
          ? advised
            ? 'Advice recorded; the decision rests with the derivative signatories'
            : 'Advice asked: no derivative authority'
          : (actionNote(r, canEverApprove(chains, r.ladder, view.persona)) ?? (r.allowedActions.length ? null : 'No action for this persona'))
        const buttons = r.allowedActions.length > 0 || canAdvise
        return (
          <span className="block max-w-[16rem]">
            {buttons && (
              <span className="flex flex-wrap gap-1">
                {r.allowedActions.map((a) => (
                  <Button key={a} size="sm" variant={a === 'approve' ? 'primary' : a === 'reject' ? 'danger' : 'secondary'} onClick={(e) => start(r, a, e.currentTarget)}>
                    {APPROVAL_ACTION_LABEL[a]}
                  </Button>
                ))}
                {canAdvise && (
                  <Button size="sm" variant={advised ? 'ghost' : 'secondary'} onClick={(e) => start(r, 'advise', e.currentTarget)}>
                    {advised ? 'Advise again' : 'Advise'}
                  </Button>
                )}
              </span>
            )}
            {note && <span className={`block text-2xs text-muted ${buttons ? 'mt-1' : ''}`}>{note}</span>}
          </span>
        )
      },
    },
  ]
  return (
    <Panel
      title="Approvals"
      eyebrow={`${fmtNum(open, 0)} open · ${fmtNum(view.approvals.length, 0)} in total`}
      actions={<Segmented ariaLabel="Approval state" value={filter} options={APPROVAL_FILTERS} onChange={pickFilter} />}
      provenance={{ source: 'proc_approvals · the actions are computed by the server for the X-Persona header', asOf: view.asOf, note: 'Demo persona: client-asserted, not authenticated' }}
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-surface-2/50 px-3 py-2 text-xs">
        <PersonaPicker />
        <span className="text-muted">
          acting as <span className="text-foreground">{PERSONA_LABEL[view.persona]}</span>
          {persona !== view.persona && ' · refreshing the actions for the new persona…'}
        </span>
      </div>
      <DataTable columns={columns} rows={rows} rowKey={(r) => String(r.id)} initialSort={{ key: 'id', dir: 'desc' }} caption="Approvals queue" empty={filter === 'mine' ? `Nothing waits on ${PERSONA_LABEL[view.persona]}.` : filter === 'open' ? 'No open items for this filter.' : 'No items.'} />
      <p className="mt-3 text-2xs text-muted">The UI hides buttons the persona may not use; the server enforces transitions, DOA routing and maker-checker regardless.</p>
      {/* A permanent live region (announced reliably because it exists before its text) and the focus landing after a confirmed action. */}
      <p ref={statusRef} role="status" tabIndex={-1} className={done ? 'mt-3 text-xs text-pos-text outline-none' : 'sr-only'}>
        {done}
      </p>
      {pending &&
        (pending.action === 'advise' ? (
          <AdviseForm key={`${pending.row.id}-advise`} row={pending.row} persona={persona} onDone={(text) => finish(pending.row.id, text)} onCancel={cancel} />
        ) : (
          <PendingForm key={`${pending.row.id}-${pending.action}`} row={pending.row} action={pending.action} persona={persona} onDone={(text) => finish(pending.row.id, text)} onCancel={cancel} />
        ))}
    </Panel>
  )
}

// ---------------------------------------------------------------------------
// Audit & policy
// ---------------------------------------------------------------------------

function AuditEntry({ r }: { r: AuditRow }) {
  const diff = r.before != null || r.after != null
  return (
    <li className="mb-4 last:mb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <Chip tone="neutral">{actorLabel(r.actorPersona)}</Chip>
        <span className="font-medium text-foreground">{r.action}</span>
        <span className="text-muted">
          {r.entity} #{r.entityId}
        </span>
        <span className="num text-muted">{fmtDateTime(r.at)}</span>
        <span className="num text-faint" title={r.rowHash}>
          #{r.id} · {hashPrefix(r.rowHash)}
        </span>
      </div>
      {r.reason && <p className="mt-1 text-xs text-muted">{r.reason}</p>}
      {r.actorNote && <p className="mt-0.5 text-2xs text-faint">{r.actorNote}</p>}
      {diff && (
        <details className="mt-1">
          <summary className="cursor-pointer text-2xs text-muted hover:text-foreground">before / after</summary>
          <pre className="num mt-1 max-w-full overflow-x-auto rounded bg-surface-2 px-2 py-1.5 text-2xs text-foreground">{JSON.stringify({ before: r.before, after: r.after }, null, 1)}</pre>
        </details>
      )}
    </li>
  )
}

function AuditPanel({ view }: { view: BookView }) {
  const rows = view.audit.rows
  const [entity, setEntity] = useState('')
  const entities = auditEntities(rows)
  const shown = rows.filter((r) => !entity || r.entity === entity).sort((a, b) => b.id - a.id)
  const chip = chainChip(view.audit.verify)
  const latest = rows.map((r) => r.at).sort().at(-1) ?? null
  return (
    <Panel
      title="Audit trail"
      eyebrow={`${fmtNum(rows.length, 0)} entries · append-only (SQLite triggers) · hash-chained`}
      actions={
        <>
          <Chip tone={chip.tone} title={view.audit.verify?.head ?? undefined}>
            {chip.text}
          </Chip>
          <span className="inline-block w-40">
            <Select aria-label="Entity" value={entity} onChange={(e) => setEntity(e.target.value)} className="py-1 text-xs">
              <option value="">All entities</option>
              {entities.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </Select>
          </span>
        </>
      }
      provenance={{ source: 'proc_audit_log · GET /audit/verify recomputes the chain on every read', asOf: latest, note: 'Newest first' }}
    >
      {shown.length === 0 ? (
        <EmptyState compact title="No audit entries">
          Every write (seed, override, transition, policy version) appends a hash-chained row here.
        </EmptyState>
      ) : (
        <ol className="max-h-[36rem] overflow-y-auto border-l border-border pl-4">
          {shown.map((r) => (
            <AuditEntry key={r.id} r={r} />
          ))}
        </ol>
      )}
    </Panel>
  )
}

function DoaTable({ policy }: { policy: PolicyView }) {
  const limit = (ladder: 'physical' | 'derivative', persona: Persona) => policy.limits.find((l) => l.ladder === ladder && l.persona === persona)
  const doa = policy.policy.doa
  return (
    <section>
      <h3 className="label mb-1">Delegation of authority</h3>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <caption className="sr-only">Delegation-of-authority limits per persona and ladder</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="label px-2 py-1.5 text-left font-medium">
                Persona
              </th>
              <th scope="col" className="label px-2 py-1.5 text-right font-medium">
                Physical
              </th>
              <th scope="col" className="label px-2 py-1.5 text-right font-medium">
                Derivative & FX
              </th>
            </tr>
          </thead>
          <tbody>
            {PERSONAS.map((p) => {
              const ph = limit('physical', p)
              const dv = limit('derivative', p)
              return (
                <tr key={p} className="border-b border-border/60 last:border-0">
                  <td className="px-2 py-1.5">{PERSONA_LABEL[p]}</td>
                  <td className="num px-2 py-1.5 text-right">{ph ? limitText(ph.limitPhp, ph.limitUsd) : '—'}</td>
                  <td className="num px-2 py-1.5 text-right">{dv ? limitText(dv.limitPhp, dv.limitUsd) : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
        {policy.fxRate != null ? (
          <>
            <span>USD equivalents at</span>
            <ModeledFigure value={`${fmtNum(policy.fxRate, 3)} ₱/$`} state="modeled" derivationId={FX_BUDGET_DERIVATION_ID} />
            <span>· {policy.fxSource}</span>
          </>
        ) : (
          <span>No USD equivalents: {policy.fxSource}</span>
        )}
      </p>
      <p className="mt-1 text-2xs text-muted">
        A policy breach routes to {PERSONA_LABEL[doa.breachRoutesTo]} regardless of size. {doa.note}
      </p>
    </section>
  )
}

function BandsTable({ policy, asset }: { policy: PolicyView; asset: AssetId }) {
  const [picked, setPicked] = useState<ProcCommodityId | null>(null)
  const line = picked ?? commoditiesForAsset(asset)[0] ?? PROC_COMMODITY_IDS[0]
  const rows = bandRows(policy.policy, line)
  const spec = PROC_COMMODITIES[line]
  return (
    <section>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="label">Coverage corridor · % of the P50 requirement</h3>
        <label className="flex items-center gap-2 text-2xs text-muted">
          Line
          <span className="inline-block w-56">
            <Select aria-label="Policy line" value={line} onChange={(e) => setPicked(e.target.value as ProcCommodityId)} className="py-1 text-xs">
              {PROC_COMMODITY_IDS.map((l) => (
                <option key={l} value={l}>
                  {PROC_COMMODITIES[l].label}
                </option>
              ))}
            </Select>
          </span>
        </label>
      </div>
      <p className="mb-1.5 text-2xs text-muted">
        Price basis: {PRICE_BASIS_LABEL[spec.priceBasis]}
        {rows.some((r) => r.band?.commodity === line) ? ' · line-specific override bands' : ' · generic bands of the price basis'}. The hard P10 cap lowers the maximum where it binds.
      </p>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <caption className="sr-only">Coverage bands per horizon bucket for {spec.label}</caption>
          <thead>
            <tr className="border-b border-border">
              {['Bucket', 'Min', 'Target', 'Max', 'Approver', 'Instruments', 'Note'].map((h, i) => (
                <th key={h} scope="col" className={`label px-2 py-1.5 font-medium ${i >= 1 && i <= 3 ? 'text-right' : 'text-left'}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ bucket, band }) => (
              <tr key={bucket} className="border-b border-border/60 last:border-0">
                <td className="num px-2 py-1.5">{bucket}</td>
                <td className="num px-2 py-1.5 text-right">{band ? `${fmtNum(band.minPct, 0)}%` : '—'}</td>
                <td className="num px-2 py-1.5 text-right">{band ? `${fmtNum(band.targetPct, 0)}%` : '—'}</td>
                <td className="num px-2 py-1.5 text-right">{band ? `${fmtNum(band.maxPct, 0)}%` : '—'}</td>
                <td className="px-2 py-1.5">{band ? PERSONA_SHORT[band.approver] : '—'}</td>
                <td className="px-2 py-1.5 text-muted">{band ? band.allowedInstruments.map((i) => POLICY_INSTRUMENT_LABEL[i]).join(', ') : '—'}</td>
                <td className="px-2 py-1.5 text-2xs text-muted">{band?.note ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function HardRulesList({ policy }: { policy: PolicyView }) {
  const rules = policy.policy.hardRules
  return (
    <section>
      <h3 className="label mb-1">Hard rules</h3>
      <ul className="space-y-1 text-xs">
        <li className="flex flex-wrap items-center gap-2">
          <Chip tone="neutral">Hard rule</Chip>
          <span>Price-protected cover ≤ P10 requirement (capAtP10) — never editable.</span>
        </li>
        {RULES.map((r) => (
          <li key={r.key} className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-foreground">{r.label.replace(/\s*\(.*\)$/, '')}</span>
            <span className="num">{ruleText(rules, r)}</span>
            <span className="text-2xs text-muted">{r.hint}</span>
          </li>
        ))}
        <li className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-foreground">CFaR95 cap (% of 12-month spend)</span>
          <span className="num">{rules.cfar95MaxPctOfSpend == null ? 'not set' : fmtPct(rules.cfar95MaxPctOfSpend, 0)}</span>
        </li>
      </ul>
    </section>
  )
}

function CeilingsTable({ policy }: { policy: PolicyView }) {
  const lines = ceilingLines(policy.policy)
  return (
    <section>
      <h3 className="label mb-1">Hedge ceilings</h3>
      {lines.length === 0 ? (
        <p className="text-xs text-muted">No hedge ceiling is set on any line.</p>
      ) : (
        <ul className="space-y-1.5 text-xs">
          {lines.map((l) => {
            const c = policy.policy.hedgeCeilingPct[l]!
            return (
              <li key={l} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-foreground">{PROC_COMMODITIES[l].label}</span>
                <span className="num">≤ {fmtNum(c.pct, 0)}% of requirement</span>
                <Chip tone={c.basis === 'disclosed' ? 'strong' : 'watch'}>{c.basis === 'disclosed' ? 'hedge ceiling (disclosed)' : 'proposal'}</Chip>
                {c.includesPhysicalForwards && <span className="text-2xs text-muted">the disclosed figure counts physical forwards too; the engine measures the derivative share</span>}
                <span className="block w-full text-2xs text-muted">{c.source}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function PolicyPanel({ view, asset }: { view: BookView; asset: AssetId }) {
  const p = view.policy
  return (
    <Panel
      title="Policy (read-only)"
      eyebrow={`Version ${fmtNum(p.version, 0)} · set ${fmtDate(p.setAt)} by ${p.setBy}${p.note ? ` · ${p.note}` : ''}`}
      actions={
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <Link to="/settings" className="text-brand underline underline-offset-2">
            Edit in Settings → Procurement policy
          </Link>
          <span className="text-2xs text-muted">admin PIN</span>
        </span>
      }
      provenance={{ source: 'proc_policy_versions (append-only; approvals reference the exact version)', asOf: p.setAt, modeled: p.fxRate != null, note: 'Limits are illustrative until calibrated with the client treasury' }}
    >
      <div className="space-y-5">
        <DoaTable policy={p} />
        <BandsTable policy={p} asset={asset} />
        <HardRulesList policy={p} />
        <CeilingsTable policy={p} />
        <p className="text-2xs text-muted">{p.policy.note}</p>
      </div>
    </Panel>
  )
}

export function GovernanceTab({ view, asset }: { view: BookView; asset: AssetId }) {
  // items-start: each panel takes its own height (the audit trail no longer stretches to the policy's).
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <AuditPanel view={view} />
      <PolicyPanel view={view} asset={asset} />
    </div>
  )
}
