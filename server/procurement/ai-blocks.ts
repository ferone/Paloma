// Trusted procurement blocks of the AI Analyst and the assistant (Stage 10, S10-1;
// data/scratch/stage10/facts.md §2A): what each procurement page shows, rebuilt on the server from
// the page's own view (views.ts) or the store readers that view calls, so a reading never rests on
// the client's summary alone. registerBlockProvider('procurement', procurementBlocks) runs at
// module load and server/procurement/router.ts imports this module, so registration precedes the
// first request (server/ai/assistant/context.ts serverBlocks calls the provider for every route
// whose first segment is 'procurement'). Decisions a reader must know:
// - Routes (decision 4). The pathname's second segment picks the page: '' and 'report' the
//   overview, 'book', 'requirements', 'outlook', 'strategy' (their tab paths included), any other
//   segment the overview's blocks. Requirements, outlook and strategy are asset pages
//   (src/features/procurement/tabs.ts isAssetScopedRoute): they read every line of
//   commoditiesForAsset(asset) and name each one. An asset that owns no line answers every ASSET
//   block of the route present:false with decision 4's sentence, reading nothing; a group block on
//   an asset page (Freight & FX on the outlook) is built as on the group pages. The group pages
//   (overview, report, book) ignore the asset.
// - Every line (decision 4). Requirements & coverage, Recommendations, Prices & curve on the
//   strategy route, Seasonality & windows and Cost at risk give each line of the asset its own
//   row(s), each starting with the line's label. Seasonality and Cost at risk read every line from
//   its own latest succeeded recommend run (strategy/repo.ts latestStrategyRun: the stored summary's
//   calendar and CFaR, which the page shows for its line in focus only). Landed cost covers the line
//   in focus only (strategyView prices that line alone and no store holds the other lines'
//   waterfalls), and the outlook's fan and scorecard cover the asset's run line: their scope says so.
// - Reads only, each view once (decision 3). One ProviderReads per call memoises every view and
//   store read, a throw included, so the blocks built from one view share it and a failing view
//   costs its own blocks only (each block is built under its own guard: present:false with the
//   error). Nothing simulates, spawns or fetches. Nothing writes either, but for the seeds every
//   /api/procurement request runs too: the first view or store read on a CONNECTION runs
//   repo.ensureProcurement, which upserts the commodity and business-unit rows from the code's
//   constants (ON CONFLICT DO UPDATE, so an existing database sees one UPDATE per row) and inserts
//   the missing coefficients, policy v1 and reference rows, and the data layer's ensureCalendarOnce,
//   which inserts the missing release-calendar rows. The analyst GET can be that first caller after
//   a boot; every later call on the connection writes nothing. The persona is the router's default
//   (DEFAULT_PERSONA, as personaOf answers without an X-Persona header) and no block carries what a
//   persona may do (allowed actions, blocked reasons, the override gate).
// - Presence rests on stored observations, runs and book rows, never on the reference rows
//   ensureProcurement seeds on every database (policy v1, the USD/PHP forward strip, freight routes,
//   landed params, policy events): an empty database answers every block present:false, each
//   naming the job or command that fills it, or saying that none does.
// - asOf (decision 5) is the latest DATA date among the figures a block states — a run's as-of, the
//   group mark, the requirement rows, a settle or an observation, the publication of a release, a
//   document's cover date — never a view's request date (today), so a cached reading and the window
//   check's cache key move with the data, not with the calendar. Clock-relative wording (release
//   blackouts, persona actions, the outlook's release flags) stays out of the text.
// - Releases are cut at the current instant (releaseInstant 'asOf'): a WASDE or PSD vintage is read
//   only once its pub_timestamp has passed (latestWasdeVintage, and every WASDE row of the vintage
//   read with readReleases' availableAt as well as its vintage; psdBalance with the cut, the PSD
//   revision history filtered by it), and the block is dated by that vintage's publication.
// - Text (decision 5): first line '<NAME> — <scope>, data through <date>', at most
//   PROC_BLOCK_MAX_CHARS characters. A body line is fixed (kept in its place), a row (one per line
//   of the asset, or the cockpit's next actions and regime: it must survive) or a detail (moved after
//   every row and dropped first). When the fixed lines and the rows overflow, every row is capped to
//   a fair share of the room (a shorter row keeps whole and leaves the rest to the others) and cut at
//   its last clause boundary, a chip keeping its stance and date; then whole trailing lines are
//   dropped and the text ends with '(… N more lines on the page)'. A list keeps whole items and says
//   '+N more', and no cut lands inside a number. Figures carry the page's units and rounding
//   (src/design/format.ts, mirrored here without a locale: grouped digits, typographic minus, ₱
//   compact to one decimal); MODELED marks every modeled figure (the window score, a landed total
//   whose legs are modeled, CFaR, the requirement model); a book with DEMO rows reads 'DEMO book
//   (fictional)'.
// - URLs (decision 6). PROC_ALLOWED_URLS holds the sources' public landing pages as the code names
//   them (the code holds no ECB page: the ECB reference rates are read through Frankfurter, whose
//   page shared/procurement/series.ts names). A URL rides with the line it backs and leaves with it
//   when the overflow rule drops that line. A block cites, and prints, only a landing page or a
//   stored URL that starts with one (isProcAllowedUrl): cotBlock's 'Source:' line naming the CFTC
//   Socrata endpoint is dropped, and the stored GAIN documents carry the newgainapi download URL,
//   which starts with none, so a GAIN excerpt cites the GAIN landing page and the block's own notice
//   asks for that (gain.ts GAIN_NOTICE still asks for the download URL).
import { normalizeRoute } from '../../shared/analyst.js'
import {
  BUSINESS_UNITS,
  DEFAULT_PERSONA,
  FIGURE_STATE_LABEL,
  PERSONA_LABEL,
  PROC_ASSETS,
  PROC_COMMODITIES,
  addMonths,
  commoditiesForAsset,
  isProcAsset,
  monthOf,
  type Alert,
  type AlertSeverity,
  type CoverageCell,
  type CoverageLadder,
  type CoverageStatus,
  type FigureState,
  type FxQuote,
  type ProcCommodityId,
  type ProcPolicyVersion,
} from '../../shared/procurement.js'
import type {
  CfarSide,
  CfarView,
  EvidenceChip,
  OutlookView,
  ProcOverview,
  ProcOverviewRow,
  RecommendationView,
  RegimeStrip,
  RequirementsView,
  StrategyView,
  WindowCalendarView,
} from '../../shared/procurement-views.js'
import { MACRO_REFRESH_ACTION, PSD_REVISION_ATTRIBUTES, dataRefreshAction, releaseAction } from '../../shared/procurement/dataApi.js'
import { DRIVER_JOB } from '../../shared/procurement/drivers.js'
import { FORECAST_LINE_BY_ASSET, HORIZON_BUCKET_IDS, OUTLOOK_HEADLINE_BUCKET, type HorizonBucket } from '../../shared/procurement/forecast.js'
import { releaseInstant } from '../../shared/procurement/releases.js'
import { procSeries } from '../../shared/procurement/series.js'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, type BuyWindow, type Recommendation } from '../../shared/procurement/strategy.js'
import { UNIVERSE, type AssetId } from '../../shared/universe.js'
import { registerBlockProvider } from '../ai/analyst/providers.js'
import { cotBlock, type ContextBlock } from '../ai/context.js'
import { isModuleEnabled } from '../lib/modules.js'
import { coverageFor } from './coverage.js'
import { releaseLine, trackedReleaseState } from './data/calendar.js'
import { gainExcerpts, type GainExcerpt } from './data/gain.js'
import { PSD_CODES, psdBalance, psdSeriesKey, revisionHistory, type PsdBalanceYear, type PsdCommodity, type PsdRevision } from './data/psd.js'
import { readReleases, releaseVintages } from './data/repo.js'
import { STOCKS_TO_USE, WASDE_REPORT, WASDE_SELECTION, WASDE_SOURCE, latestWasdeVintage, wasdeSeriesKey } from './data/wasde.js'
import { WASDE_COMMODITY_BY_ASSET } from './forecast/strip.js'
import { FX_FIX, budgetRate, fxForward, fxRate, type FxForward } from './fx.js'
import { BUDGET_ORIGINS } from './landedCost.js'
import { freightProxy } from './prices.js'
import * as repo from './repo.js'
import { EMPTY_REQUIREMENTS_NOTE } from './requirements.js'
import { STRATEGY_MONTHS } from './strategy/coverage.js'
import { getRecommendation, latestStrategyRun } from './strategy/repo.js'
import { STRATEGY_RUN_FIX, type StrategyRunSummary } from './strategy/service.js'
import { OUTLOOK_LITE_NOTE, SUMMARY_MONTHS, bookView, lineStatus, outlookView, overviewView, requirementsView, strategyView, type BookViewResponse } from './views.js'

// ---------------------------------------------------------------------------
// Contract: names, routes, limits, URLs
// ---------------------------------------------------------------------------

/** The longest block text (characters, the overflow marker included). */
export const PROC_BLOCK_MAX_CHARS = 1300

/**
 * The public landing pages the blocks may cite (decision 6), as the code names them:
 * reference-data.ts (WASDE, GAIN, BSP), the requirements view's national-share source (PSD Online),
 * server/ai/context.ts cotBlock (CFTC COT), shared/procurement/series.ts (FRED, USDA agtransport,
 * PSA OpenSTAT, NOAA CPC, Frankfurter for the ECB reference rates) and DATA_SOURCES.md (SRA).
 */
export const PROC_ALLOWED_URLS: readonly string[] = [
  'https://www.usda.gov/oce/commodity/wasde',
  'https://apps.fas.usda.gov/psdonline/',
  'https://gain.fas.usda.gov/',
  'https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm',
  'https://www.bsp.gov.ph/',
  'https://fred.stlouisfed.org/',
  'https://agtransport.usda.gov/',
  'https://openstat.psa.gov.ph/',
  'https://www.sra.gov.ph/',
  'https://www.cpc.ncep.noaa.gov/',
  'https://www.frankfurter.app/',
]

const URL_WASDE = PROC_ALLOWED_URLS[0]
const URL_PSD = PROC_ALLOWED_URLS[1]
const URL_GAIN = PROC_ALLOWED_URLS[2]
const URL_BSP = PROC_ALLOWED_URLS[4]
const URL_AGTRANSPORT = PROC_ALLOWED_URLS[6]
const URL_NOAA = PROC_ALLOWED_URLS[9]
const URL_FRANKFURTER = PROC_ALLOWED_URLS[10]

/** True for a URL a block may cite: a landing page of PROC_ALLOWED_URLS or a page under one (prefix). PURE. */
export function isProcAllowedUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && PROC_ALLOWED_URLS.some((u) => url === u || url.startsWith(u.endsWith('/') ? u : `${u}/`))
}

/** The block names, exactly (decision 5). */
export const PROC_BLOCK_NAMES = {
  overview: 'Procurement overview',
  policy: 'Policy status',
  freightFx: 'Freight & FX',
  book: 'Book exposure',
  requirements: 'Requirements & coverage',
  psd: 'PSD Philippines balance',
  gain: 'GAIN excerpts',
  prices: 'Prices & curve',
  scorecard: 'Forecast scorecard',
  wasde: 'WASDE balance',
  cot: 'COT positioning',
  recommendations: 'Recommendations',
  seasonality: 'Seasonality & windows',
  landed: 'Landed cost',
  cfar: 'Cost at risk',
} as const
export type ProcBlockKey = keyof typeof PROC_BLOCK_NAMES

/** The page a procurement route opens (its base path; tabs and unknown sub-paths resolved). */
export type ProcPage = 'overview' | 'book' | 'requirements' | 'outlook' | 'strategy'

/** The blocks of each page, in order (decision 4); /procurement/report and unknown paths read the overview's. */
export const PROC_ROUTE_BLOCKS: Readonly<Record<ProcPage, readonly ProcBlockKey[]>> = {
  overview: ['overview', 'policy', 'freightFx'],
  book: ['book', 'policy', 'freightFx'],
  requirements: ['requirements', 'psd', 'gain'],
  outlook: ['prices', 'scorecard', 'wasde', 'psd', 'cot', 'freightFx'],
  strategy: ['recommendations', 'requirements', 'prices', 'seasonality', 'landed', 'cfar', 'wasde', 'cot'],
}

/** The pages read per commodity (src/features/procurement/tabs.ts ASSET_SCOPED_ROUTE). */
export const PROC_ASSET_PAGES: readonly ProcPage[] = ['requirements', 'outlook', 'strategy']

/** The page of a route: the pathname's second segment on a segment boundary (query, hash and a trailing slash dropped). PURE. */
export function procPageOf(route: string): ProcPage {
  const seg = normalizeRoute(route).split('/')
  const base = seg[1] === 'procurement' ? (seg[2] ?? '') : ''
  return base === 'book' || base === 'requirements' || base === 'outlook' || base === 'strategy' ? base : 'overview'
}

// ---------------------------------------------------------------------------
// Formatting (src/design/format.ts mirrored without a locale: grouped digits, typographic minus)
// ---------------------------------------------------------------------------

