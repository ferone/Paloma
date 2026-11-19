import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { isModuleDisabled } from '@shared/api'
import { PERSONA_LABEL, type Origin, type ProcAction, type ProcCommodityId } from '@shared/procurement'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, reachableCoverage, type StrategyBacktestResult } from '@shared/procurement/strategy'
import type { ApprovalRow, CfarSide, CoverageGapRow, FxMode, LandedCostView, OriginComparisonRow, RecommendationView, StrategyView } from '@shared/procurement-views'
import type { AssetId } from '@shared/universe'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { ChartEmpty, ChartLegend, SeasonalPattern, TimeSeriesChart, Waterfall, monthLabel } from '../../../charts'
import { fmtDate, fmtKt, fmtNum, fmtPct, fmtPerTonne, fmtPhp, fmtPhpCompact, fmtUsd } from '../../../design/format'
import { ASSET_COLOR, PALETTE } from '../../../design/tokens'
import { Button, Chip, DataTable, EmptyState, ErrorNote, Field, NotConfiguredState, Panel, PanelSkeleton, Segmented, Stat, Textarea, isNotConfigured, type Column } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { strategySummary } from '../../assistant/summaries-procurement'
import { procErrorMessage, useStrategy, useSubmitRecommendation, useTransition as useApprovalTransition } from '../api'
import { RangeBars } from '../components/RangeBars'
import { RecommendationCard } from '../components/RecommendationCard'
import { WindowCalendar } from '../components/WindowCalendar'
import { WindowCheck } from '../components/WindowCheck'
import { useDerivation } from '../components/derivation-context'
import { ACTION_LABEL } from '../components/units'
import { usePersona, useProcurementAsset } from '../hooks'
import { ScrollTabs } from '../ProcurementLayout'
import { STRATEGY_TABS, tabItems, type StrategyTab } from '../tabs'
import { provenanceNotes } from './book-helpers'
import { chartDates, codeSpans, lineLabel } from './outlook-helpers'
import { policyChip } from './overview-helpers'
import * as h from './strategy-helpers'
import { PlanTab } from './StrategyPlan'

// The Strategy page: Windows & actions (the purchase-window calendar with its gated signals, the
// recommendations per line with their validation and forecast lines, the coverage gap, the seasonal
// pattern), Landed cost (the waterfall at the FX picked, the origins, the feed-wheat substitution
// monitor) and Evidence (the decision backtest per line, cost at risk before and after the proposed
// actions). The layout owns the header and the commodity switch; the page is a pure function of the
// served StrategyView, read through strategy-helpers. Decisions: (1) every state is the view's own
// structure — no run (`runId == null`) says decision 16's sentence on every tab, and a block the
// view serves null is an explicit sentence, never a blank axis; (2) the validation line of a card
// is decision 2's — the strategy backtest as the run read it (the card's own chip) where no forecast
// tilt applies — and sits apart from the server's forecast line ('No forecast tilt: futures wins at
// h5'); both stay visible under the card, whose own evidence list shows three items, and so do the
// tonnes awaiting approval (decision 20's chip: the gap table shows the ladder as booked, the card
// counts them) and the policy rows that change nothing, worded '<Rule>: <reason>' (the card itself
// prints only the clips that changed the tonnes); (3) a binding clip, tonnes, an approval or an
// action keep a card on screen, the rest fold as 'N months inside policy' — the fold names its months
// awaiting approval while closed — and the Overview's #rec-<id> link opens the fold it lands in; (4)
// the panels that describe one line (calendar, gap, landed, backtest) name it, and each line's cards
// name their own run, so a multi-line asset never reads one line's figures or run as another's; (5)
// server text wraps anywhere (a long unbroken token never widens a phone screen) except inside
// tables, which scroll in their own box.

