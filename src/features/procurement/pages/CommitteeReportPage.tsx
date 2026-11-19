import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { isModuleDisabled } from '@shared/api'
import { PERSONA_LABEL, PROC_COMMODITIES, TIER_LABEL, figureState, type Derivation, type SourceRef } from '@shared/procurement'
import type { CommitteeReportView, RecommendationView, SkillCell } from '@shared/procurement-views'
import { useThemeOverride } from '../../../app/theme'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { CoverageLadder, Waterfall, monthLabel } from '../../../charts'
import { CoverageLadderLegend } from '../../../charts/CoverageLadder'
import { fmtDate, fmtNum, fmtPct, fmtPhpCompact, fmtPhpCompactSigned } from '../../../design/format'
import { signColor } from '../../../design/tokens'
import { useSettings } from '../../../store/settings-context'
import { Button, Chip, ErrorNote, NotConfiguredState, PanelSkeleton, isNotConfigured } from '../../../ui'
import { AiAnalyst } from '../../assistant/AiAnalyst'
import { useAssistantContext } from '../../assistant/context'
import {
  PPV_EMPTY_SENTENCE,
  committeeSixNumbers,
  committeeSummary,
  exposureFigures,
  isDemoReport,
  ladderOffCorridor,
  reportNoteHead,
  reportNotes,
  reportNotesUnder,
  reportReasonHeads,
  reportSentence,
  reportWindow,
  scorecardReason,
  sharedRunOf,
  skillContext,
  skillVerdict,
  type ReportFigure,
  type ReportNoteHead,
  type SixNumberKey,
} from '../../assistant/summaries-procurement'
import { procErrorMessage, useCommitteeReport } from '../api'
import { FigureChip } from '../components/ModeledFigure'
import { RecommendationCard } from '../components/RecommendationCard'
import { TIER_TONE, fmtByUnit } from '../components/units'
import { plainReportText } from '../remedies'
import { GATE_LABEL, GATE_RULE, GATE_TONE, isThin, lineLabel } from './outlook-helpers'
import { DEMO_CAVEAT, SEED_COMMAND, ppvSign } from './overview-helpers'
import { bindingClip, policyNotes } from './strategy-helpers'
import * as ph from './plan-helpers'
import { STRUCTURE_LABEL } from '@shared/procurement/hedgeStructure'

// The procurement committee report (Stage 11): one printable page, outside the procurement layout
// (no section tabs, commodity switch or derivation drawer), on InvestorReportPage's pattern — an
// article capped at 920 px, a no-print bar whose Download PDF is window.print(), a masthead, then the
// six numbers, the decisions, the coverage ladders, the PPV bridge, the exposure, the scorecard, the
// AI reading and, from a new page, the sources, derivations and methodology. Decisions: (1) the
// document shows the light theme while the page is mounted and never persists it
// (useThemeOverride); (2) every figure and every reason for a missing one comes from the pure
// readings the page's AI summary shares (committeeSixNumbers, exposureFigures, skillVerdict…), so the
// page and the summary print one string per figure; a missing figure is an em dash with its reason,
// never a zero the contract's number type would carry; a figure's cell holds one of the view's
// sentences at most (its reason, or one beside it) and the others are listed under the grid by figure,
// so a key figure never carries a column of caveats; (3) the decisions are read-only cards (no
// onAction: no action button and no "Discuss" link), and neither the card block nor the window check
// of the Strategy page is mounted, so the report holds no paid action of its own beyond the AI
// panel's on-screen Read; (4) the AI panel prints a fresh reading only (AiAnalyst printable); (5) the
// charts set their pixel width on screen and do not reflow to paper, so each sits in a container no
// wider than an A4 column (640 px), one ladder per row on paper; (6) FigureChip only — the derivation
// drawer needs the layout's provider, so the derivations are printed in full on the last page instead;
// (7) the committee reads words, not developer text: every server string the report prints — the
// notes (reportSentence), the data sources, the derivations (label, formula, inputs, sources, the Ask
// SMC question), the methodology, the footer's provenance and the decision cards (plainCard: the
// card's text, each evidence row, the counter-argument, the clips' and the policy rows' reasons) —
// goes through remedies.ts plainReportText, the report only: the card component renders what it is
// given, so the Strategy page's cards, the drawers, the Data Center and the AI blocks keep the exact
// text; (8) on paper every evidence row of a decision card prints and its "+N more" line stays on
// screen (RecommendationCard printable), each decision starts a sheet, and a heading never ends a
// sheet alone: every section and sub-section heading keeps with what it introduces (break-after:
// avoid — Notes on the figures, Decisions and Coverage down to their first block), or sits inside a
// block printed whole (a ladder, a derivation, the PPV section, the forecast scorecard); (9) the
// paper is A4 whatever the print dialog starts on: the article is the named page `committee`
// (src/styles/index.css @page committee { size: A4 }), so a Letter default never reflows the sheets.