const MINUS = '−'
const NA = 'n/a'
const fin = (x: number | null | undefined): x is number => x != null && Number.isFinite(x)
const grouped = (int: string): string => int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** fmtNum: grouped, exactly `d` decimals. */
function fixed(x: number | null | undefined, d = 2): string {
  if (!fin(x)) return NA
  const [int, frac] = Math.abs(x).toFixed(d).split('.')
  return `${x < 0 ? MINUS : ''}${grouped(int)}${frac ? `.${frac}` : ''}`
}
/** fmtSigned: an explicit plus. */
const signedFixed = (x: number | null | undefined, d = 2): string => (!fin(x) ? NA : `${x > 0 ? '+' : ''}${fixed(x, d)}`)
/** Grouped, at most `d` decimals, trailing zeros dropped (a stored value as stored: 7,850 · 0.1082 · 4.1). */
function num(x: number | null | undefined, d = 2): string {
  if (!fin(x)) return NA
  const r = Number(x.toFixed(d))
  const [int, frac = ''] = Math.abs(r).toString().split('.')
  return `${r < 0 ? MINUS : ''}${grouped(int)}${frac ? `.${frac}` : ''}`
}
const signedNum = (x: number | null | undefined, d = 2): string => (!fin(x) ? NA : `${Number(x.toFixed(d)) > 0 ? '+' : ''}${num(x, d)}`)
/** fmtKt: thousand tonnes, one decimal. */
const kt = (t: number | null | undefined): string => (fin(t) ? `${fixed(t / 1000, 1)} kt` : NA)
/** fmtTonnes: whole tonnes. */
const tonnes = (t: number | null | undefined): string => (fin(t) ? `${fixed(t, 0)} t` : NA)
/** A 0–100 level as the pages print it (fmtPct over the fraction). */
const pct = (v: number | null | undefined, d = 0): string => (fin(v) ? `${fixed(v, d)}%` : NA)
/** A fraction 0..1 as a percentage. */
const share = (f: number | null | undefined, d = 0): string => (fin(f) ? `${fixed(f * 100, d)}%` : NA)

const COMPACT: readonly (readonly [number, string])[] = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
]
/** Intl's compact notation at one decimal for a magnitude ≥ 0 (1,234 → 1.2K; 999,950 → 1M). */
function compact(a: number): string {
  const one = (x: number): string => {
    const r = Math.round(x * 10) / 10
    return Number.isInteger(r) ? String(r) : r.toFixed(1)
  }
  for (let i = 0; i < COMPACT.length; i++) {
    const [div, suffix] = COMPACT[i]
    if (a < div) continue
    if (Math.round((a / div) * 10) / 10 >= 1000 && i > 0) return `${one(a / COMPACT[i - 1][0])}${COMPACT[i - 1][1]}`
    return `${one(a / div)}${suffix}`
  }
  return Math.round(a * 10) / 10 >= 1000 ? '1K' : one(a)
}
/** fmtPhpCompact: ₱4.2B. */
const php = (x: number | null | undefined): string => (fin(x) ? `${x < 0 ? MINUS : ''}₱${compact(Math.abs(x))}` : NA)
/** fmtPhpCompactSigned: +₱9.6M / −₱31.2M / ₱0. */
const phpSigned = (x: number | null | undefined): string => (fin(x) ? `${x > 0 ? '+' : x < 0 ? MINUS : ''}₱${compact(Math.abs(x))}` : NA)
/** fmtUsdCompact: $14.2M. */
const usdCompact = (x: number | null | undefined): string => (fin(x) ? `${x < 0 ? MINUS : ''}$${compact(Math.abs(x))}` : NA)
/** fmtPerTonne PHP: ₱22,265 /t (whole pesos). */
const phpT = (x: number | null | undefined): string => (fin(x) ? `${x < 0 ? MINUS : ''}₱${fixed(Math.abs(x), 0)} /t` : NA)
/** fmtPerTonne USD: $347.5 /t (one decimal). */
const usdT = (x: number | null | undefined): string => (fin(x) ? `${x < 0 ? MINUS : ''}$${fixed(Math.abs(x), 1)} /t` : NA)
const usdTSigned = (x: number | null | undefined): string => (fin(x) ? `${x > 0 ? '+' : ''}${usdT(x)}` : NA)
/** A p-value: '< 0.001' below it, else three decimals. */
const pval = (p: number | null | undefined): string => (!fin(p) ? NA : p < 0.001 ? '< 0.001' : fixed(p, 3))

const label = (line: ProcCommodityId): string => PROC_COMMODITIES[line].label
const assetLabel = (asset: AssetId): string => UNIVERSE[asset]?.label ?? asset
const plural = (n: number, one: string, many = `${one}s`): string => `${fixed(n, 0)} ${n === 1 ? one : many}`
const stateWord = (s: FigureState): string => (FIGURE_STATE_LABEL[s] ?? s).toUpperCase()
const STATUS_WORD: Record<CoverageStatus, string> = { in_band: 'in band', below_min: 'below minimum', above_max: 'above maximum', capped: 'capped at P10', no_band: 'no band', no_requirement: 'no requirement' }
const statusWord = (s: CoverageStatus): string => STATUS_WORD[s] ?? s
const bucketLabel = (b: HorizonBucket): string => (b === 'all' ? 'all horizons' : b.replace('-', '–'))
/** A server sentence on one line, without the note separator inside it. */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const stripEnd = (s: string): string => s.replace(/[\s.;:,]+$/, '')

/** The newest date part among values (YYYY-MM-DD…); null when none is a date. */
export function latestDate(dates: readonly (string | null | undefined)[]): string | null {
  return dates.reduce<string | null>((m, d) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) && (!m || d.slice(0, 10) > m) ? d.slice(0, 10) : m), null)
}

/** A token that is a number without its unit ('₱22,265' before '/t', '1,080.0' before 'kt'): a cut right after it would part the figure from its unit. */
const BARE_NUMBER = /^[−+-]?[₱$]?\d[\d,.]*$/

/**
 * `s` within `max` characters, an ellipsis marking the cut, never inside a number. The cut lands
 * outside brackets, at the last clause end in the second half of the room (after ';', ',' or ':', or
 * a closing bracket, or before a spaced dash; a period is not one: 'No. 11', 'U.S.'), unless a word
 * boundary that keeps a figure whole with its unit keeps much more; else at any word boundary. A cut
 * after a digit is spaced ('0.25 …') so it never reads as a range.
 */
function cutWords(s: string, max: number): string {
  if (s.length <= max) return s
  const room = Math.max(0, max - 2)
  let depth = 0
  let start = 0
  let clause = -1
  let word = -1
  for (let k = 0; k <= room; k++) {
    const ch = s[k]
    if (/\s/.test(ch)) {
      const token = s.slice(start, k)
      if (depth === 0 && token !== '' && k >= room / 2) {
        if (/[;,:]$/.test(token)) clause = k - 1
        else if (/[)\]]$/.test(token) || /^[—–]\s/.test(s.slice(k + 1, k + 3))) clause = k
        if (!BARE_NUMBER.test(token) && !/[([]$/.test(token)) word = k
      }
      start = k + 1
    } else if (ch === '(' || ch === '[') depth++
    else if ((ch === ')' || ch === ']') && depth > 0) depth--
  }
  let end = clause >= 0 && (word < 0 || clause >= 0.7 * word) ? clause : word
  if (end < 0) {
    const space = s.slice(0, room).search(/\s\S*$/)
    end = space > 0 ? space : room
  }
  const kept = s.slice(0, end).replace(/[\s,;:·—–-]+$/, '')
  return /\d$/.test(kept) ? `${kept} …` : `${kept}…`
}

/** Whole items while they fit `maxChars`, then '+N more <noun>s'; a first item longer than that is cut at a word. */
function within(items: readonly string[], maxChars: number, sep: string, noun: string): string {
  const kept: string[] = []
  let used = 0
  for (const item of items) {
    const next = kept.length ? used + sep.length + item.length : item.length
    if (kept.length && next > maxChars) break
    kept.push(kept.length === 0 && item.length > maxChars ? cutWords(item, maxChars) : item)
    used = Math.min(next, maxChars)
  }
  const more = items.length - kept.length
  return more > 0 ? `${kept.join(sep)}${sep}+${more} more ${more === 1 ? noun : `${noun}s`}` : kept.join(sep)
}

/** "3 open, 1 draft": counts per key in first-seen order. */
function countBy<T>(xs: readonly T[], key: (x: T) => string): string {
  const m = new Map<string, number>()
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
  return [...m].map(([k, n]) => `${n} ${k}`).join(', ')
}

/** Sum of the finite values; null when there is none (a book without a priced contract reads n/a, never ₱0). */
function total<T>(xs: readonly T[], pick: (x: T) => number | null | undefined): number | null {
  let s: number | null = null
  for (const x of xs) {
    const v = pick(x)
    if (fin(v)) s = (s ?? 0) + v
  }
  return s
}

/** Decision 5's overflow marker, word for word whatever N. */
const moreLines = (n: number): string => `(… ${n} more lines on the page)`

/** The lines kept (a prefix of them, `kept` long) and the text: decision 5's overflow rule. */
function fitLines(lines: readonly string[], max: number): { text: string; kept: number } {
  const all = lines.map(oneLine).filter((l) => l !== '')
  const text = all.join('\n')
  if (text.length <= max) return { text, kept: all.length }
  for (let n = all.length - 1; n >= 1; n--) {
    const out = `${all.slice(0, n).join('\n')}\n${moreLines(all.length - n)}`
    if (out.length <= max) return { text: out, kept: n }
  }
  if (all.length === 1) return { text: cutWords(all[0], max), kept: 1 }
  const marker = moreLines(all.length - 1)
  return { text: `${cutWords(all[0], max - marker.length - 1)}\n${marker}`, kept: 1 }
}

/**
 * The block text within `max` characters (decision 5): the lines joined; on overflow whole trailing
 * lines are dropped and the text ends with '(… N more lines on the page)', the marker inside the cap.
 * A first line that alone overflows is cut at a clause or a word, never inside a number. PURE.
 */
export function fitBlockText(lines: readonly string[], max: number = PROC_BLOCK_MAX_CHARS): string {
  return fitLines(lines, max).text
}

/** A body line of a block and its weight under the overflow rule. */
interface BlockLine {
  text: string
  /**
   * 'fixed' (the default): kept whole in its place. 'row': a line the block must keep (one per line of
   * the asset, the cockpit's next actions): when the fixed lines and the rows overflow, each row is
   * capped to a fair share of the room and cut at a clause. 'detail': moved after every fixed line and
   * row, dropped whole from the end first.
   */
  keep?: 'fixed' | 'row' | 'detail'
  /** Kept whole after a cut, appended to the text (a chip's ' (MODELED) [stance, date].'). */
  tail?: string
  /** The URLs this line cites: kept only while the line is. */
  urls?: readonly (string | null | undefined)[]
}
type Line = string | BlockLine

const lineOf = (l: Line): BlockLine => (typeof l === 'string' ? { text: l } : l)
const fullText = (l: BlockLine): string => `${l.text}${l.tail ?? ''}`
/** Room the widest overflow marker takes, its newline included. */
const MARKER_ROOM = moreLines(99).length + 1
/** The narrowest a row is ever capped to (the cap then yields to the overflow rule). */
const MIN_ROW = 60

/** The largest cap c with Σ min(length, c) ≤ room (water-filling: a shorter row keeps whole and leaves its share to the others); Infinity when all fit. */
function fairCap(lengths: readonly number[], room: number): number {
  const sorted = [...lengths].sort((a, b) => a - b)
  let left = room
  for (let k = 0; k < sorted.length; k++) {
    const share = Math.floor(left / (sorted.length - k))
    if (sorted[k] > share) return Math.max(share, MIN_ROW)
    left -= sorted[k]
  }
  return Infinity
}

/** The body in its final order (fixed lines and rows in place, then the details), each row capped to its fair share of the room under `head`. */
function arrange(head: string, lines: readonly Line[], max: number): BlockLine[] {
  const items = lines.map(lineOf).map((l) => ({ ...l, text: oneLine(l.text) })).filter((l) => fullText(l) !== '')
  const main = items.filter((l) => l.keep !== 'detail')
  const details = items.filter((l) => l.keep === 'detail')
  const rows = main.filter((l) => l.keep === 'row')
  if (rows.length === 0) return [...main, ...details]
  const fixed = main.filter((l) => l.keep !== 'row').reduce((n, l) => n + fullText(l).length + 1, head.length)
  const cap = fairCap(
    rows.map((l) => fullText(l).length),
    max - fixed - rows.length - (details.length ? MARKER_ROOM : 0),
  )
  const fit = (l: BlockLine): BlockLine => (l.keep === 'row' && fullText(l).length > cap ? { ...l, text: cutWords(l.text, Math.max(1, cap - (l.tail ?? '').length)) } : l)
  return [...main.map(fit), ...details]
}

/** A present block: the decision-5 first line, the lines arranged and fitted, the URLs of the block and of the lines kept (allowed ones only). */
function presentBlock(name: string, scope: string, asOf: string | null, lines: readonly Line[], urls: readonly (string | null | undefined)[] = []): ContextBlock {
  const head = `${name.toUpperCase()} — ${scope}, data through ${asOf ?? NA}`
  const body = arrange(head, lines, PROC_BLOCK_MAX_CHARS)
  const { text, kept } = fitLines([head, ...body.map(fullText)], PROC_BLOCK_MAX_CHARS)
  const cited = [...urls, ...body.slice(0, Math.max(0, kept - 1)).flatMap((l) => l.urls ?? [])]
  return { name, present: true, asOf, text, urls: [...new Set(cited.filter(isProcAllowedUrl))] }
}

/** What counts as naming the fix in a reason (a command, a job, a Data Center path, an API write, the user action, or that none fills it). */
const NAMES_A_FIX = /npm run|Data Center|procurement\.[a-z.]+|macro\.refresh|\bPUT \/api|\bPOST \/api|proc:seed-demo|no job fills|No command fills|commodity switch|enter (?:the supplier contract|plan volumes|contracts)/i

/** `reason`, with `fix` appended when it names none. PURE. */
export function withFix(reason: string, fix: string): string {
  const r = stripEnd(oneLine(reason))
  return NAMES_A_FIX.test(r) ? r : `${r} — ${fix}`
}

/** A present:false block (decision 5): '<NAME>: not available (<reason>).' within the cap. */
export function unavailableBlock(name: string, reason: string): ContextBlock {
  const r = stripEnd(oneLine(reason))
  const room = PROC_BLOCK_MAX_CHARS - `${name.toUpperCase()}: not available ().`.length
  return { name, present: false, asOf: null, text: `${name.toUpperCase()}: not available (${cutWords(r, room)}).`, urls: [] }
}

/** Decision 4: an asset route with an asset that owns no requirement line. */
export function noLineBlock(name: string, asset: AssetId): ContextBlock {
  return unavailableBlock(name, `${assetLabel(asset)} has no procurement requirement line; the commodity switch picks one`)
}

