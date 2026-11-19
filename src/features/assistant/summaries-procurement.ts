import { ANALYST_LIMITS } from '@shared/analyst'
import {
  BUSINESS_UNITS,
  FIGURE_STATE_LABEL,
  HEDGE_ROOT_SPECS,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  TERMINAL_STATES,
  TIER_LABEL,
  addMonths,
  commoditiesForAsset,
  figureState,
  isPersona,
  type Actor,
  type AlertKind,
  type BusinessUnitId,
  type CoverageBreach,
  type CoverageCell,
  type CoverageStatus,
  type Derivation,
  type FigureState,
  type HedgeRoot,
  type Persona,
  type ProcCommodityId,
  type ProcState,
  type RequirementSource,
} from '@shared/procurement'
import { FVA_STEPS, MIN_SCORED_ORIGINS, OUTLOOK_HEADLINE_BUCKET, priceRunLine, validationStatus, type LeaderboardRow, type ValidationStatus } from '@shared/procurement/forecast'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, reachableCoverage, type EvidenceChip } from '@shared/procurement/strategy'
import { STRUCTURE_LABEL } from '@shared/procurement/hedgeStructure'
import { EXPIRY_ACTION_LABEL } from '@shared/procurement/optionLifecycle'
import * as ph from '../procurement/pages/plan-helpers'
import { plainRemedies, plainReportText } from '../procurement/remedies'
import type {
  ApprovalRow,
  AssetId,
  BookView,
  CfarSide,
  CommitteeReportView,
  ContractRow,
  DoaLimitView,
  HedgeRow,
  LadderView,
  LandedCostView,
  OriginComparisonRow,
  OutlookView,
  PolicyView,
  ProcAlert,
  ProcOverview,
  ProcOverviewLine,
  ProcOverviewRow,
  RecommendationView,
  RequirementCell,
  RequirementsView,
  SkillCell,
  StrategyView,
} from '@shared/procurement-views'
import { MONTH_CODES, UNIVERSE } from '@shared/universe'
import { monthLabel } from '../../charts/procurement-util'
import { fmtDate, fmtKt, fmtNum, fmtPct, fmtPctPoints, fmtPctSigned, fmtPerTonne, fmtPhp, fmtPhpCompact, fmtPhpCompactSigned, fmtQuote, fmtSigned, fmtTonnes, fmtUsd, fmtUsdCompact } from '../../design/format'
import { ACTION_LABEL, agreementTone, fmtByUnit, pickEvidence } from '../procurement/components/units'
import {
  BUCKET_LABEL,
  FAN_UNIT_LABEL,
  GATE_LABEL,
  HEDGEHOG_SCOPE,
  LANDED_NOTE,
  TERCILE_LABEL,
  byRrmse,
  contractName,
  coverageSentence,
  ensembleVersionLabel,
  fanAt,
  fanFormat,
  fvaBuckets,
  gateRead,
  hasListedFuture,
  isThin,
  lastObserved,
  lineLabel,
  lineState,
  monthAfter,
  noForecastText,
  noLandedText,
  originMonth,
  plainSentence,
  regimeEyebrow,
  regimeLabel,
  reliabilityRead,
  sharedRunLines,
  skillGridOf,
  strayReason,
  worldReferenceNote,
  type FanUnit,
} from '../procurement/pages/outlook-helpers'
import { deskItemOf } from '../procurement/deskQueue'
import { alertGroups, type AlertGroup } from '../procurement/pages/overview-helpers'
import { PLAN_MONTHS, driverNotesOf, matrixRows, monthTotals } from '../procurement/pages/requirements-helpers'
import * as sh from '../procurement/pages/strategy-helpers'
import { BOOK_TABS, OUTLOOK_TABS, REQUIREMENTS_TABS, STRATEGY_TABS } from '../procurement/tabs'
import type { PageContextValue } from './context'

// Page summaries of the Commodity Procurement pages for the assistant (Ctrl+J) and the AI
// Analyst: Overview, Requirements and Book (Stage 6), Price outlook (Stage 8), Strategy (Stage 9), the
// committee report (Stage 11: outside the layout, so its own byte budget) and the derivation drawer (Stage 12). PURE
// like summaries-pages.ts: built only from the view a page rendered and what the page holds on screen (a tab, a line
// switch, a drilled month, a filter), no wall-clock text, every figure through the same src/design/format.ts call the
// page makes (fmtPct over the fraction at 0 dp for a coverage level, fmtKt at its 1-dp default for tonnage the page
// shows in kt) so a reading's figure chips match the page. Five decisions: (1) the contract's prefixes ('MODELED …',
// 'DEMO PERSONA …') and the BFF's caveat note open every summary, its operator remedies said in words (ops); (2) the
// budget is UTF-8 bytes: AiAnalyst digests the RESOLVED context (the layout layer, the page entry and, while one is
// open, the derivation drawer's entry, each under its '[label]') and the server caps that at
// ANALYST_LIMITS.maxSummaryBytes before digesting, so a page summary is clipped to the cap less the layout's reserve
// and the drawer's — the client digest then always equals the server's and the free cache lookup finds a reading; a
// byte cap also bounds characters, so the 3,800-char clip of summaries.ts is never applied here; (3) every set of
// unbounded length (the caveat note, regime flags, the driver sentences, a contract register) is budgeted to whole
// items plus '+N more', and the sets the page lists at length (the Overview's alerts, the Strategy cards, the outlook's
// run notes, the report's decisions and methodology) take the bytes the other lines leave, so a long live set never
// crowds the figures out and never cuts a line; (4) the Book summary is one common block (counts, cover per line, MTM
// net per line, approvals by state, chain status) plus the detail of the tab on screen with the line, month or filter
// the tab shows, so every tab's reading still sees the whole book; (5) a figure the page leaves ambiguous is said for
// what it is: a p-value two decimals print as 0.00 reads '< 0.01', the fan's last observed point is the month's mean of
// the covering contract's closes (the forecast target), never a latest price — the latest settle is quoted apart.

export type SummaryScope = 'group' | 'asset'

/**
 * Bytes the layout layer ('[Commodity Procurement]' and its lines) and the registry's '[label]'
 * wrappers add around a page summary in the resolved context: measured ≤ 417 B on the group routes
 * (overview, book: the layout names no commodity there) and ≤ 539 B on the asset-scoped routes
 * (requirements, outlook, strategy: the layout adds the commodity line). The layout's own test
 * asserts its wrapper against these.
 */
export const LAYOUT_RESERVE_BYTES = { group: 512, asset: 640 } as const

/**
 * Bytes the derivation drawer's entry may take in the resolved context while a drawer is open (derivationSummary): its
 * '[label]\n' wrapper, its summary and the blank line that joins it to the page's. The drawer is the layout's, so every
 * in-layout page leaves this room under the cap — the layout, the page and an open drawer together never exceed it, and
 * the server never cuts the drawer the user is reading. The committee report has no drawer.
 */
export const DERIVATION_RESERVE_BYTES = 1536

/** The page summary's own byte budget per scope: the analyst's cap less the layout's reserve and the drawer's. */
export const PAGE_SUMMARY_MAX_BYTES = {
  group: ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.group - DERIVATION_RESERVE_BYTES,
  asset: ANALYST_LIMITS.maxSummaryBytes - LAYOUT_RESERVE_BYTES.asset - DERIVATION_RESERVE_BYTES,
} as const

const MARK = '…[truncated]'
const utf8 = (s: string) => new TextEncoder().encode(s).length

/** Cut to `maxBytes` of UTF-8 on a character boundary, marked the way summaries.ts marks a cut. */
function clipBytes(s: string, maxBytes: number): string {
  if (utf8(s) <= maxBytes) return s
  const budget = maxBytes - utf8(MARK)
  let used = 0
  let end = 0
  for (const ch of s) {
    const b = utf8(ch)
    if (used + b > budget) break
    used += b
    end += ch.length
  }
  return `${s.slice(0, end)}${MARK}`
}

const lines = (scope: SummaryScope, ...xs: (string | null | false | undefined)[]) => clipBytes(xs.filter((x): x is string => !!x).join('\n'), PAGE_SUMMARY_MAX_BYTES[scope])

// Budgets (characters) of the sets whose length the page does not bound.
const NOTE_CHARS = 300
/** The caveat budget of the pages whose notes carry per-line state the page prints: the Overview's cockpit and the Book's server notes. */
const WIDE_NOTE_CHARS = 720
/** The regime and release flags: the three or four the strips print, whole. */
const FLAG_CHARS = 480
/**
 * The view's sentences for what the Drivers tab does not chart. The longest set one commodity can
 * be served is corn's three (two quoting a refresh run at its 120-character budget, one naming the
 * series stored after the as-of), 547 characters joined: every servable set is quoted whole, and
 * the budget only binds on a payload this build does not know.
 */
const DRIVER_NOTE_CHARS = 560

/** The first items, whole, while they fit `maxChars` (a first item longer than that is cut, never dropped), then '+N more <noun>s'. */
function within(items: readonly string[], maxChars: number, sep: string, noun: string): string {
  const kept: string[] = []
  let used = 0
  for (const item of items) {
    const next = kept.length ? used + sep.length + item.length : item.length
    if (kept.length && next > maxChars) break
    kept.push(!kept.length && item.length > maxChars ? `${item.slice(0, maxChars - 1)}…` : item)
    used = Math.min(next, maxChars)
  }
  const more = items.length - kept.length
  return more > 0 ? `${kept.join(sep)}${sep}+${more} more ${more === 1 ? noun : `${noun}s`}` : kept.join(sep)
}

/**
 * The fix of an empty database in the server's words (ai-blocks.ts plainRemedy, N12): an operator step on the demo
 * database, never the command itself (the page's EmptyState prints the command for the operator).
 */
const SEED_FIX = 'seed the demo book (an operator step, demo database only)'
/** The seed command a server sentence may carry ('run DB_PATH=data/demo.db npm run proc:seed-demo'), said as SEED_FIX. */
const seedInWords = (s: string): string => s.replace(/\b(?:run )?(?:DB_PATH=\S+ )?npm run proc:seed-demo\b/g, SEED_FIX)

/**
 * A server sentence with its operator remedies said in words (A16): an npm command, an API path or a job id reads as
 * where the fix lives — plainReportText first, which says a job remedy and its command-line twin once (plainRemedies
 * alone would leave '(Data Center → Jobs → procurement.data.refresh)' after the command it rewrites, and keep a bare
 * 'npm run proc:strategy'), then plainRemedies' catalog-id rule, then the demo seed as the server says it (N12: an empty
 * database prints no operator command either). Server sentences only (notes, reasons, states, alerts), never a figure or
 * a label the page prints. A 'From the command line: …' sentence twins the Data Center remedy before it, so it is dropped.
 */
const ops = (s: string): string => seedInWords(plainRemedies(plainReportText(plainSentence(s).replace(/\s*From the command line: [^.]*(?:\.|$)/g, ''))))

/** A sentence without its own closing punctuation, so a line that closes it never prints '..'. */
const stop = (s: string): string => s.trim().replace(/[.;:,\s]+$/, '')

const NOTE_SEPARATOR = ' · '
/** The BFF's caveat note (' · '-separated sentences, each with its remedies in words) within its budget; '' without a note. */
function notesLine(note: string | undefined, maxChars = NOTE_CHARS): string {
  const parts = (note ?? '')
    .split(NOTE_SEPARATOR)
    .map((s) => ops(s).trim())
    .filter(Boolean)
  return parts.length ? `Notes: ${within(parts, maxChars, NOTE_SEPARATOR, 'caveat')}` : ''
}

// 'n/a' for a missing figure (the page shows an em dash; the summaries say n/a, like summaries-pages.ts).
const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)
const na = (v: number | null | undefined, f: (x: number) => string): string => (fin(v) ? f(v) : 'n/a')
/** Tonnage the pages show in kt (requirements, contracts, hedges, approvals, the pool): fmtKt at its default decimals. */
const kt = (v: number | null | undefined) => na(v, (x) => fmtKt(x))
/** Tonnage the pages show in whole tonnes (stock on hand). */
const tonnes = (v: number | null | undefined) => na(v, (x) => fmtTonnes(x))
/** A 0–100 level the way the pages print it: fmtPct over the fraction, 0 dp (the same rounding path as coverageText / pctText). */
const pct0 = (v: number | null | undefined) => na(v, (x) => fmtPct(x / 100, 0))
/** A 0–100 level at 1 dp: only the national share (the panel's own precision). */
const pct1 = (v: number | null | undefined) => na(v, (x) => fmtPct(x / 100, 1))
/** A fraction 0..1 at 0 dp (supplier share, OTIF, hard rules, 80 % band coverage). */
const frac0 = (v: number | null | undefined) => na(v, (x) => fmtPct(x, 0))
/** A fraction 0..1 at 1 dp (WAPE). */
const frac1 = (v: number | null | undefined) => na(v, (x) => fmtPct(x, 1))
const num = (v: number | null | undefined, d = 2) => na(v, (x) => fmtNum(x, d))
const php = (v: number | null | undefined) => na(v, fmtPhpCompact)
const phpSigned = (v: number | null | undefined) => na(v, fmtPhpCompactSigned)
/**
 * A figure in the cost sign (positive = cost above budget) with its direction in words, '−₱20.3M favourable',
 * '+₱4.1M adverse', so a reader never applies the sign rule: the readings of 15 Nov 2026 called a −₱20.3M net "adverse".
 */
const costSigned = (v: number | null | undefined) => (fin(v) && v !== 0 ? `${phpSigned(v)} ${v < 0 ? 'favourable' : 'adverse'}` : phpSigned(v))
/** A hedge result in the cost sign, where a gain lowers the cost and reads negative: '−₱2.8M (a gain)'. */
const hedgeCost = (v: number | null | undefined) => (fin(v) && v !== 0 ? `${phpSigned(v)} (a ${v < 0 ? 'gain' : 'loss'})` : phpSigned(v))
const usd = (v: number | null | undefined) => na(v, fmtUsdCompact)
const perTonne = (v: number | null | undefined) => na(v, (x) => fmtPerTonne(x, 'PHP'))
const vsBudget = (landed: number | null | undefined, budget: number | null | undefined) => (fin(landed) && fin(budget) && budget > 0 ? fmtPctSigned((landed - budget) / budget, 1) : 'n/a')
/**
 * A DM/HLN, Pesaran–Timmermann or permutation p-value as the page prints it (two decimals), '< 0.01' where two decimals
 * would read 0.00 — never a bare 0.00 beside the server data's '< 0.001' (A16) — and n/a when missing.
 */
const pVal = (p: number | null | undefined): string => (fin(p) ? sh.pText(p) : 'n/a')

/** 'Nov ’26 – Jan ’27' for consecutive months, runs joined with ', ' ('Jan ’27, Apr ’27 – May ’27'); '' without a month. PURE. */
function monthSpans(months: readonly string[]): string {
  const sorted = [...new Set(months.map((m) => m.slice(0, 7)))].sort()
  const runs: [string, string][] = []
  for (const m of sorted) {
    const last = runs.at(-1)
    if (last && addMonths(last[1], 1) === m) last[1] = m
    else runs.push([m, m])
  }
  return runs.map(([a, b]) => (a === b ? monthLabel(a) : `${monthLabel(a)} – ${monthLabel(b)}`)).join(', ')
}

const STATUS_WORD: Record<CoverageStatus, string> = {
  in_band: 'in band',
  below_min: 'below minimum',
  above_max: 'above maximum',
  capped: 'capped at P10',
  no_band: 'no band',
  no_requirement: 'no requirement',
}
const BREACH_WORD: Record<CoverageBreach, string> = { p10_cap: 'P10 cap', hedge_ceiling: 'hedge ceiling', above_max: 'above maximum', below_min: 'below minimum' }
const statusWord = (s: CoverageStatus) => STATUS_WORD[s] ?? s
const breachWord = (b: CoverageBreach) => BREACH_WORD[b] ?? b
const stateWord = (s: FigureState) => (FIGURE_STATE_LABEL[s] ?? s).toUpperCase()
const personaName = (p: Persona) => PERSONA_LABEL[p] ?? p
const actorName = (a: Actor) => (isPersona(a) ? personaName(a) : a)
const personaLine = (p: Persona) => `DEMO PERSONA: ${personaName(p)}, not authenticated.`
const lineShort = (id: ProcCommodityId) => PROC_COMMODITIES[id]?.short ?? id
const buShort = (id: BusinessUnitId) => BUSINESS_UNITS.find((b) => b.id === id)?.short ?? id
const assetLabel = (a: AssetId) => UNIVERSE[a]?.label ?? a
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** An approval chain that has ended (executed, rejected, withdrawn, superseded): no persona acts on it again. */
const isOpenState = (s: ProcState) => !TERMINAL_STATES.includes(s)
/**
 * A row or a card whose approval has ended (A7): closed with its state and no action — never the server's refusal of
 * the first action it tried ('Approve is not available from executed'), which reads as a refusal of what was just done.
 */