/** A sentence whose backtick spans are commands, rendered as code. */
function Sentence({ text }: { text: string }) {
  return (
    <>
      {codeSpans(text).map((part, i) =>
        part.code ? (
          <code key={i} className="num rounded bg-surface-2 px-1 py-px text-foreground">
            {part.text}
          </code>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  )
}

/** The run's notes: one inline, several behind a disclosure. */
function ServerNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  const list = (
    <ul aria-label="Run notes" className="space-y-0.5">
      {notes.map((n, i) => (
        <li key={i}>
          <Sentence text={n} />
        </li>
      ))}
    </ul>
  )
  if (notes.length === 1) return <div className="basis-full text-2xs">{list}</div>
  return (
    <details className="basis-full text-2xs">
      <summary className="cursor-pointer hover:text-foreground">Run notes ({notes.length})</summary>
      <div className="mt-1">{list}</div>
    </details>
  )
}

function NoRunState() {
  return (
    <EmptyState compact title={h.NO_RUN_TITLE}>
      <Sentence text={h.NO_RUN_TEXT} />
    </EmptyState>
  )
}

/** The strip under the page tabs: the lines, the as-of, the run (or decision 16's sentence), the policy version and the server's notes. */
function StrategyStrip({ view }: { view: StrategyView }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
      <span className="label">{h.linesText(view)}</span>
      <span>
        As of <span className="num text-foreground">{fmtDate(view.asOf)}</span>
      </span>
      {h.hasRun(view) ? <span className="num">{h.runsText(view)}</span> : <Chip tone="watch">{h.NO_RUN_TITLE}</Chip>}
      <span className="num">policy v{view.policyVersion}</span>
      {!h.hasRun(view) && (
        <p className="basis-full text-foreground">
          <Sentence text={h.NO_RUN_LINE} />
        </p>
      )}
      <ServerNotes notes={provenanceNotes(view.provenance.note)} />
    </div>
  )
}

// ── Windows & actions ───────────────────────────────────────────────────────

function WindowsPanel({ view, onSelectMonth }: { view: StrategyView; onSelectMonth: (month: string) => void }) {
  const carry = h.carryText(view.carry)
  return (
    <Panel density="dense" title="Purchase windows — next 12 months" eyebrow={`${lineLabel(view.line)} · score per signal, weighted into the attractiveness`} provenance={{ source: view.provenance.source, asOf: view.asOf, modeled: true }}>
      <WindowCalendar calendar={view.calendar} onSelectMonth={onSelectMonth} />
      {carry && (
        <p className="mt-2 text-xs text-muted">
          <span className="label mr-1.5">Carry</span>
          {carry}
          {view.carry?.asOf && <span className="text-faint"> · {fmtDate(view.carry.asOf)}</span>}
          {view.carry?.modeled && (
            <Chip tone="modeled" className="ml-1.5">
              Modeled
            </Chip>
          )}
        </p>
      )}
    </Panel>
  )
}

/** The inline form of a governance action on a card: Send to committee (a note, optional) posts the recommendation; any other action is a transition of its approval with a reason, as on Book › Approvals. */
function ActionForm({ rec, action, onDone, onCancel }: { rec: RecommendationView; action: ProcAction; onDone: (text: string) => void; onCancel: () => void }) {
  const persona = usePersona()
  const submit = useSubmitRecommendation()
  const transition = useApprovalTransition()
  const [text, setText] = useState('')
  const fromRecommendation = action === 'submit' && rec.approvalId == null
  const busy = submit.isPending || transition.isPending
  const error = fromRecommendation ? submit.error : transition.error
  const needsReason = !fromRecommendation
  const label = ACTION_LABEL[action]
  const what = `${RECOMMENDATION_ACTION_LABEL[rec.action]} ${fmtKt(rec.sizeT)} ${lineLabel(rec.line)} ${monthLabel(rec.deliveryMonth)}`
  const go = (e: FormEvent) => {
    e.preventDefault()
    if (busy || (needsReason && !text.trim())) return
    const sent = (row: ApprovalRow) => onDone(`${label}: approval #${row.id} (${row.title}) — ${row.state}, requires ${PERSONA_LABEL[row.requiredTier] ?? row.requiredTier}. The card refreshes from the server.`)
    if (fromRecommendation) submit.mutate({ recommendationId: rec.id, note: text.trim() || null }, { onSuccess: sent })
    else if (rec.approvalId != null) transition.mutate({ id: rec.approvalId, action, body: { reason: text.trim() } }, { onSuccess: sent })
  }
  return (
    <form onSubmit={go} aria-label={`${label}: recommendation ${rec.id}`} className="space-y-2 rounded-md border border-border bg-surface-2/50 p-3">
      <p className="text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted">
          {' '}
          · {what} · as {PERSONA_LABEL[persona]}
        </span>
      </p>
      <Field label={fromRecommendation ? 'Note (optional)' : 'Reason'} hint={fromRecommendation ? 'Drafts the contract or hedge, submits it for approval and records the decision, in one step' : 'Required: recorded on the hash-chained audit trail with the persona'}>
        <Textarea aria-label={fromRecommendation ? 'Note' : 'Reason'} autoFocus rows={2} className="min-h-0" value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
      </Field>
      {error != null && <ErrorNote error={new Error(procErrorMessage(error))} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy || (needsReason && !text.trim())}>
          Confirm
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <span className="text-2xs text-muted">The server re-checks the run, the policy and the authority before writing.</span>
      </div>
    </form>
  )
}

interface CardControls {
  active: { id: number; action: ProcAction } | null
  done: { id: number; text: string } | null
  start: (id: number, action: ProcAction) => void
  cancel: () => void
  finish: (id: number, text: string) => void
}

/**
 * A card with what it does not show itself (decisions 2, 10 and 20): its validation and forecast lines,
 * the tonnes its month counts as cover while they await approval or their futures fixing (chips that
 * would sit behind the card's three evidence rows), and the policy rows that change nothing
 * ('Authority: …', 'Release blackout: …'); then the action form when open and the outcome. The card is
 * handed only the clips that changed the tonnes, which it prints as 'Clipped by …: before → after'.
 */
function CardBlock({ r, backtest, ctl, anchor = true }: { r: RecommendationView; backtest: StrategyView['backtest']; ctl: CardControls; anchor?: boolean }) {
  const forecast = h.forecastNote(r)
  const awaiting = h.awaitingText(r)
  const unfixed = h.unfixedText(r)
  const policy = h.policyNotes(r)
  const card = policy.length > 0 ? { ...r, clips: r.clips.filter(h.bindingClip) } : r
  const open = ctl.active?.id === r.id ? ctl.active : null
  // One grid for both lists, so their terms share a column (each list spans it as a subgrid).
  return (
    <div id={anchor ? `rec-${r.id}` : undefined} className="min-w-0 scroll-mt-24 space-y-2">
      <RecommendationCard recommendation={card} onAction={(a) => ctl.start(r.id, a)} pending={open != null} />
      <div className="ml-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-l-2 border-border pl-3 text-xs">
        <dl className="col-span-2 grid grid-cols-subgrid gap-y-1" aria-label={`Validation of recommendation ${r.id}`}>
          <dt className="label pt-px">Validation</dt>
          <dd className="text-foreground">
            <Sentence text={h.validationNote(r, backtest)} />
          </dd>
          {forecast && (
            <>
              <dt className="label pt-px">Forecast</dt>
              <dd className="text-muted">{forecast}</dd>
            </>
          )}
        </dl>
        {(awaiting || unfixed || policy.length > 0) && (
          <dl className="col-span-2 grid grid-cols-subgrid gap-y-1" aria-label={`Cover and policy of recommendation ${r.id}`}>
            {awaiting && (
              <>
                <dt className="label pt-px">In approval</dt>
                <dd className="text-foreground">
                  <span>{awaiting}</span> <span className="text-muted">— {h.AWAITING_NOTE}</span>
                </dd>
              </>
            )}
            {unfixed && (
              <>
                <dt className="label pt-px">On basis</dt>
                <dd className="text-foreground">{unfixed}</dd>
              </>
            )}
            {policy.map((p) => (
              <Fragment key={p.rule}>
                <dt className="label pt-px">{p.label}</dt>
                <dd className="text-muted">{p.reason}</dd>
              </Fragment>
            ))}
          </dl>
        )}
      </div>
      <WindowCheck recommendationId={r.id} action={r.action} />
      {open && <ActionForm rec={r} action={open.action} onCancel={ctl.cancel} onDone={(text) => ctl.finish(r.id, text)} />}
      {ctl.done?.id === r.id && (
        <p role="status" className="text-xs text-foreground">
          {ctl.done.text}
        </p>
      )}
    </div>
  )
}

/** One folded month in one line: its month, action, cover against target, the tonnes it counts as cover while they await approval (decision 20) or their futures fixing, and the server's sentence. */
function FoldedRow({ r }: { r: RecommendationView }) {
  const awaiting = h.awaitingText(r)
  const unfixed = h.unfixedText(r)
  return (
    <li id={`rec-${r.id}`} className="min-w-0 scroll-mt-24 py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="num text-foreground">{monthLabel(r.deliveryMonth)}</span>
        <span className="font-medium text-foreground">{RECOMMENDATION_ACTION_LABEL[r.action]}</span>
        <span className="text-muted">
          cover {h.pctText(r.coverage.current)} · target {h.pctText(reachableCoverage(r.coverage).target, 0)} · corridor {h.pctText(reachableCoverage(r.coverage).min, 0)}–{h.pctText(r.coverage.max, 0)}
        </span>
      </div>
      {awaiting && (
        <p className="mt-0.5 text-xs text-foreground">
          <span>{awaiting}</span> <span className="text-muted">— {h.AWAITING_NOTE}</span>
        </p>
      )}
      {unfixed && <p className="mt-0.5 text-xs text-foreground">{unfixed}</p>}
      <p className="mt-0.5 text-2xs text-muted">{r.text}</p>
    </li>
  )
}

/** A later action month in one line — month, action, tonnes, instrument, confidence, approver, its approval when linked — opening into its full card. */
function CompactCard({ r, backtest, ctl, open, onToggle }: { r: RecommendationView; backtest: StrategyView['backtest']; ctl: CardControls; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <li className="min-w-0">
      <details id={`rec-${r.id}`} className="scroll-mt-24" open={open || ctl.active?.id === r.id} onToggle={(e) => onToggle(e.currentTarget.open)}>
        <summary className="cursor-pointer px-3 py-2 text-xs text-muted hover:text-foreground">
          <span className="num text-foreground">{monthLabel(r.deliveryMonth)}</span> <span className="font-medium text-foreground">{RECOMMENDATION_ACTION_LABEL[r.action]}</span>{' '}
          <span className="num text-foreground">{fmtKt(r.sizeT)}</span> · {STRATEGY_INSTRUMENT_LABEL[r.instrument]} · {r.confidence} confidence · approver {PERSONA_LABEL[r.requiredTier]}
          {r.approvalId != null && <span className="text-foreground"> · approval #{r.approvalId}{r.state ? ` ${r.state}` : ''}</span>}
        </summary>
        <div className="px-3 pb-3">
          <CardBlock r={r} backtest={backtest} ctl={ctl} anchor={false} />
        </div>
      </details>
    </li>
  )
}

function ActionsPanel({
  view,
  groups,
  openFolds,
  onFold,
  openCards,
  onCard,
}: {
  view: StrategyView
  groups: h.CardGroup[]
  openFolds: ReadonlySet<ProcCommodityId>
  onFold: (line: ProcCommodityId, open: boolean) => void
  openCards: ReadonlySet<number>
  onCard: (id: number, open: boolean) => void
}) {
  const [active, setActive] = useState<CardControls['active']>(null)
  const [done, setDone] = useState<CardControls['done']>(null)
  const ctl: CardControls = {
    active,
    done,
    start: (id, action) => {
      setDone(null)
      setActive({ id, action })
    },
    cancel: () => setActive(null),
    finish: (id, text) => {
      setActive(null)
      setDone({ id, text })
    },
  }
  const multi = groups.length > 1
  let body: ReactNode
  if (!h.hasRun(view)) body = <NoRunState />
  else if (view.recommendations.length === 0)
    body = (
      <EmptyState compact title="No recommendation served">
        Run #{view.runId} holds no recommendation for {h.linesText(view)}.
      </EmptyState>
    )
  else
    body = (
      <div className="space-y-5">
        {groups.map((g) => {
          // closed, the fold still names the months whose cover counts tonnes not booked yet
          const foldNotes = [h.foldAwaitingText(g.folded), h.foldUnfixedText(g.folded)].filter((x): x is string => x != null)
          return (
            <section key={g.line} aria-label={`Recommendations, ${g.label}`} className="min-w-0 space-y-3">
              {multi && (
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h3 className="label text-foreground">{g.label}</h3>
                  {g.runId != null && <span className="num text-2xs text-muted">run #{g.runId}</span>}
                </div>
              )}
              {g.shown.length === 0 && g.folded.length === 0 && <p className="text-xs text-muted">No recommendation for {g.label} in this view.</p>}
              {g.shown.slice(0, h.FEATURED_CARDS).map((r) => (
                <CardBlock key={r.id} r={r} backtest={view.backtest} ctl={ctl} />
              ))}
              {g.shown.length > h.FEATURED_CARDS && (
                <ul aria-label={`Later months, ${g.label}`} className="min-w-0 divide-y divide-border/60 rounded-md border border-border/70">
                  {g.shown.slice(h.FEATURED_CARDS).map((r) => (
                    <CompactCard key={r.id} r={r} backtest={view.backtest} ctl={ctl} open={openCards.has(r.id)} onToggle={(o) => onCard(r.id, o)} />
                  ))}
                </ul>
              )}
              {g.folded.length > 0 && (
                <details open={openFolds.has(g.line)} onToggle={(e) => onFold(g.line, e.currentTarget.open)} className="min-w-0 rounded-md border border-border/70">
                  <summary className="cursor-pointer px-3 py-2 text-xs text-muted hover:text-foreground">
                    <span className="font-medium text-foreground">{h.foldTitle(g.folded.length)}</span> · no tonnes to secure and no clip binding
                    {foldNotes.map((n) => (
                      <span key={n} className="text-foreground">
                        {' '}
                        · {n}
                      </span>
                    ))}
                  </summary>
                  <ul className="divide-y divide-border/60 px-3 pb-2 text-xs">
                    {g.folded.map((r) => (
                      <FoldedRow key={r.id} r={r} />
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )
        })}
      </div>
    )
  return (
    <Panel density="dense" title="Recommended actions" eyebrow="One per delivery month · sized inside the policy · routed to the authority that covers it" provenance={{ source: view.provenance.source, asOf: view.asOf, modeled: true }}>
      {body}
    </Panel>
  )
}

const GAP_COLUMNS: Column<CoverageGapRow>[] = [
  {
    key: 'month',
    header: 'Month',
    cell: (g) => (
      <span className="whitespace-nowrap">
        <span className="num text-foreground">{monthLabel(g.month)}</span> <span className="text-2xs text-faint">{g.bucket}</span>
      </span>
    ),
    sortValue: (g) => g.month,
  },
  { key: 'p50', header: 'P50', numeric: true, cell: (g) => <span className="whitespace-nowrap">{fmtKt(g.r50)}</span>, sortValue: (g) => g.r50 },
  { key: 'cover', header: 'Cover', numeric: true, cell: (g) => h.pctText(g.priceProtectedPct), sortValue: (g) => g.priceProtectedPct },
  {
    key: 'target',
    header: 'Target',
    numeric: true,
    // the reachable target the gap is measured to (the cards' reachableCoverage rule); the band's own beneath when the cap holds it
    cell: (g) => (
      <span className="whitespace-nowrap">
        {h.pctText(h.gapTargetPct(g), 0)}
        {h.capHoldsTarget(g) && <span className="block text-2xs text-faint">band {h.pctText(g.targetPct, 0)}</span>}
      </span>
    ),
    sortValue: (g) => h.gapTargetPct(g),
  },
  { key: 'corridor', header: 'Corridor', numeric: true, cell: (g) => <span className="whitespace-nowrap">{h.corridorText(g)}</span> },
  {
    key: 'cap',
    header: 'P10 cap',
    numeric: true,
    cell: (g) => (
      <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
        {h.pctText(g.p10CapPct, 0)}
        {h.gapCapped(g) && (
          <Chip tone="watch" title={`The P10 cap (${h.pctText(g.p10CapPct, 0)}) sits below the band maximum (${h.pctText(g.maxPct, 0)})`}>
            capped
          </Chip>
        )}
      </span>
    ),
    sortValue: (g) => g.p10CapPct,
  },
  {
    key: 'gap',
    header: 'Gap to target',
    numeric: true,
    cell: (g) => (
      <span className="whitespace-nowrap">
        {fmtKt(g.gapToTargetT)}
        {h.capTrimsGap(g) && <span className="block text-2xs text-faint">band {fmtKt(g.gapToBandTargetT)}</span>}
      </span>
    ),
    sortValue: (g) => g.gapToTargetT,
  },
  {
    key: 'status',
    header: 'Status',
    cell: (g) => {
      const chip = policyChip(g.status)
      return <Chip tone={chip.tone}>{chip.label}</Chip>
    },
  },
]

function GapPanel({ view }: { view: StrategyView }) {
  return (
    <Panel density="dense" title="Coverage gap vs ladder" eyebrow={`${lineLabel(view.line)} · price-protected cover as % of P50`} provenance={{ source: `coverage ladder, policy v${view.policyVersion}`, asOf: view.asOf }}>
      <DataTable dense columns={GAP_COLUMNS} rows={view.coverageGap} rowKey={(g) => g.month} caption={`Coverage gap per month, ${lineLabel(view.line)}`} empty="No coverage month served for this line (no requirement rows)." />
      <p className="mt-2 text-2xs text-muted">{h.GAP_NOTE}</p>
    </Panel>
  )
}

const WINDOW_COLUMNS: Column<h.WindowRow>[] = [
  { key: 'span', header: 'Window', cell: (w) => <span className="num whitespace-nowrap text-foreground">{w.span}</span> },
  { key: 'move', header: 'Mean price move', numeric: true, cell: (w) => w.move },
  { key: 'won', header: 'Won', numeric: true, cell: (w) => w.won },
  { key: 'years', header: 'Seasons', numeric: true, cell: (w) => w.years },
  { key: 'oos', header: 'Walk-forward', cell: (w) => <Chip tone={w.oos === 'passed' ? 'strong' : 'neutral'}>{w.oos}</Chip> },
]

function SeasonalPanel({ view }: { view: StrategyView }) {
  const block = view.seasonal
  if (!block)
    return (
      <Panel density="dense" title="Seasonal pattern" eyebrow={lineLabel(view.line)}>
        <ChartEmpty height={140}>
          <span className="block min-w-0 px-3 text-center">{h.noSeasonalText(view)}</span>
        </ChartEmpty>
      </Panel>
    )
  const { rows, hidden } = h.seasonalWindows(block)
  const status = h.seasonalStatus(block)
  return (
    <Panel density="dense" title="Seasonal pattern" eyebrow={`${lineLabel(view.line)} · ${block.unit}`} provenance={{ source: block.provenance.source, asOf: block.provenance.asOf }}>
      {h.seasonalDrawable(block) ? (
        <SeasonalPattern envelope={block.envelope} current={block.current} monthTicks={block.monthTicks} color={ASSET_COLOR[view.asset]} yFormat={(v) => fmtNum(v, 1)} height={220} smoothDays={7} />
      ) : (
        <ChartEmpty height={120}>
          <span className="block min-w-0 px-3 text-center">{h.sparseSeasonalText(block)}</span>
        </ChartEmpty>
      )}
      <div className="mt-3">
        <DataTable dense columns={WINDOW_COLUMNS} rows={rows} rowKey={(w) => w.key} caption="Seasonal windows of the series" empty="The quant engine lists no seasonal window for this series." />
      </div>
      <p className="mt-2 text-2xs text-muted">
        {hidden > 0 && `${hidden} more ${hidden === 1 ? 'window' : 'windows'} not listed. `}
        The windows are the quant engine’s, found on prior seasons; the mean move is the price’s own, so a negative figure is a fall into the window. {status ? `Instrument walk-forward (seasonal-window strategy): ${status}` : 'Each window carries its walk-forward status'} — a window feeds the seasonal signal only when it passed.
      </p>
    </Panel>
  )
}

function WindowsTab({ view }: { view: StrategyView }) {
  const hashId = h.recIdFromHash(useLocation().hash)
  const groups = useMemo(() => h.cardGroups(view), [view])
  const foldOf = (id: number | null): ProcCommodityId | null => (id == null ? null : (groups.find((g) => g.folded.some((r) => r.id === id))?.line ?? null))
  // A later action month is a one-line row (FEATURED_CARDS): reaching its card opens the row.
  const isCompact = (id: number | null): boolean => id != null && groups.some((g) => g.shown.slice(h.FEATURED_CARDS).some((r) => r.id === id))
  // The card to bring into view: the hash's on arrival, then each month picked in the calendar (seq: picking the same month again scrolls again).
  const [target, setTarget] = useState<{ id: number; seq: number } | null>(hashId == null ? null : { id: hashId, seq: 0 })
  const [openFolds, setOpenFolds] = useState<ReadonlySet<ProcCommodityId>>(() => {
    const line = foldOf(hashId)
    return new Set(line ? [line] : [])
  })
  const [openCards, setOpenCards] = useState<ReadonlySet<number>>(() => new Set(hashId != null && isCompact(hashId) ? [hashId] : []))
  const onCard = (id: number, open: boolean) =>
    setOpenCards((s) => {
      if (s.has(id) === open) return s
      const next = new Set(s)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  useEffect(() => {
    if (target != null) document.getElementById(`rec-${target.id}`)?.scrollIntoView?.({ block: 'start' })
  }, [target])
  const onFold = (line: ProcCommodityId, open: boolean) =>
    setOpenFolds((s) => {
      if (s.has(line) === open) return s
      const next = new Set(s)
      if (open) next.add(line)
      else next.delete(line)
      return next
    })
  const onSelectMonth = (month: string) => {
    const r = view.recommendations.find((x) => x.line === view.line && x.deliveryMonth === month)
    if (!r) return
    const line = foldOf(r.id)
    if (line) onFold(line, true)
    if (isCompact(r.id)) onCard(r.id, true)
    setTarget((t) => ({ id: r.id, seq: (t?.seq ?? 0) + 1 }))
  }
  return (
    <>
      <WindowsPanel view={view} onSelectMonth={onSelectMonth} />
      <ActionsPanel view={view} groups={groups} openFolds={openFolds} onFold={onFold} openCards={openCards} onCard={onCard} />
      <GapPanel view={view} />
      <SeasonalPanel view={view} />
    </>
  )
}

// ── Landed cost ─────────────────────────────────────────────────────────────

function LandedPanel({ view, landed, fx, onFx, onOrigin, refreshing }: { view: StrategyView; landed: LandedCostView; fx: FxMode; onFx: (m: FxMode) => void; onOrigin: (o: Origin) => void; refreshing: boolean }) {
  const drawer = useDerivation()
  const fxLeg = h.fxLegOf(landed)
  const modeled = landed.legs.some((l) => l.modeled)
  const sources = [...new Set(landed.legs.map((l) => l.source?.name).filter((s): s is string => !!s))]
  const budgetNotes = h.budgetNotes(provenanceNotes(view.provenance.note))
  return (
    <Panel
      density="dense"
      title="Landed cost build-up — CFR Manila to mill"
      eyebrow={`${lineLabel(landed.line)} · ${h.originName(landed.origin)} · PHP/t`}
      actions={
        <>
          {landed.origins.length > 1 && <Segmented ariaLabel="Origin" value={landed.origin} onChange={onOrigin} options={landed.origins.map((o) => ({ value: o, label: o }))} />}
          <Segmented ariaLabel="FX rate" value={fx} onChange={onFx} options={h.FX_OPTIONS} />
        </>
      }
      provenance={{ source: sources.length ? sources.join(' · ') : 'Landed-cost legs as served', asOf: landed.fx.asOf ?? view.asOf, modeled }}
    >
      <div className="min-w-0">
        <p className="text-xs text-muted">
          {h.fxRateText(landed)}
          {!refreshing && h.fxFellBack(fx, landed) && <span className="text-foreground">{` · asked ${h.FX_LABEL[fx].toLowerCase()}, served ${h.FX_LABEL[landed.fxMode]?.toLowerCase() ?? landed.fxMode}`}</span>}
        </p>
        <div className="mt-2">
          <Waterfall
            legs={landed.legs}
            total={landed.totalPhpT}
            currency="PHP"
            totalLabel="Landed PHP/t"
            refLine={landed.budgetPhpT != null ? { label: 'Budget', value: landed.budgetPhpT } : undefined}
            ariaLabel={`Landed cost build-up for ${lineLabel(landed.line)} from ${h.originName(landed.origin)} at the ${h.FX_LABEL[landed.fxMode]?.toLowerCase() ?? landed.fxMode} rate`}
            onSelectLeg={
              landed.legs.some((l) => l.derivationId)
                ? (_, leg) => {
                    if (leg.derivationId) drawer.open(leg.derivationId)
                  }
                : undefined
            }
          />
        </div>
        <ul className="mt-2 space-y-0.5 text-2xs text-muted">
          <li className="text-xs text-foreground">
            Landed {fmtPerTonne(landed.totalPhpT, 'PHP')}
            {landed.vatCreditable && landed.effectiveCostPhpT !== landed.totalPhpT && <span className="text-muted"> · cost of goods {fmtPerTonne(landed.effectiveCostPhpT, 'PHP')} with the VAT credited</span>}
            {landed.budgetPhpT != null ? <span className="text-muted"> · budget {fmtPerTonne(landed.budgetPhpT, 'PHP')}</span> : <span className="text-muted"> · {h.noBudgetText(landed.line)}: no budget line is drawn</span>}
          </li>
          {fxLeg && <li>{`${fxLeg.label}: ${fmtPerTonne(fxLeg.phpT, 'PHP')}${fxLeg.note ? ` — ${fxLeg.note}` : ''}`}</li>}
          {landed.tariff && <li>{`Duty ${landed.tariff.regime} ${fmtNum(landed.tariff.ratePct, Number.isInteger(landed.tariff.ratePct) ? 0 : 1)}%${landed.tariff.quotaBucket === 'in' ? ' in-quota' : landed.tariff.quotaBucket === 'out' ? ' out-of-quota' : ''} — ${landed.tariff.source}`}</li>}
          {budgetNotes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </div>
    </Panel>
  )
}

function originColumns(landed: LandedCostView): Column<OriginComparisonRow>[] {
  return [
    {
      key: 'origin',
      header: 'Origin',
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="text-foreground">{h.originName(r.origin)}</span>
          {r.origin === landed.origin && <Chip tone="brand">shown</Chip>}
          {r.unverified && <Chip tone="watch">unverified</Chip>}
        </span>
      ),
      sortValue: (r) => r.origin,
    },
    { key: 'fob', header: 'FOB $/t', numeric: true, cell: (r) => fmtUsd(r.fobUsdT, 1), sortValue: (r) => r.fobUsdT },
    {
      key: 'freight',
      header: 'Freight $/t',
      numeric: true,
      cell: (r) => (
        <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
          {fmtUsd(r.freightUsdT, 1)}
          {r.modeledLegs.includes('freight') && <Chip tone="modeled">Modeled</Chip>}
        </span>
      ),
      sortValue: (r) => r.freightUsdT,
    },
    { key: 'duty', header: 'Duty', cell: (r) => <span className="whitespace-nowrap">{h.dutyText(r, landed)}</span> },
    { key: 'landed', header: 'Landed ₱/t', numeric: true, cell: (r) => fmtPhp(r.landedPhpT, 0), sortValue: (r) => r.landedPhpT },
    { key: 'delta', header: 'Δ vs cheapest', numeric: true, cell: (r) => (r.deltaVsBestPhpT == null ? '—' : r.deltaVsBestPhpT === 0 ? 'cheapest' : `+${fmtPhp(r.deltaVsBestPhpT, 0)}`), sortValue: (r) => r.deltaVsBestPhpT },
    { key: 'note', header: 'Note', cell: (r) => <span className="text-2xs text-muted">{[r.note, ...r.missing.map((m) => `missing: ${m}`)].filter(Boolean).join(' · ') || '—'}</span> },
  ]
}

function OriginsPanel({ landed }: { landed: LandedCostView }) {
  const columns = useMemo(() => originColumns(landed), [landed])
  return (
    <Panel density="dense" title="Landed cost by origin" eyebrow={`${lineLabel(landed.line)} · at the ${h.FX_LABEL[landed.fxMode]?.toLowerCase() ?? landed.fxMode} rate · cash view (DDP mill)`}>
      <DataTable dense columns={columns} rows={landed.byOrigin} rowKey={(r) => r.origin} initialSort={{ key: 'landed', dir: 'asc' }} caption={`Landed cost by origin, ${lineLabel(landed.line)}`} empty="No origin is priced for this line." />
    </Panel>
  )
}

function SubstitutionPanel({ view }: { view: StrategyView }) {
  const s = view.substitution
  const title = 'Substitution monitor — feed wheat vs corn'
  if (!s)
    return (
      <Panel density="dense" title={title} eyebrow="Feed-energy pool · landed cost per unit of energy">
        <EmptyState compact title="No substitution view">
          Not one date of the last year prices both a corn and a feed-wheat landed cost; the run notes say which leg is missing.
        </EmptyState>
      </Panel>
    )
  const read = h.substitutionRead(s)
  const lp = h.lpState(s)
  const shadow = s.shadowPrices ?? []
  return (
    <Panel density="dense" title={title} eyebrow="Feed-energy pool · feed wheat landed ÷ corn landed" provenance={{ source: 'Landed cost of corn at its budget origin vs feed wheat at its own (cost of goods) · policy.substitution · species mix', asOf: s.current.asOf, modeled: true }}>
      <div className="min-w-0">
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
          <Stat size="sm" label="Current ratio" value={read.judged ? fmtNum(read.ratio, 3) : h.NOT_JUDGED} hint={read.judged ? `at ${fmtDate(s.current.asOf)}` : 'No landed price pair at the as-of'} />
          <div className="text-xs">
            <p className="font-medium text-foreground">{read.judged ? read.verdict : 'No verdict: the run notes name the leg that does not price at the as-of'}</p>
            <p className="mt-1 text-muted">
              {`Feed wheat is preferred for a species below its switch: poultry ${fmtNum(read.switches.poultry, 3)}, swine ${fmtNum(read.switches.swine, 3)} (ME ratio less the ${fmtPct(s.thresholds.hurdlePct, 1)} hurdle).`}
              {read.breakEven && ` With corn at ${fmtPerTonne(read.breakEven.cornPhpT, 'PHP')}, feed wheat wins below ${fmtPerTonne(read.breakEven.poultry, 'PHP')} for poultry and ${fmtPerTonne(read.breakEven.swine, 'PHP')} for swine.`}
            </p>
          </div>
        </div>
        {s.dates.length > 1 ? (
          <figure className="mt-3">
            <TimeSeriesChart
              dates={chartDates(s.dates)}
              series={[{ key: 'ratio', label: 'Feed wheat ÷ corn', values: s.ratio, color: ASSET_COLOR.wheat, width: 1.6 }]}
              refLines={[
                { value: read.switches.poultry, label: `Poultry switch ${fmtNum(read.switches.poultry, 3)}`, color: PALETTE.muted, dash: '4 3' },
                { value: read.switches.swine, label: `Swine switch ${fmtNum(read.switches.swine, 3)}`, color: PALETTE.muted, dash: '2 2' },
              ]}
              height={200}
              yFormat={(v) => fmtNum(v, 3)}
              ariaLabel={`Feed wheat over corn landed price ratio, ${s.dates.length} dates, against the poultry and swine switches`}
            />
            <ChartLegend
              items={[
                { label: 'Feed wheat ÷ corn landed', color: ASSET_COLOR.wheat },
                { label: 'Switch thresholds (ME ratio less the hurdle)', color: PALETTE.muted, dash: true },
              ]}
            />
          </figure>
        ) : (
          <ChartEmpty height={120}>Fewer than two priced dates: no ratio history to draw.</ChartEmpty>
        )}
        {lp ? (
          <EmptyState compact title={lp.title}>
            {lp.text}
          </EmptyState>
        ) : (
          <div className="mt-3">
            <DataTable
              dense
              columns={[
                { key: 'ingredient', header: 'Ingredient', cell: (r) => r.ingredient },
                { key: 'shadow', header: 'Shadow ₱/t', numeric: true, cell: (r) => fmtPhp(r.shadowPhpT, 0) },
                { key: 'breakEven', header: 'Break-even ₱/t', numeric: true, cell: (r) => fmtPhp(r.breakEvenPhpT, 0) },
                { key: 'binding', header: 'Binding', cell: (r) => (r.binding ? <Chip tone="watch">binding</Chip> : '—') },
              ]}
              rows={shadow}
              rowKey={(r) => r.ingredient}
              caption="Least-cost ration shadow prices"
            />
          </div>
        )}
      </div>
    </Panel>
  )
}

function LandedTab({ view, fx, onFx, onOrigin, refreshing }: { view: StrategyView; fx: FxMode; onFx: (m: FxMode) => void; onOrigin: (o: Origin) => void; refreshing: boolean }) {
  return (
    <>
      {view.landed ? (
        <>
          <LandedPanel view={view} landed={view.landed} fx={fx} onFx={onFx} onOrigin={onOrigin} refreshing={refreshing} />
          <OriginsPanel landed={view.landed} />
        </>
      ) : (
        <Panel density="dense" title="Landed cost build-up — CFR Manila to mill" eyebrow={lineLabel(view.line)}>
          <EmptyState compact title={`No landed cost for ${lineLabel(view.line)}`}>
            The line has no reference price to land: no waterfall and no origin comparison are built for it.
          </EmptyState>
        </Panel>
      )}
      {h.substitutionApplies(view.asset) && <SubstitutionPanel view={view} />}
    </>
  )
}

// ── Evidence ────────────────────────────────────────────────────────────────

const BACKTEST_COLUMNS: Column<StrategyBacktestResult>[] = [
  { key: 'strategy', header: 'Strategy', cell: (r) => <span className="text-foreground">{h.strategyLabel(r.strategy)}</span> },
  { key: 'achieved', header: 'Achieved ₱/t', numeric: true, cell: (r) => fmtPhp(r.achievedPhpPerT, 0), sortValue: (r) => r.achievedPhpPerT },
  { key: 'saving', header: 'Saving vs ratable [95% CI]', numeric: true, cell: (r) => <span className="whitespace-nowrap">{h.savingText(r)}</span>, sortValue: (r) => r.savingPhpPerT.mean },
  { key: 'beat', header: 'P(beat ratable)', numeric: true, cell: (r) => fmtPct(r.pBeatRatable, 0), sortValue: (r) => r.pBeatRatable },
  { key: 'worst', header: 'Worst 12 m ₱/t', numeric: true, cell: (r) => fmtPhp(r.worst12m, 0), sortValue: (r) => r.worst12m },
  { key: 'cfar', header: 'CFaR95 ₱/t', numeric: true, cell: (r) => fmtPhp(r.cfar95, 0), sortValue: (r) => r.cfar95 },
  { key: 'turnover', header: 'Turnover', numeric: true, cell: (r) => (r.turnover == null ? '—' : `${fmtNum(r.turnover, 1)}×`), sortValue: (r) => r.turnover },
]

function BacktestBlock({ state }: { state: h.BacktestState }) {
  if (state.kind === 'none')
    return (
      <EmptyState compact title={state.title}>
        <Sentence text={state.text} />
      </EmptyState>
    )
  const b = state.backtest
  const m = h.ladderModelOf(b)
  const regime = h.regimeChip(b.regimeRobust)
  return (
    <div className="min-w-0 space-y-3">
      <p className="text-xs text-muted">
        <span className="num text-foreground">
          {b.period.from} → {b.period.to}
        </span>{' '}
        · {fmtNum(b.nYears, 1)} years · identical modeled demand for every strategy
      </p>
      <DataTable dense columns={BACKTEST_COLUMNS} rows={b.results} rowKey={(r) => r.strategy} caption={`Decision backtest, ${lineLabel(b.line)}`} empty="No strategy result stored." />
      {/* Options program Stage 7: what the options strategy changed against the locks it replaced, paired month by month. */}
      <p className="text-xs text-muted" aria-label="Options in the backtest">
        <span className="label mr-1.5">Options</span>
        {b.options == null ? (
          'not in this backtest: re-run the strategy backtest (procurement.backtest, Decision backtest variant) to replay the options rule'
        ) : b.options.vsModelPhpT == null ? (
          b.options.note
        ) : (
          <>
            {b.options.vsFuturesPhpT && (
              <>
                the options themselves <span className="num text-foreground">{fmtPerTonne(b.options.vsFuturesPhpT.mean, 'PHP')}</span> against a futures lock of the same tranches (95% CI <span className="num">{fmtPhp(b.options.vsFuturesPhpT.ciLo, 0)} … {fmtPhp(b.options.vsFuturesPhpT.ciHi, 0)}</span>; positive = cheaper);{' '}
              </>
            )}
            {b.options.deferralPhpT && (
              <>
                deferring the physical to the last cell <span className="num">{fmtPerTonne(b.options.deferralPhpT.mean, 'PHP')}</span>;{' '}
              </>
            )}
            in all <span className="num">{fmtPerTonne(b.options.vsModelPhpT.mean, 'PHP')}</span> vs the ladder&rsquo;s locks · {b.options.calls} call and {b.options.collars} collar tranches over {b.options.months} delivery months · one price history · modeled
          </>
        )}
      </p>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Stat size="sm" label="Model tilt vs ratable" value={m ? fmtPerTonne(m.savingPhpPerT.mean, 'PHP') : '—'} hint={m ? `95% CI ${fmtPhp(m.savingPhpPerT.ciLo, 0)} … ${fmtPhp(m.savingPhpPerT.ciHi, 0)} (block bootstrap)` : 'No ladder_model row'} />
        <Stat size="sm" label="Permutation test" value={`p ${h.pText(h.permutationOf(b).p)}`} hint={h.permutationText(b)} />
        <div>
          <div className="label">Regimes</div>
          <div className="mt-1">
            <Chip tone={regime.tone}>{regime.label}</Chip>
          </div>
        </div>
      </div>
      {m && m.regimes.length > 0 && (
        <ul className="space-y-0.5 text-2xs text-muted" aria-label="Saving outside each regime">
          {m.regimes.map((g) => (
            <li key={g.name}>{`${g.name}: ${fmtNum(g.months, 0)} months; saving ex-regime ${g.savingExRegime == null ? 'not computed' : fmtPerTonne(g.savingExRegime, 'PHP')}`}</li>
          ))}
        </ul>
      )}
      {m && m.modeledComponents.length > 0 && (
        <details className="text-2xs text-muted">
          <summary className="cursor-pointer hover:text-foreground">Modeled legs ({m.modeledComponents.length}) — how each cost leg of the history was priced</summary>
          <p className="mt-1">{m.modeledComponents.join(', ')}.</p>
        </details>
      )}
      <p className="text-2xs text-muted">Point-in-time strips, walk-forward signals, costs, basis and FX included; the forecast tilt stays gated through the whole backtest. Timing alpha is shown with its interval: discipline and risk reduction come first.</p>
    </div>
  )
}

function BacktestPanel({ view }: { view: StrategyView }) {
  const lines = h.viewLines(view)
  const multi = lines.length > 1
  return (
    <Panel density="dense" title="Decision backtest — strategies on identical demand" eyebrow={multi ? h.linesText(view) : lineLabel(view.line)} provenance={{ source: view.backtest ? `proc_strategy_backtests · ${lineLabel(view.backtest.line)}, ${view.backtest.period.from} → ${view.backtest.period.to}` : 'proc_strategy_backtests', modeled: true }}>
      <div className="min-w-0 space-y-5">
        {lines.map((line) => (
          <section key={line} aria-label={`Decision backtest, ${lineLabel(line)}`} className="min-w-0 space-y-2">
            {multi && <h3 className="label text-foreground">{lineLabel(line)}</h3>}
            <BacktestBlock state={h.backtestState(view, line)} />
          </section>
        ))}
      </div>
    </Panel>
  )
}

/** The figures of one cost-at-risk side, in the page's compact format (the summary quotes the same calls). */
const CFAR_ROWS: readonly (readonly [string, (s: CfarSide) => string])[] = [
  ['Expected', (s) => fmtPhpCompact(s.expectedPhp)],
  ['P95', (s) => fmtPhpCompact(s.p95Php)],
  ['CFaR95', (s) => fmtPhpCompact(s.cfar95Php)],
  ['P(cost > budget)', (s) => (s.pOverBudget == null ? '—' : fmtPct(s.pOverBudget, 0))],
]

function CfarPanel({ view }: { view: StrategyView }) {
  const c = view.cfar
  const title = `Cost at risk — ${c ? `${fmtNum(c.horizonMonths, 0)} months` : '12 months'}, before and after the proposed actions`
  if (!c)
    return (
      <Panel density="dense" title={title} eyebrow={h.linesText(view)}>
        {h.hasRun(view) ? (
          <EmptyState compact title="No cost at risk served">
            The run serves no cost-at-risk block for {h.linesText(view)}.
          </EmptyState>
        ) : (
          <NoRunState />
        )}
      </Panel>
    )
  const sides = [
    { key: 'before', label: 'Before', s: c.before },
    { key: 'after', label: 'After the proposed actions', s: c.after },
  ]
  return (
    <Panel density="dense" title={title} eyebrow={h.linesText(view)} provenance={{ source: `${c.method} · ${fmtNum(c.nPaths, 0)} paths · seed ${c.seed}`, modeled: true }}>
      <div className="min-w-0">
        <dl className="grid max-w-xl grid-cols-[auto_repeat(2,minmax(0,1fr))] gap-x-4 gap-y-1 text-xs" aria-label="Cost at risk before and after">
          <dt />
          {sides.map((x) => (
            <dd key={x.key} className="label text-right">
              {x.label}
            </dd>
          ))}
          {CFAR_ROWS.map(([label, value]) => (
            <Fragment key={label}>
              <dt className="label pt-px">{label}</dt>
              {sides.map((x) => (
                <dd key={x.key} className="num text-right text-foreground">
                  {x.s ? value(x.s) : '—'}
                </dd>
              ))}
            </Fragment>
          ))}
        </dl>
        <div className="mt-3">
          <RangeBars rows={h.cfarRows(c)} budget={c.budgetPhp} format={fmtPhpCompact} />
        </div>
        <ul className="mt-2 space-y-0.5 text-2xs text-muted">
          {c.budgetPhp == null && <li className="text-foreground">{`${h.noBudgetText(view.line)} over the horizon: no budget line, and P(cost > budget) is not computed.`}</li>}
          {!c.after && <li>No after-side: the run proposes no tonnes to secure.</li>}
          {h.budgetNotes(provenanceNotes(view.provenance.note)).map((n, i) => (
            <li key={i}>{n}</li>
          ))}
          <li>Same seed and paths before and after: the proposed tonnes are added to the covered tonnes of their months.</li>
        </ul>
      </div>
    </Panel>
  )
}

function EvidenceTab({ view }: { view: StrategyView }) {
  return (
    <>
      <BacktestPanel view={view} />
      <CfarPanel view={view} />
    </>
  )
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function StrategyPage({ tab }: { tab: StrategyTab }) {
  const asset = useProcurementAsset()
  // The origin picked belongs to the asset it was picked on: another asset opens on its own default origin.
  const [picked, setPicked] = useState<{ asset: AssetId; origin: Origin } | null>(null)
  const [fx, setFx] = useState<FxMode>('spot')
  const origin = picked?.asset === asset ? picked.origin : null
  const q = useStrategy(asset, origin, fx)
  const served = h.isStrategyView(q.data) ? q.data : null
  // keepPreviousData keeps the last view while a switch refetches: another asset's view never shows under this one.
  const view = served && served.asset === asset ? served : null
  useAssistantContext(() => (view ? strategySummary(view, tab) : null), [view, tab])

  let body: ReactNode
  if (q.isPending || (served != null && view == null)) body = <PanelSkeleton rows={8} />
  else if (q.isError) {
    const data = (q.error as { response?: { data?: unknown } } | null)?.response?.data
    body = isModuleDisabled(data) ? <ModuleDisabledState module="procurement" /> : <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
  } else if (isNotConfigured(q.data)) body = <NotConfiguredState info={q.data} />
  else if (!view) body = <ErrorNote error={new Error('The server answered without a strategy view')} onRetry={() => q.refetch()} />
  else if (tab === 'windows') body = <WindowsTab view={view} />
  else if (tab === 'plan') body = <PlanTab view={view} />
  else if (tab === 'landed-cost') body = <LandedTab view={view} fx={fx} onFx={setFx} onOrigin={(o) => setPicked({ asset, origin: o })} refreshing={q.isFetching} />
  else body = <EvidenceTab view={view} />

  // Server text breaks anywhere rather than widen a phone screen; tables keep normal wrapping and scroll in their own box.
  return (
    <div className="min-w-0 space-y-4 wrap-anywhere [&_table]:wrap-normal">
      <ScrollTabs items={tabItems('/procurement/strategy', STRATEGY_TABS)} tight />
      {view && <StrategyStrip view={view} />}
      {body}
    </div>
  )
}