const short = (line: ProcCommodityId): string => PROC_COMMODITIES[line].short
/** A line's name in a list: the full label alone, the short name beside others (Sugar, Molasses, Ethanol). */
const lineNames = (lines: readonly ProcCommodityId[]): string => (lines.length === 1 ? label(lines[0]) : lines.map(short).join(', '))
/** '<Asset> (<line>, <line>)': the scope of an asset block, every line named. */
const assetScope = (asset: AssetId, lines: readonly ProcCommodityId[] = commoditiesForAsset(asset)): string => `${assetLabel(asset)} (${lineNames(lines)})`
/** The scope of a block the page serves for its line in focus only. */
const focusScope = (asset: AssetId, line: ProcCommodityId, lines: readonly ProcCommodityId[]): string =>
  lines.length > 1 ? `${assetLabel(asset)} (${short(line)}, the line in focus; ${lines.filter((l) => l !== line).map(short).join(', ')} not on this panel)` : `${assetLabel(asset)} (${label(line)})`

/** The ' · '-separated sentences of a provenance note. */
const notesOf = (note: string | undefined | null): string[] => (note ?? '').split(' · ').map(oneLine).filter(Boolean)

/** The data job's name (shared/procurement/drivers.ts): what stores the procurement series, releases and documents. */
const DATA_JOB = DRIVER_JOB
/** The mark job (jobs.ts JOB_MARK): the group mark, cost-at-risk, spend and the alerts. */
const MARK_JOB = 'procurement.mark'

// ---------------------------------------------------------------------------
// Procurement overview (overview, report)
// ---------------------------------------------------------------------------

/** The data dates behind the overview's figures that the view does not carry. */
export interface OverviewDates {
  /** The group mark the totals and CFaR are read from (the latest on or before the as-of). */
  mark: string | null
  /** The newest stored requirement row (its model or plan date). */
  requirements: string | null
}

/** The stored card behind an Overview next action (strategy/repo.ts getRecommendation): the figures its sentence states. */
export type NextActionCard = Pick<Recommendation, 'commodity' | 'action' | 'tonnes' | 'deliveryMonth' | 'confidence'>

const modeledTag = (x: number | null | undefined): string => (x != null ? ' MODELED' : '')

/** One commodity of the cockpit: its 12-month P50 with its state (each line's beside it when it has several) and its CFaR95. Each line's cover and status are the Policy status block's. */
function commodityItem(r: ProcOverviewRow): string {
  const who = assetLabel(r.asset)
  const cfar = `CFaR95 ${php(r.cfar95Php)}${modeledTag(r.cfar95Php)}`
  if (!r.lines.some((l) => l.p50T != null)) return `${who} no requirement model, ${cfar}`
  const split = r.lines.length > 1 ? ` (${r.lines.map((l) => `${short(l.line)} ${l.p50T == null ? 'no requirement model' : kt(l.p50T)}`).join(', ')})` : ''
  return `${who} P50 ${kt(r.requirement12m.p50)} ${stateWord(r.requirement12m.state)}${split}, ${cfar}`
}

/** A next action in brief from its stored card (its line when the commodity has several, the action, tonnes, delivery month and confidence); the page's sentence when no card is stored. */
function nextActionBrief(r: ProcOverviewRow, card: NextActionCard | null | undefined): string | null {
  const n = r.nextAction
  if (!n) return null
  const who = assetLabel(r.asset)
  if (!card) return `${who} — ${stripEnd(n.text)}`
  const line = r.lines.length > 1 ? ` (${short(card.commodity)})` : ''
  return `${who}${line} — ${RECOMMENDATION_ACTION_LABEL[card.action] ?? card.action}${card.tonnes > 0 ? ` ${tonnes(card.tonnes)}` : ''} for ${card.deliveryMonth}, confidence ${card.confidence}`
}

/** Each line's landed cost against its budget (MODELED where a leg is), the lines without one named together. */
function landedVsBudget(rows: readonly ProcOverviewRow[]): string {
  const lines = rows.flatMap((r) => r.lines)
  const priced = lines.flatMap((l) => (l.landed ? [`${label(l.line)} ${phpT(l.landed.value)}${l.landed.modeledLegs.length ? ' MODELED' : ''} (${l.landed.origin ?? NA}) vs budget ${phpT(l.budgetPhpT)}`] : []))
  const none = lines.filter((l) => !l.landed).map((l) => short(l.line))
  return `Landed cost vs budget: ${priced.join('; ') || 'none priced'}${none.length ? `; no landed cost: ${none.join(', ')}` : ''}.`
}

/** The P10–P90 band of each asset's 12-month requirement. */
const overviewBands = (rows: readonly ProcOverviewRow[]): string =>
  `12-month P10–P90 by commodity: ${rows.map((r) => (r.lines.some((l) => l.p50T != null) ? `${assetLabel(r.asset)} ${fixed(r.requirement12m.p10 / 1000, 1)}–${kt(r.requirement12m.p90)}` : `${assetLabel(r.asset)} n/a`)).join('; ')}.`

/** The regime strip in brief: ENSO and the policy events by name and date (their details follow in a detail line). */
function regimeLine(g: RegimeStrip): string {
  const e = g.enso
  const enso = e.oni != null ? `${e.phase} (ONI ${signedFixed(e.oni, 2)}${e.roni != null ? `, RONI ${signedFixed(e.roni, 2)}` : ''}, NOAA CPC, season of ${e.asOf ?? NA})` : e.phase
  const flags = g.flags.length ? within(g.flags.map((f) => `${f.label} (from ${f.asOf ?? NA})`), 420, '; ', 'event') : 'none'
  return `Regime: ENSO ${enso}; policy events in force or within 120 days: ${flags}.`
}
const regimeDetails = (g: RegimeStrip): string => (g.flags.length ? `Policy events in detail: ${within(g.flags.map((f) => `${f.label} — ${f.detail}`), 640, '; ', 'event')}.` : '')

/**
 * Procurement overview (the CFO cockpit) from overviewView. The stamp and totals, each commodity's P50
 * and CFaR95, the next actions (from their stored cards when `cards` holds them) and the regime come
 * first; each line's landed cost against its budget, the P10–P90 bands and the policy events' details
 * are details, dropped first.
 */
export function overviewBlock(o: ProcOverview, dates: OverviewDates, cards: ReadonlyMap<number, NextActionCard> = new Map()): ContextBlock {
  const name = PROC_BLOCK_NAMES.overview
  if (o.rows.length === 0) return unavailableBlock(name, EMPTY_REQUIREMENTS_NOTE)
  const lines = o.rows.flatMap((r) => r.lines)
  const t = o.totals
  const asOf = latestDate([dates.mark, dates.requirements, ...lines.map((l) => l.landed?.asOf), o.regime.enso.asOf])
  const ppv = o.rows.flatMap((r) => (r.ppvYtdPhp != null ? [`${assetLabel(r.asset)} ${phpSigned(r.ppvYtdPhp)}`] : []))
  const next = o.rows.flatMap((r) => {
    const id = r.nextAction?.recommendationId
    const brief = nextActionBrief(r, id != null ? cards.get(id) : null)
    return brief ? [brief] : []
  })
  const flagUrls = o.regime.flags.map((f) => f.url)
  const body: Line[] = [
    `${o.demo.seeded ? `DEMO book (fictional): ${o.demo.db}` : `Book of ${o.demo.db} (no DEMO rows)`}; ${dates.mark ? `group mark of ${dates.mark}` : `no group mark yet (${MARK_JOB})`}; totals: requirement P50 ${kt(t.requirementT)}, spend ${php(t.spendPhp)}${modeledTag(t.spendPhp)}, CFaR95 ${php(t.cfar95Php)}${modeledTag(t.cfar95Php)}, earnings at risk ${php(t.earningsAtRiskPhp)}${modeledTag(t.earningsAtRiskPhp)} (derivatives)${t.ppvYtdPhp == null ? '' : `, PPV YTD ${phpSigned(t.ppvYtdPhp)} (adverse-positive)`}.`,
    `By commodity: ${o.rows.map(commodityItem).join('; ')}${ppv.length ? `; PPV YTD (adverse-positive): ${ppv.join(', ')}` : ''}.`,
    { text: next.length ? `Next actions (MODELED): ${next.join('; ')}.` : `Next actions: none stored (${STRATEGY_RUN_FIX}).`, keep: 'row' },
    { text: regimeLine(o.regime), keep: 'row', urls: [o.regime.enso.oni != null ? URL_NOAA : null, ...flagUrls] },
    { text: landedVsBudget(o.rows), keep: 'detail' },
    { text: overviewBands(o.rows), keep: 'detail' },
    { text: regimeDetails(o.regime), keep: 'detail', urls: flagUrls },
  ]
  return presentBlock(name, `group (${plural(lines.length, 'line')}, ${plural(o.rows.length, 'commodity', 'commodities')})`, asOf, body)
}

// ---------------------------------------------------------------------------
// Policy status (overview, report, book)
// ---------------------------------------------------------------------------

export interface PolicyLineStatus {
  line: ProcCommodityId
  /** Over the next 12 months: a breach beats a binding P10 cap beats in band (views.ts lineStatus). */
  status: CoverageStatus
  cover3m: number | null
  cover12m: number | null
  /** Months of the ladder with a breach (the ladder's own summary count). */
  breachMonths: number
}

export interface PolicyStatusInput {
  policy: Pick<ProcPolicyVersion, 'version' | 'setAt' | 'setBy' | 'note' | 'policy'>
  lines: PolicyLineStatus[]
  /** The open alerts the latest procurement.mark raised. */
  alerts: { severity: AlertSeverity; text: string; asOf: string }[]
  /** The newest stored requirement row (the data the ladders hold against the bands). */
  requirementsAsOf: string | null
}

/** The cockpit's line order (assets in universe order, each asset's lines in display order): both adapters list the lines so. */
const LINE_ORDER: readonly ProcCommodityId[] = PROC_ASSETS.flatMap((a) => commoditiesForAsset(a))
const byLineOrder = (a: PolicyLineStatus, b: PolicyLineStatus): number => LINE_ORDER.indexOf(a.line) - LINE_ORDER.indexOf(b.line)

/** Policy status off the overview's lines (their 12-month status and cover summary) and its open alerts. */
export function policyStatusFromOverview(o: ProcOverview, policy: PolicyStatusInput['policy'], requirementsAsOf: string | null): PolicyStatusInput {
  return {
    policy,
    lines: o.rows
      .flatMap((r) => r.lines)
      .map((l) => ({ line: l.line, status: l.policyStatus, cover3m: l.coverage?.next3mPriceProtectedPct ?? null, cover12m: l.coverage?.next12mPriceProtectedPct ?? null, breachMonths: l.coverage?.breaches ?? 0 }))
      .sort(byLineOrder),
    alerts: o.alerts.map((a) => ({ severity: a.severity, text: a.text, asOf: a.asOf })),
    requirementsAsOf,
  }
}

/** Policy status off the book's ladders (the overview's rule over the first 12 cells) and the stored open alerts. */
export function policyStatusFromBook(b: BookViewResponse, alerts: readonly Alert[], requirementsAsOf: string | null): PolicyStatusInput {
  return {
    policy: b.policy,
    lines: b.ladders.map((l) => ({ line: l.commodity, status: lineStatus(l.cells.slice(0, SUMMARY_MONTHS)), cover3m: l.summary.next3mPriceProtectedPct, cover12m: l.summary.next12mPriceProtectedPct, breachMonths: l.summary.breaches })).sort(byLineOrder),
    alerts: alerts.map((a) => ({ severity: a.severity, text: a.message, asOf: a.raisedAt.slice(0, 10) })),
    requirementsAsOf,
  }
}

const SEVERITY_ORDER: readonly AlertSeverity[] = ['breach', 'watch', 'info']

/** Policy status: the policy's hard rules, each line's status against its band and the open alerts. */
export function policyStatusBlock(i: PolicyStatusInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.policy
  if (!i.lines.some((l) => l.status !== 'no_requirement')) return unavailableBlock(name, `no requirement rows to hold against the policy bands — ${EMPTY_REQUIREMENTS_NOTE}; ${MARK_JOB} (Data Center → Jobs) raises the alerts`)
  const h = i.policy.policy.hardRules
  const counts = SEVERITY_ORDER.map((s) => `${i.alerts.filter((a) => a.severity === s).length} ${s}`).join(', ')
  const bySeverity = (s: AlertSeverity): string[] => i.alerts.filter((a) => a.severity === s).map((a) => stripEnd(a.text))
  const body = [
    `Policy v${i.policy.version} (set ${i.policy.setAt.slice(0, 10)} by ${i.policy.setBy}); a line's status over the next 12 months: a breach beats a binding P10 cap beats in band; cover = price-protected % of P50, next 3 / 12 months. Hard rules: cover never above the P10 (low-case) requirement${h.capAtP10 ? ' (never overridable)' : ''}; value trigger buy at or below the ${h.valuePctBuy}th, hold the minimum at or above the ${h.valuePctRestrict}th percentile; time trigger ${h.timeTriggerBizDays} business days; origin share at most ${share(h.originMaxShare)}.`,
    ...i.lines.map((l) => (l.status === 'no_requirement' ? `${short(l.line)}: no requirement.` : `${short(l.line)}: ${statusWord(l.status)}, cover ${pct(l.cover3m)} / ${pct(l.cover12m)}, ${plural(l.breachMonths, 'breaching month')} on the ladder.`)),
    `Open alerts (${MARK_JOB}): ${i.alerts.length}${i.alerts.length ? ` (${counts})` : ''}.`,
    ...SEVERITY_ORDER.flatMap((s) => {
      const texts = bySeverity(s)
      return texts.length ? [`${s[0].toUpperCase()}${s.slice(1)}: ${within(texts, 420, '; ', 'alert')}.`] : []
    }),
  ]
  return presentBlock(name, 'group (every line)', latestDate([i.policy.setAt, i.requirementsAsOf, ...i.alerts.map((a) => a.asOf)]), body)
}

// ---------------------------------------------------------------------------
// Freight & FX (overview, report, book, outlook)
// ---------------------------------------------------------------------------