const closedText = (s: ProcState) => `closed (${s}), no action`
/** A requirement's resolved source as a figure state: plan rows are client figures, actuals are actual, anything else is modeled. */
const sourceState = (s: RequirementSource | null): FigureState => (s === 'plan' ? 'client' : s === 'actual' ? 'actual' : 'modeled')
/** An empty state names the fix the page's EmptyState names, in words; the BFF's own note, in words too, when it already names it. */
const emptyFix = (note: string | undefined) => (note?.includes('proc:seed-demo') ? ops(note) : `${SEED_FIX}${note ? `; ${ops(note)}` : ''}`)
/** Sum of the finite values; null when there is none, so a book with no priced contract reads n/a rather than ₱0. */
function total<T>(xs: readonly T[], pick: (x: T) => number | null | undefined): number | null {
  let s: number | null = null
  for (const x of xs) {
    const v = pick(x)
    if (fin(v)) s = (s ?? 0) + v
  }
  return s
}
/** "3 open, 1 draft": counts per key in first-seen order. */
function countBy<T>(xs: readonly T[], key: (x: T) => string): string {
  const m = new Map<string, number>()
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
  return [...m].map(([k, n]) => `${n} ${k}`).join(', ')
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/** Bytes the overview summary keeps free under its budget once the alerts take the room left. */
const OVERVIEW_HEADROOM = 64
/** Alerts the panel shows of each severity before its "Show all" (overview-panels.tsx ALERTS_SHOWN). */
const ALERTS_SHOWN = 5

/** "landed ₱21,968 /t vs budget ₱21,400 /t (+2.7%, US, 9 MODELED legs)": the page's budget → landed pair, variance and modeled-leg count. */
function landedText(l: ProcOverviewLine): string {
  const landed = l.landed
  const legs = landed?.modeledLegs.length ?? 0
  return `landed ${perTonne(landed?.value)} vs budget ${perTonne(l.budgetPhpT)} (${vsBudget(landed?.value, l.budgetPhpT)}${landed?.origin ? `, ${landed.origin}` : ''}${legs ? `, ${legs} MODELED ${legs === 1 ? 'leg' : 'legs'}` : ''})`
}

/** The open alerts' kinds that put a month above its corridor: above the band maximum (a watch) or over the P10 cap (a breach). */
const ABOVE_ALERTS: ReadonlySet<AlertKind> = new Set<AlertKind>(['coverage_above_max', 'p10_cap_breach'])

/**
 * The months of a line above its corridor and below its minimum when it has both (A13: malt, the near months over the
 * P10 cap and the later ones unfixed), from the open alerts the panel lists — the Overview serves one status per line
 * (the most severe), never its months; null when the line is off its corridor on one side only.
 */
function mixedSpans(line: ProcCommodityId, alerts: readonly ProcAlert[]): string | null {
  const months = (pick: (k: AlertKind) => boolean) => alerts.filter((a) => a.commodity === line && a.month != null && pick(a.kind)).map((a) => a.month as string)
  const above = months((k) => ABOVE_ALERTS.has(k))
  const below = months((k) => k === 'coverage_below_min')
  return above.length && below.length ? `above the maximum ${monthSpans(above)}, below the minimum ${monthSpans(below)} (open alerts)` : null
}

/** A line's policy status, with both spans when its months sit on both sides of the corridor (A13). */
function policyText(status: CoverageStatus, line: ProcCommodityId | null, alerts: readonly ProcAlert[]): string {
  const mixed = line ? mixedSpans(line, alerts) : null
  return mixed ? `${statusWord(status)} — ${mixed}` : statusWord(status)
}

/** A line's cover and landed cost ("cover 80% / 49%, 3 breaches, landed …"); null for a line without a figure. */
function lineFigures(l: ProcOverviewLine): string | null {
  if (l.p50T == null && l.coverage == null) return null
  const c = l.coverage
  return [`cover ${pct0(c?.next3mPriceProtectedPct)} / ${pct0(c?.next12mPriceProtectedPct)}`, c?.breaches ? plural(c.breaches, 'breach', 'breaches') : '', landedText(l)].filter(Boolean).join(', ')
}

/** One line of a multi-line asset: its own P50, status, cover and landed cost, or the server's reason for no figure. */
function overviewLine(l: ProcOverviewLine, alerts: readonly ProcAlert[]): string {
  const figures = lineFigures(l)
  return figures ? `${l.label} P50 ${kt(l.p50T)} ${stateWord(l.state)}, ${policyText(l.policyStatus, l.line, alerts)}, ${figures}` : `${l.label}: ${l.emptyReason ?? 'no requirement model'}`
}

/** True when a line carries a 12-month figure (the page's hasFigure); without one the BFF's zero sum is never printed as a figure. */
const hasFigure = (lines: readonly Pick<ProcOverviewLine, 'p50T'>[]) => lines.some((l) => l.p50T != null)

/**
 * The next action as a brief (A3): its action, size, month and instrument — the strategy run's sentence up to its first
 * ';', without the tranche schedule ('Layer in 1,485 t of Nov-26 corn (M+0) at a fixed price (physical)'); the Strategy
 * page carries the card. A sentence without that structure reads whole, its own full stop dropped.
 */
const nextActionBrief = (text: string): string => stop(ops(text).split(';')[0].replace(/\s+in \d+ tranches? over \d+ days?\s*$/i, ''))

/**
 * One asset: the 12-month requirement, policy status, PPV, CFaR and next action; a single-line
 * asset is one merged row like the page's (its cover and landed cost follow the status), a
 * multi-line asset lists its lines.
 */
function overviewRow(r: ProcOverviewRow, alerts: readonly ProcAlert[]): string {
  const q = r.requirement12m
  const single = r.lines.length === 1 ? r.lines[0] : null
  const requirement = hasFigure(r.lines) ? `requirement 12m P50 ${kt(q.p50)} (P10–P90 ${kt(q.p10)} – ${kt(q.p90)}) ${stateWord(q.state)}` : 'requirement 12m: no requirement model'
  const merged = single ? lineFigures(single) : null
  const tail = single ? (merged ? '' : ` ${overviewLine(single, alerts)}.`) : r.lines.length ? ` Lines: ${r.lines.map((l) => overviewLine(l, alerts)).join('; ')}.` : ''
  return `- ${assetLabel(r.asset)}: ${requirement}; policy ${policyText(r.policyStatus, single?.line ?? null, alerts)}${merged ? `; ${merged}` : ''}; PPV YTD ${phpSigned(r.ppvYtdPhp)}; CFaR95 ${php(r.cfar95Php)}${r.nextAction ? `; next: ${nextActionBrief(r.nextAction.text)}` : ''}.${tail}`
}

const ALERT_KIND_WORD: Record<AlertKind, string> = {
  coverage_below_min: 'below the minimum',
  coverage_above_max: 'above the maximum',
  coverage_capped: 'corridor lowered by the P10 cap (not a breach by itself)',
  p10_cap_breach: 'over the P10 cap',
  hedge_ceiling: 'over the hedge ceiling',
  time_trigger: 'time trigger',
  value_trigger_buy: 'value trigger, buy',
  value_trigger_restrict: 'value trigger, restrict',
  budget_at_risk: 'budget at risk',
  origin_concentration: 'origin above its limit',
  policy_event: 'policy event',
  data_stale: 'stale data',
  fx_doc_threshold: 'FX documents threshold',
}

/** Alerts the panel folds behind "Show all", named by kind and line with their months ('below the minimum: SBM 11 (Jan ’27 – Nov ’27), Corn 5 (…)'). */
function foldedAlerts(rest: readonly ProcAlert[]): string {
  return [...new Set(rest.map((a) => a.kind))]
    .map((kind) => {
      const own = rest.filter((a) => a.kind === kind)
      const parts = [...new Set(own.map((a) => a.commodity))].map((line) => {
        const mine = own.filter((a) => a.commodity === line)
        const months = mine.map((a) => a.month).filter((m): m is string => m != null)
        return `${line ? lineShort(line) : 'group'}${mine.length > 1 ? ` ${mine.length}` : ''}${months.length ? ` (${monthSpans(months)})` : ''}`
      })
      return `${ALERT_KIND_WORD[kind] ?? kind}: ${parts.join(', ')}`
    })
    .join('; ')
}

/**
 * The open alerts as the panel lists them (A3), in the bytes the other lines leave: their counts by severity, then one
 * line per severity, most severe first — the alerts the panel shows before "Show all" quoted whole while they fit, the
 * rest of the group named by kind and line with their months — so a long live set never hides a line in breach.
 */
function alertLines(alerts: readonly ProcAlert[], maxBytes: number): string[] {
  if (alerts.length === 0) return ['Alerts: none open.']
  const groups = alertGroups(alerts)
  // The total is alerts of every severity, never breaches: say which count is off policy (a model read "57 open
  // (44 breach, …)" as "57 policy breaches").
  const notBreach = groups.some((g) => g.severity !== 'breach') ? ' (watch and info are not breaches)' : ''
  const head = `Alerts: ${alerts.length} open in all — ${groups.map((g) => `${g.items.length} ${g.severity}${g.severity === 'breach' ? ' (off policy)' : ''}`).join(', ')}${notBreach}, as the panel lists them (most severe first; ${ALERTS_SHOWN} of each before its "Show all"):`
  const groupLine = (g: AlertGroup, k: number) => {
    const rest = g.items.slice(k)
    const folded = rest.length ? `${k ? `+${rest.length} more` : `${rest.length}`} — ${foldedAlerts(rest)}` : ''
    return `- ${g.label} (${g.items.length}): ${[...g.items.slice(0, k).map((a) => stop(ops(a.text))), folded].filter(Boolean).join('; ')}.`
  }
  const build = (ks: readonly number[]) => [head, ...groups.map((g, i) => groupLine(g, ks[i]))]
  const fits = (ks: readonly number[]) => utf8(build(ks).join('\n')) + 1 <= maxBytes
  const ks = groups.map(() => 0)
  if (!fits(ks)) return [head]
  for (let i = 0; i < groups.length; i++) {
    while (ks[i] < Math.min(ALERTS_SHOWN, groups[i].items.length)) {
      ks[i]++
      if (!fits(ks)) {
        ks[i]--
        break
      }
    }
  }
  return build(ks)
}

/**
 * A request-dated page (overview, requirements, book, outlook, committee report) names its as-of as "today" in its
 * summary, never as the date: the prompt states the date (todaySentence: the Manila date and the pages' UTC as-of),
 * while a date printed here would change the summary's digest at every UTC midnight, and a cached reading whose data
 * had not changed would read "Stale · data changed" the next day. The server's sentences quote the request date as
 * "on or before <as-of>" (a missing settle, FX point or budget row), so they say "on or before today" here too. Each
 * replacement is shorter than the date, so a summary stays inside its byte budget. Data dates stay dates, and the
 * Strategy page's as-of, its run's date, stays one. PURE.
 */
export function undated(summary: string, asOf: string): string {
  return summary.split(`on or before ${asOf}`).join('on or before today')
}

/** /procurement: the CFO cockpit (one row per asset), FX tile, open alerts and regime strip. */
export function procurementOverviewSummary(d: ProcOverview): PageContextValue {
  const modeled = d.rows.some((r) => r.lines.some((l) => l.p50T != null && l.state === 'modeled'))
  const t = d.totals
  const fx = d.fx
  const e = d.regime.enso
  const head = [
    modeled ? 'MODELED volumes (client override where flipped): an overridden figure reads CLIENT FIGURE.' : 'Volumes: client or actual figures only (no modeled requirement on this page).',
    personaLine(d.persona),
    `Procurement overview as of today (cover: price-protected % of P50, 3m / 12m); ${d.demo.seeded ? `demo book ${d.demo.db} (fictional)` : `database ${d.demo.db} not seeded`}.`,
    d.rows.length ? notesLine(d.provenance.note, WIDE_NOTE_CHARS) : '',
    ...(d.rows.length ? d.rows.map((r) => overviewRow(r, d.alerts)) : [`No requirement rows: ${emptyFix(d.provenance.note)}.`]),
    d.rows.length
      ? `Totals: requirement ${d.rows.some((r) => hasFigure(r.lines)) ? kt(t.requirementT) : 'n/a'}; 12-month spend ${php(t.spendPhp)}; PPV YTD ${phpSigned(t.ppvYtdPhp)} (adverse-positive); CFaR95 ${php(t.cfar95Php)}; earnings at risk ${php(t.earningsAtRiskPhp)} (derivative book).`
      : '',
    `FX: BSP ${num(fx.bspRate, 3)} (${fx.bspDate ?? 'n/a'}); budget rate ${num(fx.budgetRate, 2)} MODELED; 12M forward ${num(fx.forward12m, 3)}; ${fx.source}.`,
  ].filter(Boolean)
  const regime = `Regime: ENSO ${e.phase} (ONI ${num(e.oni)}, RONI ${num(e.roni)}, as of ${e.asOf ?? 'n/a'}, ${e.source}); flags: ${d.regime.flags.length ? within(d.regime.flags.map((f) => `${f.label} — ${f.detail}`), FLAG_CHARS, '; ', 'flag') : 'none'}.`
  const room = PAGE_SUMMARY_MAX_BYTES.group - OVERVIEW_HEADROOM - utf8([...head, regime].join('\n')) - 1
  return {
    label: 'Procurement overview',
    summary: undated(lines('group', ...head, ...alertLines(d.alerts, room), regime), d.asOf),
  }
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

interface BuTotal {
  line: ProcCommodityId
  bu: BusinessUnitId
  p10: number
  p50: number
  p90: number
}

/** Tonnes per (line, business unit) over the cells given, in first-seen order. */
function buTotals(cells: readonly RequirementCell[]): BuTotal[] {
  const out = new Map<string, BuTotal>()
  for (const c of cells) {
    const key = `${c.line}|${c.bu}`
    const cur = out.get(key) ?? { line: c.line, bu: c.bu, p10: 0, p50: 0, p90: 0 }
    cur.p10 += fin(c.p10) ? c.p10 : 0
    cur.p50 += fin(c.p50) ? c.p50 : 0
    cur.p90 += fin(c.p90) ? c.p90 : 0
    out.set(key, cur)
  }
  return [...out.values()]
}

function totalsText(d: RequirementsView, cells: readonly RequirementCell[]): string {
  const totals = buTotals(cells)
  const byLine = d.lines
    .map((line) => {
      const rows = totals.filter((x) => x.line === line)
      if (!rows.length) return `${lineShort(line)}: no cells`
      const p50 = total(rows, (x) => x.p50) ?? 0
      return `${lineShort(line)} ${kt(p50)} (P10 ${kt(total(rows, (x) => x.p10))} – P90 ${kt(total(rows, (x) => x.p90))}): ${rows.map((x) => `${buShort(x.bu)} ${kt(x.p50)}${p50 > 0 ? ` (${pct0((100 * x.p50) / p50)})` : ''}`).join(', ')}`
    })
    .join('; ')
  return `12-month P50 by business unit: ${byLine}.`
}

/**
 * The plan matrix as the Plan tab shows it (A5): one line per business-unit row — its twelve monthly P50s in kt, the
 * matrix's default unit, with a client figure or an actual marked where it sits — then the P10–P90 band at the first and
 * the last month; the All-units row beneath when the matrix has several rows. The matrix's own rows (matrixRows), so a
 * row reads as the page labels it ('B-MEG · SBM') and sums as the page sums it.
 */
function planMatrixLines(d: RequirementsView): string[] {
  const months = d.months.slice(0, PLAN_MONTHS)
  const rows = matrixRows(d, months)
  if (rows.length === 0 || months.length === 0) return []
  const last = months.length - 1
  const fig = (v: number) => fmtNum(v / 1000, 1)
  const cell = (c: RequirementCell | null, i: number) => `${monthLabel(months[i])} ${c ? `${fig(c.p50)}${c.state === 'modeled' ? '' : ` ${stateWord(c.state)}`}` : 'n/a'}`
  const band = (c: RequirementCell | null, i: number) => `${monthLabel(months[i])} ${c ? `${kt(c.p10)} – ${kt(c.p90)}` : 'n/a'}`
  const out = [`Plan matrix on screen (P50 per business unit and month in kt; P10–P90 at the first and last month; ${months.length} months ${months[0]} → ${months[last]}):`]
  for (const r of rows) out.push(`- ${r.label} ${stateWord(r.state)}, 12 months ${kt(r.total.p50)}: ${r.cells.map(cell).join(', ')}; P10–P90 ${band(r.cells[0], 0)}, ${band(r.cells[last], last)}.`)
  if (rows.length > 1) {
    const sums = monthTotals(rows, months)
    out.push(`- All units, 12 months ${kt(rows.reduce((s, r) => s + r.total.p50, 0))}: ${sums.map((x, i) => `${monthLabel(months[i])} ${x ? fig(x.p50) : 'n/a'}`).join(', ')}.`)
  }
  return out
}

function priorsText(d: RequirementsView): string {
  if (!d.priors.length) return 'Seasonality priors: none.'
  const index = (xs: readonly number[]) => xs.map((x) => fmtNum(x, 3)).join('/')
  const profile = (p: RequirementsView['priors'][number]) => (p.quarters ? `Q1–Q4 ${index(p.quarters)}` : p.months ? `Jan–Dec ${index(p.months)}` : p.halves ? `H1/H2 ${index(p.halves)}` : 'no profile')
  return `Seasonality priors: ${d.priors.map((p) => `${p.label} [tier ${p.tier}${p.enabled ? '' : ', disabled'}${p.unverified ? ', unverified' : ''}] ${profile(p)} (${p.source.name}${p.source.date ? `, ${p.source.date}` : ''})`).join('; ')}.`
}

function coefficientsText(d: RequirementsView): string {
  if (!d.coefficients.length) return 'Coefficients: none served.'
  return `Coefficients: ${d.coefficients
    .map((c) => `${c.label} ${c.profile ? `${c.profile.length}-point index` : fmtByUnit(c.value, c.unit)}${c.range ? ` [range ${fmtByUnit(c.range[0], c.unit)} – ${fmtByUnit(c.range[1], c.unit)}]` : ''} tier ${c.tier}${c.state === 'client' ? ' CLIENT FIGURE' : ''}${c.askSmc ? ` (Ask SMC: ${c.askSmcQuestion ?? 'confirm the value'})` : ''}`)
    .join('; ')}.`
}

/**
 * The BFF closes the requirement note with the driver sentences (view.driverNotes). The Drivers
 * line carries them, so they are taken out of the note here: the caveat budget is not spent on
 * them, and no sentence is read twice.
 */
function requirementNote(d: RequirementsView): string | undefined {
  const drivers = new Set(driverNotesOf(d))
  const note = d.provenance.note
  if (!note || !drivers.size) return note
  return note.split(NOTE_SEPARATOR).filter((part) => !drivers.has(part)).join(NOTE_SEPARATOR) || undefined
}

/**
 * The served panels by their last observation, then the view's own sentences for what the tab
 * does not chart (not loaded with the fix, a refresh that stored nothing, points only after the
 * as-of, a line without a free series) — whole sentences within their budget, their remedies in
 * words, so "none served" never stands without its reason.
 */
function driversText(d: RequirementsView): string {
  const notes = driverNotesOf(d).map(ops)
  const missing = notes.length ? within(notes, DRIVER_NOTE_CHARS, '; ', 'note') : ''
  if (!d.drivers.length) return missing ? `Drivers: none served — ${missing}.` : 'Drivers: none served.'
  return `Drivers: ${d.drivers
    .map((s) => {
      const last = s.points.at(-1)
      return `${s.label} ${last ? `${fmtByUnit(last.value, s.unit)} (${last.date})` : 'no points'}, ${s.frequency}${s.source.name !== s.label ? `, ${s.source.name}` : ''}`
    })
    .join('; ')}${missing ? `; not shown: ${missing}` : ''}.`
}

function scorecardText(d: RequirementsView): string {
  if (!d.scoredQuarters || !d.scorecard.length) return `Demand scorecard: track record building — ${plural(d.scoredQuarters, 'quarter')} scored, no WAPE, bias or MASE yet.`
  return `Demand scorecard (${plural(d.scoredQuarters, 'quarter')} scored): ${d.scorecard.map((r) => `${lineShort(r.line)} Q${r.horizonQ} WAPE ${frac1(r.wape)}, bias ${na(r.bias, (x) => fmtPctSigned(x, 1))}, MASE vs seasonal naive ${num(r.maseVsSeasonalNaive)}, coverage80 ${frac0(r.coverage80)}, n ${r.nOrigins}`).join('; ')}.`
}

function overridesText(d: RequirementsView): string {
  if (!d.overrides.length) return 'Overrides: none.'
  const last = [...d.overrides].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3)
  return `Overrides: ${d.overrides.length} — ${last.map((o) => `${o.label} ${fmtByUnit(o.before, o.unit)} → ${fmtByUnit(o.after, o.unit)} by ${personaName(o.persona)} on ${o.at.slice(0, 10)}${o.note ? ` (${o.note})` : ''}, FVA ${o.fvaPp == null ? 'not scored' : fmtPctPoints(o.fvaPp)}`).join('; ')}.`
}

/**
 * /procurement/requirements[/drivers]: the 12-month cells per business unit, national-share sanity, priors, coefficients,
 * overrides and the demand scorecard; the Plan tab adds the matrix as it shows it, month by month per business-unit row
 * (A5) — the page passes the tab on screen.
 */
export function requirementsSummary(d: RequirementsView, tab: string = 'plan'): PageContextValue {
  const spec = REQUIREMENTS_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const plan = (spec?.tab ?? 'plan') === 'plan'
  const span = d.months.slice(0, 12)
  const inSpan = new Set(span)
  const cells = d.cells.filter((c) => inSpan.has(c.month))
  const clientCells = [...new Set(cells.filter((c) => c.state === 'client').map((c) => `${lineShort(c.line)} ${buShort(c.bu)} ${c.month}`))]
  const modeled = d.provenance.modeled || cells.some((c) => c.state === 'modeled')
  const note = requirementNote(d)
  const client = clientCells.length ? `CLIENT FIGURE cells (plan rows): ${clientCells.join(', ')}.` : 'No client plan rows: every cell is modeled.'
  const share = d.nationalShare.length
    ? `National share: ${d.nationalShare.map((r) => `${lineShort(r.line)} SMC central ${kt(r.smcCentralT)}${r.derivationId ? ' MODELED' : ''} of ${kt(r.nationalT)} national (${r.nationalLabel}; ${r.nationalSource.name}${r.nationalSource.date ? `, ${r.nationalSource.date}` : ''}) = ${pct1(r.sharePct)}${r.scalePrior ? `; scale prior ${kt(r.scalePrior.low)} – ${kt(r.scalePrior.high)}${r.scalePrior.note ? ` (${r.scalePrior.note})` : ''}` : ''}${r.note ? `; caveat: ${r.note}` : ''}`).join('; ')}.`
    : 'National share: not served.'
  const override = `Override: ${d.override.allowed ? `allowed for ${personaName(d.persona)}` : `not allowed — ${d.override.blockedReason ?? 'this persona may not override a modeled figure'}`}.`
  const drivers = [priorsText(d), coefficientsText(d), driversText(d), scorecardText(d)]
  return {
    label: `Requirements — ${assetLabel(d.asset)} · ${tabLabel}`,
    summary: undated(
      lines(
        'asset',
        modeled ? 'MODELED requirements (client plan where flipped): the cells are modeled from consumption coefficients and public anchors; a client plan row reads CLIENT FIGURE.' : 'Requirements: client plan or actual figures only (no modeled cell).',
        personaLine(d.persona),
        `Requirements for ${assetLabel(d.asset)} as of today: lines ${d.lines.map(lineShort).join(', ')}; ${span.length ? `${span.length} months ${span[0]} → ${span[span.length - 1]}` : 'no months'} of ${d.months.length} served; tab ${tabLabel}.`,
        cells.length ? notesLine(note) : '',
        cells.length ? totalsText(d, cells) : `No requirement cells: ${emptyFix(note)}.`,
        ...(plan ? [...planMatrixLines(d), client, share, overridesText(d), override, ...drivers] : [client, share, ...drivers, overridesText(d), override]),
      ),
      d.asOf,
    ),
  }
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

/**
 * What a Book tab shows beyond its view (A6, A7): on Coverage & MTM the requirement line of the tab's own switch and the
 * month drilled into; on Approvals the filter and the rows kept in view after the persona acted on them. The page holds
 * it and passes it with the tab; a tab without it reads as it opens (the asset's first line, no month; the Open filter).
 */
export type BookScreen = { tab: 'coverage'; line: ProcCommodityId; month: string | null } | { tab: 'approvals'; filter: 'mine' | 'open' | 'closed' | 'all'; kept: readonly number[] }

const OPEN_CONTRACT = new Set(['submitted', 'approved', 'open', 'shipped'])
const OFF_CORRIDOR = new Set<CoverageStatus>(['below_min', 'above_max', 'capped'])
/** The page's treatment chip words ('via SMC': executed through group treasury, the desk never trades derivatives itself). */
const VIA_WORD: Record<HedgeRow['executedVia'], string> = { SMC: 'via SMC (group treasury)', bank: 'via bank', broker: 'via broker' }
/** Budgets (characters) of the Book's registers: every contract and supplier whole while they fit, then '+N more'. */
const CONTRACT_CHARS = 1500
const SUPPLIER_CHARS = 520
/** The coverage ladder on screen, month by month (25 months ≈ 1,100 characters). */
const LADDER_MONTH_CHARS = 1300
/** Audit rows quoted on Audit & policy, newest first. */
const AUDIT_ROWS = 8

/** "all via SMC (group treasury)" or "3 via SMC (group treasury), 1 via bank": who executed the hedges, from the rows. */
function viaText(hedges: readonly HedgeRow[]): string {
  const kinds = new Set(hedges.map((h) => h.executedVia))
  return kinds.size === 1 ? `all ${VIA_WORD[hedges[0].executedVia]}` : countBy(hedges, (h) => VIA_WORD[h.executedVia])
}

function positionsLine(d: BookView): string {
  const unpriced = d.contracts.filter((c) => !fin(c.valuePhp)).length
  const accounted = d.hedges.filter((h) => h.hedgeAccounted).length
  const hedges = d.hedges.length ? `${plural(d.hedges.length, 'hedge')} (${countBy(d.hedges, (h) => h.status)}), ${accounted ? `${accounted} hedge-accounted` : 'none hedge-accounted (PFRS 9: MTM through P&L)'}, ${viaText(d.hedges)}` : 'no hedges'
  return `Positions: ${plural(d.contracts.length, 'contract')}${d.contracts.length ? ` (${countBy(d.contracts, (c) => c.status)})` : ''} for ${kt(total(d.contracts, (c) => c.volumeT))}, ${php(total(d.contracts, (c) => c.valuePhp))}${unpriced ? ` (${unpriced} unpriced)` : ''}; ${hedges}; ${plural(d.suppliers.length, 'supplier')}; stock on hand ${tonnes(total(d.inventory, (i) => i.tonnes))} over ${plural(d.inventory.length, 'count')}.`
}

/**
 * The months of a ladder above its corridor and below its minimum when it has both (A13): above the maximum, or over the
 * P10 cap that holds it (a capped month whose cover passed the cap), and below the minimum; null when the ladder is off
 * its corridor on one side only.
 */
function ladderMixed(l: Pick<LadderView, 'cells'>): string | null {
  const above = l.cells.filter((c) => c.status === 'above_max' || c.breaches.includes('above_max') || c.breaches.includes('p10_cap')).map((c) => c.month)
  const below = l.cells.filter((c) => c.status === 'below_min' || c.breaches.includes('below_min')).map((c) => c.month)
  return above.length && below.length ? `above the maximum ${monthSpans(above)}, below the minimum ${monthSpans(below)}` : null
}

/** "Corn 80% / 49% (2 below minimum, 1 capped at P10 of 11 months)": the headline cover and the months outside their corridor, both spans where a line sits on both sides (A13). */
function ladderText(l: LadderView): string {
  const off = l.cells.filter((c) => OFF_CORRIDOR.has(c.status))
  const flagged = off.length ? `${countBy(off, (c) => statusWord(c.status))} of ${plural(l.cells.length, 'month')}` : `${plural(l.cells.length, 'month')} in corridor`
  const mixed = ladderMixed(l)
  return `${lineShort(l.commodity)} ${pct0(l.summary.next3mPriceProtectedPct)} / ${pct0(l.summary.next12mPriceProtectedPct)} (${flagged}${mixed ? `; ${mixed}` : ''})`
}

function mtmLine(d: BookView): string {
  const rows = d.mtm.map((m) => `${lineShort(m.line)} net ${costSigned(m.netPhp)} (${m.hedgeRealisedPhp === 0 && m.hedgeMtmPhp === 0 ? 'all physical' : `physical ${costSigned(m.physicalVariancePhp)}, hedges realised ${hedgeCost(m.hedgeRealisedPhp)}, open hedge MTM ${hedgeCost(m.hedgeMtmPhp)}`})`).join('; ')
  return `MTM against budget, cost sign (negative = cost below budget, favourable; a hedge gain lowers the cost and reads negative): ${rows || 'none'}.`
}

function chainText(v: BookView['audit']['verify']): string {
  if (!v) return 'chain not verified'
  return v.ok ? `chain verified over ${plural(v.rows, 'row')}` : `chain BROKEN at row ${v.brokenAt ?? 'n/a'} (${plural(v.rows, 'row')})`
}

/** A hedge price in its root's own quote (book-helpers fmtHedgePrice's rule): cents for CBOT grains and ICE sugar, dollars per short ton for meal, pesos per dollar for the FX leg. */
function hedgePrice(v: number | null | undefined, root: HedgeRoot): string {
  if (!fin(v)) return 'n/a'
  const spec = HEDGE_ROOT_SPECS[root]
  return spec.kind === 'fx' ? `${fmtNum(v, 3)} ${spec.unitLabel}` : fmtQuote(v, spec.unitLabel)
}

/** 'ZCH27' for a commodity root, 'USD/PHP May ’27' for the FX leg (book-helpers contractSymbol's rule). */
function contractSymbol(root: HedgeRoot, month: string): string {
  const m = Number(month.slice(5, 7))
  if (HEDGE_ROOT_SPECS[root].kind === 'fx') return `USD/PHP ${monthLabel(month)}`
  return m >= 1 && m <= 12 ? `${root}${MONTH_CODES[m - 1]}${month.slice(2, 4)}` : `${root} ${monthLabel(month)}`
}

/** A contract in the register's compact form (A12): id, line, origin, tonnes, how it is priced, delivery month and status. */
function contractBrief(c: ContractRow): string {
  const priced = c.priceType === 'fixed' ? 'fixed' : `${c.priceType}${c.fixedPct > 0 ? ` ${frac0(c.fixedPct)} fixed` : ''}`
  return `${c.id} ${lineShort(c.line)} ${c.origin} ${kt(c.volumeT)} ${priced} ${c.deliveryMonth} ${c.status}`
}

/** What a hedge's mark is read off, by its kind (G5): the close of a realised leg, the spot of the FX leg, else a settle. */
const markSource = (h: HedgeRow): string => (h.status === 'closed' || h.status === 'expired' ? 'close' : HEDGE_ROOT_SPECS[h.root].kind === 'fx' ? 'spot' : 'settle')

/** A hedge with its entry in the price terms, its mark in the root's quote with the date it is read at (G5: 'mark $333.90 (settle 2026-11-11)') and its MTM (A12). */
function hedgeText(h: HedgeRow): string {
  const dated = h.mark != null && h.markDate ? ` (${markSource(h)} ${h.markDate})` : ''
  return `${h.id} ${lineShort(h.line)} ${h.instrument.replace(/_/g, ' ')} ${h.priceDetail}${h.tonnes != null ? `, ${kt(h.tonnes)} delta-adjusted` : ''}${h.notionalUsd != null ? `, notional ${usd(h.notionalUsd)}` : ''}, mark ${hedgePrice(h.mark, h.root)}${dated}${h.premium != null ? ' (premium basis)' : ''}, MTM ${phpSigned(h.mtmPhp)}, ${h.status}`
}

function positionsDetail(d: BookView): string[] {
  const byLine = [...new Set(d.contracts.map((c) => c.line))].map((line) => {
    const own = d.contracts.filter((c) => c.line === line)
    return `${lineShort(line)} ${own.length} × ${kt(total(own, (c) => c.volumeT))} (${php(total(own, (c) => c.valuePhp))})`
  })
  // the register's own order: by shipment start
  const register = [...d.contracts].sort((a, b) => a.shipFrom.localeCompare(b.shipFrom) || a.id.localeCompare(b.id)).map(contractBrief)
  const open = d.contracts.filter((c) => OPEN_CONTRACT.has(c.status)).sort((a, b) => b.volumeT - a.volumeT).slice(0, 5)
  const suppliers = [...d.suppliers].sort((a, b) => (b.volumeShare12m ?? -1) - (a.volumeShare12m ?? -1)).map((s) => `${s.name} ${frac0(s.volumeShare12m)}, ${plural(s.contracts, 'contract')}, OTIF ${frac0(s.otif)}${s.accredited ? '' : ', not accredited'}`)
  const stock = [...new Set(d.inventory.map((i) => i.commodity))].map((line) => {
    const own = d.inventory.filter((i) => i.commodity === line)
    const costed = own.filter((i) => fin(i.avgCostPhpT))
    const t = total(costed, (i) => i.tonnes) ?? 0
    const avg = t > 0 ? (total(costed, (i) => i.tonnes * (i.avgCostPhpT as number)) ?? 0) / t : null
    return `${lineShort(line)} ${tonnes(total(own, (i) => i.tonnes))} at avg ${perTonne(avg)}`
  })
  return [
    byLine.length ? `Contracts by line: ${byLine.join('; ')}.` : 'Contracts: none.',
    register.length ? `Contract register (id, line, origin, tonnes, pricing, delivery month, status; by shipment): ${within(register, CONTRACT_CHARS, '; ', 'contract')}.` : '',
    open.length ? `Largest open contracts, price terms: ${open.map((c) => `${c.id} ${lineShort(c.line)} ${kt(c.volumeT)} ${c.origin} ${c.incoterm}, ${c.priceDetail}, ${c.deliveryMonth}, ${c.status}`).join('; ')}.` : '',
    d.hedges.length
      ? `Hedges (entry in the price terms; mark = the settle on or before the book's as-of (today), the spot for an FX leg, the close for a closed leg, each dated where the view dates it; MTM in P&L sign, gain positive, the opposite of the MTM line; the physical variance each offsets is in the MTM line): ${d.hedges.map(hedgeText).join('; ')}.`
      : 'Hedges: none.',
    suppliers.length ? `Suppliers (by 12-month share): ${within(suppliers, SUPPLIER_CHARS, '; ', 'supplier')}.` : '',
    stock.length ? `Stock on hand: ${stock.join('; ')}.` : '',
  ]
}

/** A basis value in its series' unit, as the basis monitor's axis prints it (book-helpers basisFormatter). */
function basisValue(v: number | null | undefined, unit: string): string {
  if (!fin(v)) return 'n/a'
  if (/^USD\s*\/\s*t$/i.test(unit)) return fmtPerTonne(v, 'USD')
  if (/^PHP\s*\/\s*t$/i.test(unit)) return fmtPerTonne(v, 'PHP')
  if (unit.startsWith('¢')) return fmtQuote(v, unit)
  return `${fmtNum(v, 2)} ${unit}`
}

/** A month's enforced corridor ('90–95%'), or 'no band'. */
const corridorText = (c: Pick<CoverageCell, 'effectiveMinPct' | 'effectiveMaxPct'>): string => (fin(c.effectiveMinPct) && fin(c.effectiveMaxPct) ? `${fmtNum(c.effectiveMinPct, 0)}–${fmtNum(c.effectiveMaxPct, 0)}%` : 'no band')

/** A month's status as the ladder's hover prints it: the status, then any breach the status does not already say (hedge ceiling, P10 cap). */
function statusBreaches(c: Pick<CoverageCell, 'status' | 'breaches'>): string {
  const extra = c.breaches.filter((b) => b !== c.status)
  return `${statusWord(c.status)}${extra.length ? ` · ${extra.map(breachWord).join(', ')}` : ''}`
}

/** The month the Coverage tab drilled into, as its panel shows it: bucket, status, P50, cover, corridor and the rows linked to it. */
function drillText(d: BookView, c: CoverageCell): string {
  const pick = <T extends { id: string }>(ids: readonly string[], rows: readonly T[]): T[] => ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is T => r != null)
  const contracts = pick(c.contractIds, d.contracts).map((x) => `${x.id} ${x.supplier ?? x.origin} ${kt(x.volumeT)} ${x.status}`)
  const hedges = pick(c.hedgeIds, d.hedges).map((h) => `${h.id} ${contractSymbol(h.root, h.contractMonth)} ${HEDGE_ROOT_SPECS[h.root].kind === 'fx' ? `notional ${usd(h.notionalUsd)}` : `${fmtNum(h.lots, 0)} lots ${kt(h.tonnes)}`}`)
  const stock = pick(c.inventoryIds, d.inventory).map((i) => `${i.location} ${tonnes(i.tonnes)} (${i.asOf})`)
  const linked = [contracts.length ? `contracts ${contracts.join(', ')}` : '', hedges.length ? `hedges ${hedges.join(', ')}` : '', stock.length ? `stock counts ${stock.join(', ')}` : ''].filter(Boolean).join('; ')
  return `Month drilled into on screen: ${monthLabel(c.month)}${c.bucket ? ` (${c.bucket})` : ''}, ${statusBreaches(c)}, P50 ${tonnes(c.r50)} ${stateWord(sourceState(c.sourceUsed))}; price-protected ${pct0(c.pct.priceProtected)}, volume secured ${pct0(c.pct.volumeSecured)}, corridor ${corridorText(c)}; linked rows: ${linked || 'none — the cover shown is open to P50'}.`
}

/**
 * The ladder the Coverage tab draws (A6): the line of its own switch, its stats as the tiles print them (the breach tile
 * with what it counts and over what), every month compact (cover vs its corridor, status) and the month drilled into.
 */
function ladderOnScreen(d: BookView, line: ProcCommodityId, month: string | null): string[] {
  const spec = PROC_COMMODITIES[line]
  const l = d.ladders.find((x) => x.commodity === line) ?? null
  if (!l) return [`Coverage ladder on screen: ${spec.label} — none served (${spec.priceBasis === 'none' ? 'no reference price: volume cover only' : 'no requirement rows for this line yet'}).`]
  const s = l.summary
  const cells = l.cells
  const firstYear = cells.length > 12 ? `, ${cells.slice(0, 12).filter((c) => c.breaches.length > 0).length} in the first 12` : ''
  const hard = cells.filter((c) => c.breaches.includes('p10_cap')).length
  const months = cells.map((c) => `${monthLabel(c.month)} ${pct0(c.pct.priceProtected)} (${corridorText(c)}) ${statusBreaches(c)}`)
  const cell = month ? (cells.find((c) => c.month === month) ?? null) : null
  const lines = commoditiesForAsset(spec.asset)
  const others = lines.length > 1 ? ` (the tab's line switch: ${lines.map(lineShort).join(' · ')})` : ''
  return [
    `Coverage ladder on screen: ${spec.label}${others}${spec.hedgeable ? '' : ` — ${spec.hedgeNote ?? 'no listed futures'}`} — price-protected 3m ${pct0(s.next3mPriceProtectedPct)}, 12m ${pct0(s.next12mPriceProtectedPct)}; volume secured 12m ${pct0(s.next12mVolumeSecuredPct)}; derivative share ${pct0(s.derivativeSharePct)}; ${num(s.daysOfCover, 0)} days of cover; breach months ${num(s.breaches, 0)} (off policy, of ${cells.length} months${cells.length ? ` from ${monthLabel(cells[0].month)}` : ''}${firstYear}; ${hard ? hard : 'none'} over the P10 cap, the hard rule).`,
    months.length ? `Ladder by month (price-protected % of P50, corridor, status): ${within(months, LADDER_MONTH_CHARS, '; ', 'month')}.` : '',
    cell ? drillText(d, cell) : month ? `Month drilled into: ${month}, not on this ladder.` : 'No month drilled into (a month opens the contracts, hedges and stock counts linked to it).',
  ]
}

/** The lines not on screen, each with its months off the corridor by status as spans ('Corn below minimum Jan ’27, Apr ’27 …'). */
function otherLinesText(d: BookView, line: ProcCommodityId | null): string {
  const parts = d.ladders
    .filter((l) => l.commodity !== line)
    .map((l) => {
      const off = [...OFF_CORRIDOR].map((st) => [st, l.cells.filter((c) => c.status === st).map((c) => c.month)] as const).filter(([, ms]) => ms.length > 0)
      return `${lineShort(l.commodity)} ${off.length ? off.map(([st, ms]) => `${statusWord(st)} ${monthSpans(ms)}`).join(', ') : 'in corridor'}`
    })
  return parts.length ? `${line ? 'Other lines' : 'Lines'}, months off the corridor: ${parts.join('; ')}.` : ''
}

/** The MTM table as the panel prints it: per line the physical budget and current, the variance and the net; the ladder lines left unmarked with the server's reason. */
function mtmTableText(d: BookView): string {
  const marked = new Set(d.mtm.map((m) => m.line))
  const notes = (d.provenance.note ?? '').split(NOTE_SEPARATOR).map((n) => n.trim())
  const unmarked = d.ladders
    .filter((l) => !marked.has(l.commodity))
    .map((l) => {
      const prefix = `${PROC_COMMODITIES[l.commodity].label} MTM not served: `
      const served = notes.find((n) => n.startsWith(prefix))
      return `${lineShort(l.commodity)} not marked — ${served ? ops(served.slice(prefix.length)) : l.cells.some((c) => c.r50 > 0) ? 'see the server notes' : 'no requirement to mark'}`
    })
  const rows = d.mtm.map((m) => `${lineShort(m.line)} budget ${php(m.physicalBudgetPhp)}, current ${php(m.physicalCurrentPhp)}`)
  return `MTM table (open book at budget vs the current landed cost): ${rows.join('; ') || 'no line marked'}${unmarked.length ? `; ${unmarked.join('; ')}` : ''}.`
}

function coverageDetail(d: BookView, screen?: BookScreen): string[] {
  const on = screen?.tab === 'coverage' ? screen : null
  const line = on?.line ?? null
  const pool = d.pool && (line == null || d.pool.lines.includes(line)) ? d.pool : null
  return [
    ...(line ? ladderOnScreen(d, line, on?.month ?? null) : []),
    otherLinesText(d, line),
    mtmTableText(d),
    d.mtm.length ? `Physical variance split (cost sign, negative = favourable; price / basis / freight / FX / volume): ${d.mtm.map((m) => (m.varianceSplit ? `${lineShort(m.line)} ${[m.varianceSplit.price, m.varianceSplit.basis, m.varianceSplit.freight, m.varianceSplit.fx, m.varianceSplit.volume].map(phpSigned).join(' / ')}` : `${lineShort(m.line)} no split`)).join('; ')}.` : '',
    pool ? `Feed-energy pool (corn-equivalent: ${pool.lines.map(lineShort).join(' + ')}): ${pool.cells.slice(0, 6).map((c) => `${c.month} ${pct0(c.pct)} (${kt(c.cornEquivalentCoveredT)} of ${kt(c.cornEquivalentReqT)})`).join(', ') || 'no months'}.` : d.pool ? '' : 'Feed-energy pool: not served.',
    d.basis.length
      ? `Basis: ${d.basis
          .map((b) => {
            const i = b.dates.length - 1
            const local = b.local[i]
            const ref = b.reference[i]
            return `${b.label}: local ${basisValue(local, b.unit)} vs reference ${basisValue(ref, b.unit)}, spread ${fin(local) && fin(ref) ? basisValue(local - ref, b.unit) : 'n/a'} (${b.dates[i] ?? 'n/a'})${b.modeled ? ', MODELED' : ''}`
          })
          .join('; ')}.`
      : '',
  ]
}

const FILTER_WORD = { mine: 'Needs me', open: 'Open', closed: 'Closed', all: 'All' } as const

/** An approval row as the queue shows it (A7): its decision note and window dates; a terminal row closed with no action; an open row with the actions the server computed for the persona, or why none. */
function approvalText(a: ApprovalRow, d: BookView, kept: boolean): string {
  const onChain = (d.policy.policy.doa.chains[a.ladder] ?? []).includes(d.persona)
  const blocked = (a as ApprovalRow & { blocked?: Partial<Record<string, string>> }).blocked
  const actions = !isOpenState(a.state)
    ? closedText(a.state)
    : a.allowedActions.length
      ? `actions: ${a.allowedActions.map((x) => `${x.charAt(0).toUpperCase()}${x.slice(1)}`).join(', ')}${onChain && (a.state === 'submitted' || a.state === 'escalated') && !a.allowedActions.includes('approve') && blocked?.approve ? ` (approve: ${ops(blocked.approve)})` : ''}`
      : `no action for this persona${a.blockedReason ? ` (${ops(a.blockedReason)})` : ''}`
  const window = a.window.from || a.window.to ? `, window ${fmtDate(a.window.from)} → ${fmtDate(a.window.to)}` : ''
  const note = a.decisionNote ? `; ${a.decidedBy ? `${personaName(a.decidedBy)}: ` : ''}"${a.decisionNote}"` : ''
  return `#${a.id} ${a.title} — ${a.state}${kept ? ' (kept in view after this session’s action)' : ''}, ${a.ladder}, ${php(a.notionalPhp)}${a.notionalUsd != null ? ` (${usd(a.notionalUsd)})` : ''}${a.volumeT != null ? `, ${kt(a.volumeT)}` : ''}${window}, requires ${personaName(a.requiredTier)}, maker ${personaName(a.makerPersona)}${a.decidedBy ? `, decided by ${personaName(a.decidedBy)}` : ''}${a.policyBreach ? ', POLICY BREACH' : ''}${note}; ${actions}`
}

/** The queue as it stands on screen (A7): the filter, the rows it shows (newest first, as the table sorts), the rows kept in view after an action, and how many rows the other filters hold. */
function approvalsDetail(d: BookView, screen?: BookScreen): string[] {
  const on = screen?.tab === 'approvals' ? screen : null
  const filter = on?.filter ?? 'open'
  const kept = new Set(on?.kept ?? [])
  const inFilter = (a: ApprovalRow) => (filter === 'mine' ? deskItemOf(a, d.persona) != null : filter === 'all' || isOpenState(a.state) === (filter === 'open'))
  const shown = d.approvals.filter((a) => inFilter(a) || kept.has(a.id)).sort((a, b) => b.id - a.id)
  const hidden = d.approvals.length - shown.length
  return [
    `Approvals on screen: filter ${FILTER_WORD[filter]}, ${shown.length} of ${plural(d.approvals.length, 'row')}${hidden ? ` (${hidden} more under ${filter === 'open' ? 'Closed' : filter === 'mine' ? 'All' : 'Open'})` : ''}, newest first; actions as ${personaName(d.persona)}.`,
    ...shown.map((a) => `- ${approvalText(a, d, !inFilter(a))}.`),
  ]
}

/** A rung of a DOA ladder in the policy panel's words: ₱0 is no authority, null is unlimited (policy-bound). */
function limitWord(l: DoaLimitView): string {
  const limit = l.limitPhp === 0 ? '₱0 (no authority)' : l.limitPhp == null ? 'unlimited (policy-bound)' : `${php(l.limitPhp)}${l.limitUsd != null ? ` (≈ ${usd(l.limitUsd)})` : ''}`
  return `${personaName(l.persona)} ${limit}`
}

/** The policy panel of Audit & policy: version, DOA ladders, hedge ceilings and hard rules, in the panel's words. */
function policyPanelText(p: PolicyView): string {
  const limits = (ladder: 'physical' | 'derivative') => p.limits.filter((l) => l.ladder === ladder).map(limitWord).join(', ') || 'none'
  const ceilings = Object.entries(p.policy.hedgeCeilingPct)
    .map(([line, c]) => (c ? `${lineShort(line as ProcCommodityId)} ${num(c.pct, 0)}% (${c.basis}${c.includesPhysicalForwards ? ', incl. physical forwards' : ''})` : ''))
    .filter(Boolean)
    .join(', ')
  const h = p.policy.hardRules
  return `Policy v${p.version} (set ${p.setAt.slice(0, 10)} by ${p.setBy}${p.note ? `: ${p.note}` : ''}); USD equivalents at ${num(p.fxRate, 3)} (${p.fxSource}). DOA physical: ${limits('physical')}; derivative: ${limits('derivative')}. Hedge ceilings: ${ceilings || 'none'}. Hard rules: cap at P10 (never overridable); time trigger ${h.timeTriggerBizDays} business days; value trigger buy ≤ ${h.valuePctBuy}th / restrict ≥ ${h.valuePctRestrict}th percentile; programmatic share ${frac0(h.programmaticShare)}; origin max ${frac0(h.originMaxShare)}; budget-at-risk max ${frac0(h.budgetAtRiskMax)}${h.cfar95MaxPctOfSpend != null ? `; CFaR95 max ${frac0(h.cfar95MaxPctOfSpend)} of spend` : ''}.`
}

/** Audit & policy: the newest audit rows (highest id first, as the trail lists them — A2) and the policy panel. */
function governanceDetail(d: BookView): string[] {
  const rows = [...d.audit.rows].sort((a, b) => b.id - a.id).slice(0, AUDIT_ROWS)
  return [
    rows.length ? `Audit (newest ${rows.length} of ${d.audit.rows.length}, newest first): ${rows.map((r) => `#${r.id} ${r.at.slice(0, 10)} ${r.action} ${r.entity} ${r.entityId} by ${actorName(r.actorPersona)}${r.reason ? ` — ${r.reason}` : ''}`).join('; ')}.` : 'Audit: no rows.',
    policyPanelText(d.policy),
  ]
}

const DETAIL: Record<(typeof BOOK_TABS)[number]['tab'], (d: BookView, screen?: BookScreen) => string[]> = {
  positions: positionsDetail,
  coverage: coverageDetail,
  approvals: approvalsDetail,
  governance: governanceDetail,
}

/** /procurement/book[/coverage|/approvals|/governance]: the common book picture plus the tab on screen, with the line, month or filter it shows (`screen`). */
export function bookSummary(d: BookView, tab: string, screen?: BookScreen): PageContextValue {
  const spec = BOOK_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const empty = !d.contracts.length && !d.hedges.length && !d.inventory.length && !d.ladders.length && !d.approvals.length
  const body = empty
    ? [`No book rows: ${emptyFix(d.provenance.note)}.`]
    : [
        notesLine(d.provenance.note, spec?.tab === 'coverage' ? NOTE_CHARS : WIDE_NOTE_CHARS),
        positionsLine(d),
        `Coverage (price-protected % of P50, next 3m / 12m): ${d.ladders.map(ladderText).join('; ') || 'no ladders'}.`,
        mtmLine(d),
        `Approvals: ${d.approvals.length}${d.approvals.length ? ` (${countBy(d.approvals, (a) => a.state)})` : ''}; audit ${plural(d.audit.rows.length, 'row')}, ${chainText(d.audit.verify)}.`,
        ...DETAIL[spec?.tab ?? 'positions'](d, screen),
      ]
  return {
    label: `Book — ${tabLabel}`,
    summary: undated(
      lines(
        'group',
        d.provenance.modeled
          ? `MODELED marks and landed costs (snapshot prices) on a DEMO book (${d.demo.db}${d.demo.seeded ? '' : ', not seeded'}): fictional, never a statement about the client positions.`
          : `DEMO book (${d.demo.db}${d.demo.seeded ? '' : ', not seeded'}): fictional, never a statement about the client positions.`,
        personaLine(d.persona),
        `Book as of today; tab on screen: ${tabLabel}.`,
        ...body,
      ),
      d.asOf,
    ),
  }
}

// ---------------------------------------------------------------------------
// Price outlook
// ---------------------------------------------------------------------------

/** The fan horizons a reading quotes (the chart on screen carries all twelve). */
const FAN_HORIZONS = [1, 3, 6, 12] as const
/** Budget (characters) of the Scorecard tab's leaderboard: whole rows by rRMSE, then '+N more methods' (nine lite-mode rows with every column fit). */
const LEADER_CHARS = 1500
/** Bytes the outlook summary keeps free under its budget once its notes fill the room left (the other pages keep 64 under their worst case). */
const OUTLOOK_HEADROOM = 64
/** How the fan is chosen, in the gate line (the page prints the longer FAN_RULE under the fan). */
const FAN_CHOICE = 'The fan is chosen horizon by horizon, so a pooled pass alone puts no model on it; the run notes say what each horizon shows.'
const usdT = (v: number | null | undefined) => na(v, (x) => fmtPerTonne(x, 'USD'))

/** Server sentences as plain text, their remedies in words, each closed with a full stop. */
const sentences = (xs: readonly string[]) => xs.map((s) => `${stop(ops(s))}.`).join(' ')

/**
 * 'ensemble 0.93 [0.88, 0.98], DM p 0.07, CRPS skill +0.04, cover80 80%, cover90 91%, Winkler90 45.2, hit rate 58%
 * (PT p 0.12), n 94' — the Scorecard tab's leaderboard columns in its formats (A9), each where the row carries it; the
 * Outlook tab's top methods keep the short columns ('ensemble 0.93 [0.88, 0.98], DM p 0.07, cover80 80%, n 94'), the full
 * ones being on the Scorecard tab only (N14); a row scored over fewer origins than required is its method and n only, as
 * on the page.
 */
function leaderText(r: LeaderboardRow, required: number, full = true): string {
  if (isThin(r.n, required)) return `${r.method} n ${r.n} (under ${required} origins: withheld)`
  const opt = (label: string, v: number | null | undefined, f: (x: number) => string) => (full && fin(v) ? `, ${label} ${f(v)}` : '')
  return `${r.method} ${num(r.rrmseVsFutures)}${r.ci ? ` [${num(r.ci[0])}, ${num(r.ci[1])}]` : ''}, DM p ${pVal(r.dmP)}${opt('CRPS skill', r.crpsSkill, (x) => fmtSigned(x, 2))}, cover80 ${frac0(r.coverage80)}${opt('cover90', r.coverage90, (x) => fmtPct(x, 0))}${opt('Winkler90', r.winkler90, (x) => fmtNum(x, 1))}${opt('hit rate', r.hitRate, (x) => `${fmtPct(x, 0)}${fin(r.ptP) ? ` (PT p ${pVal(r.ptP)})` : ''}`)}, n ${r.n}`
}

/** A note cut to `maxBytes` of UTF-8 on a character boundary, closed with an ellipsis. */
function cutBytes(s: string, maxBytes: number): string {
  if (utf8(s) <= maxBytes) return s
  let used = 0
  let end = 0
  for (const ch of s) {
    const b = utf8(ch)
    if (used + b > maxBytes - 3) break
    used += b
    end += ch.length
  }
  return `${s.slice(0, end)}…`
}

/**
 * The outlook's notes line in the bytes the other lines leave under the budget: whole notes in the
 * server's order (each once, as the page's strip prints them, their remedies in words), then '+N more caveats'. Unlike
 * the fixed budgets of the other pages, the outlook's notes carry state the page shows in its strip — what each horizon
 * of the fan shows, why a fan is missing — so they take the room there is.
 */
function outlookNotesLine(note: string | undefined, maxBytes: number): string {
  const parts = [...new Set((note ?? '').split(NOTE_SEPARATOR).map((s) => ops(s).trim()).filter(Boolean))]
  if (parts.length === 0 || maxBytes <= 0) return ''
  const line = (k: number): string => {
    const more = parts.length - k
    const tail = more > 0 ? `${k > 0 ? NOTE_SEPARATOR : ''}+${more} more ${more === 1 ? 'caveat' : 'caveats'}` : ''
    return `Notes: ${parts.slice(0, k).join(NOTE_SEPARATOR)}${tail}`
  }
  for (let k = parts.length; k >= 1; k--) if (utf8(line(k)) <= maxBytes) return line(k)
  // Not even the first note fits whole: cut it and count the rest.
  const more = parts.length - 1
  const tail = more > 0 ? `${NOTE_SEPARATOR}+${more} more ${more === 1 ? 'caveat' : 'caveats'}` : ''
  const room = maxBytes - utf8('Notes: ') - utf8(tail)
  return room >= 24 ? `Notes: ${cutBytes(parts[0], room)}${tail}` : ''
}

/** The state of the line when it is not ready: the page's title and the server's sentences (no run, fewer than 96 months, malt, no live vintage); a server reason beside a drawn fan, as the page's note. */
function outlookStateText(d: OutlookView): string {
  const s = lineState(d)
  const stray = strayReason(d)
  if (s.kind === 'ready') return stray ? `Server note: ${sentences([stray])}` : ''
  return `State: ${s.title}. ${sentences(s.body)}`
}

/**
 * The gate as the contract defines it (each bucket's lowest-rRMSE model, pooled) with the page's
 * finding, and how the fan is chosen where the fan is on screen (the Outlook tab, a fan drawn); a
 * line without a listed future has neither gate nor track record.
 */
function outlookGateText(d: OutlookView, scorecard: boolean): string {
  if (!hasListedFuture(d.asset)) return `Promotion gate and track record: none. ${noForecastText(d)}`
  const g = gateRead(d)
  const buckets = g.buckets.map((b) => `${BUCKET_LABEL[b.bucket]} ${GATE_LABEL[b.status]}`).join(', ')
  const fan = !scorecard && lineState(d).kind === 'ready' ? ` ${FAN_CHOICE}` : ''
  return `Promotion gate of each bucket's lowest-rRMSE model, pooled over its horizons (headline ${BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]}): ${GATE_LABEL[d.validation]}${buckets ? `; by bucket: ${buckets}` : ''}. ${g.finding.replace(/\bp 0\.00\b/g, 'p < 0.01')}${fan}`
}

/** The budget beside a fan, as a clause ('budget ₱21,400 /t'): budgets are landed costs, so the USD/t contract-price fan carries none (never back-solved). */
const budgetText = (unit: FanUnit, budget: number | null, fmt: (v: number) => string): string =>
  budget != null ? `budget ${fmt(budget)}` : unit === 'usdT' ? 'no budget line (budgets are landed costs, not contract prices)' : 'budget not stored'

/**
 * The latest settle of the contract covering the as-of month (A8: OutlookView.latestSettle, the server's procurement
 * covering-contract rule) in its own quote and in USD/t, with its date: the market's latest price, apart from the fan's
 * observed months (monthly targets). The Outlook page draws it nowhere — the Strategy page's value chip quotes it — and the
 * line says so (N6), so a reading never places it on this screen. Nothing is said when the view does not carry it (an older
 * server, malt, no settle).
 */
function latestSettleText(d: OutlookView): string {
  const s = d.latestSettle
  if (s == null || !fin(s.price)) return ''
  return `Latest settle (not drawn on this page; the Strategy value chip quotes it): ${s.contract} ${fmtNum(s.price, 2)} ${s.unit} on ${s.date} = ${usdT(s.usdT)}, the contract covering the as-of month ${d.asOf.slice(0, 7)}.`
}

/**
 * The fan in the unit picked, formatted by the page's own call: on the Outlook tab (on screen) at
 * h = 1, 3, 6 and 12 with the budget and the realised coverage; on the Scorecard tab one headline
 * line (the chart is on the other tab). The fan's observed line is the forecast target (A8): each month the mean of the
 * covering contract's daily closes dated inside it (forecast/targets.ts) — the last one a complete month, never a latest
 * price — and said so.
 */
function outlookFanText(d: OutlookView, unit: FanUnit, onScreen: boolean): string {
  if (lineState(d).kind !== 'ready') return ''
  const fan = d.fans[unit]
  if (!fan) return unit === 'landedPhpT' ? `Fan, landed PHP/t: not served. ${noLandedText(d)}` : 'Fan, USD/t: not served.'
  const fmt = fanFormat(unit)
  const f = (v: number | null) => na(v, fmt)
  if (!onScreen) {
    const [first, last] = [fanAt(fan, d.origin, 1), fanAt(fan, d.origin, 12)]
    return `Fan (Outlook tab), ${fan.unit}: P50 h1 ${f(first?.p50 ?? null)} → h12 ${f(last?.p50 ?? null)}${fan.futuresStrip ? `; futures ${f(first?.strip ?? null)} → ${f(last?.strip ?? null)}` : ''}; ${budgetText(unit, fan.budget, fmt)}.`
  }
  const lastSeen = lastObserved(fan)
  const at = FAN_HORIZONS.flatMap((h) => {
    const p = fanAt(fan, d.origin, h)
    return p ? [`h${h} ${p.month} P10 ${f(p.p10)} · P50 ${f(p.p50)} · P90 ${f(p.p90)}${fan.futuresStrip ? `, futures ${f(p.strip)}` : ''}`] : []
  })
  const budget = budgetText(unit, fan.budget, fmt)
  const observed = lastSeen ? `last observed month ${lastSeen.month} ${fmt(lastSeen.value)} (the month's mean of the covering contract's daily closes, the value the forecast is scored on — not a latest price)` : 'last observed month n/a'
  return `Fan, ${fan.unit}: ${observed}; ${at.join('; ') || 'no forecast month'}. ${budget.charAt(0).toUpperCase()}${budget.slice(1)}. ${coverageSentence(fan)}`
}

/** The opening line: the modeled landed fan when it is on screen (or, on the Scorecard tab, quoted from the Outlook tab), the out-of-sample frame otherwise, or that no fan is served. */
function outlookLead(d: OutlookView, unit: FanUnit, scorecard: boolean): string {
  if (lineState(d).kind !== 'ready') return `No price fan for ${assetLabel(d.asset)}: the State line says why.`
  if (unit === 'landedPhpT' && d.fans.landedPhpT)
    return scorecard
      ? 'MODELED landed PHP/t quoted from the Outlook tab (price uncertainty only; FX risk is measured in CFaR); the scores on screen are out of sample on contract settles in USD/t.'
      : `MODELED landed cost on screen: ${LANDED_NOTE} The USD/t forecasts and every score are out of sample on contract settles.`
  if (scorecard) return 'Out-of-sample scores of the covering contract in USD/t: rolling-origin backtest and immutable live vintages.'
  return `Out-of-sample forecasts of the covering contract in USD/t: rolling-origin backtest scores and immutable live vintages${d.fans.landedPhpT ? '; the landed PHP/t fan (MODELED legs) is on the unit switch' : ''}.`
}

/**
 * The reliability read; withheld below the floor at its horizon — and only that is said: a skill
 * figure is quoted wherever its own count reaches the floor. A line without a listed future has
 * none (the gate line says why). The Scorecard tab, where the panel is not on screen, quotes the
 * figures without the server's sentence that words them, so the run notes keep their room there.
 */
function outlookReliabilityText(d: OutlookView, scorecard: boolean): string {
  const r = reliabilityRead(d)
  const rel = d.reliability
  if (r.kind === 'none') return ''
  if (r.kind === 'building') return `${r.title} at h = ${rel.h}: no reliability figure yet; a skill figure is quoted only where its own count reaches ${d.requiredOrigins}.`
  if (r.kind === 'missing') return `${r.title}.`
  const said = !scorecard && r.sentence ? `${sentences([r.sentence])} ` : ''
  return `Reliability at h = ${rel.h} (USD/t backtest${scorecard ? ', Outlook tab' : ''}): ${said}RMSE ${usdT(rel.rmse)}; 90% band ${rel.band90 != null ? `±${usdT(rel.band90)}` : 'n/a'}; years above · below the band ${rel.yearsAbove ?? 'n/a'} · ${rel.yearsBelow ?? 'n/a'}.`
}

/**
 * The market state as of the view's as-of, headed in the Regime panel's own words (regimeEyebrow: 'Market state as of
 * <date>', after the forecast origin when the origin precedes the as-of month, or no forecast for a line without a listed
 * future) — the server reads ENSO, the tercile and the flags at the as-of, never at the origin. The release flags are the
 * Outlook tab's (the Scorecard tab, where the panel is not on screen, leaves them to it).
 */
function outlookRegimeText(d: OutlookView, scorecard: boolean): string {
  const g = d.regime
  const mae = g.errorByRegime.map((r) => `${regimeLabel(r.regime)} ${usdT(r.mae)} (n ${r.n})`).join(', ')
  const flags = scorecard ? '' : ` flags: ${g.flags.length ? within(g.flags, FLAG_CHARS, '; ', 'flag') : 'none'};`
  return `${regimeEyebrow(d, 'today')}: ENSO ${g.enso ? ops(g.enso) : 'n/a'}; US stocks-to-use ${g.stocksToUseTercile ? TERCILE_LABEL[g.stocksToUseTercile].toLowerCase() : 'tercile not served (no WASDE table, or under three visible vintages)'};${flags} MAE by ENSO regime: ${mae || 'not scored'}.`
}

/** The ensemble's rRMSE vs futures per horizon for the line in focus, from the grid the heatmap opens on; a cell scored over fewer origins than required is its n only, as the heatmap shows it. */
function outlookSkillText(d: OutlookView): string {
  const grid = skillGridOf(d, 'futures', 'rrmse')
  if (!grid) return 'Skill vs futures: no grid served.'
  const required = d.requiredOrigins
  const own = grid.cells.filter((c) => c.line === d.line).sort((a, b) => a.h - b.h)
  const others = [...new Set(grid.cells.filter((c) => c.line !== d.line).map((c) => lineShort(c.line)))]
  const thin = own.some((c) => isThin(c.n, required))
  const cells = own.length ? own.map((c) => (isThin(c.n, required) ? `h${c.h} n ${c.n}` : `h${c.h} ${num(c.value)} (${pVal(c.dmP)}, ${c.n})`)).join(', ') : `no cell for ${lineShort(d.line)}`
  return `Skill of the ensemble vs futures (rRMSE, DM p, n${thin ? `; under ${required} origins, n only` : ''}): ${cells}${others.length ? `; the grid also covers ${others.join(', ')}` : ''}.`
}

function outlookFvaText(d: OutlookView): string {
  const buckets = fvaBuckets(d.fva)
  if (!buckets.length) return 'Forecast value added: not scored.'
  const per = buckets.map((b) => {
    const steps = d.fva.filter((s) => s.bucket === b && s.value != null).sort((x, y) => FVA_STEPS.indexOf(x.step) - FVA_STEPS.indexOf(y.step))
    return `${BUCKET_LABEL[b]} ${steps.map((s) => `${s.step} ${num(s.value, 1)}${s.deltaVsPrev != null ? ` (${fmtSigned(s.deltaVsPrev, 1)})` : ''}`).join(' → ') || 'not scored'}`
  })
  return `Forecast value added (MAE USD/t; delta vs the previous step): ${per.join('; ')}.`
}

function outlookHedgehogText(d: OutlookView): string {
  const hh = d.hedgehog
  if (!hh.dates.length || !hh.vintages.length) return 'Hedgehog: no forecast vintage yet.'
  let last: string | null = null
  for (let i = 0; i < hh.realised.length; i++) if (hh.realised[i] != null && hh.dates[i]) last = hh.dates[i]
  return `Hedgehog: ${plural(hh.vintages.length, 'vintage')} as P50 paths (${HEDGEHOG_SCOPE}), ${hh.dates[0]} → ${hh.dates[hh.dates.length - 1]}; realised through ${last ?? 'n/a'}.`
}

/** The leaderboard in the page's order (outlook-helpers byRrmse): the Scorecard tab's whole board, or the Outlook tab's three best rows scored over enough origins. */
function outlookLeaderText(d: OutlookView, all: boolean): string {
  if (!d.leaderboard.length) return 'Leaderboard: no method scored.'
  const required = d.requiredOrigins
  const ordered = byRrmse(d.leaderboard, required)
  const head = `${BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]}, by rRMSE vs futures; overlapping origins, read with the intervals`
  if (all) {
    const chronos = d.leaderboard.some((r) => r.method === 'chronos') ? '' : ' No Chronos-2 row (not run).'
    return `Leaderboard (${head}): ${within(ordered.map((r) => leaderText(r, required)), LEADER_CHARS, '; ', 'method')}.${chronos}`
  }
  const top = ordered.filter((r) => !isThin(r.n, required)).slice(0, 3)
  return `Top methods (${head}): ${top.length ? top.map((r) => leaderText(r, required, false)).join('; ') : `none scored over ${required} origins yet`}.`
}

/**
 * /procurement/outlook[/scorecard]: the line's state, the latest settle of the covering contract, the promotion gate
 * with its finding, the fan in the unit on screen, the reliability read and the regime (every tab), then the tab's
 * detail — the three best methods on the Outlook tab; the skill row, the whole leaderboard, the value added and the
 * hedgehog on the Scorecard tab. The run notes take the bytes the other lines leave (outlookNotesLine), so the summary
 * fits its budget less OUTLOOK_HEADROOM without a cut.
 */
export function outlookSummary(d: OutlookView, unit: FanUnit, tab: string): PageContextValue {
  const spec = OUTLOOK_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const shared = sharedRunLines(d)
  const world = worldReferenceNote(d)
  // The per-line scorecard exists once a backtest is stored: a run without a live vintage still has one.
  const scored = lineState(d).kind !== 'blocked'
  const scorecard = spec?.tab === 'scorecard'
  const run = `${d.runId != null ? `run #${d.runId}` : 'no run'}${d.ensembleVersion ? `, ${ensembleVersionLabel(d.ensembleVersion)}` : ''}`
  // A line whose asset lists no future (malt) has no forecast origin: none is quoted.
  const header = hasListedFuture(d.asset)
    ? `Price outlook for ${assetLabel(d.asset)}: run line ${lineLabel(d.line)}${shared.length ? ` (also read by ${shared.map(lineShort).join(', ')})` : ''}, ${contractName(d.asset) ?? 'no listed future'}; origin ${originMonth(d.origin) ?? 'n/a'}, data through ${d.dataThrough ?? 'n/a'}, as of today; ${run}; tab ${tabLabel}, unit ${FAN_UNIT_LABEL[unit]}.`
    : `Price outlook for ${assetLabel(d.asset)}: line ${lineLabel(d.line)}, no listed future (a cost build-up prices it); data through ${d.dataThrough ?? 'n/a'}, as of today; ${run}; tab ${tabLabel}, unit ${FAN_UNIT_LABEL[unit]}.`
  const detail = scorecard ? [outlookSkillText(d), scored ? outlookLeaderText(d, true) : '', scored ? outlookFvaText(d) : '', scored ? outlookHedgehogText(d) : ''] : [scored ? outlookLeaderText(d, false) : '']
  const head = [outlookLead(d, unit, scorecard), personaLine(d.persona), header]
  const rest = [latestSettleText(d), world ? `World reference only: ${world}.` : '', outlookStateText(d), outlookGateText(d, scorecard), outlookFanText(d, unit, !scorecard), outlookReliabilityText(d, scorecard), outlookRegimeText(d, scorecard), ...detail]
  const others = [...head, ...rest].filter(Boolean).join('\n')
  const room = PAGE_SUMMARY_MAX_BYTES.asset - OUTLOOK_HEADROOM - utf8(others) - 1
  return {
    label: `Price outlook — ${assetLabel(d.asset)} · ${tabLabel}`,
    summary: undated(lines('asset', ...head, outlookNotesLine(d.provenance.note, room), ...rest), d.asOf),
  }
}

// ---------------------------------------------------------------------------
// Strategy
// ---------------------------------------------------------------------------

/** Bytes the strategy summary keeps free under its budget once the recommendations take the room left. */
const STRATEGY_HEADROOM = 64
/** A card's counter-argument is quoted to this many characters (the card prints it whole); the featured card's to the longer. */
const AGAINST_CHARS = 120
const FEATURED_AGAINST_CHARS = 240
/** A release blackout's reason is quoted to this many characters (the page prints it whole; the engine's sentence runs about 140). */
const BLACKOUT_CHARS = 180
/** The featured card's evidence chips, whole while they fit (the card shows three and folds the rest behind '+N more'); then a shorter budget, then none, when the room runs short. */
const EVIDENCE_BUDGETS = [900, 420, 0] as const
/** Budgets (characters) of the strategy sets whose length the view does not bound: the gap months, the gate reasons, the origin rows, the legs' sources. */
const GAP_CHARS = 900
const GATE_CHARS = 640
const ORIGIN_CHARS = 1400
const LEG_SOURCE_CHARS = 700

const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)
/** The server's sentence as plain text: backticks dropped, its remedies in words, closed with one full stop. */
const plain = (s: string): string => `${stop(ops(s))}.`

