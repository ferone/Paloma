import { FIGURE_STATE_LABEL, PERSONA_LABEL, PROC_COMMODITIES, type CoverageStatus, type FigureState, type ProcCommodityId } from '@shared/procurement'
import type { ProcAlert, ProcOverview } from '@shared/procurement-views'
import { UNIVERSE, type AssetId } from '@shared/universe'
import { fmtNum, fmtPhpCompactSigned } from '../../design/format'
import type { PageContextValue } from '../assistant/context'
import { clip } from '../assistant/summaries'
import { DEMO_NOTE, policyChip } from '../procurement/pages/overview-helpers'

// PURE readings behind the fund landing page's procurement slot (no React). Two decisions:
//  - Every figure is served, none is derived here: the view carries cover, breaches and the
//    figure state per requirement LINE only, so a multi-line asset (wheat, sugar) is one group
//    with its served policy status and one sub-row per line, never a client-side blend of its
//    lines' shares (the cockpit's overview-helpers take the same stance). Chip wording and tone
//    are the cockpit's own policyChip, so the two surfaces cannot drift.
//  - The group PPV is served adverse-positive (cost above budget > 0), so the sign shown is the
//    served sign and the word next to it ("below budget") is the signal; the colour follows the
//    negated value, because a favourable variance reads as a gain.

export interface SlotLine {
  line: ProcCommodityId
  /** The hub's short name of the line (sub-rows of a multi-line asset). */
  label: string
  /** Served: the line's most severe cell status over the next 12 months. */
  status: CoverageStatus
  /** Served: price-protected share of the next 12 months' P50 requirement, 0–100; null without a ladder or a requirement. */
  coverPct: number | null
  /** Served: months with a band or hard-rule breach over the WHOLE ladder horizon, not only the next 12. */
  breaches: number
  /** Served: the requirement's figure state (a CFO override flips it to `client`). */
  state: FigureState
  /** Why no cover can be shown, only when `coverPct` is null. */
  note: string | null
}

export interface SlotGroup {
  asset: AssetId
  label: string
  /** Served: the worst of the lines' statuses. */
  status: CoverageStatus
  /** At least one line; a single line is rendered merged into the asset row. */
  lines: SlotLine[]
}

const fin = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x)

export function slotGroups(view: Pick<ProcOverview, 'rows'>): SlotGroup[] {
  return view.rows.map((row) => ({
    asset: row.asset,
    label: UNIVERSE[row.asset].label,
    status: row.policyStatus,
    lines: row.lines.map((l) => {
      const pct = l.coverage?.next12mPriceProtectedPct
      const coverPct = fin(pct) ? pct : null
      return {
        line: l.line,
        label: PROC_COMMODITIES[l.line].short,
        status: l.policyStatus,
        coverPct,
        breaches: l.coverage?.breaches ?? 0,
        state: l.state,
        note: coverPct == null ? (l.emptyReason ?? (l.coverage ? 'No P50 requirement in the next 12 months' : 'No coverage ladder for this line')) : null,
      }
    }),
  }))
}

/** "1 month in breach" · "3 months in breach" (the served count over the ladder horizon). */
export function breachText(n: number): string {
  return n === 1 ? '1 month in breach' : `${fmtNum(n, 0)} months in breach`
}

const COVER_NOTE = 'cover = price-protected share of each line’s next-12-month P50 requirement'
const POLICY_NOTE = 'policy chip = the most severe of those 12 months'
const BREACH_NOTE = 'breach months span the whole coverage ladder'
const ALERTS_NOTE = 'alerts are the live open set'

/** The panel's reading note: how to read the figures, and the demo caveat while the demo book is seeded. */
export function slotNote(view: Pick<ProcOverview, 'demo'>): string {
  return [COVER_NOTE, POLICY_NOTE, BREACH_NOTE, ALERTS_NOTE, view.demo.seeded ? DEMO_NOTE : null].filter((s): s is string => !!s).join(' · ')
}

export interface PpvReading {
  /** The served figure, signed compact pesos; an em dash when withheld. */
  text: string
  /** "below budget" (favourable) · "above budget" (adverse) · "on budget"; null when withheld. */
  word: string | null
  /** Value for signColor: positive when favourable. */
  signValue: number | null
  /** Why the figure is withheld, when it is. */
  hint: string | null
}

const WITHHELD = 'PPV YTD withheld'
const NOTE_SEPARATOR = ' · '

/** The BFF's reason for a withheld group PPV, when its provenance note carries one. */
function withheldReason(note: string | null | undefined): string | null {
  return note?.split(NOTE_SEPARATOR).find((s) => s.startsWith(WITHHELD)) ?? null
}