/** The freight proxies the landed cost's routes and bunker adjustment read (shared/procurement/series.ts ids). */
export const FREIGHT_SERIES: readonly string[] = ['FRT_GULF_JAPAN', 'FRT_PNW_JAPAN', 'BUNKER_VLSFO', 'FRT_IDX_GULF_VESSEL']

export interface FreightFxInput {
  /** The one resolver's USD/PHP spot (fx.ts fxRate); null when none is stored. */
  spot: FxQuote | null
  /** The budget rate off the stored strip (kind budget only: a spot stand-in is not the budget rate). */
  budget: FxQuote | null
  forward12m: FxForward | null
  proxies: { id: string; label: string; unit: string; source: string; value: number; date: string }[]
  /** Proxy series without a point on or before the as-of. */
  missing: string[]
}

/** The readers the FX tile and the landed cost read: fx.ts fxRate / budgetRate / fxForward and prices.ts freightProxy. */
export function readFreightFx(asOf: string): FreightFxInput {
  const budget = budgetRate(asOf)
  const proxies: FreightFxInput['proxies'] = []
  const missing: string[] = []
  for (const id of FREIGHT_SERIES) {
    const p = freightProxy(id, asOf)
    const spec = procSeries(id)
    if (p) proxies.push({ id, label: spec?.label ?? id, unit: spec?.unit ?? '', source: spec?.source ?? p.source, value: p.value, date: p.asOf })
    else missing.push(id)
  }
  return { spot: fxRate(asOf), budget: budget?.kind === 'budget' ? budget : null, forward12m: fxForward(12, asOf), proxies, missing }
}

/** Freight & FX: the USD/PHP spot, the budget rate (MODELED) and 12M forward, and the freight proxies as stored. */
export function freightFxBlock(i: FreightFxInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.freightFx
  if (!i.spot && i.proxies.length === 0) {
    return unavailableBlock(name, `no USD/PHP spot and no freight proxy stored — ${FX_FIX}; npm run proc:data stores the AgTransport freight proxies (Data Center → Jobs → ${DATA_JOB})`)
  }
  const fx = i.spot
    ? `USD/PHP spot ${fixed(i.spot.usdPhp, 3)} on ${i.spot.asOf ?? NA} (${i.spot.source})`
    : `USD/PHP spot: none stored — ${FX_FIX}`
  const budget = i.budget ? `budget rate ${fixed(i.budget.usdPhp, 2)} PHP/USD MODELED (${i.budget.source})` : 'no budget rate (no USD/PHP forward strip stored)'
  const fwd = i.forward12m ? `12M forward ${fixed(i.forward12m.mid, 3)} (strip of ${i.forward12m.asOf}${i.forward12m.indicative ? ', indicative' : ''})` : 'no 12M forward'
  const unitOf = (u: string): string => (u === 'index' ? ' (index)' : ` ${u}`)
  const spotUrl = i.spot ? (/BSP/i.test(i.spot.source) ? URL_BSP : /ECB|Frankfurter/i.test(i.spot.source) ? URL_FRANKFURTER : null) : null
  const body: Line[] = [
    { text: `${fx}; ${budget}; ${fwd}.`, urls: [spotUrl] },
    {
      text: i.proxies.length
        ? `Freight proxies, latest stored: ${i.proxies.map((p) => `${p.label} ${num(p.value, 2)}${unitOf(p.unit)} (${p.date})`).join('; ')}${i.missing.length ? `; not stored: ${i.missing.join(', ')} — npm run proc:data (${DATA_JOB})` : ''}.`
        : `Freight proxies: none stored (${i.missing.join(', ')}) — npm run proc:data (${DATA_JOB}).`,
      urls: [i.proxies.some((p) => p.source === 'agtransport') ? URL_AGTRANSPORT : null],
    },
    'Ocean freight to Manila is MODELED per route (proc_freight_routes: a proxy × the distance factor + the parcel premium, with a bunker adjustment, else a fixed estimate) wherever the landed cost adds it (FOB-priced imports); the Strategy page shows the leg of its line.',
  ]
  const asOf = latestDate([i.spot?.asOf, i.budget?.asOf, i.forward12m?.asOf, ...i.proxies.map((p) => p.date)])
  return presentBlock(name, 'group (every line)', asOf, body)
}

// ---------------------------------------------------------------------------
// Book exposure (book)
// ---------------------------------------------------------------------------

const OPEN_HEDGE = new Set(['approved', 'open'])
const VIA_WORD: Record<string, string> = { SMC: 'via SMC (group treasury)', bank: 'via bank', broker: 'via broker' }

/** Book exposure from bookView: positions, stock, the open book's MTM vs budget, approvals and the audit chain. */
export function bookExposureBlock(b: BookViewResponse): ContextBlock {
  const name = PROC_BLOCK_NAMES.book
  if (b.contracts.length === 0 && b.hedges.length === 0) return unavailableBlock(name, 'No book yet: run DB_PATH=data/demo.db npm run proc:seed-demo or enter contracts and hedges')
  const demo = b.demo.seeded || b.contracts.some((c) => c.tag === 'DEMO') || b.hedges.some((h) => h.tag === 'DEMO')
  const unpriced = b.contracts.filter((c) => !fin(c.valuePhp)).length
  const lines = [...new Set(b.contracts.map((c) => c.line))]
  const byLine = lines.map((line) => {
    const own = b.contracts.filter((c) => c.line === line)
    return `${PROC_COMMODITIES[line].short} ${own.length} × ${kt(total(own, (c) => c.volumeT))}`
  })
  const open = b.hedges.filter((h) => OPEN_HEDGE.has(h.status))
  const via = [...new Set(b.hedges.map((h) => h.executedVia))]
  const accounted = b.hedges.filter((h) => h.hedgeAccounted).length
  const stock = total(b.inventory, (x) => x.tonnes)
  const verify = b.audit.verify
  const chain = !verify ? 'chain not verified' : verify.ok ? `chain verified over ${plural(verify.rows, 'row')}` : `chain BROKEN at row ${verify.brokenAt ?? NA}`
  const top = [...b.suppliers].sort((x, y) => (y.volumeShare12m ?? -1) - (x.volumeShare12m ?? -1)).slice(0, 3)
  const body = [
    `${demo ? `DEMO book (fictional): ${b.demo.db}, never a statement about the client positions` : `Live book (${b.demo.db})`}; hedge marks and the MTM are MODELED (stored or snapshot settles, option deltas, the landed legs as stored).`,
    `Contracts: ${b.contracts.length} (${countBy(b.contracts, (c) => c.status)}) for ${kt(total(b.contracts, (c) => c.volumeT))}, valued ${php(total(b.contracts, (c) => c.valuePhp))}${unpriced ? ` (${unpriced} unpriced)` : ''}; by line: ${byLine.join(', ')}.`,
    b.hedges.length
      ? `Hedges: ${b.hedges.length} (${countBy(b.hedges, (h) => h.status)}); open MTM ${phpSigned(total(open, (h) => h.mtmPhp))} in P&L sign (gain positive); ${accounted ? `${accounted} hedge-accounted` : 'none hedge-accounted (PFRS 9: MTM through P&L)'}; ${via.map((v) => VIA_WORD[v] ?? v).join(', ')}.`
      : 'Hedges: none.',
    `Stock on hand: ${tonnes(stock)} over ${plural(b.inventory.length, 'count')}${b.inventory.length ? ` (latest count ${latestDate(b.inventory.map((x) => x.asOf)) ?? NA})` : ''}.`,
    b.mtm.length
      ? `MTM vs budget of the open book, MODELED, adverse-positive (a hedge gain reads negative): ${b.mtm.map((m) => `${PROC_COMMODITIES[m.line].short} net ${phpSigned(m.netPhp)} (physical ${phpSigned(m.physicalVariancePhp)}, hedges realised ${phpSigned(m.hedgeRealisedPhp)}, open hedge MTM ${phpSigned(m.hedgeMtmPhp)})`).join('; ')}.`
      : 'MTM vs budget: no line can be priced (budget, landed cost or spot missing).',
    `Approvals: ${b.approvals.length}${b.approvals.length ? ` (${countBy(b.approvals, (a) => a.state)})` : ''}; audit ${plural(b.audit.rows.length, 'row')}, ${chain}.`,
    top.length ? `Suppliers: ${b.suppliers.length}; top by 12-month volume share: ${top.map((s) => `${s.name} ${share(s.volumeShare12m)} (${plural(s.contracts, 'contract')})`).join('; ')}.` : '',
  ]
  return presentBlock(name, 'group (every line)', latestDate([...b.audit.rows.map((r) => r.at), ...b.inventory.map((x) => x.asOf)]), body)
}

// ---------------------------------------------------------------------------
// Requirements & coverage (requirements, strategy)
// ---------------------------------------------------------------------------

export interface RequirementsCoverageInput {
  asset: AssetId
  /** requirementsView at the page's as-of (today on the Requirements page, the run's as-of on the Strategy page). */
  view: RequirementsView
  /** coverageFor({ asset, asOf }) at the same as-of: the ladders as booked. */
  ladders: readonly CoverageLadder[]
}

const BU_SHORT = new Map(BUSINESS_UNITS.map((b) => [b.id, b.short]))
const BOUGHT_IN = 'Bought-in alcohol: no free price series and no listed reference — ask GSMI for volumes'

function stateOfCells(states: readonly FigureState[]): string {
  const n = (s: FigureState) => states.filter((x) => x === s).length
  if (n('modeled') > 0) return n('client') > 0 ? `MODELED (CLIENT FIGURE on ${plural(n('client'), 'cell')})` : 'MODELED'
  if (n('actual') === states.length) return 'ACTUAL'
  return n('actual') > 0 ? `CLIENT FIGURE (ACTUAL on ${plural(n('actual'), 'cell')})` : 'CLIENT FIGURE'
}

const monthsOf = (cells: readonly CoverageCell[], s: CoverageStatus): string[] => cells.filter((c) => c.status === s).map((c) => c.month)

/**
 * Requirements & coverage: one row per line — its 12-month P10/P50/P90 with its state, its cover on the
 * ladder against its band, then its business units — and, as details, each line's months by status
 * with the next three months against the corridor, and the national share (its source URL with it).
 */
export function requirementsCoverageBlock(i: RequirementsCoverageInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.requirements
  const v = i.view
  if (v.cells.length === 0) return unavailableBlock(name, EMPTY_REQUIREMENTS_NOTE)
  const span = v.months.slice(0, SUMMARY_MONTHS)
  const inSpan = new Set(span)
  const cells = v.cells.filter((c) => inSpan.has(c.month))
  /** The line's ladder over the first twelve months; null when it holds no requirement to cover. */
  const ladderOf = (line: ProcCommodityId): { ladder: CoverageLadder; first: CoverageCell[] } | null => {
    const ladder = i.ladders.find((l) => l.commodity === line)
    const first = (ladder?.cells ?? []).slice(0, STRATEGY_MONTHS)
    return ladder && first.some((c) => c.status !== 'no_requirement') ? { ladder, first } : null
  }
  const rows: Line[] = v.lines.map((line) => {
    const own = cells.filter((c) => c.line === line)
    if (own.length === 0) return { text: `${label(line)}: no requirement rows${PROC_COMMODITIES[line].priceBasis === 'none' ? ` (${BOUGHT_IN})` : ''}.`, keep: 'row' }
    const p50 = total(own, (c) => c.p50) ?? 0
    const bus = [...new Set(own.map((c) => c.bu))].map((bu) => {
      const x = total(own.filter((c) => c.bu === bu), (c) => c.p50) ?? 0
      return `${BU_SHORT.get(bu) ?? bu} ${kt(x)}${p50 > 0 ? ` (${pct((100 * x) / p50)})` : ''}`
    })
    const l = ladderOf(line)
    const cover = l
      ? `cover ${pct(l.ladder.summary.next3mPriceProtectedPct)} next 3 months / ${pct(l.ladder.summary.next12mPriceProtectedPct)} next 12, status ${statusWord(lineStatus(l.first))}, ${monthsOf(l.first, 'in_band').length} of ${l.first.length} months in band`
      : 'no requirement to cover on the ladder'
    return { text: `${label(line)}: 12-month P50 ${kt(p50)} (P10 ${kt(total(own, (c) => c.p10))} – P90 ${kt(total(own, (c) => c.p90))}) ${stateOfCells(own.map((c) => c.state))}; ${cover}; by business unit: ${bus.join(', ')}.`, keep: 'row' }
  })
  const months: Line[] = v.lines.flatMap((line) => {
    const l = ladderOf(line)
    if (!l) return []
    const list = (s: CoverageStatus): string => {
      const ms = monthsOf(l.first, s)
      return ms.length ? `${statusWord(s)} ${within(ms, 60, ', ', 'month')}` : ''
    }
    const flagged = (['below_min', 'above_max', 'capped', 'no_band'] as const).map(list).filter(Boolean)
    const next = l.first.slice(0, 3).map((c) => `${c.month} ${pct(c.pct.priceProtected)} (corridor ${pct(c.effectiveMinPct)}–${pct(c.effectiveMaxPct)}, target ${pct(c.band == null ? null : c.effectiveMaxPct == null ? c.band.targetPct : Math.min(c.band.targetPct, c.effectiveMaxPct))})`)
    return [{ text: `${label(line)} by month: ${flagged.length ? `${flagged.join('; ')}; ` : ''}${next.join(', ')}.`, keep: 'detail' as const }]
  })
  const share = v.nationalShare.map((r) => `${label(r.line)} SMC central ${kt(r.smcCentralT)}${r.derivationId ? ' MODELED' : ''} of ${kt(r.nationalT)} national (${r.nationalLabel}) = ${pct(r.sharePct, 1)}`)
  const body: Line[] = [
    `${cells.some((c) => c.state === 'modeled') ? 'MODELED requirements (a client plan row reads CLIENT FIGURE)' : 'Client plan or actual requirements'} for the 12 months ${span[0]} → ${span[span.length - 1]}; cover = price-protected % of P50 on the ladder as booked (approved contracts and hedges, stock on hand; tonnes awaiting approval not counted), policy v${i.ladders[0]?.policyVersion ?? NA}; hard rule: price-protected cover never exceeds the P10 (low-case) requirement.`,
    ...rows,
    ...months,
    { text: share.length ? `National share (sanity check): ${share.join('; ')}.` : '', keep: 'detail', urls: v.nationalShare.map((r) => r.nationalSource.url) },
  ]
  return presentBlock(name, assetScope(i.asset, v.lines), latestDate([v.provenance.asOf]), body)
}