/** 'Value 1, Seasonal window 1, …; gated: Positioning (COT) — COT delayed …': the calendar's signals as the calendar prints them. */
function strategySignalsText(d: StrategyView): string {
  const cal = d.calendar
  if (cal.months.length === 0 || cal.components.length === 0) return `Window score: not scored for ${lineLabel(d.line)} yet (the strategy job writes it: Data Center › Jobs).`
  const weights = cal.components.map((c) => `${c.label} w ${fmtNum(c.weight, 1)}`).join(', ')
  const gated = sh.gatedComponents(cal)
  return `Window score of ${lineLabel(d.line)} (per signal −1 … +1): ${weights}; ${gated.length ? `gated: ${within(gated.map((g) => `${g.label} — ${ops(g.reason)}`), GATE_CHARS, '; ', 'gated signal')}` : 'no signal gated'}.`
}

/**
 * 'Attractiveness by month: Dec ’26 +0.33, …' — the calendar's total row, as printed; consecutive months that print the
 * same score read as one span ('Nov ’26 – Oct ’27 −0.25'), so a flat row costs one item, not twelve.
 */
function strategyTotalsText(d: StrategyView): string {
  const cal = d.calendar
  if (cal.months.length === 0) return ''
  const runs: { from: string; to: string; score: string }[] = []
  cal.months.forEach((m, i) => {
    const score = sh.scoreText(cal.total[i])
    const last = runs.at(-1)
    if (last && last.score === score) last.to = m
    else runs.push({ from: m, to: m, score })
  })
  return `Attractiveness by month: ${runs.map((r) => `${monthLabel(r.from)}${r.to !== r.from ? ` – ${monthLabel(r.to)}` : ''} ${r.score}`).join(', ')}.`
}