/** The group's year-to-date purchase-price variance as the slot reads it (served adverse-positive). */
export function ppvReading(value: number | null, note: string | null | undefined): PpvReading {
  if (!fin(value)) return { text: '—', word: null, signValue: null, hint: withheldReason(note) ?? 'No purchases priced against budget yet' }
  return {
    text: fmtPhpCompactSigned(value),
    word: value < 0 ? 'below budget' : value > 0 ? 'above budget' : 'on budget',
    signValue: -value,
    hint: null,
  }
}

export interface AlertCounts {
  open: number
  breach: number
  watch: number
  info: number
}

export function alertCounts(alerts: readonly Pick<ProcAlert, 'severity'>[]): AlertCounts {
  const counts: AlertCounts = { open: alerts.length, breach: 0, watch: 0, info: 0 }
  for (const a of alerts) counts[a.severity] += 1
  return counts
}

/** "5 breach · 2 watch · 1 info" — only the non-zero severities, in that order. */
export function alertBreakdown(counts: AlertCounts): string {
  return (['breach', 'watch', 'info'] as const)
    .filter((k) => counts[k] > 0)
    .map((k) => `${fmtNum(counts[k], 0)} ${k}`)
    .join(NOTE_SEPARATOR)
}

// ── Assistant context ────────────────────────────────────────────────────────

const SLOT_LABEL = 'Procurement (overview slot)'

/** One line's figures; `named` prefixes the line's short name (sub-rows), a merged single-line asset is named by its group. */
function lineText(l: SlotLine, named: boolean): string {
  if (l.coverPct == null) return named ? `${l.label}: ${l.note}` : `${l.note}`
  const parts = [policyChip(l.status).label.toLowerCase(), `cover ${fmtNum(l.coverPct, 1)}%`, l.breaches > 0 ? breachText(l.breaches) : null, l.state !== 'modeled' ? FIGURE_STATE_LABEL[l.state].toUpperCase() : null]
  const text = parts.filter((p): p is string => !!p).join(', ')
  return named ? `${l.label} ${text}` : text
}

function groupText(g: SlotGroup): string {
  if (g.lines.length === 1) return `- ${g.label}: ${lineText(g.lines[0], false)}`
  return `- ${g.label} ${policyChip(g.status).label.toLowerCase()}: ${g.lines.map((l) => lineText(l, true)).join('; ')}`
}

/**
 * What the slot shows, for the assistant (Ctrl+J) and the AI Analyst on the landing page: exactly
 * the slot's figures (the cockpit's own summary carries the rest, one link away). PURE, no
 * wall-clock text; the contract's MODELED / DEMO PERSONA prefixes open it.
 */
export function slotSummary(view: ProcOverview): PageContextValue {
  const groups = slotGroups(view)
  const modeled = view.provenance.modeled === true || groups.some((g) => g.lines.some((l) => l.coverPct != null && l.state === 'modeled'))
  const ppv = ppvReading(view.totals.ppvYtdPhp, view.provenance.note)
  const alerts = alertCounts(view.alerts)
  return {
    label: SLOT_LABEL,
    summary: clip(
      [
        modeled
          ? 'MODELED volumes: the cover is a share of a modeled P50 requirement; an overridden line reads CLIENT FIGURE.'
          : groups.length
            ? 'Volumes: client or actual figures only (no modeled requirement in the slot).'
            : 'No volumes loaded: the database holds no procurement requirement rows.',
        `DEMO PERSONA: ${PERSONA_LABEL[view.persona] ?? view.persona}, not authenticated.`,
        `Procurement slot on the fund overview as of ${view.asOf} (${slotNote(view)}); ${view.demo.seeded ? `demo book ${view.demo.db} (DEMO rows, fictional)` : `database ${view.demo.db} not seeded`}.`,
        // the seed in the server's words (N12): the AI reads no operator command; the slot's EmptyState prints it for the operator
        ...(groups.length ? groups.map(groupText) : ['No procurement requirements loaded: seed the demo book (an operator step, demo database only) or enter plan volumes in Settings → Procurement policy.']),
        `Landed vs budget YTD (group PPV, adverse-positive): ${ppv.word ? `${ppv.text} ${ppv.word}` : `withheld — ${ppv.hint}`}.`,
        alerts.open > 0 ? `Open alerts: ${fmtNum(alerts.open, 0)} (${alertBreakdown(alerts)}).` : 'Open alerts: none raised by the last mark.',
      ].join('\n'),
    ),
  }
}