const PAPER = 'max-w-[640px]'
/** A sentence closed with one full stop. */
const stop = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`)
/** A list item read as a name: its first letter a capital ('requirements, resolved …' → 'Requirements, resolved …'). */
const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** A decision card as the report prints it (header decision 7): its server sentences with their developer text said in words. */
function plainCard(r: RecommendationView): RecommendationView {
  return {
    ...r,
    text: plainReportText(r.text),
    counterArgument: plainReportText(r.counterArgument),
    evidence: r.evidence.map((e) => ({ ...e, label: plainReportText(e.label), value: plainReportText(e.value), source: plainReportText(e.source) })),
    clips: r.clips.map((c) => ({ ...c, reason: plainReportText(c.reason) })),
    blockedReason: r.blockedReason == null ? null : plainReportText(r.blockedReason),
  }
}

/** The six numbers' labels, in the grid and in the notes under it. */
const SIX_LABEL: Record<SixNumberKey, string> = {
  requirement: '12-month requirement',
  priceProtected: 'Price-protected',
  landedVsBudget: 'Landed cost vs budget',
  ppvYtd: 'PPV year to date',
  cfar95: 'Cost at risk (CFaR95)',
  skill: 'Forecast skill vs futures',
}
/** The head of the view's sentences about each of the six numbers: they sit with the figure. */
const FIGURE_HEAD: Record<SixNumberKey, ReportNoteHead> = {
  requirement: 'requirement',
  priceProtected: 'priceProtected',
  landedVsBudget: 'landed',
  ppvYtd: 'ppv',
  cfar95: 'cfar',
  skill: 'skill',
}
/** The heads whose sentences sit under their block. */
const BLOCK_HEADS: readonly ReportNoteHead[] = ['exposure', 'scorecard', 'decisions', 'ladders']
/** The heads the page sets with a figure or a block; a sentence under any other head (or none) stays in the Notes under the masthead. */
const PLACED: ReadonlySet<ReportNoteHead> = new Set([...Object.values(FIGURE_HEAD), ...BLOCK_HEADS])

/**
 * A head's sentences the page sets with a figure or under a block: every one, less the first when that
 * one is a missing figure's reason (missingFigure quotes the first; the ones after it are its details).
 */
function afterReason(v: CommitteeReportView, head: ReportNoteHead): string[] {
  return reportNotesUnder(v, head).slice(reportReasonHeads(v).has(head) ? 1 : 0)
}

/** The server's sentences under a figure or a block, whole and in order. */
function NoteList({ notes, className }: { notes: readonly string[]; className?: string }) {
  if (notes.length === 0) return null
  return (
    <ul className={clsx('space-y-0.5 text-2xs leading-relaxed text-muted', className)}>
      {notes.map((n) => (
        <li key={n}>{reportSentence(n)}</li>
      ))}
    </ul>
  )
}

/** A body the page can render: the report's own shape, not an error or an empty object from a stub. */
function isCommitteeReport(x: unknown): x is CommitteeReportView {
  const v = x as Partial<CommitteeReportView> | null | undefined
  return typeof v === 'object' && v != null && typeof v.asOf === 'string' && v.sixNumbers != null && Array.isArray(v.decisions) && Array.isArray(v.ladders) && Array.isArray(v.scorecard)
}

/** An error the page names: the module switched off, a server without the report view (404), else the server's sentence. */
function ReportError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response
  if (isModuleDisabled(response?.data)) return <ModuleDisabledState module="procurement" />
  const body = response?.data as { message?: unknown } | undefined
  const notServed = response?.status === 404 && typeof body?.message !== 'string'
  const message = notServed ? 'This server does not serve the committee report view (GET /api/procurement/views/report answered 404).' : procErrorMessage(error)
  return <ErrorNote error={new Error(message)} onRetry={onRetry} />
}

export default function CommitteeReportPage() {
  useThemeOverride('light')
  const q = useCommitteeReport()
  const view = isCommitteeReport(q.data) ? q.data : null
  useAssistantContext(() => (view ? committeeSummary(view) : null), [view])

  // isPending, not isLoading: a request paused offline is pending without fetching and must show the skeleton.
  if (q.isPending) return <PanelSkeleton rows={10} />
  if (q.isError) return <ReportError error={q.error} onRetry={() => q.refetch()} />
  if (isNotConfigured(q.data)) return <NotConfiguredState info={q.data} />
  if (!view) return <ErrorNote error={new Error('The server answered without a committee report view')} onRetry={() => q.refetch()} />
  return <Report v={view} />
}

function Report({ v }: { v: CommitteeReportView }) {
  const span = reportWindow(v.asOf)
  const reasons = reportReasonHeads(v)
  const all = reportNotes(v)
  // Every sentence the page does not set with a figure, under a block or as a missing figure's reason (the first under its head), so none is lost.
  const notes = all.filter((n) => {
    const head = reportNoteHead(n)
    if (head == null) return true
    if (PLACED.has(head)) return false
    return !(reasons.has(head) && all.find((x) => reportNoteHead(x) === head) === n)
  })
  return (
    // [page:committee]: the named page of the print block (src/styles/index.css @page committee) pins the paper to A4.
    <article className="mx-auto max-w-[920px] [page:committee] print:max-w-none">
      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Internal committee material, read-only. Print or save as PDF for the committee.</p>
        <div className="flex items-center gap-3">
          <Link to="/procurement" className="text-sm text-muted hover:text-foreground">
            ← Procurement
          </Link>
          <Button variant="primary" onClick={() => window.print()}>
            Download PDF
          </Button>
        </div>
      </div>

      <Masthead v={v} />
      <SixNumbers v={v} />
      {notes.length > 0 && (
        <section aria-label="Notes" className="border-b border-border py-3">
          <h2 className="label mb-1 break-after-avoid">Notes</h2>
          <NoteList notes={notes} />
        </section>
      )}
      <Decisions v={v} />
      <MonthlyPlan v={v} />
      <Ladders v={v} from={span?.from ?? null} />
      <PpvBridge v={v} />
      <Exposure v={v} />
      <Scorecard v={v} />

      {/* Prints only a fresh reading and its advisory line (header decision 4); without one the paper has no AI section. */}
      <AiAnalyst printable className="mt-8" />

      <SourcesAndMethodology v={v} />

      <footer className="mt-8 border-t border-border pt-4 text-[10px] leading-relaxed text-muted">
        Modeled figures are estimates built from public sources and are labelled Modeled; a client figure or an actual replaces a modeled one where the client supplied it.
        {isDemoReport(v) ? ' The book is the fictional Demo book, never a statement about the client’s positions.' : ''} The persona is a demo role asserted by the browser, not an authenticated user.
        Validation, expected savings and worst cases are as the strategy runs stored them: a card marked Not validated did not pass its validation (the forecast promotion gate or its line’s decision
        backtest). Figures as of {fmtDate(v.asOf)} (UTC date) · {plainReportText(v.provenance.source)}. This document is internal committee material, not an offer or a recommendation to trade.
      </footer>
    </article>
  )
}

function Masthead({ v }: { v: CommitteeReportView }) {
  const span = reportWindow(v.asOf)
  return (
    <header className="border-b-2 border-foreground pb-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="label">Commodity Procurement · {v.period}</div>
          <h1 className="display mt-2 text-[2rem] font-light leading-none text-foreground sm:text-[2.5rem]">Procurement committee report</h1>
        </div>
        {/* sm:ml-auto: when the title leaves no room and this block wraps under it, it still ends at the page's right edge with its right-aligned lines. */}
        <div className="text-xs text-muted sm:ml-auto sm:text-right">
          <div>
            Data as of <span className="num text-foreground">{fmtDate(v.asOf)}</span>
          </div>
          {span && (
            <div>
              Delivery window {monthLabel(span.from)} – {monthLabel(span.to)}
            </div>
          )}
          <div>
            Prepared by <span className="text-foreground">{PERSONA_LABEL[v.preparedBy] ?? v.preparedBy}</span> — demo persona, not authenticated
          </div>
          <div>
            Reporting currency PHP ·{' '}
            {v.fx.bspRate != null ? (
              <>
                BSP <span className="num">{fmtNum(v.fx.bspRate, 3)}</span>
                {v.fx.bspDate ? ` (${fmtDate(v.fx.bspDate)})` : ''}
              </>
            ) : (
              'no BSP rate stored'
            )}
            {v.fx.budgetRate != null && (
              <>
                {' '}
                · budget rate <span className="num">{fmtNum(v.fx.budgetRate, 2)}</span> (Modeled)
              </>
            )}
          </div>
        </div>
      </div>
      {isDemoReport(v) && (
        <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Chip tone="watch">Demo book</Chip>
          <span>{DEMO_CAVEAT}</span>
        </p>
      )}
    </header>
  )
}

/** A headline figure: the value (or an em dash) with its chip, its caption or the reason it is missing, and at most one of the server's sentences about it. */
function KeyFigure({ label, figure, chip, hint, tone, notes = [] }: { label: string; figure: ReportFigure; chip?: ReactNode; hint?: ReactNode; tone?: string; notes?: readonly string[] }) {
  return (
    <div className="min-w-0">
      <dt className="label">{label}</dt>
      <dd className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={clsx('display text-[1.75rem] font-light leading-none', figure.text ? (tone ?? 'text-foreground') : 'text-muted')}>{figure.text ?? '—'}</span>
        {figure.text && chip}
      </dd>
      <dd className="mt-1.5 text-2xs leading-snug text-muted">{figure.text ? hint : figure.reason}</dd>
      {notes.length > 0 && (
        <dd className="mt-1">
          <NoteList notes={notes} />
        </dd>
      )}
    </div>
  )
}

function SixNumbers({ v }: { v: CommitteeReportView }) {
  const n = committeeSixNumbers(v)
  const s = v.sixNumbers
  const span = reportWindow(v.asOf)
  const ctx = skillContext(v)
  // A present figure's cell takes the first of the view's sentences about it (a missing one's holds its
  // reason alone); every other sentence is listed under the grid, by figure.
  const keys = Object.keys(FIGURE_HEAD) as SixNumberKey[]
  const sentences = Object.fromEntries(keys.map((k) => [k, afterReason(v, FIGURE_HEAD[k])])) as Record<SixNumberKey, string[]>
  const beside = (k: SixNumberKey) => (n[k].text ? sentences[k].slice(0, 1) : [])
  const further = keys.map((k) => ({ key: k, notes: sentences[k].slice(n[k].text ? 1 : 0) })).filter((g) => g.notes.length > 0)
  const derivation = s.requirement12mT.derivationId != null && v.derivations.some((d) => d.id === s.requirement12mT.derivationId)
  return (
    <section aria-labelledby="six-numbers" className="border-b border-border py-6">
      <h2 id="six-numbers" className="label mb-4 break-after-avoid">
        Six numbers
      </h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3">
        <KeyFigure
          label={SIX_LABEL.requirement}
          figure={n.requirement}
          chip={<FigureChip state={s.requirement12mT.state} />}
          hint={`P50, ${span ? `${monthLabel(span.from)} – ${monthLabel(span.to)} delivery` : 'twelve delivery months'}${derivation ? '; derivation under Sources and methodology' : ''}`}
          notes={beside('requirement')}
        />
        <KeyFigure
          label={SIX_LABEL.priceProtected}
          figure={n.priceProtected}
          hint="Share of the 12-month P50 price-protected by stock, fixed-price contracts and hedges, every line"
          notes={beside('priceProtected')}
        />
        <KeyFigure
          label={SIX_LABEL.landedVsBudget}
          figure={n.landedVsBudget}
          tone={signColor(s.landedVsBudgetPct == null ? null : -s.landedVsBudgetPct)}
          hint={`P50-weighted over the lines with a landed cost and a budget for ${span ? monthLabel(span.next) : 'the next'} delivery; positive is above budget`}
          notes={beside('landedVsBudget')}
        />
        <KeyFigure
          label={SIX_LABEL.ppvYtd}
          figure={n.ppvYtd}
          tone={signColor(ppvSign(s.ppvYtdPhp))}
          hint="Delivered contracts against budget; positive is a cost above budget"
          notes={beside('ppvYtd')}
        />
        <KeyFigure
          label={SIX_LABEL.cfar95}
          figure={n.cfar95}
          chip={<Chip tone="modeled">Modeled</Chip>}
          hint="P95 of the 12-month cost less its expected value, from the stored group mark’s paths"
          notes={beside('cfar95')}
        />
        <KeyFigure
          label={SIX_LABEL.skill}
          figure={n.skill}
          chip={ctx.words ? <Chip tone={ctx.verdict ? GATE_TONE[ctx.verdict.status] : 'neutral'}>{ctx.words}</Chip> : undefined}
          hint={`Ensemble rRMSE against the futures strip at h3${ctx.line ? `, ${lineLabel(ctx.line)}` : ''}, ${fmtNum(s.skillVsFutures.scoredOrigins, 0)} origins; below 1 beats futures`}
          notes={beside('skill')}
        />
      </dl>
      {further.length > 0 && (
        <div className="mt-6 border-t border-border/60 pt-3">
          {/* on paper the heading keeps with the first figure's notes: it never ends a sheet alone */}
          <h3 className="label mb-2 break-after-avoid">Notes on the figures</h3>
          <dl className="space-y-2.5">
            {further.map((g) => (
              <div key={g.key} className="break-inside-avoid">
                <dt className="text-2xs font-medium text-foreground">{SIX_LABEL[g.key]}</dt>
                <dd>
                  <NoteList notes={g.notes} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  )
}

function Decisions({ v }: { v: CommitteeReportView }) {
  const { setAsset } = useSettings()
  return (
    <section aria-labelledby="decisions" className="py-6">
      {/* On paper the heading and its caption never end a sheet without what follows them (break-after: avoid), the notes
          print whole, and each decision starts a sheet of its own: with every evidence row printed a card fills most of
          one, so a card taller than a sheet carries over between two evidence rows — never inside one, nor its label,
          its counter-argument, its footer or its policy rows, which keep with what precedes them. */}
      <h2 id="decisions" className="display mb-1 break-after-avoid text-xl text-foreground">
        Decisions for the committee
      </h2>
      <p className="mb-4 max-w-[68ch] break-after-avoid text-xs text-muted">
        Read-only: each card as its line’s latest strategy run stored it, validation, expected saving and worst case included. A card is acted on from the Strategy page or Book › Approvals.
      </p>
      <NoteList notes={afterReason(v, 'decisions')} className="-mt-2 mb-4 break-inside-avoid" />
      {v.decisions.length === 0 ? (
        <p className="text-sm text-muted">No decision to put to the committee: the latest strategy runs hold no buy-now or layer card.</p>
      ) : (
        <ol className="space-y-5">
          {v.decisions.map((served, i) => {
            // The card's sentences in words (header decision 7). As on the Strategy page: the card keeps the clips that
            // changed its tonnes ('Clipped by …: before → after'); a policy row that changes nothing (authority routes the
            // approval) prints beneath it as '<Rule>: <reason>'.
            const r = plainCard(served)
            const policy = policyNotes(r)
            const card = policy.length > 0 ? { ...r, clips: r.clips.filter(bindingClip) } : r
            return (
              <li key={r.id} className="break-before-page">
                <div className="label mb-1.5 break-after-avoid">Decision {i + 1}</div>
                <RecommendationCard recommendation={card} printable />
                {policy.length > 0 && (
                  <dl
                    className="ml-2 mt-2 grid break-before-avoid break-inside-avoid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-l-2 border-border pl-3 text-xs"
                    aria-label={`Policy of recommendation ${r.id}`}
                  >
                    {policy.map((p) => (
                      <Fragment key={p.rule}>
                        <dt className="label pt-px">{p.label}</dt>
                        <dd className="text-muted">{p.reason}</dd>
                      </Fragment>
                    ))}
                  </dl>
                )}
                <Link to={`/procurement/strategy#rec-${r.id}`} onClick={() => setAsset(r.asset)} className="no-print mt-1.5 inline-block text-2xs text-muted underline underline-offset-2 hover:text-brand">
                  Open on the Strategy page
                </Link>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