const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`
/** 'awaiting approval: 60,000 t (approval #12)' — decision 20's line as a clause; null when nothing awaits. */
const awaitingClause = (r: RecommendationView): string | null => {
  const a = sh.awaitingText(r)
  return a ? lowerFirst(a) : null
}

/** What a card offers the persona (A7): a card whose approval has ended is closed with no action; else the actions the server computed, or why none. */
function cardActions(r: RecommendationView): string {
  if (r.state && !isOpenState(r.state)) return closedText(r.state)
  if (r.allowedActions.length) return `actions: ${r.allowedActions.map((a) => ACTION_LABEL[a]).join(', ')}`
  return r.blockedReason ? `no action: ${stop(ops(r.blockedReason))}` : ''
}

/**
 * The featured card's evidence chips as the card lists them (A4: contradicting first, then the server's order), each with
 * its stance, label, value and as-of, whole while they fit `maxChars`; the chips the card's own lines quote already (its
 * validation, forecast, awaiting and unfixed-basis chips) are left out.
 */
function evidenceText(r: RecommendationView, maxChars: number): string {
  if (maxChars <= 0) return ''
  const quoted = new Set<EvidenceChip | null>([sh.validationChipOf(r), sh.forecastChipOf(r), sh.awaitingChipOf(r), sh.unfixedChipOf(r)])
  const { shown, hidden } = pickEvidence(r.evidence)
  const chips = [...shown, ...hidden].filter((e) => !quoted.has(e)).map((e) => `${e.stance} · ${e.label}: ${stop(ops(e.value))}${e.asOf ? ` (${e.asOf})` : ''}${e.modeled ? ' MODELED' : ''}`)
  return chips.length ? `evidence (stance · label: value, as-of): ${within(chips, maxChars, '; ', 'chip')}` : ''
}

/**
 * One card in the page's figures: action and size, instrument, confidence, the validation and forecast lines,
 * cover with the tonnes awaiting approval it counts (decision 20), saving, the tranches and when they complete,
 * authority and actions, the clips that changed the tonnes, a release blackout holding the tranches (a row that
 * changes nothing, decision 10) and the counter-argument. The featured card — each line's nearest action month, the one
 * the page prints in full (A4) — adds its window, notional, worst case, agreement and evidence chips (`evidenceChars`).
 */
function strategyCardText(r: RecommendationView, backtest: StrategyView['backtest'], evidenceChars: number | null = null): string {
  const featured = evidenceChars != null
  const saving = r.expectedSavingVsRatablePhp
  const forecast = sh.forecastNote(r)
  const awaiting = awaitingClause(r)
  const unfixed = sh.unfixedText(r)
  const tranches = sh.tranchesText(r)
  const binding = r.clips.filter(sh.bindingClip)
  const blackout = sh.policyNotes(r).find((p) => p.rule === 'release_blackout')
  const agreement = agreementTone(r.agreementScore)
  const parts = [
    `- ${monthLabel(r.deliveryMonth)}: ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)} (${fmtKt(r.sizeRangeT[0])} – ${fmtKt(r.sizeRangeT[1])})` : ''}${r.instrument !== 'none' ? `, ${STRATEGY_INSTRUMENT_LABEL[r.instrument]}` : ''}, ${r.confidence} confidence`,
    featured ? `window ${fmtDate(r.window.from)} → ${fmtDate(r.window.to)}` : '',
    `validation: ${plainSentence(sh.validationNote(r, backtest))}`,
    forecast ? `forecast: ${forecast}` : '',
    `cover ${sh.pctText(r.coverage.current)} → target ${sh.pctText(reachableCoverage(r.coverage).target, 0)}${awaiting ? `, counting ${awaiting}` : ''}`,
    unfixed ? lowerFirst(unfixed) : '',
    featured ? `notional ${php(r.notionalPhp)}${fin(r.notionalUsd) ? ` (${usd(r.notionalUsd)} at ${num(r.fxRate, 2)})` : ''}` : '',
    saving.value != null ? `saving vs ratable ${phpSigned(saving.value)}${saving.ciLow != null && saving.ciHigh != null ? ` [${phpSigned(saving.ciLow)}, ${phpSigned(saving.ciHigh)}]` : ''}` : 'saving vs ratable n/a',
    featured ? `worst case ${phpSigned(r.worstCasePhp)}` : '',
    featured ? `agreement ${fmtNum(r.agreementScore * 100, 0)}% (${agreement.label})` : '',
    tranches ?? '',
    `requires ${personaName(r.requiredTier)}`,
    r.state ? `${r.state}${r.approvalId != null ? ` (approval #${r.approvalId})` : ''}` : '',
    cardActions(r),
    binding.length ? `clipped: ${binding.map((c) => `${c.rule.replace('_', ' ')} ${fmtKt(c.before)} → ${fmtKt(c.after)}`).join(', ')}` : '',
    blackout ? `release blackout: ${cut(blackout.reason, BLACKOUT_CHARS)}` : '',
    `against: ${cut(r.counterArgument, featured ? FEATURED_AGAINST_CHARS : AGAINST_CHARS)}`,
    featured ? evidenceText(r, evidenceChars) : '',
  ]
  return `${parts.filter(Boolean).join('; ')}`
}