// ---------------------------------------------------------------------------
// PSD Philippines balance (requirements, outlook)
// ---------------------------------------------------------------------------

/** The PSD commodity of each procurement asset (barley grain stands for the malt line: PSD carries no malt). */
export const PSD_OF_ASSET: Readonly<Partial<Record<AssetId, PsdCommodity>>> = { corn: 'corn', wheat: 'wheat', soymeal: 'soymeal', sugar: 'sugar', barley: 'barley' }
const PSD_COUNTRY = 'RP'
const PSD_YEARS_SHOWN = 2

export interface PsdBalanceInput {
  asset: AssetId
  commodity: PsdCommodity | null
  code: string | null
  /** psdBalance at the cut, ascending by market year. */
  years: PsdBalanceYear[]
  /** The revision history of the latest market year per attribute, every vintage published by the cut. */
  revisions: { attribute: string; rows: PsdRevision[] }[]
  /** The instant the store is read at ('YYYY-MM-DDTHH:MM:SSZ'). */
  cut: string
}

/** The PSD readers (psd.ts psdBalance and revisionHistory) at the cut: nothing published after it is read. */
export function readPsdBalance(asset: AssetId, cut: string): PsdBalanceInput {
  const commodity = PSD_OF_ASSET[asset] ?? null
  const code = commodity ? PSD_CODES[commodity] : null
  if (!code) return { asset, commodity, code, years: [], revisions: [], cut }
  const years = psdBalance(code, PSD_COUNTRY, cut)
  const last = years.at(-1)
  const revisions = last
    ? PSD_REVISION_ATTRIBUTES.filter((a) => a in last.attributes).map((attribute) => ({ attribute, rows: revisionHistory(psdSeriesKey(code, PSD_COUNTRY, attribute), last.marketYear).filter((r) => r.pubTimestamp <= cut) }))
    : []
  return { asset, commodity, code, years, revisions, cut }
}

/** PSD Philippines balance: the last two market years of the asset's PSD commodity and the revisions of the latest. */
export function psdBalanceBlock(i: PsdBalanceInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.psd
  if (i.years.length === 0) {
    if (i.commodity === 'sugar')
      return unavailableBlock(name, `No PSD sugar balance for ${PSD_COUNTRY} is stored: sugar is only in the PSD all-data file, which ${DATA_JOB} does not read; No command fills it: the PSD refresh reads only the grains and oilseeds downloads`)
    if (!i.code) return unavailableBlock(name, `PSD carries no commodity for ${assetLabel(i.asset)}; no job fills it`)
    return unavailableBlock(name, `No published PSD ${i.commodity} balance for ${PSD_COUNTRY} is stored yet — ${releaseAction('psd')}`)
  }
  const shown = i.years.slice(-PSD_YEARS_SHOWN)
  const cellsShown = shown.flatMap((y) => PSD_REVISION_ATTRIBUTES.flatMap((a) => (y.attributes[a] ? [y.attributes[a]] : [])))
  const unit = (cellsShown.find((c) => c.unit)?.unit ?? '').replace(/^\((.*)\)$/, '$1')
  const yearLine = (y: PsdBalanceYear): string => {
    const cells = PSD_REVISION_ATTRIBUTES.flatMap((a) => (y.attributes[a] ? [`${a} ${num(y.attributes[a].value, 2)}`] : []))
    const vintages = [...new Set(PSD_REVISION_ATTRIBUTES.flatMap((a) => (y.attributes[a] ? [`${y.attributes[a].vintage}, published ${y.attributes[a].pubTimestamp.slice(0, 10)}`] : [])))]
    return `${y.marketYearLabel}: ${cells.join('; ')} (vintage ${vintages.join(' / ')}).`
  }
  const last = shown[shown.length - 1]
  const revised = i.revisions.filter((r) => r.rows.length > 1).map((r) => `${r.attribute} ${r.rows.map((x) => `${x.vintage}: ${num(x.value, 2)}`).join(' → ')}`)
  const lines = i.asset === 'barley' ? ' (barley grain, a proxy only: malt, HS 1107, is not a PSD commodity)' : ''
  const body = [
    `USDA FAS PSD Online, Philippines ${i.commodity} (${i.code})${lines} for ${lineNames(commoditiesForAsset(i.asset))}; ${unit || 'units as published'}; each cell is the latest vintage published so far.`,
    ...shown.map(yearLine).reverse(),
    revised.length ? `Revisions of ${last.marketYearLabel} (vintage: value): ${within(revised, 600, '; ', 'attribute')}.` : `Revisions of ${last.marketYearLabel}: one vintage stored per attribute.`,
  ]
  return presentBlock(name, assetScope(i.asset), latestDate(cellsShown.map((c) => c.pubTimestamp)), body, [URL_PSD])
}

// ---------------------------------------------------------------------------
// GAIN excerpts (requirements)
// ---------------------------------------------------------------------------

/** The GAIN report titles that speak to each asset (feed demand: livestock and poultry for the feed grains and meal). */
export const GAIN_TOPICS: Readonly<Partial<Record<AssetId, readonly string[]>>> = {
  corn: ['Grain and Feed', 'Livestock', 'Poultry'],
  wheat: ['Grain and Feed', 'Livestock', 'Poultry'],
  soymeal: ['Oilseeds', 'Livestock', 'Poultry'],
  sugar: ['Sugar'],
}
/** Excerpts per block and their length: three of them, the notice and the head fit the cap. */
export const GAIN_BLOCK_EXCERPTS = 3
export const GAIN_BLOCK_EXCERPT_CHARS = 260
/** Every stored report is scanned for the asset's topics (the corpus lists seven). */
const GAIN_SCAN = 100

export interface GainExcerptsInput {
  asset: AssetId
  /** The asset's reports, newest cover date first, at most GAIN_BLOCK_EXCERPTS. */
  excerpts: GainExcerpt[]
  /** GAIN documents stored at all. */
  stored: number
}

/** The stored GAIN reports (gain.ts gainExcerpts, newest first) whose title speaks to the asset. */
export function readGainExcerpts(asset: AssetId): GainExcerptsInput {
  const all = gainExcerpts(GAIN_SCAN, GAIN_BLOCK_EXCERPT_CHARS)
  const topics = GAIN_TOPICS[asset] ?? []
  return { asset, excerpts: all.filter((e) => topics.some((t) => e.title.includes(t))).slice(0, GAIN_BLOCK_EXCERPTS), stored: all.length }
}

/**
 * What must accompany any use of a GAIN report, as this block can honour it: gain.ts GAIN_NOTICE asks
 * for the report's download URL, which no block cites (decision 6: the newgainapi endpoint is not a
 * landing page), so the block asks for the report number and the GAIN page it lists among its URLs.
 */
const GAIN_BLOCK_NOTICE = 'USDA FAS GAIN reports are public domain: cite the report number and the GAIN page. They carry assessments by USDA staff, not necessarily official U.S. government policy.'

/** GAIN excerpts: the notice the reports require, then each report's number, title, cover date and the start of its abstract (its document URL with it, when allowed). */
export function gainExcerptsBlock(i: GainExcerptsInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.gain
  if (i.stored === 0) return unavailableBlock(name, `No GAIN report is stored yet — ${dataRefreshAction('gain')}`)
  if (i.excerpts.length === 0) return unavailableBlock(name, `the ${plural(i.stored, 'stored GAIN report')} of the Manila post hold none on ${assetLabel(i.asset)} (the corpus lists grain and feed, oilseeds, sugar, livestock and poultry reports); no job fills it`)
  const titleOf = (e: GainExcerpt): string => e.title.replace(new RegExp(`\\s*\\(GAIN ${e.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)$`), '')
  const body: Line[] = [
    GAIN_BLOCK_NOTICE,
    ...i.excerpts.map((e) => ({ text: `GAIN ${e.key}, ${titleOf(e)}, ${e.publishedAt ?? 'undated'}: "${oneLine(e.excerpt)}"${e.figures.length ? ` Figures: ${e.figures.join('; ')}.` : ''}`, urls: [e.url] })),
  ]
  return presentBlock(name, assetScope(i.asset), latestDate(i.excerpts.map((e) => e.publishedAt)), body, [URL_GAIN])
}

// ---------------------------------------------------------------------------
// Prices & curve (outlook, strategy)
// ---------------------------------------------------------------------------

export interface PricesCurveInput {
  asset: AssetId
  /** The Outlook page's view (its fan and futures strip); null on the Strategy page. */
  outlook?: OutlookView | null
  /** The Strategy page's view (each line's value and carry evidence, the carry read); null on the Outlook page. */
  strategy?: StrategyView | null
}

const FAN_HORIZONS = [1, 3, 6, 12] as const
const CARRY_VERDICT: Record<string, string> = { buy_deferred_paper: 'buy deferred paper', build_stock: 'build stock', neutral: 'neutral' }

function fanLines(o: OutlookView): string[] {
  const fan = o.fans.usdT
  if (!fan) return []
  const at = (month: string): number => fan.dates.indexOf(month)
  let lastObs: { month: string; value: number } | null = null
  fan.dates.forEach((d, k) => {
    const v = fan.history[k]
    if (fin(v)) lastObs = { month: d, value: v }
  })
  const obs = lastObs as { month: string; value: number } | null
  const hs = FAN_HORIZONS.flatMap((h) => {
    const month = addMonths(o.origin, h)
    const k = at(month)
    if (k < 0) return []
    const strip = fan.futuresStrip?.[k] ?? null
    return [`h${h} ${month} ${usdT(fan.forecast.p10[k])} · ${usdT(fan.forecast.p50[k])} · ${usdT(fan.forecast.p90[k])}${fin(strip) ? `, futures ${usdT(strip)}` : ''}`]
  })
  const landed = o.fans.landedPhpT
  const landedLine = landed
    ? `Landed PHP/t fan, MODELED (budget origin, legs as stored, FX at the budget rate): ${FAN_HORIZONS.flatMap((h) => {
        const k = landed.dates.indexOf(addMonths(o.origin, h))
        return k < 0 ? [] : [`h${h} P50 ${phpT(landed.forecast.p50[k])}`]
      }).join(', ')}; budget ${phpT(landed.budget)}.`
    : `Landed PHP/t fan: ${stripEnd(notesOf(o.provenance.note).find((n) => n.startsWith('landed PHP/t fan not built')) ?? 'not built')}.`
  const cov = fan.realisedCoverage80
  return [
    `Fan of ${fan.unit}, out of sample, live origin ${o.origin}: last observed ${obs ? `${obs.month} ${usdT(obs.value)}` : NA}; P10 · P50 · P90 ${hs.join('; ')} (futures = the futures-implied value at the live origin).`,
    landedLine,
    cov ? `Realised 80% band coverage: ${cov.hit} of ${cov.n} (${share(cov.hit / cov.n, 0)}).` : '',
  ]
}

const chipTail = (e: EvidenceChip): string => `${e.modeled ? ' (MODELED)' : ''} [${e.stance}, ${e.asOf ?? 'undated'}]`
const chipLine = (e: EvidenceChip): string => `${e.label}: ${stripEnd(e.value)}${chipTail(e)}`

/**
 * Each line's value and carry chips (its first card's: they are line-level signals), one row per chip
 * that starts with the line's label and keeps its stance and date whatever its value loses to the cap;
 * a line whose chips hold no dated figure, or that holds no card, gets one row saying so. The carry
 * read of the line in focus is a detail.
 */
function strategyPriceLines(s: StrategyView): { lines: Line[]; dated: boolean; dates: (string | null)[]; missing: string[] } {
  const lines: Line[] = []
  const dates: (string | null)[] = []
  const missing: string[] = []
  for (const line of s.lines) {
    const card = s.recommendations.find((r) => r.line === line)
    if (!card) {
      lines.push({ text: `${label(line)}: no card in its latest strategy run, so no price evidence.`, keep: 'row' })
      continue
    }
    const chips = card.evidence.filter((e) => e.kind === 'value' || e.kind === 'carry')
    const dated = chips.filter((e) => e.asOf != null)
    for (const e of dated) dates.push(e.asOf)
    if (dated.length) for (const e of chips) lines.push({ text: `${label(line)} — ${e.label}: ${stripEnd(e.value)}`, tail: `${chipTail(e)}.`, keep: 'row' })
    else if (chips.length) {
      const what = chips.map((e) => `${e.label} — ${stripEnd(e.value)}`).join('; ')
      missing.push(`${label(line)}: ${what}`)
      lines.push({ text: `${label(line)}: no dated price evidence — ${what}.`, keep: 'row' })
    } else lines.push({ text: `${label(line)}: its cards carry no value or carry evidence.`, keep: 'row' })
  }
  const c = s.carry
  if (c) {
    dates.push(c.asOf)
    lines.push({
      text: `Carry read of ${label(s.line)}${c.modeled ? ' (MODELED)' : ''}: curve carry ${c.spreadUsdT == null ? 'not read' : `${usdTSigned(c.spreadUsdT)}`} vs physical carry ${c.physicalCarryUsdT == null ? 'not priced' : usdT(c.physicalCarryUsdT)} over the spread's months → ${CARRY_VERDICT[c.verdict] ?? c.verdict}${c.trending ? ' (the curve is trending: carry gives no signal)' : ''} (as of ${c.asOf ?? NA}).`,
      keep: 'detail',
    })
  }
  return { lines, dated: dates.some((d) => d != null), dates, missing }
}

/** What stores the settles the value and carry signals read, then the run that reads them. */
const SETTLES_THEN_STRATEGY = `npm run data:yahoo stores the settles (contract_bars); then ${STRATEGY_RUN_FIX}`

