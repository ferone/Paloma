import type { CoverageCell, CoverageStatus } from '@shared/procurement'

// PURE helpers of the procurement charts (no React, no DOM). The coverage ladder draws what the
// policy engine already computed: status, corridor, P10 cap and breaches are READ from the
// CoverageCell, never recomputed here (shared/procurement/coverage.ts is the one implementation).
// `ladderStacks` only splits the engine's tonnes into the drawn layers, each tied to an engine
// measure: fixed physical = priceProtectedT − inventoryT − max(0, derivativeT) (the engine's fixedT),
// and "contracted, price open" = volumeSecuredT − inventoryT − fixed physical (the engine's
// contractT less fixedT: unfixed basis legs, to-be-fixed and index tonnes). The basis-fixed
// MEASURE (pct.basisFixed) is not a drawable layer: basisFixedT mixes fixed and basis contract
// volume while fixedT mixes basis and tbf fixations, so no chart-side split of it ties to the
// engine when a month holds a tbf contract; it is shown as a tooltip row instead.

/** The drawn layers of one ladder month, in tonnes; `covered` is their sum, `open` the P50 remainder above it. */
export interface LadderStacks {
  inventory: number
  fixedPhysical: number
  /** Contracted tonnes whose price is still open (unfixed basis legs, to-be-fixed and index contracts): secured on volume, not on price. */
  contractedOpen: number
  /** Delta-adjusted derivative tonnes (a net short reads as 0 in the stack). */
  derivatives: number
  covered: number
  open: number
}

const fin = (x: number | null | undefined): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

export function ladderStacks(c: Pick<CoverageCell, 'r50' | 'inventoryT' | 'volumeSecuredT' | 'priceProtectedT' | 'derivativeT'>): LadderStacks {
  const inventory = Math.max(0, fin(c.inventoryT))
  const derivatives = Math.max(0, fin(c.derivativeT))
  const fixedPhysical = Math.max(0, fin(c.priceProtectedT) - inventory - derivatives)
  const contractedOpen = Math.max(0, fin(c.volumeSecuredT) - inventory - fixedPhysical)
  const covered = inventory + fixedPhysical + contractedOpen + derivatives
  return { inventory, fixedPhysical, contractedOpen, derivatives, covered, open: Math.max(0, fin(c.r50) - covered) }
}