/**
 * A later action month as its one-line row on the page prints it (A4): month, action and size, instrument, confidence,
 * approver, its approval when linked, and the tonnes not booked yet it counts ('…, awaiting approval: 60,000 t (approval
 * #12)', '…, basis futures to fix').
 */
const cardBrief = (r: RecommendationView): string => {
  const awaiting = awaitingClause(r)
  return `${monthLabel(r.deliveryMonth)} ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)}` : ''}${r.instrument !== 'none' ? `, ${STRATEGY_INSTRUMENT_LABEL[r.instrument]}` : ''}, ${r.confidence} confidence, approver ${personaName(r.requiredTier)}${r.approvalId != null ? `, approval #${r.approvalId}${r.state ? ` ${r.state}` : ''}` : ''}${awaiting ? `, ${awaiting}` : ''}${sh.unfixedChipOf(r) ? ', basis futures to fix' : ''}`
}

/** A folded month as the fold lists it: month and action, cover against its reachable target, and the tonnes not booked yet it counts. */
const foldedBrief = (r: RecommendationView): string => {
  const awaiting = awaitingClause(r)
  return `${monthLabel(r.deliveryMonth)} ${RECOMMENDATION_ACTION_LABEL[r.action]}${awaiting ? `, ${awaiting}` : ''}${sh.unfixedChipOf(r) ? ', basis futures to fix' : ''}`
}

/** One month of a card list, as the summary names it, and whether it may be counted rather than named. */
interface MonthBrief {
  text: string
  month: string
  /** A card on the approval queue (counting tonnes awaiting approval, or linked to an approval): never folded (G1). */
  pinned: boolean
}

/** The value most cards share (the first seen on a tie); null for none. */
function sharedValue(rs: readonly RecommendationView[], key: (r: RecommendationView) => string): string | null {
  const n = new Map<string, number>()
  for (const r of rs) n.set(key(r), (n.get(key(r)) ?? 0) + 1)
  let best: string | null = null
  for (const [k, v] of n) if (best == null || v > (n.get(best) ?? 0)) best = k
  return best
}

const onQueue = (r: RecommendationView): boolean => awaitingClause(r) != null || r.approvalId != null

/**
 * The later months as the page lists them (A4, G1): with two or more, the attributes most of them share — the action when
 * every one has it, the instrument of the months with tonnes, the confidence and the approver — said once in the head,
 * 'unless noted', as the server's briefs do, and each month naming only its size, where it differs, its approval and the
 * tonnes not booked yet it counts ('Apr ’27 7.8 kt (approver Head of Procurement), awaiting approval: 25,000 t (approval
 * #3)'); a single month keeps its whole brief (cardBrief).
 */
function laterMonths(rs: readonly RecommendationView[]): { head: string; items: MonthBrief[] } {
  if (rs.length < 2) return { head: '', items: rs.map((r) => ({ text: cardBrief(r), month: r.deliveryMonth, pinned: onQueue(r) })) }
  const instrumentOf = (r: RecommendationView): string => (r.instrument === 'none' ? 'no instrument' : STRATEGY_INSTRUMENT_LABEL[r.instrument])
  const action = rs.every((r) => r.action === rs[0].action) ? RECOMMENDATION_ACTION_LABEL[rs[0].action] : null
  const instrument = sharedValue(
    rs.filter((r) => r.sizeT > 0),
    instrumentOf,
  )
  const confidence = sharedValue(rs, (r) => r.confidence)
  const approver = sharedValue(rs, (r) => personaName(r.requiredTier))
  const items = rs.map((r): MonthBrief => {
    const differs = [
      r.sizeT > 0 && instrumentOf(r) !== instrument ? instrumentOf(r) : null,
      r.confidence !== confidence ? `${r.confidence} confidence` : null,
      personaName(r.requiredTier) !== approver ? `approver ${personaName(r.requiredTier)}` : null,
    ].filter((x): x is string => x != null)
    const awaiting = awaitingClause(r)
    const text = `${monthLabel(r.deliveryMonth)}${action ? '' : ` ${RECOMMENDATION_ACTION_LABEL[r.action]}`}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)}` : ''}${differs.length ? ` (${differs.join(', ')})` : ''}${r.approvalId != null ? `, approval #${r.approvalId}${r.state ? ` ${r.state}` : ''}` : ''}${awaiting ? `, ${awaiting}` : ''}${sh.unfixedChipOf(r) ? ', basis futures to fix' : ''}`
    return { text, month: r.deliveryMonth, pinned: onQueue(r) }
  })
  const shared = [instrument, confidence ? `${confidence} confidence` : null, approver ? `approver ${approver}` : null].filter((x): x is string => x != null).join(', ')
  return { head: [action ? `all ${action}` : null, shared ? `${shared} unless noted` : null].filter((x): x is string => x != null).join('; '), items }
}