/** Prices & curve: the outlook's fan and futures-implied strip, or the strategy's value and carry evidence per line. */
export function pricesCurveBlock(i: PricesCurveInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.prices
  const lines = commoditiesForAsset(i.asset)
  const o = i.outlook ?? null
  const s = i.strategy ?? null
  const body: Line[] = []
  const dates: (string | null)[] = []
  const reasons: string[] = []
  if (o) {
    const spec = PROC_COMMODITIES[o.line]
    const readers = lines.filter((l) => l !== o.line)
    if (o.fans.usdT) {
      body.push(`Run line ${label(o.line)}${readers.length ? ` (${readers.map(label).join(', ')} read the same run)` : ''}; the fan shows at each horizon the model that passed the promotion gate, else the futures-implied benchmark with its own bands.`)
      if (spec.priceBasis === 'regulated' && spec.hedgeNote) body.push(`World reference only: ${spec.hedgeNote}.`)
      body.push(...fanLines(o))
      dates.push(o.dataThrough)
    } else {
      const noLive = notesOf(o.provenance.note).find((n) => n.startsWith('no live forecast yet'))
      reasons.push(o.emptyReason != null ? withFix(o.emptyReason, outlookFix(o)) : withFix(noLive ?? `no price fan for ${label(o.line)}`, `npm run proc:forecast -- line=${o.line} (Data Center → Jobs → procurement.forecast)`))
    }
  }
  if (s) {
    const read = strategyPriceLines(s)
    if (read.dated) {
      body.push(`Price evidence of each line's latest strategy run (value: the 4-year inflation-adjusted percentile; carry: the curve spread vs the physical carry), as its cards show it:`, ...read.lines)
      dates.push(...read.dates)
    } else if (s.runId == null) reasons.push(`No strategy run yet: ${STRATEGY_RUN_FIX}`)
    else reasons.push(withFix(read.missing.join('; ') || `strategy run #${s.runId} stores no value or carry evidence for ${lineNames(s.lines)}`, SETTLES_THEN_STRATEGY))
  }
  if (body.length === 0) return unavailableBlock(name, reasons.join('; ') || `no price view for ${assetLabel(i.asset)}`)
  return presentBlock(name, o ? assetScope(i.asset, lines) : assetScope(i.asset, s?.lines ?? lines), latestDate(dates), [...body, ...(reasons.length ? [`Not shown: ${reasons.join('; ')}.`] : [])])
}

// ---------------------------------------------------------------------------
// Forecast scorecard (outlook)
// ---------------------------------------------------------------------------

/** What fills an outlook without a scored backtest: nothing for a line without a listed future, else the contract history, the backtest and the live forecast. */
function outlookFix(o: OutlookView): string {
  if (o.emptyReason != null && /no listed future/i.test(o.emptyReason)) return 'no job fills it'
  return `the contract history is stored by npm run data:yahoo; then npm run proc:backtest -- line=${o.line} and npm run proc:forecast -- line=${o.line} (Data Center → Jobs → procurement.backtest, procurement.forecast)`
}

/** Forecast scorecard: the promotion gate per bucket, the track record, the leaderboard, the ensemble's skill, the reliability and the regime read. */
export function forecastScorecardBlock(o: OutlookView): ContextBlock {
  const name = PROC_BLOCK_NAMES.scorecard
  if (o.emptyReason != null || o.runId == null) return unavailableBlock(name, withFix(o.emptyReason ?? `no scored backtest of ${label(o.line)}`, outlookFix(o)))
  const notes = notesOf(o.provenance.note)
  const lite = notes.includes(OUTLOOK_LITE_NOTE)
  const gate = notes.filter((n) => /promotion gate|^h\d+: .* the gate/.test(n))
  const required = o.requiredOrigins
  const board = o.leaderboard.filter((r) => r.n >= required).slice(0, 4)
  const thin = o.leaderboard.length - o.leaderboard.filter((r) => r.n >= required).length
  const grid = o.skill.find((g) => g.benchmark === 'futures' && g.metric === 'rrmse')
  const own = grid ? grid.cells.filter((c) => c.line === o.line && (FAN_HORIZONS as readonly number[]).includes(c.h)).sort((a, b) => a.h - b.h) : []
  const rel = o.reliability
  const regime = o.regime
  const body = [
    `Backtest #${o.runId}${lite ? ' (lite mode: statsmodels and xgboost; Chronos-2 and LightGBM not run)' : ''}, expanding window, live origin ${o.origin}; promotion gate at the headline bucket ${bucketLabel(OUTLOOK_HEADLINE_BUCKET)}: ${o.validation}; by bucket: ${HORIZON_BUCKET_IDS.map((b) => `${bucketLabel(b)} ${o.validationByBucket[b] ?? 'untested'}`).join(', ')}.`,
    o.trackRecordBuilding
      ? `Track record building: ${o.scoredOrigins} of ${required} origins scored at h = ${rel.h} (reliability withheld; a figure is quoted only where its own count reaches ${required}).`
      : `Track record: ${o.scoredOrigins} origins scored at h = ${rel.h} (the floor is ${required}).`,
    ...gate.map((g) => `${stripEnd(g)}.`),
    board.length
      ? `Leaderboard ${bucketLabel(OUTLOOK_HEADLINE_BUCKET)} (rRMSE vs futures [95% CI], DM p, 80% coverage, n): ${board.map((r) => `${r.method} ${fixed(r.rrmseVsFutures, 2)}${r.ci ? ` [${fixed(r.ci[0], 2)}, ${fixed(r.ci[1], 2)}]` : ''}, DM p ${pval(r.dmP)}, cover80 ${share(r.coverage80)}, n ${r.n}`).join('; ')}${thin ? `; ${thin} more under ${required} origins (withheld)` : ''}.`
      : `Leaderboard: no method scored over ${required} origins yet.`,
    own.length ? `Ensemble skill vs futures (rRMSE; DM p; n): ${own.map((c) => (c.n < required ? `h${c.h} n ${c.n} (withheld)` : `h${c.h} ${fixed(c.value, 2)} (DM p ${pval(c.dmP)}; n ${c.n})`)).join(', ')}.` : '',
    !o.trackRecordBuilding && rel.sentence ? `${stripEnd(rel.sentence)}.` : '',
    // The market state in the Outlook Regime panel's words ('Market state as of …'): outlookView reads ENSO and the
    // stocks-to-use tercile at its as-of — today on this path, after the forecast origin — never at the origin. The day
    // itself stays out of the text (decision 5: a block never moves with the clock); the prompt's 'Today is' dates it.
    `Market state as of today${/^\d{4}-(0[1-9]|1[0-2])/.test(o.origin) && o.origin.slice(0, 7) < monthOf(o.asOf) ? ` · after the ${o.origin.slice(0, 7)} forecast origin` : ''}: ENSO ${regime.enso || NA}; US stocks-to-use ${regime.stocksToUseTercile ? `${regime.stocksToUseTercile} tercile` : 'tercile not served'}; ensemble MAE by ENSO regime: ${regime.errorByRegime.length ? regime.errorByRegime.map((r) => `${r.regime} ${usdT(r.mae)} (n ${r.n})`).join(', ') : 'not scored'}.`,
  ]
  const others = commoditiesForAsset(o.asset).filter((l) => l !== o.line)
  return presentBlock(name, `${assetLabel(o.asset)} (run line ${label(o.line)}${others.length ? `, read by ${others.map(label).join(', ')}` : ''})`, latestDate([o.dataThrough]), body)
}

// ---------------------------------------------------------------------------
// WASDE balance (outlook, strategy)
// ---------------------------------------------------------------------------

export interface WasdeTableRead {
  title: string
  region: string
  /** The marketing years shown (the last two the vintage carries), with the report's Est. / Proj. flag. */
  years: { label: string; flag: string | null }[]
  rows: { attribute: string; unit: string | null; values: (number | null)[]; change: number | null }[]
}

export interface WasdeBalanceInput {
  asset: AssetId
  /** WASDE carries a U.S. and a World table for the asset (WASDE_COMMODITY_BY_ASSET). */
  hasTable: boolean
  vintage: { number: string; releaseDate: string; pubTimestamp: string } | null
  prior: { number: string; releaseDate: string } | null
  tables: WasdeTableRead[]
  /** The calendar's next WASDE row at the cut ('next WASDE-678 2026-12-10T17:00:00Z'); null when the calendar cannot say. */
  next: string | null
}

const WASDE_ROWS: Readonly<Record<string, readonly string[]>> = {
  'United States': ['Production', 'Exports', 'Use, Total', 'Ending Stocks', STOCKS_TO_USE, 'Avg. Farm Price'],
  World: ['Production', 'Domestic Total', 'Exports', 'Ending Stocks', STOCKS_TO_USE],
}

/** The WASDE store at the cut: the latest vintage published by then (latestWasdeVintage), the one before it, the asset's two tables. */
export function readWasdeBalance(asset: AssetId, cut: string): WasdeBalanceInput {
  const t = WASDE_COMMODITY_BY_ASSET[asset]
  let next: string | null = null
  try {
    next = releaseLine(trackedReleaseState('wasde', cut))
  } catch {
    next = null
  }
  if (!t) return { asset, hasTable: false, vintage: null, prior: null, tables: [], next }
  const vintage = latestWasdeVintage(cut)
  if (!vintage) return { asset, hasTable: true, vintage: null, prior: null, tables: [], next }
  const all = releaseVintages(WASDE_SOURCE, WASDE_REPORT)
  const k = all.findIndex((v) => v.vintage === vintage.number)
  const prior = k > 0 ? { number: all[k - 1].vintage, releaseDate: all[k - 1].pubTimestamp.slice(0, 10) } : null
  const tables: WasdeTableRead[] = []
  for (const [commodity, region] of [
    [t.us, 'United States'],
    [t.world, 'World'],
  ] as const) {
    const sel = WASDE_SELECTION.find((s) => s.commodity === commodity && s.region === region)
    const read = (WASDE_ROWS[region] ?? []).map((attribute) => {
      const key = wasdeSeriesKey(commodity, region, attribute)
      // The vintage AND the cut: a row of the vintage stamped after the cut (a late correction) stays invisible.
      return { attribute, now: readReleases(key, { vintage: vintage.number, availableAt: cut }), before: prior ? readReleases(key, { vintage: prior.number, availableAt: cut }) : [] }
    })
    const dates = [...new Set(read.flatMap((r) => r.now.map((x) => x.effectiveDate)))].sort().slice(-2)
    if (dates.length === 0) continue
    const years = dates.map((d) => {
      const row = read.flatMap((r) => r.now).find((x) => x.effectiveDate === d)
      const flag = typeof row?.meta.projEstFlag === 'string' && row.meta.projEstFlag.trim() !== '' ? row.meta.projEstFlag.trim() : null
      return { label: typeof row?.meta.marketYear === 'string' ? row.meta.marketYear : d, flag }
    })
    const latest = dates[dates.length - 1]
    const rows = read
      .filter((r) => r.now.length > 0)
      .map((r) => {
        const values = dates.map((d) => r.now.find((x) => x.effectiveDate === d)?.value ?? null)
        const now = r.now.find((x) => x.effectiveDate === latest)?.value
        const was = r.before.find((x) => x.effectiveDate === latest)?.value
        return { attribute: r.attribute, unit: r.now.find((x) => x.unit != null)?.unit ?? null, values, change: now != null && was != null ? Number((now - was).toFixed(6)) : null }
      })
    tables.push({ title: sel?.table ?? `${commodity} ${region}`, region, years, rows })
  }
  return { asset, hasTable: true, vintage, prior, tables, next }
}

/** WASDE balance: the asset's U.S. and World tables in the latest vintage published, with the change against the vintage before. */
export function wasdeBalanceBlock(i: WasdeBalanceInput): ContextBlock {
  const name = PROC_BLOCK_NAMES.wasde
  if (!i.hasTable) return unavailableBlock(name, `WASDE carries no table for ${assetLabel(i.asset)} (the selection covers corn, wheat and soybean meal); no job fills it`)
  if (!i.vintage || i.tables.length === 0) return unavailableBlock(name, `No WASDE vintage published on or before now is stored — ${releaseAction('wasde')}`)
  const v = i.vintage
  const tableLine = (t: WasdeTableRead): string => {
    const quantity = t.rows.find((r) => r.attribute !== STOCKS_TO_USE && !r.attribute.startsWith('Avg.'))?.unit ?? 'units as published'
    const years = t.years.map((y) => `${y.label}${y.flag ? ` ${y.flag}` : ''}`).join(' | ')
    const cells = t.rows.map((r) => {
      const ratio = r.attribute === STOCKS_TO_USE
      const price = r.attribute.startsWith('Avg.')
      const d = ratio ? 4 : 2
      const vals = r.values.map((x) => (price ? fixed(x, 2) : num(x, d))).join(' | ')
      const unit = ratio || r.unit === quantity ? '' : ` ${r.unit ?? ''}`
      return `${ratio ? 'stocks-to-use' : r.attribute} ${vals}${unit}${r.change != null ? ` (${price ? signedFixed(r.change, 2) : signedNum(r.change, d)})` : ''}`
    })
    return `${t.title} (${quantity}), ${years}${i.prior ? ` (change vs WASDE-${i.prior.number})` : ''}: ${cells.join('; ')}.`
  }
  const body = [
    `USDA WASDE-${v.number}, released ${v.releaseDate} (public from ${v.pubTimestamp})${i.prior ? `; changes against WASDE-${i.prior.number} of ${i.prior.releaseDate}` : '; no earlier vintage stored'}${i.next ? `; ${i.next}` : ''}.`,
    ...i.tables.map(tableLine),
  ]
  return presentBlock(name, assetScope(i.asset), v.releaseDate, body, [URL_WASDE])
}

// ---------------------------------------------------------------------------
// COT positioning (outlook, strategy): server/ai/context.ts cotBlock, framed
// ---------------------------------------------------------------------------

/** A 'Source: <url>' line whose URL no block may cite (cotBlock's names the CFTC Socrata endpoint). */
const unciteableSource = (l: string): boolean => {
  const m = /^Source:\s*(\S+)$/.exec(l.trim())
  return m != null && !isProcAllowedUrl(m[1])
}