/** Marker wording per engine status; null for the quiet states (in band, no band, no requirement). */
export const STATUS_MARKER: Record<CoverageStatus, { long: string; short: string } | null> = {
  capped: { long: 'capped', short: 'CAP' },
  below_min: { long: 'below min', short: 'LOW' },
  above_max: { long: 'above max', short: 'HIGH' },
  in_band: null,
  no_band: null,
  no_requirement: null,
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM' → "Jul ’27" (axis and tooltip titles); anything else is returned as is. */
export function monthLabel(month: string): string {
  const m = Number(month.slice(5, 7))
  return /^\d{4}-\d{2}/.test(month) && m >= 1 && m <= 12 ? `${MON[m - 1]} ’${month.slice(2, 4)}` : month
}

/** The structural minimum a waterfall leg needs: the hub's WaterfallLeg and the report's BridgeLeg both fit. */
export interface WaterfallChartLeg {
  key: string
  label: string
  phpT: number
  usdT?: number | null
  modeled: boolean
  derivationId?: string | null
  note?: string | null
}

export interface WaterfallBar {
  key: string
  label: string
  /** Leg value in the chart currency; null when the leg has no quote in it (USD view of a peso-only leg). */
  value: number | null
  from: number
  to: number
  modeled: boolean
  derivationId: string | null
  note: string | null
}

/** Running totals of the legs in the chart currency: `to` of the last bar is the sum of the quoted legs. */
export function waterfallCumulative(legs: WaterfallChartLeg[], currency: 'PHP' | 'USD' = 'PHP'): WaterfallBar[] {
  let running = 0
  return legs.map((l) => {
    const raw = currency === 'PHP' ? l.phpT : l.usdT
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    const from = running
    running += value ?? 0
    return { key: l.key, label: l.label, value, from, to: running, modeled: l.modeled, derivationId: l.derivationId ?? null, note: l.note ?? null }
  })
}

export interface WaterfallTie {
  /** Sum of the quoted legs (the last bar's running total; 0 without legs). */
  legSum: number
  /** legSum − total. */
  diff: number
  /** Within the tolerance (the server's 1e-6 contract: every stored total = strip + legs). */
  tied: boolean
  /** Legs with no quote in the chart currency. */
  unquoted: number
}

/** How the quoted legs tie to a stored total, so an untied total is shown rather than drawn silently. */
export function waterfallTie(bars: WaterfallBar[], total: number, tolerance = 1e-6): WaterfallTie {
  const legSum = bars.length ? bars[bars.length - 1].to : 0
  const diff = legSum - total
  return { legSum, diff, tied: Math.abs(diff) <= tolerance, unquoted: bars.filter((b) => b.value == null).length }
}

// ---------------------------------------------------------------------------
// Label layout (PURE): text is never measured, its width is estimated from the axis font, so a chart
// lays out the same in every renderer (jsdom included) — the FVA stair's rule (FvaStairstep.tsx).
// ---------------------------------------------------------------------------

/** Advance of one character of the 10 px mono axis font (Geist Mono, 0.6 em), with a little room, px. */
export const AXIS_CHAR_PX = 6.2
/** The same for the 9 px status markers of the coverage ladder. */
export const MARKER_CHAR_PX = 5.6

/** Estimated width of a line of text, px. */
export const textPx = (text: string, charPx = AXIS_CHAR_PX): number => text.length * charPx

/** Greedy word wrap at spaces into lines of at most `maxChars` characters; a word is never cut (a longer word keeps a line of its own, wider than asked). */
export function wrapWords(text: string, maxChars: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!line) line = word
    else if (line.length + 1 + word.length <= maxChars) line = `${line} ${word}`
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

/** At most this many lines of a name under a waterfall column. */
export const WATERFALL_COLUMN_LINES = 3
/** Clear space a name keeps inside the band or the column it is drawn in, px. */
export const LABEL_GAP = 4

/**
 * The names under the bars of a waterfall drawn as columns, each wrapped to its band: null when any
 * name would need more than WATERFALL_COLUMN_LINES lines or holds a word wider than its band. The
 * chart then draws its legs as rows, each name in full beside its bar: a name is never cut.
 */
export function columnLabels(names: readonly string[], bandW: number, charPx = AXIS_CHAR_PX): string[][] | null {
  const room = bandW - LABEL_GAP
  const maxChars = Math.floor(room / charPx)
  if (maxChars < 1) return null
  const out: string[][] = []
  for (const name of names) {
    const lines = wrapWords(name, maxChars)
    if (lines.length > WATERFALL_COLUMN_LINES || lines.some((l) => textPx(l, charPx) > room)) return null
    out.push(lines)
  }
  return out
}

/** A run of consecutive ladder months in one status, with the one label drawn for it. */
export interface StatusRun {
  status: CoverageStatus
  /** First and last month index of the run. */
  first: number
  last: number
  /** The label: the long form ('below min'), the short one ('LOW') or the letter ('L'); see statusRuns for which. */
  text: string
  form: 'long' | 'short' | 'letter'
  /** Centre of the label, px. */
  cx: number
  /** 0, or 1 when even a letter cannot sit beside the previous label on the first row. */
  row: 0 | 1
}

/** One-letter status codes, used only when neither word fits; the chart keys them under the drawing. */
export const STATUS_LETTER: Record<CoverageStatus, string | null> = { capped: 'C', below_min: 'L', above_max: 'H', in_band: null, no_band: null, no_requirement: null }

const formText = (status: CoverageStatus, form: StatusRun['form']): string => {
  const marker = STATUS_MARKER[status]
  if (!marker) return ''
  return form === 'long' ? marker.long : form === 'short' ? marker.short : (STATUS_LETTER[status] ?? marker.short.slice(0, 1))
}

/**
 * The status labels of a coverage ladder, one per run of consecutive months in the same status, so
 * that no two labels overlap. A label's room runs from halfway to the previous run (or the plot's
 * left edge) to halfway to the next run (or the plot's right edge), less LABEL_GAP / 2 on each side;
 * the label is centred on its run, moved just enough to stay in its room, and always covers the
 * run's centre. One wording for the ladder: the long forms ('below min', 'capped') when every label
 * has room for its long form, else the short ones ('LOW', 'CAP'); a status whose short form does not
 * fit one of its runs is lettered ('C') on all its runs, and a letter that still does not fit beside
 * the previous label goes on a second row.
 */
export function statusRuns(statuses: readonly CoverageStatus[], g: { x0: number; bandW: number; plotLeft: number; plotRight: number }, charPx = MARKER_CHAR_PX): StatusRun[] {
  const spans: { status: CoverageStatus; first: number; last: number; left: number; right: number }[] = []
  for (let i = 0; i < statuses.length; i++) {
    if (STATUS_MARKER[statuses[i]] == null) continue
    let last = i
    while (last + 1 < statuses.length && statuses[last + 1] === statuses[i]) last++
    spans.push({ status: statuses[i], first: i, last, left: g.x0 + i * g.bandW, right: g.x0 + (last + 1) * g.bandW })
    i = last
  }
  const rooms = spans.map((s, k) => ({
    lo: (k > 0 ? (spans[k - 1].right + s.left) / 2 : g.plotLeft) + LABEL_GAP / 2,
    hi: (k + 1 < spans.length ? (s.right + spans[k + 1].left) / 2 : g.plotRight) - LABEL_GAP / 2,
  }))
  /** The label's centre in its room, or null when it cannot fit there covering its run's centre. */
  const place = (k: number, w: number): number | null => {
    const centre = (spans[k].left + spans[k].right) / 2
    const { lo, hi } = rooms[k]
    if (hi - lo < w) return null
    const cx = Math.min(Math.max(centre, lo + w / 2), hi - w / 2)
    return Math.abs(cx - centre) <= w / 2 ? cx : null
  }
  /** Every run of `status` (every run when null) has room for its label in `form`. */
  const fits = (form: StatusRun['form'], status: CoverageStatus | null) => spans.every((s, k) => (status != null && s.status !== status) || place(k, textPx(formText(s.status, form), charPx)) != null)
  const words = fits('long', null)
  const formOf = new Map<CoverageStatus, StatusRun['form']>()
  for (const status of new Set(spans.map((s) => s.status))) formOf.set(status, words ? 'long' : fits('short', status) ? 'short' : 'letter')
  // where the last label of each row ends, px
  const rowEnd: [number, number] = [-Infinity, -Infinity]
  return spans.map((s, k) => {
    const form = formOf.get(s.status) ?? 'letter'
    const text = formText(s.status, form)
    const w = textPx(text, charPx)
    const cx = place(k, w) ?? (s.left + s.right) / 2
    const row: 0 | 1 = cx - w / 2 >= rowEnd[0] + LABEL_GAP || cx - w / 2 < rowEnd[1] + LABEL_GAP ? 0 : 1
    rowEnd[row] = cx + w / 2
    return { status: s.status, first: s.first, last: s.last, text, form, cx, row }
  })
}