/**
 * Month briefs within `maxBytes` of UTF-8 (’ is three bytes): all of them when they fit; else the pinned ones first (G1:
 * a month counting tonnes awaiting approval is never folded while another month is named — only a list of queued months
 * alone too long for the room folds them too), then the others in order while they fit, listed in month order, the rest
 * counted with their months ('+3 more months (Jun ’27 – Aug ’27)') so every month is still named. PURE.
 */
function fitMonths(items: readonly MonthBrief[], maxBytes: number, terse = false): string {
  const all = items.map((b) => b.text).join('; ')
  if (utf8(all) <= maxBytes) return all
  const keep = items.map(() => false)
  const text = (): string => {
    const folded = items.filter((_, i) => !keep[i])
    // terse: the last resort of a list too long for any room, the count without its months
    const more = folded.length ? [`+${folded.length} more ${folded.length === 1 ? 'month' : 'months'}${terse ? '' : ` (${monthSpans(folded.map((b) => b.month))})`}`] : []
    return [...items.filter((_, i) => keep[i]).map((b) => b.text), ...more].join('; ')
  }
  // queued months first, each while it fits; then the others in order, stopping at the first that does not
  for (const queued of [true, false]) {
    for (let i = 0; i < items.length; i++) {
      if (keep[i] || items[i].pinned !== queued) continue
      keep[i] = true
      if (utf8(text()) > maxBytes) {
        keep[i] = false
        if (!queued) break
      }
    }
  }
  return text()
}

/**
 * The recommendations in the bytes the other lines leave (A4, G1). Every line of the asset gets its count, its nearest
 * action month written in full (the card the page prints whole: validation, forecast, cover, window, notional, saving,
 * worst case, agreement, authority and its evidence chips), every later month as the one-line rows the page lists — the
 * attributes they share said once, 'unless noted' (laterMonths) — and its folded months (decision 9) named. When the room
 * runs short the evidence is quoted shorter, then left out, and only then do the month lists share the room: a month on the
 * approval queue is never folded and every folded month is still named in the count ('+N more months (…)'), so a cut never
 * hides a card, a month or a line. Without a run, decision 16's sentence.
 */
function strategyCardsLines(d: StrategyView, maxBytes: number): string[] {
  if (!sh.hasRun(d)) return [`Recommendations: none. ${plain(sh.NO_RUN_SENTENCE)}`]
  if (d.recommendations.length === 0) return [`Recommendations: run #${d.runId} holds none for ${sh.linesText(d)}.`]
  const groups = sh.cardGroups(d).map((g) => ({ ...g, later: laterMonths(g.shown.slice(sh.FEATURED_CARDS)), folds: g.folded.map((r): MonthBrief => ({ text: foldedBrief(r), month: r.deliveryMonth, pinned: awaitingClause(r) != null })) }))
  // each line names the run of its own cards (one recommend run per line, facts §5a); a line without a card names none
  const headerOf = (g: sh.CardGroup) => `Recommendations, ${g.label}${g.runId != null ? ` (run #${g.runId})` : ''}: ${plural(g.shown.length, 'card')} on screen, ${sh.foldTitle(g.folded.length)} (folded).`
  // The shared attributes head a list that names a month; a list folded to its count alone ('+5 more months (…)') needs none.
  const laterLine = (later: ReturnType<typeof laterMonths>, namesBytes: number, terse: boolean): string => {
    const listed = fitMonths(later.items, namesBytes, terse)
    const head = later.head && !/^\+\d+ more months?( \(|$)/.test(listed) ? `; ${later.head}` : ''
    return `Later months (one-line rows on screen${head}): ${listed}.`
  }
  const build = (evidenceChars: number, namesBytes: number, terse = false): string[] =>
    groups.flatMap((g) => [
      headerOf(g),
      ...g.shown.slice(0, sh.FEATURED_CARDS).map((r) => strategyCardText(r, d.backtest, evidenceChars)),
      ...(g.later.items.length ? [laterLine(g.later, namesBytes, terse)] : []),
      ...(g.folds.length ? [`Inside policy: ${fitMonths(g.folds, namesBytes, terse)}.`] : []),
    ])
  const fits = (xs: readonly string[]) => utf8(xs.join('\n')) + 1 <= maxBytes
  for (const e of EVIDENCE_BUDGETS) {
    const out = build(e, Infinity)
    if (fits(out)) return out
  }
  // The month lists share what the cards leave: the largest per-list budget at which the whole fits (each list keeps its
  // queued months first and names the rest in its count).
  let lo = 0
  let hi = maxBytes
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(build(0, mid))) lo = mid
    else hi = mid - 1
  }
  const out = build(0, lo)
  // Not even the counts with their months fit (a worst case no live run reaches): the counts alone.
  return fits(out) ? out : build(0, 0, true)
}

/**
 * The recommendations on the tabs that do not show them (Landed cost, Evidence): one line, each line of the asset with
 * its run, its cards and its folded months counted, and its nearest action month as its one-line row; the cards in full
 * are the Windows & actions tab's (and the server's recommendations block's). Without a run, decision 16's sentence.
 */
function strategyCardsBrief(d: StrategyView): string {
  if (!sh.hasRun(d)) return `Recommendations: none. ${plain(sh.NO_RUN_SENTENCE)}`
  if (d.recommendations.length === 0) return `Recommendations: run #${d.runId} holds none for ${sh.linesText(d)}.`
  const groups = sh.cardGroups(d).map((g) => `${g.label}${g.runId != null ? ` (run #${g.runId})` : ''} ${plural(g.shown.length, 'card')}, ${sh.foldTitle(g.folded.length)}${g.shown[0] ? `, nearest ${cardBrief(g.shown[0])}` : ''}`)
  return `Recommendations (on the Windows & actions tab, not on this screen): ${groups.join('; ')}.`
}

/**
 * The coverage gap to the reachable target per month (Windows & actions), as the gap table prints it: the target is the
 * reachable one (sh.gapTargetPct, the band target capped at the effective maximum) with the band's own beside it where
 * the P10 cap holds it, so the assistant reads 94% where the screen shows 94%, never the band's 100%.
 */
function strategyGapText(d: StrategyView): string {
  if (d.coverageGap.length === 0) return `Coverage gap (${lineLabel(d.line)}): no month served.`
  const rows = d.coverageGap.map(
    (g) =>
      `${monthLabel(g.month)} ${sh.pctText(g.priceProtectedPct)}/${sh.pctText(sh.gapTargetPct(g), 0)}${sh.capHoldsTarget(g) ? ` (band ${sh.pctText(g.targetPct, 0)})` : ''} gap ${kt(g.gapToTargetT)}${sh.gapCapped(g) ? ` cap ${sh.pctText(g.p10CapPct, 0)}` : ''}${g.status !== 'in_band' ? ` ${statusWord(g.status)}` : ''}`,
  )
  return `Coverage gap to the reachable target (${lineLabel(d.line)}, as booked; cover/target (band), gap, P10 cap where it binds below the band maximum): ${within(rows, GAP_CHARS, '; ', 'month')}.`
}

/** The seasonal block (Windows & actions): the windows as the table lists them, their walk-forward status, or why there is none. */
function strategySeasonalText(d: StrategyView): string {
  const b = d.seasonal
  if (!b) return plain(sh.noSeasonalText(d))
  const { rows, hidden } = sh.seasonalWindows(b)
  const status = sh.seasonalStatus(b)
  const ws = rows.map((w) => `${w.span} ${w.move}, won ${w.won} of ${w.years}`).join('; ')
  return `Seasonal windows (${b.unit}; mean price move, its own sign): ${ws || 'none listed'}${hidden ? `; +${hidden} more` : ''}; instrument walk-forward ${status ?? 'per window'} (a window feeds the signal only when it passed).`
}

/** An origin row as the table prints it: the origin (shown, unverified), FOB and freight $/t (freight MODELED), duty, landed ₱/t, the gap to the cheapest, and the note with what is missing. */
function originRowText(o: OriginComparisonRow, l: LandedCostView): string {
  const tags = [o.origin === l.origin ? 'shown' : '', o.unverified ? 'unverified' : ''].filter(Boolean)
  const delta = o.deltaVsBestPhpT == null ? 'n/a vs cheapest' : o.deltaVsBestPhpT === 0 ? 'cheapest' : `+${fmtPhp(o.deltaVsBestPhpT, 0)} vs cheapest`
  const note = [o.note ? stop(ops(o.note)) : '', ...o.missing.map((m) => `missing: ${m}`)].filter(Boolean).join(' · ')
  return `${sh.originName(o.origin)}${tags.length ? ` (${tags.join(', ')})` : ''}: FOB ${na(o.fobUsdT, (v) => fmtUsd(v, 1))}, freight ${na(o.freightUsdT, (v) => fmtUsd(v, 1))}${o.modeledLegs.includes('freight') ? ' MODELED' : ''}, duty ${sh.dutyText(o, l)}, landed ${perTonne(o.landedPhpT)}, ${delta}${note ? ` — ${note}` : ''}`
}

/**
 * The Landed cost tab as it draws it: the total against the budget at the FX the tab serves with the FX-vs-budget note
 * under the chart, every leg of the waterfall in its order (MODELED where hatched), the duty note, the legs' sources (the
 * panel's provenance), and the origin table row by row: the origin the waterfall shows first (never the one cut), then the
 * table's order (by landed cost, an unpriced origin last).
 */
function strategyLandedText(d: StrategyView): string[] {
  const l = d.landed
  if (!l) return [`Landed cost: none for ${lineLabel(d.line)} (no reference price).`]
  const fxLeg = sh.fxLegOf(l)
  const modeled = l.legs.filter((x) => x.modeled).length
  const budget = l.budgetPhpT != null ? `budget ${perTonne(l.budgetPhpT)}` : sh.noBudgetText(l.line)
  const cogs = l.vatCreditable && l.effectiveCostPhpT !== l.totalPhpT ? `, cost of goods ${perTonne(l.effectiveCostPhpT)} with the VAT credited` : ''
  const fx = fxLeg ? ` ${fxLeg.label} ${perTonne(fxLeg.phpT)}${fxLeg.note ? ` — ${stop(ops(fxLeg.note))}` : ''}.` : ''
  const head = `Landed cost of ${lineLabel(l.line)} from ${sh.originName(l.origin)}: ${perTonne(l.totalPhpT)}${cogs} (${l.legs.length} legs, ${modeled} MODELED); ${budget}. ${sh.fxRateText(l)}.${fx}`
  const legs = l.legs.length ? `Build-up (₱/t, the waterfall's legs in order, MODELED where hatched): ${l.legs.map((x) => `${x.label} ${na(x.phpT, (v) => fmtPhp(v, 0))}${x.modeled ? ' MODELED' : ''}`).join('; ')}.` : ''
  const t = l.tariff
  const duty = t ? `Duty ${t.regime} ${fmtNum(t.ratePct, Number.isInteger(t.ratePct) ? 0 : 1)}%${t.quotaBucket === 'in' ? ' in-quota' : t.quotaBucket === 'out' ? ' out-of-quota' : ''} — ${stop(t.source)}.` : ''
  const sources = [...new Set(l.legs.map((x) => x.source?.name).filter((s): s is string => !!s))].map((s) => stop(ops(s)))
  const src = sources.length ? `Leg sources: ${within(sources, LEG_SOURCE_CHARS, ' · ', 'source')}.` : ''
  const byLanded = [...l.byOrigin].sort((a, b) => (a.landedPhpT ?? Infinity) - (b.landedPhpT ?? Infinity))
  const rows = [...byLanded.filter((o) => o.origin === l.origin), ...byLanded.filter((o) => o.origin !== l.origin)].map((o) => originRowText(o, l))
  const origins = rows.length ? `Landed cost by origin (the table at the ${(sh.FX_LABEL[l.fxMode] ?? l.fxMode).toLowerCase()} rate, cash view DDP mill; the origin shown first, then by landed cost): ${within(rows, ORIGIN_CHARS, '; ', 'origin')}.` : ''
  return [head, legs, duty, src, origins]
}

/** The substitution monitor (Landed cost tab, corn and wheat): the ratio and verdict, or Not judged; the switches; the LP state. */
function strategySubstitutionText(d: StrategyView): string {
  if (!sh.substitutionApplies(d.asset)) return ''
  const s = d.substitution
  if (!s) return 'Substitution monitor: no view (not one date prices both a corn and a feed-wheat landed cost).'
  const r = sh.substitutionRead(s)
  const lp = sh.lpState(s)
  const now = r.judged ? `${num(r.ratio, 3)} at ${s.current.asOf ?? 'n/a'}: ${r.verdict}` : `${sh.NOT_JUDGED} (no landed price pair at the as-of)`
  const be = r.breakEven ? `; with corn at ${perTonne(r.breakEven.cornPhpT)} feed wheat wins below ${perTonne(r.breakEven.poultry)} (poultry), ${perTonne(r.breakEven.swine)} (swine)` : ''
  return `Substitution (feed wheat ÷ corn landed): ${now}; switches poultry ${num(r.switches.poultry, 3)}, swine ${num(r.switches.swine, 3)}${be}. ${lp ? `${lp.title}: ${lp.text}` : 'LP shadow prices served.'}`
}

/**
 * The decision backtest per line (Evidence tab, A10): per strategy the saving vs ratable with its interval, P(beat
 * ratable), the worst 12 months, CFaR95 per tonne and the turnover, in the table's formats; the permutation p with its
 * shifts; the regime chip and the regime rows that explain it (the policy ladder + signal tilt's saving outside each);
 * or the line's explicit state.
 */
function strategyBacktestText(d: StrategyView): string[] {
  return sh.viewLines(d).map((line) => {
    const st = sh.backtestState(d, line)
    if (st.kind === 'none') return `${st.title}: ${plain(st.text)}`
    const b = st.backtest
    const rows = b.results.map((r) => `${sh.strategyLabel(r.strategy)} achieved ${na(r.achievedPhpPerT, (x) => fmtPhp(x, 0))} /t, saving ${sh.savingText(r)}, P(beat ratable) ${na(r.pBeatRatable, (x) => fmtPct(x, 0))}, worst 12 m ${na(r.worst12m, (x) => fmtPhp(x, 0))}, CFaR95 ${na(r.cfar95, (x) => fmtPhp(x, 0))} /t, turnover ${na(r.turnover, (x) => `${fmtNum(x, 1)}×`)}`)
    const m = sh.ladderModelOf(b)
    const regimes = m && m.regimes.length ? `; saving ex-regime (${sh.strategyLabel(m.strategy)}): ${m.regimes.map((g) => `${g.name} ${plural(g.months, 'month')}, ${g.savingExRegime == null ? 'not computed' : fmtPerTonne(g.savingExRegime, 'PHP')}`).join('; ')}` : ''
    return `Decision backtest of ${lineLabel(line)} ${b.period.from} → ${b.period.to} (${num(b.nYears, 1)} years, saving vs ratable [95% CI]): ${rows.join('; ')}; permutation ${sh.permutationText(b)}; ${sh.regimeChip(b.regimeRobust).label.toLowerCase()}${regimes}.`
  })
}

/** Cost at risk before and after the proposed actions (Evidence tab), in the page's compact format. */
function strategyCfarText(d: StrategyView): string {
  const c = d.cfar
  if (!c) return sh.hasRun(d) ? 'Cost at risk: not served for this run.' : `Cost at risk: none. ${plain(sh.NO_RUN_SENTENCE)}`
  const side = (label: string, s: CfarSide | null) => (s ? `${label} expected ${php(s.expectedPhp)}, P95 ${php(s.p95Php)}, CFaR95 ${php(s.cfar95Php)}, P(cost > budget) ${s.pOverBudget == null ? 'n/a' : fmtPct(s.pOverBudget, 0)}` : `${label}: not served (no tonnes proposed)`)
  const budget = c.budgetPhp != null ? `budget ${php(c.budgetPhp)}` : `${sh.noBudgetText(d.line)} over the horizon`
  return `Cost at risk, ${num(c.horizonMonths, 0)} months (MODELED, ${num(c.nPaths, 0)} paths, seed ${c.seed}): ${side('before', c.before)}; ${side('after the proposed actions', c.after)}; ${budget}.`
}

/**
 * /procurement/strategy[/landed-cost|/evidence]: the run (each line's own when the lines' runs differ), then what the tab
 * shows. Windows & actions: the window score (weights, gated signals with their reasons, the attractiveness per month),
 * the carry read, the recommendations per line under their own run — the nearest action month in full with its evidence,
 * the later months as the one-line rows the page lists, the folded months named — the coverage gap and the seasonal
 * windows. Landed cost: the build-up leg by leg at the served FX, the origin table and the substitution read. Evidence:
 * the decision backtest per line and the cost at risk. The tabs that do not show the cards or the window score carry the
 * recommendations as one line (strategyCardsBrief): the cards and the calendar are in the server's blocks, and the bytes
 * go to the figures on screen (A15: the chat prompt stays within its budget). Every figure takes the page's own format
 * call (strategy-helpers); the cards take the bytes the other lines leave, so the summary fits its budget uncut.
 */
/**
 * The Monthly plan tab (options program Stage 5), persona-free and date-stable: this month's to-dos by who moves them
 * next, then each line's delivery months with a requirement — how the month is priced by layer, its action, who
 * acts next and the structure picked — in the plan helpers' own strings, so the page and the reading match. Each line
 * takes an equal share of `roomBytes` (months kept whole while they fit, the rest counted); the rule's sentence of the
 * first month compared is said once per line, since the rule is one for every month.
 */
export function strategyPlanText(d: StrategyView, roomBytes: number): string[] {
  const p = d.plan
  const out = [`Monthly plan: rows are delivery months; "this month" is ${p.month}, the as-of's calendar month. ${ph.thisMonthTitle(p)}; option premium due this month ${p.thisMonth.premiumPhp == null ? 'none' : fmtPhpCompact(p.thisMonth.premiumPhp)}.`]
  if (p.expiries.length) out.push(`Expiry watch: ${within(p.expiries.map((e) => `${e.kind} ${e.hedgeId} ${e.contractMonth} expires ${e.watch.expiry}: ${EXPIRY_ACTION_LABEL[e.watch.action].toLowerCase()} — ${e.watch.why}`), 900, '; ', 'option')}.`)
  for (const g of ph.toDoGroups(p.thisMonth.items)) out.push(`${g.label}: ${within(g.items.map((x) => `${ph.toDoText(x)}${x.premiumPhp != null ? ` (premium ${fmtPhpCompact(x.premiumPhp)})` : ''}`), 600, '; ', 'item')}.`)
  // A few characters here take three bytes (’, —, ₱): the character budget keeps 15 % of slack for them.
  const perLine = Math.max(400, Math.floor((roomBytes - utf8(out.join('\n'))) / Math.max(1, p.lines.length) / 1.15))
  for (const l of p.lines) {
    const months = l.rows
      .filter((r) => r.requirementT > 0)
      .map((r) => {
        const a = r.action
        const h = a?.hedge ?? null
        const how = `${ph.segmentsText(r).replace(/^[^:]+: /, '')}; priced ${r.pricedPct == null ? 'n/a' : `${fmtNum(r.pricedPct, 0)}%`}${r.band ? ` (target ${fmtNum(r.band.targetPct, 0)}%)` : ''}`
        const act = a == null ? 'no recommendation' : `${ph.actionText(a)}; next: ${a.next.label}${h ? `; ${STRUCTURE_LABEL[h.pick].toLowerCase()} picked` : a.noHedgeReason ? `; ${a.noHedgeReason}` : ''}`
        return `${monthLabel(r.month)}: ${how}; ${act}`
      })
    const firstWhy = l.rows.find((r) => r.action?.hedge != null)?.action?.hedge?.why
    const options = [...new Set(l.rows.flatMap((r) => r.options.map((o) => `${o.kind} ${o.hedgeId} ${o.lots} lots ${o.contractMonth}${o.expiry ? ` expiring ${o.expiry}` : ''}`)))]
    const tail = [
      firstWhy ? ` Structure rule (first month compared): ${firstWhy}.` : '',
      ` Options booked: ${options.length ? within(options, 300, '; ', 'option') : 'none'}.`,
      l.cfar ? ` Cost at risk (95 %) ${fmtPhpCompact(l.cfar.beforeCfar95Php)} before, ${fmtPhpCompact(l.cfar.afterCfar95Php)} after (options at their payoff).` : '',
    ].join('')
    const head = `${lineLabel(l.line)} plan (${l.runId != null ? `run #${l.runId}` : 'no run'}): `
    out.push(`${head}${months.length ? within(months, Math.max(120, perLine - head.length - tail.length), ' | ', 'month') : 'no month with a requirement'}.${tail}`)
  }
  return out
}

export function strategySummary(d: StrategyView, tab: string): PageContextValue {
  const spec = STRATEGY_TABS.find((x) => x.tab === tab)
  const tabLabel = spec?.label ?? tab
  const run = sh.hasRun(d) ? sh.runsText(d) : `no strategy run yet (${stop(ops(sh.NO_RUN_SENTENCE.replace(/^No strategy run yet: /, '')))})`
  const head = [
    "MODELED recommendations sized inside the policy; a card's validation is its line's strategy backtest unless a forecast tilt applies.",
    personaLine(d.persona),
    `Strategy for ${assetLabel(d.asset)}: lines ${sh.linesText(d)}; as of ${d.asOf}; ${run}; policy v${d.policyVersion}; tab ${tabLabel}.`,
    notesLine(d.provenance.note),
  ]
  const label = `Strategy — ${assetLabel(d.asset)} · ${tabLabel}`
  if (spec?.tab === 'plan') return { label, summary: lines('asset', ...head, ...strategyPlanText(d, PAGE_SUMMARY_MAX_BYTES.asset - STRATEGY_HEADROOM - utf8(head.filter(Boolean).join('\n')) - 1)) }
  if (spec?.tab === 'landed-cost' || spec?.tab === 'evidence') {
    const detail = spec.tab === 'landed-cost' ? [...strategyLandedText(d), strategySubstitutionText(d)] : [...strategyBacktestText(d), strategyCfarText(d)]
    return { label, summary: lines('asset', ...head, strategyCardsBrief(d), ...detail) }
  }
  const carry = sh.carryText(d.carry)
  const common = [strategySignalsText(d), strategyTotalsText(d), carry ? `Carry (${lineLabel(d.line)}): ${carry}.` : '']
  const detail = [strategyGapText(d), strategySeasonalText(d)]
  const others = [...head, ...common, ...detail].filter(Boolean)
  const room = PAGE_SUMMARY_MAX_BYTES.asset - STRATEGY_HEADROOM - utf8(others.join('\n')) - 1
  return { label, summary: lines('asset', ...head, ...common, ...strategyCardsLines(d, room), ...detail) }
}

// ---------------------------------------------------------------------------
// Committee report
// ---------------------------------------------------------------------------
//
// The report's reading of the view, shared by the page and its summary so both print one string per
// figure: the six numbers and the exposure figures as the page formats them (the view's *Pct fields
// are 0–100, pOverBudget a probability), each with the reason it is missing: the first of the view's
// sentences under the figure's head when it wrote one (its details stay notes), else the page's rule
// (the contract carries figures, not reasons: a rule states what leaves the figure null, never a cause
// the view does not show); the Demo-book reading of the provenance note (the report has no demo
// field); the twelve-month window; and the gate of the ensemble's skill cells, read with the shared
// promotion gate (validationStatus) and withheld below the origins it needs.

/** The committee report's page label (the registry wraps its summary in '[label]\n'). */
export const COMMITTEE_LABEL = 'Procurement committee report'

/**
 * The report is mounted outside the procurement layout: there is no layout layer and no derivation drawer, so the
 * context AiAnalyst digests is the page entry alone, '[label]\n' and the summary, which the server caps at
 * ANALYST_LIMITS.maxSummaryBytes. The summary's budget is that cap less the wrapper.
 */
export const COMMITTEE_SUMMARY_MAX_BYTES = ANALYST_LIMITS.maxSummaryBytes - utf8(`[${COMMITTEE_LABEL}]\n`)
/** Bytes the committee summary keeps free under its budget once the decisions and the methodology take the room left. */
const COMMITTEE_HEADROOM = 64
/** A decision card's counter-argument is quoted to this many characters (the card prints it whole). */
const COMMITTEE_AGAINST_CHARS = 160
/** A decision card's evidence rows, whole while they fit (the report prints every row). */
const COMMITTEE_EVIDENCE_CHARS = 360
/** Budgets (characters) of the report's sets the summary quotes whole items of: the notes, the ladders, the scorecard rows, the derivations. */
const REPORT_NOTE_CHARS = 1200
const LADDER_CHARS = 900
const SCORECARD_CHARS = 1000
const DERIVATION_NAMES_CHARS = 520

/** Decision 6's sentence when no contract was delivered this fiscal year (keyed on sixNumbers.ppvYtdPhp == null). */
export const PPV_EMPTY_SENTENCE = 'No delivered contract this fiscal year: the PPV bridge starts with the first delivery'
/** Why the group risk figures are missing: no group risk mark is stored on or before the as-of (the job said in words, as the report prints it). */
export const NO_GROUP_MARK = plainReportText('No group risk mark is stored on or before the as-of: procurement.mark writes it (Data Center → Jobs)')
/** Why the skill figure is missing when no line has a scored backtest origin. */
const NO_SCORED_LINE = plainReportText('No line has a scored forecast origin yet: procurement.backtest stores them (Data Center → Jobs)')
/** Why a stored group mark has no P(cost > budget): it prices the group budget only when every month with a requirement has a budget (the mark job's rule). */
export const NO_GROUP_BUDGET = 'Not computed: some months with a requirement have no budget, and the group mark needs them all'

/** How the Demo-book sentence of the report's provenance note opens (server/procurement/views.ts; the report carries no demo field). */
const DEMO_BOOK_HEAD = /^Demo book\b/

/** The server's ' · '-joined note as distinct trimmed sentences, in order. */
function noteParts(note: string | undefined): string[] {
  return [
    ...new Set(
      (note ?? '')
        .split(NOTE_SEPARATOR)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ]
}

/** True when the report's provenance note carries the Demo-book sentence: the book is the fictional DEMO book. */
export function isDemoReport(d: Pick<CommitteeReportView, 'provenance'>): boolean {
  return noteParts(d.provenance.note).some((p) => DEMO_BOOK_HEAD.test(p))
}

/** The server's notes, whole and in order, without the Demo-book sentence (the DEMO chip says it). */
export function reportNotes(d: Pick<CommitteeReportView, 'provenance'>): string[] {
  return noteParts(d.provenance.note).filter((p) => !DEMO_BOOK_HEAD.test(p))
}

/**
 * The heads the report view opens its note's sentences with ('<head>: <reason>', the report view's
 * REPORT_NOTE_HEADS in server/procurement/report.ts; not part of the frozen contract, so a test reads
 * that file and fails on any drift), so the page sets each sentence beside the figure or block it
 * explains. A sentence under any other head stays in the page's Notes: nothing is dropped.
 */
export const REPORT_NOTE_HEADS = {
  period: 'Period',
  fx: 'FX',
  requirement: 'Requirement',
  priceProtected: 'Price protected',
  landed: 'Landed vs budget',
  ppv: 'PPV YTD',
  cfar: 'Cost at risk',
  pOverBudget: 'P(over budget)',
  exposure: 'Exposure',
  skill: 'Skill vs futures',
  scorecard: 'Scorecard',
  decisions: 'Decisions',
  ladders: 'Ladders',
} as const
export type ReportNoteHead = keyof typeof REPORT_NOTE_HEADS

const REPORT_HEAD_ENTRIES = Object.entries(REPORT_NOTE_HEADS) as [ReportNoteHead, string][]

/** The head a note sentence opens with; null under no known head. */
export const reportNoteHead = (note: string): ReportNoteHead | null => REPORT_HEAD_ENTRIES.find(([, h]) => note.startsWith(`${h}: `))?.[0] ?? null

/** The sentences of the report's note under one head, in order, each without its head. */
export function reportNotesUnder(d: Pick<CommitteeReportView, 'provenance'>, head: ReportNoteHead): string[] {
  const h = REPORT_NOTE_HEADS[head]
  return reportNotes(d)
    .filter((n) => reportNoteHead(n) === head)
    .map((n) => n.slice(h.length + 2))
}

/**
 * A server sentence as printed for the committee: backticks dropped, an operator remedy (an API path, an npm command)
 * said as where the fix lives and the report's developer text (a table, a job, a code reference, a series id) said in
 * words (remedies.ts plainReportText, then plainRemedies' catalog-id rule), trimmed, a capital first letter.
 */
export function reportSentence(s: string): string {
  const t = plainRemedies(plainReportText(plainSentence(s))).trim()
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : t
}

/** The report's window ('YYYY-MM'): the twelve delivery months from the as-of month and the next delivery month (M+1) the landed figure reads; null for an as-of that is not a date. */
export function reportWindow(asOf: string): { from: string; to: string; next: string } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])/.test(asOf)) return null
  const from = asOf.slice(0, 7)
  return { from, to: monthAfter(from, 11), next: monthAfter(from, 1) }
}