/** COT positioning: cotBlock(asset) under the decision-5 head line, without a Source line it may not cite; its not-available text names macro.refresh. */
export function cotPositioningBlock(asset: AssetId, b: ContextBlock = cotBlock(asset)): ContextBlock {
  const name = PROC_BLOCK_NAMES.cot
  const spec = UNIVERSE[asset]
  if (!b.present) return unavailableBlock(name, spec?.cot ? `CFTC COT (${spec.cot.market}) not fetched yet — ${MACRO_REFRESH_ACTION}` : `${assetLabel(asset)} has no CFTC market; no job fills it`)
  return presentBlock(name, assetScope(asset), b.asOf, b.text.split('\n').filter((l) => !unciteableSource(l)), b.urls)
}

// ---------------------------------------------------------------------------
// Strategy: recommendations, seasonality, landed cost, cost at risk
// ---------------------------------------------------------------------------

/** Each line's recommend run (id and as-of) as the strategy view's provenance names it ('#5 (corn 2026-11-12)'). */
function strategyRuns(s: StrategyView): Map<string, { runId: number; asOf: string }> {
  const out = new Map<string, { runId: number; asOf: string }>()
  for (const m of s.provenance.source.matchAll(/#(\d+) \(([a-z_]+) (\d{4}-\d{2}-\d{2})\)/g)) out.set(m[2], { runId: Number(m[1]), asOf: m[3] })
  return out
}

const isBinding = (c: { before: number; after: number }): boolean => Math.abs(c.after - c.before) > 1e-6
/** The card the page features for a line: the first with tonnes, a binding clip or an approval (never a persona's actions). */
const featured = (cards: readonly RecommendationView[]): RecommendationView | null => cards.find((r) => r.sizeT > 0 || r.clips.some(isBinding) || r.approvalId != null) ?? null
const actionWord = (r: RecommendationView): string => RECOMMENDATION_ACTION_LABEL[r.action] ?? r.action
/** The cards in brief, consecutive months with the same action and no tonnes run together ('2026-11 → 2027-10 Wait'). */
function cardBriefs(cards: readonly RecommendationView[]): string[] {
  const out: string[] = []
  for (let k = 0; k < cards.length; ) {
    const r = cards[k]
    let j = k
    if (r.sizeT <= 0) while (j + 1 < cards.length && cards[j + 1].sizeT <= 0 && cards[j + 1].action === r.action) j++
    out.push(j > k ? `${r.deliveryMonth} → ${cards[j].deliveryMonth} ${actionWord(r)}` : `${r.deliveryMonth} ${actionWord(r)}${r.sizeT > 0 ? ` ${tonnes(r.sizeT)}` : ''}`)
    k = j + 1
  }
  return out
}
const validationChip = (r: RecommendationView): EvidenceChip | null => r.evidence.find((e) => e.kind === 'forecast' && /^Strategy backtest/.test(e.label)) ?? null

/**
 * Recommendations: one row per line — its run and its cards counted, with the tonnes proposed — and,
 * for a line with a featured card, that card's sentence and its strongest case against, each a row
 * starting with the line's label; the cards by month, their counts by instrument, confidence and
 * validation, the binding clips and the evidence are details.
 */
export function recommendationsBlock(s: StrategyView): ContextBlock {
  const name = PROC_BLOCK_NAMES.recommendations
  if (s.runId == null) return unavailableBlock(name, `No strategy run yet: ${STRATEGY_RUN_FIX}`)
  if (s.recommendations.length === 0) return unavailableBlock(name, `strategy run #${s.runId} holds no recommendation for ${s.lines.map(label).join(', ')} (${notesOf(s.provenance.note).find((n) => /not recommended/.test(n)) ?? 'no month to recommend'}) — ${STRATEGY_RUN_FIX}`)
  const runs = strategyRuns(s)
  const groups = s.lines.map((line) => {
    const cards = s.recommendations.filter((r) => r.line === line)
    return { line, cards, run: runs.get(line) ?? null, top: featured(cards) }
  })
  const rows: Line[] = groups.flatMap((g): Line[] => {
    const lbl = label(g.line)
    if (g.cards.length === 0) return [{ text: `${lbl}: no card${g.run ? ` (run #${g.run.runId} of ${g.run.asOf})` : ` (no strategy run yet: ${STRATEGY_RUN_FIX})`}.`, keep: 'row' }]
    const r = g.top
    const proposed = total(g.cards, (c) => (c.sizeT > 0 ? c.sizeT : null))
    const sizing = r == null ? 'inside policy, no purchase proposed' : proposed != null ? `${tonnes(proposed)} proposed` : 'no tonnes proposed'
    const head: Line = { text: `${lbl} (run #${g.cards[0].runId}${g.run ? ` of ${g.run.asOf}` : ''}): ${plural(g.cards.length, 'card')} — ${countBy(g.cards, actionWord)}; ${sizing}.`, keep: 'row' }
    if (r == null) return [head]
    return [
      head,
      { text: `${lbl}, featured card ${r.deliveryMonth}: ${stripEnd(r.text)} (${PERSONA_LABEL[r.requiredTier] ?? r.requiredTier} approves${r.approvalId != null ? `; approval #${r.approvalId} ${r.state ?? 'not stored'}` : ''}).`, keep: 'row' },
      { text: `${lbl}, strongest case against ${r.deliveryMonth}: ${stripEnd(r.counterArgument)}.`, keep: 'row' },
    ]
  })
  const withCards = groups.filter((g) => g.cards.length > 0)
  const details: Line[] = [
    ...withCards.map((g): Line => ({ text: `${label(g.line)} by month: ${within(cardBriefs(g.cards), 520, '; ', 'entry')}.`, keep: 'detail' })),
    ...withCards.map((g): Line => {
      const chip = validationChip(g.cards[0])
      return {
        text: `${label(g.line)} cards: instruments ${countBy(g.cards, (r) => STRATEGY_INSTRUMENT_LABEL[r.instrument] ?? r.instrument)}; confidence ${countBy(g.cards, (r) => r.confidence)}; validation ${countBy(g.cards, (r) => r.validation)}${chip ? ` (${stripEnd(chip.value)})` : ''}.`,
        keep: 'detail',
      }
    }),
    ...groups.flatMap((g): Line[] => {
      const r = g.top
      if (r == null) return []
      const binding = r.clips.filter(isBinding)
      return [
        { text: binding.length ? `${label(g.line)} policy clips ${r.deliveryMonth}: ${binding.map((c) => `${c.rule} ${tonnes(c.before)} → ${tonnes(c.after)} (${stripEnd(c.reason)})`).join('; ')}.` : '', keep: 'detail' },
        { text: `${label(g.line)} evidence ${r.deliveryMonth}: ${within(r.evidence.filter((e) => e.kind !== 'value' && e.kind !== 'carry').map(chipLine), 640, '; ', 'chip')}.`, keep: 'detail' },
      ]
    }),
  ]
  const body: Line[] = [
    `MODELED recommendations inside policy v${s.policyVersion}, up to twelve delivery months per line, each from its line's latest strategy run; validation = the line's decision backtest unless a forecast tilt applies.`,
    ...rows,
    ...details,
  ]
  const asOf = latestDate([...[...runs.values()].map((r) => r.asOf), s.asOf])
  return presentBlock(name, assetScope(s.asset, s.lines), asOf, body)
}

/**
 * A line's latest succeeded recommend run as stored (strategy/repo.ts latestStrategyRun, the run the
 * Strategy page reads): its summary holds the window calendar, the seasonal windows and the CFaR the
 * page shows for its line in focus only.
 */
export interface StrategyLineRun {
  line: ProcCommodityId
  runId: number | null
  asOf: string | null
  summary: Partial<StrategyRunSummary> | null
}

/** Every line of the view with its run: the stored runs given, else the view's own for its line in focus (a builder called with the view alone). */
function lineRunsOf(s: StrategyView, given: readonly StrategyLineRun[]): StrategyLineRun[] {
  const named = strategyRuns(s)
  return s.lines.map((line) => {
    const stored = given.find((r) => r.line === line)
    if (stored) return stored
    const run = named.get(line)
    return { line, runId: run?.runId ?? null, asOf: run?.asOf ?? null, summary: run && line === s.line ? { calendar: s.calendar, cfar: s.cfar } : null }
  })
}
const runHead = (r: StrategyLineRun): string => `${label(r.line)}${r.runId != null ? ` (run #${r.runId}${r.asOf ? ` of ${r.asOf}` : ''})` : ''}`

/** The window score's signals in a few words (the calendar's labels name them in full in the gated details). */
const SIGNAL_WORD: Readonly<Record<string, string>> = { value: 'value', seasonal: 'seasonal', forecast: 'model tilt', carry: 'carry', cot: 'COT' }

/** A stored window calendar with months, as the run summary holds it; null otherwise. */
function calendarOf(r: StrategyLineRun): WindowCalendarView | null {
  const c = r.summary?.calendar
  return c && Array.isArray(c.months) && Array.isArray(c.components) && Array.isArray(c.total) && c.months.length > 0 ? c : null
}
const weightsOf = (c: WindowCalendarView): string => c.components.map((x) => `${SIGNAL_WORD[x.key] ?? x.label} ${num(x.weight, 1)}`).join(', ')

/** The window score per month as the page rounds it, runs of equal scores merged ('2026-11 → 2027-10 +0.25'). */
function scoreRuns(c: WindowCalendarView): string {
  if (!c.total.some(fin)) return 'not scored (every signal gated)'
  const shown = c.months.map((_, k) => (fin(c.total[k]) ? signedFixed(c.total[k], 2) : 'not scored'))
  const out: string[] = []
  for (let k = 0; k < c.months.length; ) {
    let j = k
    while (j + 1 < c.months.length && shown[j + 1] === shown[k]) j++
    out.push(`${j > k ? `${c.months[k]} → ${c.months[j]}` : c.months[k]} ${shown[k]}`)
    k = j + 1
  }
  return out.join(', ')
}

/** A line's seasonal windows (each entry → exit once), at most five, with the instrument walk-forward. */
function windowsLine(who: string, unit: string | null, list: readonly BuyWindow[]): string {
  const seen = new Set<string>()
  const rows = list.filter((w) => {
    const key = `${w.entryMonth}|${w.exitMonth}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const statuses = [...new Set(list.map((w) => w.oos))]
  const ws = rows.slice(0, 5).map((w) => `${w.entryMonth} → ${w.exitMonth} ${signedFixed(w.meanPct, 1)} %, won ${share(w.winRate)} of ${w.years} years${statuses.length > 1 ? `, walk-forward ${w.oos}` : ''}`)
  return `${who} seasonal windows (${unit ? `${unit}; ` : ''}the mean price move over the window, its own sign): ${ws.join('; ') || 'none listed'}${rows.length > 5 ? `; +${rows.length - 5} more` : ''}; instrument walk-forward ${statuses.length === 1 ? statuses[0] : 'per window'} (a window feeds the signal only when it passed).`
}

/**
 * Seasonality & windows (MODELED): each line's window score per month and its signals in the first
 * month, from its own latest strategy run (`lineRuns`; the view's own run for its line in focus when
 * none is given); the gated signals' first reasons and the seasonal windows with their walk-forward
 * status are details.
 */
export function seasonalityBlock(s: StrategyView, lineRuns: readonly StrategyLineRun[] = []): ContextBlock {
  const name = PROC_BLOCK_NAMES.seasonality
  const runs = lineRunsOf(s, lineRuns)
  const scored = runs.filter((r) => calendarOf(r) != null)
  if (scored.length === 0 && !s.seasonal) {
    return unavailableBlock(
      name,
      runs.every((r) => r.runId == null)
        ? `No strategy run yet: ${STRATEGY_RUN_FIX}; the seasonal windows come from quant.recompute (Data Center → Jobs)`
        : `the strategy runs of ${lineNames(s.lines)} stored no window score and the quant engine stores no seasonality for ${label(s.line)} — run quant.recompute (Data Center → Jobs), then ${STRATEGY_RUN_FIX}`,
    )
  }
  const ref = scored.map(calendarOf).find((c) => c != null) ?? null
  const weights = ref ? weightsOf(ref) : null
  const rows: Line[] = runs.map((r): Line => {
    if (r.runId == null) return { text: `${label(r.line)}: no strategy run yet — ${STRATEGY_RUN_FIX}.`, keep: 'row' }
    if (r.summary == null) return { text: `${runHead(r)}: its window score is not read here (the view serves its line in focus only).`, keep: 'row' }
    const c = calendarOf(r)
    if (!c) return { text: `${runHead(r)}: no window score stored with the run.`, keep: 'row' }
    const own = weightsOf(c) !== weights ? `; weights ${weightsOf(c)}` : ''
    const signals = c.components.map((x) => `${SIGNAL_WORD[x.key] ?? x.label} ${x.gated ? 'gated' : signedFixed(x.scores[0], 2)}`).join(', ')
    return { text: `${runHead(r)}: ${scoreRuns(c)}${own}; signals in ${c.months[0]}: ${signals}.`, keep: 'row' }
  })
  const gated: Line[] = runs.flatMap((r): Line[] => {
    const off = (calendarOf(r)?.components ?? []).filter((x) => x.gated)
    if (off.length === 0) return []
    const reasons = off.map((x) => {
      const parts = notesOf(x.gateReason)
      return `${x.label} — ${parts.length ? `${stripEnd(parts[0])}${parts.length > 1 ? ` (+${parts.length - 1} more months)` : ''}` : 'gated'}`
    })
    return [{ text: `${label(r.line)} gated: ${reasons.join('; ')}.`, keep: 'detail' }]
  })
  const b = s.seasonal
  const windows: Line[] = [
    ...(b ? [{ text: windowsLine(label(s.line), b.unit, b.windows), keep: 'detail' as const }] : []),
    ...runs.flatMap((r): Line[] => {
      const ws = r.summary?.windows
      return r.line !== s.line && Array.isArray(ws) && ws.length > 0 ? [{ text: windowsLine(label(r.line), null, ws), keep: 'detail' }] : []
    }),
  ]
  const body: Line[] = [`MODELED window score per delivery month (each signal −1 … +1${weights ? `; weights ${weights}` : ''}), each line from its own latest strategy run:`, ...rows, ...gated, ...windows]
  return presentBlock(name, assetScope(s.asset, s.lines), latestDate([...scored.map((r) => r.asOf), b?.provenance.asOf]), body)
}

/** Landed cost: the line in focus at its origin and FX, delivery M1, the legs (MODELED marked) and the origins compared. */
export function landedCostBlock(s: StrategyView): ContextBlock {
  const name = PROC_BLOCK_NAMES.landed
  const l = s.landed
  if (!l) {
    const why = notesOf(s.provenance.note).find((n) => n.startsWith('No landed cost for'))
    return unavailableBlock(name, withFix(why ?? `No landed cost for ${label(s.line)}`, `npm run proc:data and npm run data:yahoo store the price chain (Data Center → Jobs → ${DATA_JOB})`))
  }
  const month = addMonths(monthOf(s.asOf), 1)
  const budgetOrigin = BUDGET_ORIGINS[l.line] === l.origin
  // The page marks the panel Modeled when any leg is (StrategyPage LandedPanel): so are the total and the COGS view built from them.
  const modeled = l.legs.some((x) => x.modeled) ? ' MODELED' : ''
  const legs = l.legs.map((x) => `${x.label} ${x.phpT < 0 ? MINUS : ''}₱${fixed(Math.abs(x.phpT), 0)}${x.modeled ? ' MODELED' : ''}`)
  const origins = l.byOrigin.map((o) => `${o.origin} ${o.landedPhpT != null ? phpT(o.landedPhpT) : `not priced (missing ${o.missing.join(', ') || 'a price'})`} (${o.route === 'domestic' ? 'domestic' : `duty ${o.dutyPct != null ? `${num(o.dutyPct, 2)}%` : NA}${o.dutyRegime ? ` ${o.dutyRegime}` : ''}`}${o.unverified ? ', unverified' : ''})`)
  const body = [
    `${label(l.line)} from ${l.origin}${budgetOrigin ? ' (the budget origin)' : ''}, ${l.route} route, delivery ${month}, at the ${l.fxMode} rate ${fixed(l.fx.usdPhp, 2)} PHP/USD (${l.fx.source}${l.fx.asOf ? `, ${l.fx.asOf}` : ''}): ${phpT(l.totalPhpT)} DDP mill${modeled}, COGS view ${phpT(l.effectiveCostPhpT)}${modeled}; budget ${phpT(l.budgetPhpT)}; budget rate ${l.budgetFxRate != null ? `${fixed(l.budgetFxRate, 2)} PHP/USD MODELED` : 'not stored'}.`,
    `Legs (PHP/t at the budget rate, FX vs budget the difference to the ${l.fxMode} rate; MODELED where marked): ${legs.join('; ')}.`,
    origins.length ? `By origin at the same rate (landed PHP/t, duty): ${within(origins, 560, '; ', 'origin')}.` : '',
  ]
  const dates = [l.fx.asOf, ...l.legs.map((x) => x.source?.date ?? null)]
  return presentBlock(name, `${focusScope(s.asset, l.line, s.lines)}, from ${l.origin}, delivery ${month}`, latestDate(dates), body)
}

/** A stored CFaR with its 'before' side, as the run summary holds it; null otherwise. */
function cfarOf(r: StrategyLineRun): CfarView | null {
  const c = r.summary?.cfar
  return c && typeof c === 'object' && c.before && typeof c.before === 'object' ? c : null
}

/**
 * Cost at risk (MODELED): each line's simulated cost before and after its proposed actions, from its
 * own latest strategy run (`lineRuns`; the view's own CFaR for its line in focus when none is given),
 * a line its run could not simulate saying why; the earnings at risk of the derivative book is a detail.
 */
export function costAtRiskBlock(s: StrategyView, lineRuns: readonly StrategyLineRun[] = []): ContextBlock {
  const name = PROC_BLOCK_NAMES.cfar
  const runs = lineRunsOf(s, lineRuns)
  /** Why a line's run holds no CFaR: the run's own note, else the view's for its line in focus. */
  const whyNot = (r: StrategyLineRun): string => {
    if (r.runId == null) return 'no strategy run yet'
    const stored = r.summary?.cfarNote
    if (typeof stored === 'string' && stored.trim() !== '') return stripEnd(oneLine(stored))
    const lead = `Cost at risk of ${label(r.line)}: `
    const fromView = r.line === s.line ? notesOf(s.provenance.note).find((n) => n.startsWith(lead)) : undefined
    if (fromView) return stripEnd(fromView.slice(lead.length))
    return r.summary == null ? 'not read here (the view serves its line in focus only)' : 'none stored with the run'
  }
  const simulated = runs.flatMap((r) => {
    const c = cfarOf(r)
    return c ? [{ r, c }] : []
  })
  if (simulated.length === 0) {
    if (runs.every((r) => r.runId == null)) return unavailableBlock(name, `No strategy run yet: ${STRATEGY_RUN_FIX}`)
    const why = runs.length === 1 ? `Cost at risk of ${label(runs[0].line)}: ${whyNot(runs[0])}` : `no line's strategy run holds a cost at risk — ${runs.map((r) => `${label(r.line)}: ${whyNot(r)}`).join('; ')}`
    return unavailableBlock(name, withFix(why, `${STRATEGY_RUN_FIX} once the line's tonnes are priced`))
  }
  const ref = (simulated.find((x) => x.r.line === s.line) ?? simulated[0]).c
  const side = (x: CfarSide | null): string =>
    x ? `expected ${php(x.expectedPhp)}, P5 ${php(x.p5Php)}, P50 ${php(x.p50Php)}, P95 ${php(x.p95Php)}, CFaR95 ${php(x.cfar95Php)}, P(cost > budget) ${x.pOverBudget == null ? NA : share(x.pOverBudget)}` : 'not served (no tonnes proposed)'
  const rows: Line[] = runs.map((r): Line => {
    const c = cfarOf(r)
    if (!c) return { text: `${runHead(r)}: not simulated — ${whyNot(r)}.`, keep: 'row' }
    const own = c.nPaths !== ref.nPaths || c.seed !== ref.seed || c.horizonMonths !== ref.horizonMonths ? ` (${fixed(c.nPaths, 0)} paths, seed ${c.seed}, ${c.horizonMonths} months)` : ''
    return { text: `${runHead(r)}${own}: before the proposed actions ${side(c.before)}; after ${side(c.after)}; budget over the horizon ${php(c.budgetPhp)}.`, keep: 'row' }
  })
  const ear = simulated.find((x) => x.c.earningsAtRisk != null)?.c.earningsAtRisk ?? null
  const body: Line[] = [
    `MODELED: ${fixed(ref.nPaths, 0)} seeded Monte Carlo paths (seed ${ref.seed}) over ${ref.horizonMonths} months, each line's strategy run simulating its own line, before and after its proposed actions:`,
    ...rows,
    { text: ear ? `Earnings at risk (derivative book, 95th percentile quarterly MTM swing, MODELED): ${php(ear.quarterlyMtmSwing95Php)} on ${usdCompact(ear.derivativeNotionalUsd)} notional.` : '', keep: 'detail' },
  ]
  return presentBlock(name, assetScope(s.asset, s.lines), latestDate(simulated.map((x) => x.r.asOf)), body)
}

// ---------------------------------------------------------------------------
// The provider
// ---------------------------------------------------------------------------

/** A thunk that runs once and replays its value or its throw (a view is read at most once per provider call). */
function once<T>(fn: () => T): () => T {
  let done = false
  let value: T
  let error: unknown = null
  return () => {
    if (!done) {
      try {
        value = fn()
      } catch (err) {
        error = err ?? new Error('read failed')
      }
      done = true
    }
    if (error != null) throw error
    return value
  }
}

/** Every read one provider call may make, each at most once. */
interface ProviderReads {
  overview: () => ProcOverview
  book: () => BookViewResponse
  requirements: () => RequirementsView
  ladders: () => CoverageLadder[]
  outlook: () => OutlookView
  strategy: () => StrategyView
  freightFx: () => FreightFxInput
  wasde: () => WasdeBalanceInput
  psd: () => PsdBalanceInput
  gain: () => GainExcerptsInput
  policy: () => ProcPolicyVersion
  alerts: () => Alert[]
  /** The group mark the overview reads (the latest on or before today). */
  markAsOf: () => string | null
  requirementsAsOf: () => string | null
  /** Each line of the asset with its latest succeeded recommend run as stored (the run strategyView reads per line). */
  lineRuns: () => StrategyLineRun[]
  /** The stored cards behind the overview's next actions, by recommendation id. */
  nextCards: () => Map<number, NextActionCard>
}

function providerReads(asset: AssetId, page: ProcPage): ProviderReads {
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  const cut = releaseInstant(now.toISOString(), 'asOf')
  const opts = { persona: DEFAULT_PERSONA }
  const strategy = once(() => strategyView(asset, null, 'spot', opts))
  /** The as-of the asset pages read requirements and ladders at: the strategy run's on the Strategy page, today elsewhere. */
  const pageAsOf = once(() => {
    if (page !== 'strategy') return today
    try {
      return strategy().asOf
    } catch {
      return today
    }
  })
  const overview = once(() => overviewView(opts))
  return {
    overview,
    book: once(() => bookView(opts)),
    requirements: once(() => requirementsView(asset, { ...opts, asOf: pageAsOf() })),
    ladders: once(() => coverageFor({ asset, asOf: pageAsOf() }).ladders),
    outlook: once(() => {
      if (FORECAST_LINE_BY_ASSET[asset] == null) throw new Error(`${assetLabel(asset)} has no procurement price line to forecast`)
      return outlookView(asset, opts)
    }),
    strategy,
    freightFx: once(() => readFreightFx(today)),
    wasde: once(() => readWasdeBalance(asset, cut)),
    psd: once(() => readPsdBalance(asset, cut)),
    gain: once(() => readGainExcerpts(asset)),
    policy: once(() => repo.currentPolicy()),
    alerts: once(() => repo.openAlerts()),
    markAsOf: once(() => latestDate(repo.listGroupMarks().filter((m) => m.asOf <= today).map((m) => m.asOf))),
    requirementsAsOf: once(() => latestDate(repo.listRequirements().map((r) => r.asOf))),
    lineRuns: once(() =>
      commoditiesForAsset(asset).map((line) => {
        const run = latestStrategyRun('recommend', line)
        return { line, runId: run?.id ?? null, asOf: run?.asOf ?? null, summary: (run?.summary ?? null) as Partial<StrategyRunSummary> | null }
      }),
    ),
    nextCards: once(() => {
      const cards = new Map<number, NextActionCard>()
      for (const r of overview().rows) {
        const id = r.nextAction?.recommendationId
        if (id == null) continue
        try {
          const card = getRecommendation(id)
          if (card) cards.set(id, card)
        } catch {
          // An unreadable card leaves the page's own sentence in place (nextActionBrief).
        }
      }
      return cards
    }),
  }
}

/** The blocks whose content is group-wide: built for any asset, on the group pages and on an asset page alike. */
const GROUP_BLOCKS: ReadonlySet<ProcBlockKey> = new Set<ProcBlockKey>(['overview', 'policy', 'freightFx', 'book'])

type Builder = (r: ProviderReads, page: ProcPage, asset: AssetId) => ContextBlock

const BUILDERS: Readonly<Record<ProcBlockKey, Builder>> = {
  overview: (r) => overviewBlock(r.overview(), { mark: r.markAsOf(), requirements: r.requirementsAsOf() }, r.nextCards()),
  policy: (r, page) => policyStatusBlock(page === 'book' ? policyStatusFromBook(r.book(), r.alerts(), r.requirementsAsOf()) : policyStatusFromOverview(r.overview(), r.policy(), r.requirementsAsOf())),
  freightFx: (r) => freightFxBlock(r.freightFx()),
  book: (r) => bookExposureBlock(r.book()),
  requirements: (r, _page, asset) => requirementsCoverageBlock({ asset, view: r.requirements(), ladders: r.ladders() }),
  psd: (r) => psdBalanceBlock(r.psd()),
  gain: (r) => gainExcerptsBlock(r.gain()),
  prices: (r, page, asset) => pricesCurveBlock(page === 'outlook' ? { asset, outlook: r.outlook() } : { asset, strategy: r.strategy() }),
  scorecard: (r) => forecastScorecardBlock(r.outlook()),
  wasde: (r) => wasdeBalanceBlock(r.wasde()),
  cot: (_r, _page, asset) => cotPositioningBlock(asset),
  recommendations: (r) => recommendationsBlock(r.strategy()),
  seasonality: (r) => seasonalityBlock(r.strategy(), r.lineRuns()),
  landed: (r) => landedCostBlock(r.strategy()),
  cfar: (r) => costAtRiskBlock(r.strategy(), r.lineRuns()),
}

/**
 * The procurement block provider (decisions 1–5): [] when the module is off (the AI routes are
 * shared and serverBlocks checks no module); otherwise the route's blocks in decision 4's order,
 * each built under its own guard, so one failing read never costs the other blocks or the names.
 * On an asset page with an asset that owns no line, every asset block answers decision 4's sentence
 * and reads nothing; a group block there is built as on the group pages (the reads are lazy).
 */
export function procurementBlocks(route: string, asset: AssetId): ContextBlock[] {
  if (!isModuleEnabled('procurement')) return []
  const page = procPageOf(route)
  const noLine = PROC_ASSET_PAGES.includes(page) && !isProcAsset(asset)
  const reads = providerReads(asset, page)
  return PROC_ROUTE_BLOCKS[page].map((k) => {
    const name = PROC_BLOCK_NAMES[k]
    if (noLine && !GROUP_BLOCKS.has(k)) return noLineBlock(name, asset)
    try {
      return { ...BUILDERS[k](reads, page, asset), name }
    } catch (err) {
      return unavailableBlock(name, err instanceof Error ? err.message : String(err))
    }
  })
}

registerBlockProvider('procurement', procurementBlocks)