const pct0 = (v: number | null | undefined) => fmtPct(v == null ? null : v / 100, 0)

function Ladders({ v, from }: { v: CommitteeReportView; from: string | null }) {
  // On paper the heading, the caption, the notes and the shared legend never break from what follows them, so the legend
  // prints on the page of the first ladder and the heading never sits alone at the foot of a page.
  return (
    <section aria-labelledby="coverage" className="border-t border-border py-6">
      <h2 id="coverage" className="display mb-1 break-after-avoid text-xl text-foreground">
        Coverage against policy
      </h2>
      <p className="mb-4 max-w-[68ch] break-after-avoid text-xs text-muted">
        Price-protected cover per line as a percentage of the P50 requirement over the twelve delivery months{from ? ` from ${monthLabel(from)}` : ''}; the shaded band is the policy corridor, capped at the P10 requirement.
      </p>
      <NoteList notes={afterReason(v, 'ladders')} className="-mt-2 mb-4 break-after-avoid" />
      {v.ladders.length === 0 ? (
        <p className="text-sm text-muted">
          No line has a requirement in the twelve delivery months: load the demo book (<code className="num">{SEED_COMMAND}</code>) or enter the client’s tonnage in Requirements.
        </p>
      ) : (
        <>
          {/* one legend for every ladder of the section (they share their layers, lines and bands) */}
          <div className="mb-4 break-inside-avoid break-after-avoid">
            <CoverageLadderLegend />
          </div>
          <div className="grid gap-6 md:grid-cols-2 print:grid-cols-1">
            {v.ladders.map((l) => (
              <div key={l.commodity} className={clsx('min-w-0 break-inside-avoid', PAPER)}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-medium text-foreground">{PROC_COMMODITIES[l.commodity]?.label ?? l.commodity}</h3>
                  <span className="num text-2xs text-muted">
                    3 m {pct0(l.summary.next3mPriceProtectedPct)} · 12 m {pct0(l.summary.next12mPriceProtectedPct)} · {ladderOffCorridor(l) ?? 'no month off its corridor'}
                  </span>
                </div>
                <CoverageLadder months={l.cells} unit="pct" height={180} legend={false} />
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function PpvBridge({ v }: { v: CommitteeReportView }) {
  const b = v.ppvBridge
  // break-inside-avoid: on paper the section moves to the next page whole rather than leave its heading at a page foot
  return (
    <section aria-labelledby="ppv" className="break-inside-avoid border-t border-border py-6">
      <h2 id="ppv" className="display mb-1 break-after-avoid text-xl text-foreground">
        Purchase-price variance, year to date
      </h2>
      <p className="mb-4 max-w-[68ch] text-xs text-muted">Delivered contracts of the fiscal year against budget, split by driver; a positive leg is a cost above budget.</p>
      {v.sixNumbers.ppvYtdPhp == null ? (
        // Decision 6's sentence, or the view's own when it wrote one (a PPV withheld for an unpriced delivery is not "no delivery").
        <p className="text-sm text-muted">{stop(committeeSixNumbers(v).ppvYtd.reason ?? PPV_EMPTY_SENTENCE)}</p>
      ) : (
        <div className={clsx('break-inside-avoid', PAPER)}>
          <Waterfall legs={b.legs} total={b.totalPhp} currency="PHP" signed totalLabel="PPV year to date" ariaLabel="Purchase-price variance bridge, year to date" height={240} />
          <table className="mt-3 w-full border-collapse text-xs">
            <caption className="sr-only">Purchase-price variance legs</caption>
            <tbody>
              {b.legs.map((l) => (
                <tr key={l.key} className="border-b border-border/60">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal text-foreground">
                    {l.label}
                    {l.note && <span className="block text-2xs text-muted">{l.note}</span>}
                  </th>
                  <td className="py-1.5 pr-2 text-right">{l.modeled && <Chip tone="modeled">Modeled</Chip>}</td>
                  <td className={clsx('num py-1.5 text-right', signColor(-l.phpT))}>{fmtPhpCompactSigned(l.phpT)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-1.5 pr-3 text-left font-medium text-foreground">
                  PPV year to date
                </th>
                <td />
                <td className={clsx('num py-1.5 text-right font-medium', signColor(-b.totalPhp))}>{fmtPhpCompactSigned(b.totalPhp)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** One row of a fact list: the label, the figure (or an em dash) with its chip, the reason a missing figure is missing and the server's sentences about it. */
function FactRow({ label, figure, chip, notes = [] }: { label: string; figure: ReportFigure; chip?: ReactNode; notes?: readonly string[] }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border/60 py-1.5 last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="flex items-baseline gap-1.5">
        {figure.text && chip}
        <span className={clsx('num', figure.text ? 'text-foreground' : 'text-muted')}>{figure.text ?? '—'}</span>
      </dd>
      {!figure.text && figure.reason && <dd className="basis-full text-2xs text-muted">{figure.reason}</dd>}
      {notes.length > 0 && (
        <dd className="basis-full">
          <NoteList notes={notes} />
        </dd>
      )}
    </div>
  )
}

function Exposure({ v }: { v: CommitteeReportView }) {
  const e = exposureFigures(v)
  return (
    <section aria-labelledby="exposure" className="border-t border-border py-6">
      <h2 id="exposure" className="display mb-3 break-after-avoid text-xl text-foreground">
        Exposure and cost at risk
      </h2>
      <dl className={clsx('text-sm', PAPER)}>
        <FactRow label="Open volume, twelve delivery months" figure={e.openT} />
        {/* The USD still to pay over the window — USD-priced contracted tonnes not fixed in pesos plus the tonnes still to buy, at
            each month's reference USD/t (its budget, else the landed cost off the strip) — at the BSP rate, before FX hedges
            (report.ts openPhp): a fixed-price purchase in USD leaves it where it was; the next row nets the FX hedges. */}
        <FactRow label="USD still to pay over the window, before FX hedges, at the BSP rate" figure={e.openPhp} />
        <FactRow label="USD not covered by FX hedges" figure={e.fxOpenUsd} />
        <FactRow label="Cost at risk (CFaR95), stored group mark" figure={e.cfar95} chip={<Chip tone="modeled">Modeled</Chip>} />
        <FactRow label="Earnings at risk, derivative book (95% quarterly MTM swing)" figure={e.earningsAtRisk} chip={<Chip tone="modeled">Modeled</Chip>} />
        <FactRow label="P(cost > budget)" figure={e.pOverBudget} chip={<Chip tone="modeled">Modeled</Chip>} />
      </dl>
      <NoteList notes={afterReason(v, 'exposure')} className={clsx('mt-2', PAPER)} />
    </section>
  )
}

/** One cell of the scorecard: the ensemble's rRMSE with its interval, p and n, and the gate; a cell under the origins the gate needs is its n only. */
function ScoreCell({ c, required }: { c: SkillCell | null; required: number }) {
  if (!c || c.value == null)
    return (
      <span className="text-muted">
        —{c?.n ? <span className="num"> · n {c.n}</span> : null}
      </span>
    )
  if (isThin(c.n, required))
    return (
      <span className="text-muted">
        <span className="num">n {c.n}</span> · under {required}, withheld
      </span>
    )
  const verdict = skillVerdict(c, required)
  return (
    <div className="space-y-0.5">
      <div className="num text-sm text-foreground">
        {fmtNum(c.value, 2)}
        {c.ciLow != null && c.ciHigh != null && (
          <span className="text-muted">
            {' '}
            [{fmtNum(c.ciLow, 2)}, {fmtNum(c.ciHigh, 2)}]
          </span>
        )}
      </div>
      <div className="num text-2xs text-muted">
        p {fmtNum(c.dmP, 2)} · n {c.n}
      </div>
      {verdict && (
        <div className="flex flex-wrap items-center gap-1">
          <Chip tone={GATE_TONE[verdict.status]}>{GATE_LABEL[verdict.status]}</Chip>
          <span className="text-2xs text-muted">{verdict.words}</span>
        </div>
      )}
    </div>
  )
}

/**
 * The Monthly plan on paper (options program Stage 5): this month's decisions whole and the desk's submissions one line per
 * commodity; then one row per line (months to act, tonnes, structures picked, priced range) with, under it, only the months a
 * committee reads one by one — an open approval, a booked option, a call or a collar. The Strategy tab holds every month.
 */
function MonthlyPlan({ v }: { v: CommitteeReportView }) {
  const p = v.plan
  const groups = ph.paperToDos(p.thisMonth.items)
  return (
    <section aria-labelledby="monthly-plan" className="border-t border-border py-6">
      <h2 id="monthly-plan" className="display mb-1 break-after-avoid text-xl text-foreground">
        Monthly plan
      </h2>
      <p className="mb-3 max-w-[68ch] break-after-avoid text-xs text-muted">
        {ph.thisMonthTitle(p)}; option premium due {p.thisMonth.premiumPhp == null ? 'none' : fmtPhpCompact(p.thisMonth.premiumPhp)}. Physical, futures and options are kept apart; options count at their delta. Treasury, the CFO or the Risk Committee approve and execute options, never the one who approved; the Head of Procurement advises. Every month is on the Strategy page&rsquo;s Monthly plan.
      </p>
      {groups.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-x-6 gap-y-2 break-inside-avoid sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.label} className="min-w-0">
              <h3 className="label text-foreground">{g.label}</h3>
              <ul className="mt-0.5 space-y-0.5 text-xs">
                {g.lines.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {p.lines.length === 0 ? (
        <p className="text-sm text-muted">No line has a strategy run to plan from.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-xs">
            <caption className="sr-only">Monthly plan: each line, then the months a committee reads one by one</caption>
            <thead>
              <tr className="border-b border-border-strong text-left">
                {['Line · month', 'Priced', 'To act', 'Structure', 'Who acts next'].map((h) => (
                  <th key={h} scope="col" className="label px-2 py-1.5 font-medium first:pl-0">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            {p.lines.map((l) => {
              const d = ph.lineDigest(l)
              return (
                <tbody key={l.line} className="break-inside-avoid">
                  <tr className="border-b border-border/60 align-top">
                    <th scope="row" className="py-1.5 pr-2 text-left font-medium text-foreground">
                      {lineLabel(l.line)}
                      <span className="block text-2xs font-normal text-muted">{l.runId == null ? 'no strategy run' : `strategy run #${l.runId}`}</span>
                    </th>
                    <td className="num px-2 py-1.5">{d.pricedMin == null ? '—' : fmtNum(d.pricedMin, 0) === fmtNum(d.pricedMax, 0) ? `${fmtNum(d.pricedMin, 0)}%` : `${fmtNum(d.pricedMin, 0)}–${fmtNum(d.pricedMax, 0)}%`}</td>
                    <td className="px-2 py-1.5">{d.months === 0 ? 'nothing to buy' : `${d.months} month${d.months === 1 ? '' : 's'}, ${fmtNum(d.tonnes / 1000, 1)} kt`}</td>
                    <td className="px-2 py-1.5">{d.picks ?? <span className="text-muted">none compared</span>}</td>
                    <td className="px-2 py-1.5" />
                  </tr>
                  {ph.notableRows(l).map((r) => {
                    const a = r.action
                    const h = a?.hedge ?? null
                    return (
                      <tr key={r.month} className="border-b border-border/60 align-top">
                        <th scope="row" className="py-1.5 pl-3 pr-2 text-left font-normal text-foreground">
                          {PROC_COMMODITIES[l.line].short} · {monthLabel(r.month)}
                        </th>
                        <td className="num px-2 py-1.5">{r.pricedPct == null ? '—' : `${fmtNum(r.pricedPct, 0)}%`}</td>
                        <td className="px-2 py-1.5">
                          {a && a.tonnes > 0 ? ph.actionText(a) : '—'}
                          {r.pending.map((q) => (
                            <div key={q.approvalId} className="text-2xs text-muted">
                              Awaiting #{q.approvalId}: {q.title}
                            </div>
                          ))}
                          {r.options.map((o) => (
                            <div key={o.hedgeId} className="text-2xs text-muted">
                              {o.kind} {o.hedgeId}, expires {o.expiry ? fmtDate(o.expiry) : 'not recorded'}
                            </div>
                          ))}
                        </td>
                        <td className="px-2 py-1.5">{h ? `${STRUCTURE_LABEL[h.pick]}${h.premiumPhpTotal != null && h.pick !== 'lock' ? ` · premium ${fmtPhpCompact(h.premiumPhpTotal)}` : ''}` : '—'}</td>
                        <td className="px-2 py-1.5">
                          {a && a.next.step !== 'none' && <div>{a.next.label}</div>}
                          {r.pending.map((q) => (
                            <div key={q.approvalId} className="text-muted">
                              #{q.approvalId}: {q.next.label}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
          </table>
        </div>
      )}
    </section>
  )
}

function Scorecard({ v }: { v: CommitteeReportView }) {
  const required = v.sixNumbers.skillVsFutures.requiredOrigins
  return (
    // break-inside-avoid: on paper the section (one row per line, well under a sheet) moves to the next sheet whole rather
    // than leave its heading, caption and the table's head at a sheet's foot without a row (Chromium breaks a table between
    // its head and first row whatever break-after the caption carries).
    <section aria-labelledby="scorecard" className="break-inside-avoid border-t border-border py-6">
      <h2 id="scorecard" className="display mb-1 break-after-avoid text-xl text-foreground">
        Forecast scorecard
      </h2>
      <p className="mb-3 max-w-[68ch] break-after-avoid text-xs text-muted">
        The ensemble’s rRMSE against the futures strip at 3, 6 and 12 months with its interval, the Diebold–Mariano (HLN) p and the scored origins; below 1 beats futures. {GATE_RULE}
      </p>
      {v.scorecard.length === 0 ? (
        <p className="text-sm text-muted">No line has a forecast run yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] border-collapse text-xs">
            <caption className="sr-only">Forecast scorecard: the ensemble against the futures strip at h3, h6 and h12 per line</caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className="label py-1.5 pr-3 text-left font-medium">
                  Line
                </th>
                {[3, 6, 12].map((h) => (
                  <th key={h} scope="col" className="label px-2 py-1.5 text-left font-medium">
                    h{h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.scorecard.map((r) => {
                const reason = scorecardReason(r, required)
                const run = sharedRunOf(r.line)
                return (
                  <tr key={r.line} className="break-inside-avoid border-b border-border/60 align-top">
                    <th scope="row" className="py-2 pr-3 text-left font-normal text-foreground">
                      {lineLabel(r.line)}
                      {run && <span className="block text-2xs text-muted">reads the {lineLabel(run)} run</span>}
                    </th>
                    {reason ? (
                      <td colSpan={3} className="px-2 py-2 text-muted">
                        {reason}
                      </td>
                    ) : (
                      [r.h3, r.h6, r.h12].map((c, i) => (
                        <td key={i} className="px-2 py-2">
                          <ScoreCell c={c} required={required} />
                        </td>
                      ))
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <NoteList notes={afterReason(v, 'scorecard')} className="mt-2" />
    </section>
  )
}

/** A data source in words (header decision 7): its name and note through plainReportText, the name read as a list item's; the URL as served. */
function SourceText({ s }: { s: SourceRef }) {
  return (
    <>
      <span className="text-foreground">{capital(plainReportText(s.name))}</span>
      {s.date && <span className="text-muted"> · {fmtDate(s.date)}</span>}
      {s.url && (
        <a href={s.url} target="_blank" rel="noreferrer" className="block break-all text-2xs text-muted underline decoration-dotted underline-offset-2 hover:text-brand">
          {s.url}
        </a>
      )}
      {s.note && <span className="block text-2xs text-muted">{plainReportText(s.note)}</span>}
    </>
  )
}

/**
 * A derivation: value and range, state and tier, formula, sources and the Ask SMC question, printed in full; its inputs
 * (84 line-months for the group requirement) sit in a collapsed list on screen and print as their count, so the
 * appendix stays a few pages. Every served string in words (header decision 7); a source is matched to the Data
 * sources list by its served name first.
 */
function DerivationEntry({ d, listedAs }: { d: Derivation; listedAs: ReadonlyMap<string, string> }) {
  const shown = d.override?.value ?? d.value
  return (
    <article className="break-inside-avoid border-b border-border/60 py-3 last:border-0">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h4 className="text-sm font-medium text-foreground">{plainReportText(d.label)}</h4>
        <span className="num text-sm text-foreground">{fmtByUnit(shown, d.unit)}</span>
        {d.low != null && d.high != null && (
          <span className="num text-2xs text-muted">
            range {fmtByUnit(d.low, d.unit)} – {fmtByUnit(d.high, d.unit)}
          </span>
        )}
        <FigureChip state={figureState(d)} />
        <Chip tone={TIER_TONE[d.confidence]} title={TIER_LABEL[d.confidence]}>
          Tier {d.confidence}
        </Chip>
        {d.askSmc && <Chip tone="watch">Ask SMC</Chip>}
      </header>
      <code className="num mt-1.5 block whitespace-pre-wrap text-2xs text-muted">{plainReportText(d.formula)}</code>
      {d.inputs.length > 0 && (
        <>
          <details className="no-print mt-1.5 text-2xs text-muted">
            <summary className="cursor-pointer select-none hover:text-foreground">
              {d.inputs.length} {d.inputs.length === 1 ? 'input' : 'inputs'}
            </summary>
            <ul className="mt-1 space-y-0.5">
              {d.inputs.map((i) => (
                <li key={i.anchorId}>
                  <span className="text-foreground">{plainReportText(i.label)}</span> ={' '}
                  <span className="num">{typeof i.value === 'number' ? fmtByUnit(i.value, i.unit) : plainReportText(`${i.value} ${i.unit}`.trim())}</span> · {plainReportText(i.source.name)}
                  {i.source.date ? `, ${fmtDate(i.source.date)}` : ''} · tier {i.tier}
                </li>
              ))}
            </ul>
          </details>
          <p className="mt-1.5 hidden text-2xs text-muted print:block">
            {d.inputs.length} {d.inputs.length === 1 ? 'input' : 'inputs'}, each with its source, in the app under this figure.
          </p>
        </>
      )}
      {d.sources.length > 0 && (
        <p className="mt-1.5 text-2xs text-muted">
          Sources:{' '}
          {d.sources
            .map((s) => `${capital(plainReportText(listedAs.has(s.name) ? `${listedAs.get(s.name)}: ${s.name}` : s.name))}${s.date ? ` (${fmtDate(s.date)})` : ''}`)
            .join('; ')}
        </p>
      )}
      {d.askSmc && <p className="mt-1 text-2xs text-muted">Ask SMC: {d.askSmcQuestion ? plainReportText(d.askSmcQuestion) : 'the client can replace this estimate with its own figure.'}</p>}
      {d.override && (
        <p className="mt-1 text-2xs text-muted">
          Client figure entered {fmtDate(d.override.at)} by {PERSONA_LABEL[d.override.persona]}
          {d.override.note ? ` — ${d.override.note}` : ''}; modeled value {fmtByUnit(d.value, d.unit)}.
        </p>
      )}
    </article>
  )
}

function SourcesAndMethodology({ v }: { v: CommitteeReportView }) {
  // A derivation source that is a listed source's note (a seasonal shape such as 'Sep–Dec +10 %, Q2 dip') prints
  // under that source's name, as the Data sources list above names it, never as a bare note.
  const listedAs = new Map(v.sources.filter((s) => s.note != null).map((s) => [s.note as string, s.name] as const))
  return (
    <section aria-labelledby="sources-methodology" className="mt-10 break-before-page border-t-2 border-foreground pt-6">
      <h2 id="sources-methodology" className="display mb-4 break-after-avoid text-2xl text-foreground">
        Sources and methodology
      </h2>
      <h3 className="label mb-2 break-after-avoid">Data sources</h3>
      {v.sources.length === 0 ? (
        <p className="text-xs text-muted">No source is cited by the figures of this report.</p>
      ) : (
        <ul className="space-y-1.5 text-xs">
          {v.sources.map((s) => (
            <li key={`${s.name}-${s.date ?? ''}-${s.url ?? ''}`} className="break-inside-avoid">
              <SourceText s={s} />
            </li>
          ))}
        </ul>
      )}
      <h3 className="label mb-1 mt-6 break-after-avoid">Derivations of the figures</h3>
      {v.derivations.length === 0 ? (
        <p className="text-xs text-muted">No derivation is served for the figures of this report.</p>
      ) : (
        <div>
          {v.derivations.map((d) => (
            <DerivationEntry key={d.id} d={d} listedAs={listedAs} />
          ))}
        </div>
      )}
      <h3 className="label mb-2 mt-6 break-after-avoid">Methodology</h3>
      {v.methodology.length === 0 ? (
        <p className="text-xs text-muted">No methodology statement is served.</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-foreground/90">
          {v.methodology.map((m) => (
            <li key={m}>{plainReportText(m)}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