/** One figure of the report as the page prints it, or why the report has none. */
export interface ReportFigure {
  /** The figure as the page prints it; null when the report has none (the page prints an em dash, the summary n/a). */
  text: string | null
  /** Why the figure is missing; null when it is present. */
  reason: string | null
  /** The head of the server's sentences the reason quotes; absent when the reason is the page's own rule. */
  reasonHead?: ReportNoteHead
}

const figureOf = (text: string): ReportFigure => ({ text, reason: null })
const noFigure = (reason: string): ReportFigure => ({ text: null, reason })
/** A missing figure's reason is quoted to this many characters in the summary (the page prints it whole). */
const REASON_CHARS = 140
/**
 * A missing figure: the first of the server's sentences under its head when it wrote some (it says why
 * for this database: a PPV withheld for an unpriced delivery is not "no delivery"), else the page's rule
 * sentence. The report view writes a head's headline first and its details after it (the lines left out
 * of the landed figure, the unpriced deliveries behind a withheld PPV): the details are no part of the
 * reason and stay notes (the page sets them under the figures, the summary among its notes).
 */
function missingFigure(d: Pick<CommitteeReportView, 'provenance'>, head: ReportNoteHead, rule: string): ReportFigure {
  const first = reportNotesUnder(d, head)[0]
  const reason = first == null ? '' : reportSentence(first)
  return reason ? { text: null, reason, reasonHead: head } : noFigure(rule)
}
/** A figure in a summary line: its text, or n/a with the page's reason (cut to REASON_CHARS). */
const figureText = (f: ReportFigure): string => f.text ?? `n/a (${cut(f.reason ?? 'not served', REASON_CHARS)})`

export type SixNumberKey = 'requirement' | 'priceProtected' | 'landedVsBudget' | 'ppvYtd' | 'cfar95' | 'skill'

const trackRecordText = (s: CommitteeReportView['sixNumbers']['skillVsFutures']): string => `Track record building: ${fmtNum(s.scoredOrigins, 0)} of ${fmtNum(s.requiredOrigins, 0)} origins scored`

/**
 * The six numbers as the page prints them. A skill figure scored over fewer origins than the gate
 * needs is withheld (the heatmap's rule), and the reason says so.
 */
export function committeeSixNumbers(d: Pick<CommitteeReportView, 'asOf' | 'sixNumbers' | 'provenance'>): Record<SixNumberKey, ReportFigure> {
  const s = d.sixNumbers
  const w = reportWindow(d.asOf)
  const skill = s.skillVsFutures
  return {
    requirement: s.requirement12mT.value > 0 ? figureOf(fmtKt(s.requirement12mT.value)) : missingFigure(d, 'requirement', 'No requirement in the twelve delivery months'),
    priceProtected: fin(s.priceProtectedPct) ? figureOf(fmtPct(s.priceProtectedPct / 100, 1)) : missingFigure(d, 'priceProtected', 'No requirement in the twelve delivery months to protect'),
    landedVsBudget: fin(s.landedVsBudgetPct)
      ? figureOf(fmtPctSigned(s.landedVsBudgetPct / 100, 1))
      : missingFigure(d, 'landed', `No line has both a landed cost and a budget for ${w ? monthLabel(w.next) : 'the next'} delivery`),
    ppvYtd: fin(s.ppvYtdPhp) ? figureOf(fmtPhpCompactSigned(s.ppvYtdPhp)) : missingFigure(d, 'ppv', PPV_EMPTY_SENTENCE),
    cfar95: fin(s.cfar95Php) ? figureOf(fmtPhpCompact(s.cfar95Php)) : missingFigure(d, 'cfar', NO_GROUP_MARK),
    // No scored line at all reads as no origin (the view serves it as a track record of 0 building); a withheld figure says so.
    skill:
      !fin(skill.value) && skill.scoredOrigins === 0
        ? missingFigure(d, 'skill', NO_SCORED_LINE)
        : skill.trackRecordBuilding
          ? noFigure(trackRecordText(skill))
          : fin(skill.value)
            ? figureOf(fmtNum(skill.value, 2))
            : missingFigure(d, 'skill', NO_SCORED_LINE),
  }
}

export type ExposureKey = 'openT' | 'openPhp' | 'fxOpenUsd' | 'cfar95' | 'earningsAtRisk' | 'pOverBudget'

/**
 * The exposure block as the page prints it. CFaR, earnings at risk and P(cost > budget) are the
 * stored group mark's: without a mark (the six numbers' CFaR is null) the block's CFaR is never
 * printed as the zero the contract's number type would carry.
 */
export function exposureFigures(d: Pick<CommitteeReportView, 'sixNumbers' | 'exposure' | 'fx' | 'provenance'>): Record<ExposureKey, ReportFigure> {
  const e = d.exposure
  const marked = fin(d.sixNumbers.cfar95Php)
  return {
    openT: figureOf(fmtKt(e.openT)),
    // The USD still to pay over the window (USD-priced contracted tonnes not fixed in pesos plus the tonnes still to buy, at
    // each month's reference USD/t, before FX hedges) at the FX tile's BSP rate: without a rate, or without a month that
    // carries a USD exposure (the server's null), there is none to print, never ₱0 — and the reason says which.
    openPhp: fin(d.fx.bspRate) && fin(e.openPhp) ? figureOf(fmtPhpCompact(e.openPhp)) : noFigure(fin(d.fx.bspRate) ? 'No month in the window carries a priced USD exposure' : 'Not computed: no BSP rate is stored'),
    fxOpenUsd: fin(e.fxOpenUsd) ? figureOf(fmtUsdCompact(e.fxOpenUsd)) : noFigure('No month in the window carries a priced USD exposure'),
    cfar95: marked && fin(e.cfar95Php) ? figureOf(fmtPhpCompact(e.cfar95Php)) : missingFigure(d, 'cfar', NO_GROUP_MARK),
    earningsAtRisk: fin(e.earningsAtRiskPhp) ? figureOf(fmtPhpCompact(e.earningsAtRiskPhp)) : missingFigure(d, 'cfar', marked ? 'Not in the stored group mark' : NO_GROUP_MARK),
    pOverBudget: fin(e.pOverBudget) ? figureOf(fmtPct(e.pOverBudget, 0)) : missingFigure(d, 'pOverBudget', marked ? NO_GROUP_BUDGET : NO_GROUP_MARK),
  }
}

/**
 * The heads whose first sentence serves as a missing figure's reason (missingFigure): the page does not
 * repeat that sentence beside a figure, nor the summary among its notes. The sentences after it under
 * the same head are the reason's details and stay notes.
 */
export function reportReasonHeads(d: CommitteeReportView): Set<ReportNoteHead> {
  const figures = [...Object.values(committeeSixNumbers(d)), ...Object.values(exposureFigures(d))]
  return new Set(figures.flatMap((f) => (f.reasonHead ? [f.reasonHead] : [])))
}

/** The note sentences quoted as a missing figure's reason, whole: the first under each reason head. */
function reasonNotes(d: CommitteeReportView): Set<string> {
  const notes = reportNotes(d)
  const out = new Set<string>()
  for (const head of reportReasonHeads(d)) {
    const first = notes.find((n) => reportNoteHead(n) === head)
    if (first != null) out.add(first)
  }
  return out
}

/** The gate of one ensemble skill cell against the futures benchmark, in words. */
export interface SkillVerdict {
  status: ValidationStatus
  /** 'beats futures' (passed), 'futures wins' (failed at rRMSE ≥ 1), 'not significant' (failed below 1) or 'no DM/HLN p' (untested). */
  words: string
}

/** A cell's gate read with the shared promotion gate; null when it has no figure or fewer origins than the gate needs (withheld, n only). */
export function skillVerdict(c: Pick<SkillCell, 'value' | 'dmP' | 'n'> | null, required: number = MIN_SCORED_ORIGINS): SkillVerdict | null {
  if (!c || !fin(c.value) || isThin(c.n, required)) return null
  const status = validationStatus(c.value, c.dmP, c.n)
  if (status === 'passed') return { status, words: 'beats futures' }
  if (status === 'failed') return { status, words: c.value >= 1 ? 'futures wins' : 'not significant' }
  return { status, words: 'no DM/HLN p' }
}

type ScorecardRow = CommitteeReportView['scorecard'][number]

/** The scorecard row the six numbers' skill figure is read from: the row whose h3 cell carries that figure over that n (decision 3's line); null when none does. */
export function skillRow(d: Pick<CommitteeReportView, 'sixNumbers' | 'scorecard'>): ScorecardRow | null {
  const s = d.sixNumbers.skillVsFutures
  if (!fin(s.value)) return null
  return d.scorecard.find((r) => r.h3 != null && r.h3.value === s.value && r.h3.n === s.scoredOrigins) ?? null
}

/** The skill figure's line and its gate's words: from its h3 cell when the scorecard has it, else 'futures wins' when the figure alone shows it (rRMSE ≥ 1). */
export function skillContext(d: Pick<CommitteeReportView, 'sixNumbers' | 'scorecard'>): { line: ProcCommodityId | null; verdict: SkillVerdict | null; words: string | null } {
  const s = d.sixNumbers.skillVsFutures
  const row = skillRow(d)
  const verdict = row ? skillVerdict(row.h3, s.requiredOrigins) : null
  const words = verdict?.words ?? (fin(s.value) && s.value >= 1 && !s.trackRecordBuilding ? 'futures wins' : null)
  return { line: row?.line ?? null, verdict, words }
}

/** The line whose price run a line's scores come from, when it is another line's (feed wheat reads the milling-wheat run); null for its own. */
export function sharedRunOf(line: ProcCommodityId): ProcCommodityId | null {
  const run = priceRunLine(line)
  return run !== line ? run : null
}

/** Why a scorecard row quotes no skill figure; null when a cell of it does. */
export function scorecardReason(row: ScorecardRow, required: number = MIN_SCORED_ORIGINS): string | null {
  const cells = [row.h3, row.h6, row.h12]
  if (cells.some((c) => c != null && fin(c.value) && !isThin(c.n, required))) return null
  if (!hasListedFuture(row.asset)) return noForecastText({ asset: row.asset, line: row.line })
  const n = Math.max(0, ...cells.map((c) => c?.n ?? 0))
  if (n > 0) return `Track record building: ${fmtNum(n, 0)} of ${fmtNum(required, 0)} origins scored, so no skill figure is quoted yet`
  return 'No scored forecast origin is stored for this line’s price run yet; the Price outlook page says why'
}

/** 'h3 1.22 (p 0.02, n 99, futures wins)'; a cell under the origins the gate needs is its n only, as on the page. */
function committeeCellText(c: SkillCell | null, h: number, required: number): string {
  if (!c || !fin(c.value)) return `h${h} n/a${c?.n ? ` (n ${c.n})` : ''}`
  if (isThin(c.n, required)) return `h${h} n ${c.n} (under ${required}, withheld)`
  const v = skillVerdict(c, required)
  return `h${h} ${num(c.value)} (p ${pVal(c.dmP)}, n ${c.n}${v ? `, ${v.words}` : ''})`
}

const sameCell = (a: SkillCell | null, b: SkillCell | null): boolean => (a == null || b == null ? a === b : a.value === b.value && a.dmP === b.dmP && a.n === b.n && a.ciLow === b.ciLow && a.ciHigh === b.ciHigh)

/**
 * One scorecard row: the gate's words once when every cell shares them ('Corn futures wins: h3 1.22 (p 0.02,
 * n 99), …'), else per cell; a line reading another line's run with the same cells says so instead of
 * repeating them; a row without a figure is its reason.
 */
function committeeRowText(r: ScorecardRow, rows: readonly ScorecardRow[], required: number): string {
  const reason = scorecardReason(r, required)
  const run = sharedRunOf(r.line)
  const source = run ? rows.find((x) => x.line === run) : undefined
  if (reason) {
    if (run && source && scorecardReason(source, required) === reason) return `${lineShort(r.line)}: as the ${lineShort(run)} run`
    // The page prints the no-forecast sentence whole; the summary says it in a clause.
    return `${lineShort(r.line)}: ${hasListedFuture(r.asset) ? reason.replace(/\.$/, '') : 'no listed future, so no forecast to score (a cost build-up prices the line)'}`
  }
  if (run && source && sameCell(r.h3, source.h3) && sameCell(r.h6, source.h6) && sameCell(r.h12, source.h12)) return `${lineShort(r.line)}: the ${lineShort(run)} run’s cells`
  const cells: [SkillCell | null, number][] = [
    [r.h3, 3],
    [r.h6, 6],
    [r.h12, 12],
  ]
  const words = cells.map(([c]) => skillVerdict(c, required)?.words ?? null)
  const shared = words.every((w) => w != null && w === words[0]) ? words[0] : null
  const text = cells.map(([c, h]) => (shared && c && fin(c.value) ? `h${h} ${num(c.value)} (p ${pVal(c.dmP)}, n ${c.n})` : committeeCellText(c, h, required)))
  return `${lineShort(r.line)}${run ? ` (${lineShort(run)} run)` : ''}${shared ? ` ${shared}` : ''}: ${text.join(', ')}`
}

function committeeScorecardText(d: CommitteeReportView): string {
  if (!d.scorecard.length) return 'Forecast scorecard: no line has a forecast run.'
  const required = d.sixNumbers.skillVsFutures.requiredOrigins
  const rows = d.scorecard.map((r) => committeeRowText(r, d.scorecard, required))
  return `Forecast scorecard (ensemble rRMSE vs futures, DM/HLN p, n; the gate needs rRMSE < 1 and p < 0.10 over ${required} origins): ${within(rows, SCORECARD_CHARS, '; ', 'line')}.`
}

function committeeSixText(d: CommitteeReportView): string {
  const n = committeeSixNumbers(d)
  const s = d.sixNumbers
  const w = reportWindow(d.asOf)
  const ctx = skillContext(d)
  const requirement = n.requirement.text ? `${n.requirement.text} ${stateWord(s.requirement12mT.state)}` : figureText(n.requirement)
  const landed = n.landedVsBudget.text && w ? `${n.landedVsBudget.text} (${monthLabel(w.next)} delivery, P50-weighted, adverse-positive)` : figureText(n.landedVsBudget)
  const skill = n.skill.text ? `${n.skill.text} (ensemble rRMSE at h3${ctx.line ? `, ${lineLabel(ctx.line)}` : ''}, ${fmtNum(s.skillVsFutures.scoredOrigins, 0)} origins${ctx.words ? `: ${ctx.words}` : ''})` : figureText(n.skill)
  return `Six numbers: requirement 12m P50 ${requirement}; price-protected ${figureText(n.priceProtected)} of P50; landed vs budget ${landed}; PPV YTD ${n.ppvYtd.text ? `${n.ppvYtd.text} (adverse-positive)` : figureText(n.ppvYtd)}; CFaR95 ${n.cfar95.text ? `${n.cfar95.text} MODELED` : figureText(n.cfar95)}; skill vs futures ${skill}.`
}

/** A decision card in the card's own figures (read-only: no action is offered on the report), with its agreement and the evidence rows the report prints. */
function committeeCardText(r: RecommendationView): string {
  const s = r.expectedSavingVsRatablePhp
  const { shown, hidden } = pickEvidence(r.evidence)
  const evidence = [...shown, ...hidden].map((e) => `${e.stance} · ${e.label}: ${stop(ops(e.value))}`)
  return [
    `- ${lineLabel(r.line)}, ${monthLabel(r.deliveryMonth)} delivery: ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)} (${fmtKt(r.sizeRangeT[0])} – ${fmtKt(r.sizeRangeT[1])})` : ''}${r.instrument !== 'none' ? `, ${STRATEGY_INSTRUMENT_LABEL[r.instrument]}` : ''}, ${r.confidence} confidence, ${GATE_LABEL[r.validation]}`,
    `notional ${php(r.notionalPhp)}${fin(r.notionalUsd) ? ` (${usd(r.notionalUsd)} at ${num(r.fxRate, 2)})` : ''}`,
    `saving vs ratable ${phpSigned(s.value)}${fin(s.ciLow) && fin(s.ciHigh) ? ` [${phpSigned(s.ciLow)}, ${phpSigned(s.ciHigh)}]` : ''}, worst case ${phpSigned(r.worstCasePhp)}`,
    `window ${r.window.from} → ${r.window.to}`,
    `agreement ${fmtNum(r.agreementScore * 100, 0)}% (${agreementTone(r.agreementScore).label})`,
    `requires ${personaName(r.requiredTier)}${r.state ? ` (${r.state})` : ''}`,
    `against: ${cut(r.counterArgument, COMMITTEE_AGAINST_CHARS)}`,
    ...(evidence.length ? [`evidence: ${within(evidence, COMMITTEE_EVIDENCE_CHARS, '; ', 'row')}`] : []),
  ].join('; ')
}

/** A decision card named only: its line, month, action and size, notional, validation and authority. */
const committeeCardBrief = (r: RecommendationView): string =>
  `- ${lineLabel(r.line)}, ${monthLabel(r.deliveryMonth)}: ${RECOMMENDATION_ACTION_LABEL[r.action]}${r.sizeT > 0 ? ` ${fmtKt(r.sizeT)}` : ''}, notional ${php(r.notionalPhp)}, ${GATE_LABEL[r.validation]}, requires ${personaName(r.requiredTier)}`

/** The decisions in the bytes left: whole cards in order while the block fits, the rest named only, so a cut never hides a card. */
function committeeDecisionLines(rs: readonly RecommendationView[], maxBytes: number): string[] {
  if (rs.length === 0) return ['Decisions for the committee: none (no buy-now or layer card in the latest strategy runs).']
  const header = `Decisions for the committee (${plural(rs.length, 'card')}, read-only, validation and savings as the strategy runs stored them):`
  const build = (k: number) => [header, ...rs.slice(0, k).map(committeeCardText), ...rs.slice(k).map(committeeCardBrief)]
  let k = rs.length
  while (k > 0 && utf8(build(k).join('\n')) > maxBytes) k--
  return build(k)
}

/**
 * The months of a ladder outside their corridor, by status, out of the months served ('12 below minimum
 * of 12'); null when none is. Read from the cells the report serves (its twelve-month window), never
 * from the ladder's summary count, which spans the whole ladder beyond the window.
 */
export function ladderOffCorridor(l: Pick<LadderView, 'cells'>): string | null {
  const off = l.cells.filter((c) => OFF_CORRIDOR.has(c.status))
  return off.length ? `${countBy(off, (c) => statusWord(c.status))} of ${l.cells.length}` : null
}

/** 'Corn 45% / 45% (12 below minimum of 12)': the headline cover and the months outside their corridor, out of the months the ladder serves; both spans where a line sits on both sides (A13). */
function committeeLadderText(l: LadderView): string {
  const off = ladderOffCorridor(l)
  const mixed = ladderMixed(l)
  return `${lineShort(l.commodity)} ${pct0(l.summary.next3mPriceProtectedPct)} / ${pct0(l.summary.next12mPriceProtectedPct)}${off ? ` (${off}${mixed ? `; ${mixed}` : ''})` : ''}`
}

function committeeCoverageText(d: CommitteeReportView): string {
  if (!d.ladders.length) return 'Coverage vs policy: no line has a requirement in the window.'
  return `Coverage vs policy (price-protected % of P50, next 3m / 12m; months off the corridor): ${within(d.ladders.map(committeeLadderText), LADDER_CHARS, '; ', 'line')}.`
}

function committeePpvText(d: CommitteeReportView): string {
  // The six numbers line carries the reason (PPV_EMPTY_SENTENCE) once.
  if (!fin(d.sixNumbers.ppvYtdPhp)) return 'PPV bridge: no legs (see PPV YTD).'
  const legs = d.ppvBridge.legs.map((l) => `${l.label} ${phpSigned(l.phpT)}${l.modeled ? ' MODELED' : ''}`)
  return `PPV bridge, year to date (adverse-positive): ${legs.join('; ') || 'no legs served'}; total ${phpSigned(d.ppvBridge.totalPhp)}.`
}

function committeeExposureText(d: CommitteeReportView): string {
  const e = exposureFigures(d)
  return `Exposure over the twelve delivery months: open ${figureText(e.openT)}, USD still to pay (before FX hedges, at the BSP rate) ${figureText(e.openPhp)}; USD not covered by FX hedges ${figureText(e.fxOpenUsd)}; CFaR95 ${figureText(e.cfar95)}; earnings at risk ${figureText(e.earningsAtRisk)} (derivative book); P(cost > budget) ${figureText(e.pOverBudget)}.`
}

/** The Sources and methodology page's counts and the derivations it prints, named while they fit. */
function committeeSourcesText(d: CommitteeReportView): string {
  const names = d.derivations.map((x) => `${x.label} = ${fmtByUnit(x.override?.value ?? x.value, x.unit)}`)
  return `Sources and methodology page: ${plural(d.derivations.length, 'derivation')}${names.length ? ` (${within(names, DERIVATION_NAMES_CHARS, '; ', 'derivation')})` : ''}, ${plural(d.sources.length, 'data source')}.`
}

/** The methodology line quoting `k` whole statements in order, then how many more the page prints (k = 0: the count alone). */
function methodologyLineOf(parts: readonly string[], k: number): string {
  if (parts.length === 0) return 'Methodology: none served.'
  if (k === 0) return `Methodology: ${plural(parts.length, 'statement')} on the page, not quoted here.`
  const more = parts.length - k
  return `Methodology: ${parts.slice(0, k).join(' ')}${more > 0 ? ` +${more} more on the page.` : ''}`
}

/** The methodology in the bytes left: as many whole statements as fit, never less than the count (its bytes are reserved before the decisions). */
function committeeMethodologyLine(parts: readonly string[], maxBytes: number): string {
  for (let k = parts.length; k > 0; k--) if (utf8(methodologyLineOf(parts, k)) <= maxBytes) return methodologyLineOf(parts, k)
  return methodologyLineOf(parts, 0)
}

/**
 * /procurement/report: the committee report — the period, as-of, author persona and the Demo-book
 * state, the server's notes, the six numbers with the reason for each missing one, the FX tile, the
 * decisions (read-only cards in their own figures, with their evidence rows), the coverage per line, the PPV bridge or
 * why there is none, the exposure block, the scorecard with the gate per cell and the sources and derivations; the
 * decisions and then the methodology take the bytes the other lines leave, so the summary fits its budget uncut.
 */
export function committeeSummary(d: CommitteeReportView): PageContextValue {
  const w = reportWindow(d.asOf)
  const fx = d.fx
  // A sentence quoted as a missing figure's reason is not quoted again among the notes; its details are.
  const reasons = reasonNotes(d)
  const notes = reportNotes(d).filter((n) => !reasons.has(n))
  const head = [
    d.provenance.modeled ? 'MODELED: requirements, landed costs, cost at risk and card sizing; card validation and savings are as the strategy runs stored them.' : 'Report figures: client or actual figures only.',
    personaLine(d.persona),
    `Committee report for ${d.period}: as of today; delivery window ${w ? `${w.from} → ${w.to}` : 'n/a'}; prepared by ${personaName(d.preparedBy)}; ${isDemoReport(d) ? 'DEMO book (fictional)' : 'book not tagged DEMO'}.`,
    notesLine(notes.join(NOTE_SEPARATOR), REPORT_NOTE_CHARS),
    committeeSixText(d),
    `FX: BSP ${num(fx.bspRate, 3)} (${fx.bspDate ?? 'n/a'}); budget rate ${num(fx.budgetRate, 2)} MODELED; 12M forward ${num(fx.forward12m, 3)}; ${fx.source}.`,
  ]
  const tail = [committeeCoverageText(d), committeePpvText(d), committeeExposureText(d), committeeScorecardText(d), committeeSourcesText(d)]
  const fixed = [...head, ...tail].filter(Boolean)
  const statements = d.methodology.map((s) => s.trim()).filter(Boolean)
  // The methodology's count line is reserved first; the decisions take the room left, then the methodology what remains.
  const floor = utf8(methodologyLineOf(statements, 0)) + 1
  const room = COMMITTEE_SUMMARY_MAX_BYTES - COMMITTEE_HEADROOM - utf8(fixed.join('\n')) - 1
  const decisions = committeeDecisionLines(d.decisions, room - floor)
  const method = committeeMethodologyLine(statements, room - utf8(decisions.join('\n')) - 1)
  return {
    label: COMMITTEE_LABEL,
    summary: undated(clipBytes([...head, ...decisions, ...tail, method].filter(Boolean).join('\n'), COMMITTEE_SUMMARY_MAX_BYTES), d.asOf),
  }
}

// ---------------------------------------------------------------------------
// Derivation drawer
// ---------------------------------------------------------------------------

/** The drawer entry's label: the derivation the drawer shows, under its page. */
export const derivationLabel = (d: Pick<Derivation, 'label'>): string => `Derivation open — ${cut(d.label, 120)}`

/** The drawer's formula is quoted to this many characters (the drawer prints it whole; a strip of twelve forwards runs about 260). */
const FORMULA_CHARS = 420

/**
 * The derivation drawer while it is open (A11), PURE: the figure the user opened — its label, value and range, state,
 * tier, formula, the client figure over it when one is entered, its inputs compact (label, value in the drawer's own
 * format, tier) and its sources once each, the scale prior and the horizon band when it has them — within
 * DERIVATION_RESERVE_BYTES with its '[label]\n' wrapper and the blank line that joins it, so the layout, the page and the
 * drawer together stay under the analyst cap and the client's digest stays the server's.
 */
export function derivationSummary(d: Derivation): PageContextValue {
  const label = derivationLabel(d)
  const max = DERIVATION_RESERVE_BYTES - utf8(`[${label}]\n`) - 2
  const shown = d.override?.value ?? d.value
  const head = [
    `Derivation drawer open over the page — the figure the user opened (the label above): ${fmtByUnit(shown, d.unit)} ${stateWord(figureState(d))}${fin(d.low) && fin(d.high) ? ` (range ${fmtByUnit(d.low, d.unit)} – ${fmtByUnit(d.high, d.unit)})` : ''}; tier ${d.confidence} (${TIER_LABEL[d.confidence] ?? d.confidence}).`,
    d.override ? `Client figure entered ${d.override.at.slice(0, 10)} by ${personaName(d.override.persona)}${d.override.note ? ` (${d.override.note})` : ''}; modeled value ${fmtByUnit(d.value, d.unit)}.` : '',
    `Formula: ${cut(d.formula.replace(/\s+/g, ' ').trim(), FORMULA_CHARS)}`,
  ]
  const tail = [
    d.scalePrior ? `Scale prior: ${fmtByUnit(d.scalePrior.low, d.scalePrior.unit)} – ${fmtByUnit(d.scalePrior.high, d.scalePrior.unit)} a year (${d.scalePrior.note}): how far the client's scale is unknown, not demand uncertainty.` : '',
    d.horizonBand ? `Forecast band (defines P10 / P90): ±${fmtPct(d.horizonBand.h1Pct, 0)} at 1 month → ±${fmtPct(d.horizonBand.h12Pct, 0)} at 12 → ±${fmtPct(d.horizonBand.h24Pct, 0)} at 24.` : '',
    d.askSmc ? `Ask SMC: ${d.askSmcQuestion ?? 'the client can replace this estimate with its own figure'}.` : '',
  ]
  const inputs = d.inputs.map((i) => `${i.label} ${typeof i.value === 'number' ? fmtByUnit(i.value, i.unit) : `${i.value} ${i.unit}`.trim()} (${i.tier})`)
  const sources = [...new Map([...d.inputs.map((i) => i.source), ...d.sources].map((s) => [`${s.name}|${s.date ?? ''}`, s] as const)).values()].map((s) => `${s.name}${s.date ? ` (${s.date})` : ''}`)
  const fixed = [...head, ...tail].filter(Boolean)
  // the inputs and the sources share what the other lines leave (~1.2 bytes per character), the inputs first
  const room = Math.max(0, Math.floor((max - utf8(fixed.join('\n')) - 2 * 40) / 1.2))
  const inputChars = Math.max(60, Math.floor(room * 0.65))
  const sourceChars = Math.max(60, room - inputChars)
  const body = [
    ...head,
    inputs.length ? `Inputs (value, tier): ${within(inputs, inputChars, '; ', 'input')}.` : 'Inputs: none listed.',
    sources.length ? `Sources: ${within(sources, sourceChars, '; ', 'source')}.` : 'Sources: none listed.',
    ...tail,
  ]
  return { label, summary: clipBytes(body.filter(Boolean).join('\n'), max) }
}
