// USDA FAS GAIN reports of the Manila post (Stage 7): the Philippine grain, oilseed, sugar,
// livestock and poultry reports the procurement AI block quotes, downloaded as PDFs through the
// key-less endpoint apps.fas.usda.gov/newgainapi (…/DownloadReportByFileName?fileName=<name>) and
// stored with their extracted text in proc_documents under 'gain:<report number>'.
// Decisions a reader must know:
// - The list is DATA (GAIN_REPORTS): report number, file name, title and cover date. Every file
//   name below answered ONE live GET with a PDF on 2026-11-11 (the URL exactly as gainUrl() builds
//   it, encodeURIComponent — never the '+' spelling of the research files), and every cover printed
//   the report number and the date listed here. The October 2026 Sugar Semi-annual is NOT listed:
//   its report number is in no research file, and a guessed number would be an invented key — the
//   sugar semi-annual listed is the November 2025 one (RP2025-0043), the latest whose file name is
//   known.
// - `verified` is READ by the refresh. A verified name is a file known to exist: when the endpoint
//   does not serve it (a 404, an HTML page, the apology redirect, a placeholder body) the name or
//   the endpoint broke, and that is an ERROR. A name listed `verified: false` — one that never
//   answered, or one that stopped answering and was re-flagged — is tolerated: 'not found', never
//   an error. So an outage that serves pages instead of files cannot pass for a clean run.
// - A GAIN report is immutable once published: a report already stored is skipped WITHOUT a
//   request; `force` re-fetches it (same bytes → 'unchanged', nothing written; other bytes → the
//   row is replaced). An unchanged row keeps its title and date even if the list was edited.
// - Per-report isolation: every failure — a verified name not served, an HTTP error, an answer
//   that is not a PDF, a PDF without a text layer, an extractor or repository refusal — is an
//   ' · error: <key>: <reason>' segment while the other reports are stored. The refresh THROWS
//   only when at least one report errored and the store holds no GAIN document at all after the
//   run (a totally failed first run must fail the source). What a missing file looks like on the
//   wire is unverified (no listed name missed): an answer procFetch does not read as "not
//   released" — a 400, a 500, an empty or a JSON 200 — is an error for an unverified name too.
// - The summary's N is read from the store after the run: the listed reports it holds. Under
//   `force` a stored report whose re-fetch failed is still held, so N can exceed the counts in
//   the parentheses — the error segments say why.
// - OFFLINE=1 is checked FIRST, before the store is looked at (the NASS precedent), so GAIN reads
//   'skipped (offline)' like every network source whether or not its reports are already stored;
//   an OfflineError met later is rethrown at once.
// - The excerpt starts at the report's own abstract: the cover's 'Report Highlights:' field (every
//   Manila report of 2025–2026 opens with a disclaimer line and the cover fields, which
//   excerptOf() alone would serve first). Page-number lines are dropped from the excerpt; the
//   stored text is the extractor's output, untouched. Without that field the house excerpt applies.
// - figuresOf() reads quantities WITH their unit only: a bare number, a year or a report number
//   is never a figure. A money amount keeps the magnitude the report prints after it ('Php 30 Bn',
//   'PhP160-million') and a money range keeps both ends and its rate ('Php 20.40 to
//   23.90/liter'); an amount whose magnitude or range the grammar cannot read to the end is
//   skipped, never shortened, and so is a figure the cut of an excerpt may have shortened. Not
//   read (the figure is listed without it): a rate in a unit the grammar does not know or one
//   that follows a parenthesis ('20 kg/capita', 'PhP6 ($0.12) per liter'). The strings carry no
//   context — the excerpt beside them does, which is why gainExcerpts() lists only the figures
//   of the text it serves.
import type { JobContext } from '../../jobs/registry.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import type { RefreshOpts } from './fredSeries.js'
import { OfflineError, isNotReleasedError, isOfflineError, procFetch } from './http.js'
import { excerptOf, extractPdfText, sha256, type PdfTextExtractor } from './pdf.js'
import { listDocuments, upsertDocument } from './repo.js'

/** The key-less download endpoint; the file name travels in the `fileName` query parameter. */
export const GAIN_DOWNLOAD_URL = 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName'

/** What must accompany any use of a GAIN report (the AI block, /status). */
export const GAIN_NOTICE =
  'USDA FAS GAIN reports are public domain: cite the report number and its download URL. They carry assessments by USDA staff, not necessarily official U.S. government policy.'

/** The longest excerpt gainExcerpts() serves by default (characters, the ellipsis included). */
export const GAIN_EXCERPT_CHARS = 600
/** The most figures figuresOf() and gainExcerpts() return by default. */
export const GAIN_FIGURES_MAX = 8

export interface GainReport {
  /** The GAIN report number ('RP2026-0030'); the document key is `gain:<key>`. */
  key: string
  /** The file name the endpoint serves: '<Report Name>_<Post>_<Country>_<number>.pdf'. */
  fileName: string
  title: string
  /** The date on the report's cover (YYYY-MM-DD). */
  published: string
  /**
   * True when the file name answered a live GET with a PDF: the refresh then treats "not served"
   * as an error. False keeps a name listed that did not answer (or stopped answering): the refresh
   * tolerates it as 'not found'.
   */
  verified: boolean
}

/**
 * The Philippine reports of the corpus, in blueprint order. All seven names answered on
 * 2026-11-11 (HTTP 200, application/pdf, 13–30 pages each); the dates are the cover dates.
 */
export const GAIN_REPORTS: readonly GainReport[] = [
  { key: 'RP2026-0007', fileName: 'Grain and Feed Annual_Manila_Philippines_RP2026-0007.pdf', title: 'Philippines: Grain and Feed Annual (GAIN RP2026-0007)', published: '2026-03-30', verified: true },
  { key: 'RP2026-0030', fileName: 'Grain and Feed Update_Manila_Philippines_RP2026-0030.pdf', title: 'Philippines: Grain and Feed Update (GAIN RP2026-0030)', published: '2026-09-23', verified: true },
  { key: 'RP2025-0022', fileName: 'Oilseeds and Products Annual_Manila_Philippines_RP2025-0022.pdf', title: 'Philippines: Oilseeds and Products Annual (GAIN RP2025-0022)', published: '2025-04-08', verified: true },
  { key: 'RP2026-0013', fileName: 'Sugar Annual_Manila_Philippines_RP2026-0013.pdf', title: 'Philippines: Sugar Annual (GAIN RP2026-0013)', published: '2026-04-29', verified: true },
  { key: 'RP2025-0043', fileName: 'Sugar Semi-annual_Manila_Philippines_RP2025-0043.pdf', title: 'Philippines: Sugar Semi-annual (GAIN RP2025-0043)', published: '2025-11-26', verified: true },
  { key: 'RP2026-0022', fileName: 'Livestock and Products Annual_Manila_Philippines_RP2026-0022.pdf', title: 'Philippines: Livestock and Products Annual (GAIN RP2026-0022)', published: '2026-09-10', verified: true },
  { key: 'RP2026-0029', fileName: 'Poultry and Products Annual_Manila_Philippines_RP2026-0029.pdf', title: 'Philippines: Poultry and Products Annual (GAIN RP2026-0029)', published: '2026-09-17', verified: true },
]

/** The download URL of a GAIN file name (encodeURIComponent: spaces travel as %20). PURE. */
export function gainUrl(fileName: string): string {
  return `${GAIN_DOWNLOAD_URL}?fileName=${encodeURIComponent(fileName)}`
}

/** The proc_documents key of a report: 'gain:<report number>'. PURE. */
export function gainDocKey(key: string): string {
  return `gain:${key}`
}

// ---------------------------------------------------------------------------
// Excerpt and figures (PURE)
// ---------------------------------------------------------------------------

/** The cover field that opens a report's abstract; the abstract follows on the next lines (or the same line). */
const HIGHLIGHTS_RE = /^[ \t]*Report Highlights:[ \t]*/im
/** A line that is only a page number (pdf.js yields it as the first line of a page). */
const PAGE_NUMBER_RE = /^\s*\d{1,3}\s*$/

/**
 * The excerpt stored with a GAIN report: from the cover's 'Report Highlights:' field on — the
 * report's own abstract, then the summary that follows it — with page-number lines dropped,
 * paragraphs kept and the house cut (1,500 characters, word boundary, ellipsis). A text without
 * that field gets the plain house excerpt. PURE.
 */
export function gainExcerptOf(text: string): string {
  const m = HIGHLIGHTS_RE.exec(text)
  if (!m) return excerptOf(text)
  const body = text
    .slice(m.index + m[0].length)
    .split(/\r?\n/)
    .filter((line) => !PAGE_NUMBER_RE.test(line))
    .join('\n')
  // minLineChars 1: the abstract starts at its first line, however short that line is.
  return excerptOf(body, undefined, 1) || excerptOf(text)
}

// A number as the reports print it: '2,765', '12.25', '208,000', '0.34' — never a zero-padded
// label ('000 MT' is a table header) and never the tail of a longer token.
const NUM = String.raw`(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?`
/** One blank: a whitespace character, or a CRLF line break counted once (the unit of a number that ends a line starts the next one). */
const WS = String.raw`(?:\r\n|\s)`
/** A magnitude word, or the abbreviation the reports print for it ('Php 30 Bn', 'USD 2.21 Mn', '3.60 Mn ha'). */
const SCALE = String.raw`(?:million|billion|thousand|trillion|Bn|Mn|bn|mn)`
const QUANTITY_UNIT = String.raw`(?:metric${WS}+tons?|MMT|TMT|MT|kt|tonnes?|tons?|kilograms?|kg|KG|LKG|LKg|hectares?|ha|head|birds|bags|liters|litres|bushels)`
const RATE = String.raw`(?:(?:${WS}?\/${WS}?|${WS}+per${WS}+)(?:metric${WS}+tons?|MT|tonnes?|tons?|kilograms?|kilos?|kg|KG|LKG|LKg|hectares?|ha|head|bags?|liters?|litres?|bushels?|day|week|month|year))`
/** The second number of a range, unspaced only ('25-30', '8.05–8.10'): a spaced dash is punctuation ('by 2030 – 5 percent'). */
const RANGE_TAIL = String.raw`(?:[-–]${NUM})`
/** '3.1 percent', '5%', '25-30 percent', '3.35 million metric tons', '208,000 MT', '2,765 kt', '3.4 MT/ha'. */
const QUANTITY = String.raw`(?<![\w.,/–−-])[-−–+]?${NUM}${RANGE_TAIL}?${WS}?(?:%|(?:percent(?:age${WS}+points?)?|(?:${SCALE}${WS}+)?${QUANTITY_UNIT}${RATE}?)(?!\w))`
/** A bare 'P' is never a currency ('RP2026', 'P10'). */
const CURRENCY = String.raw`(?:US\$|USD|PHP|PhP|Php|₱|\$)`
/** The magnitude of a money amount: one or more blanks apart ('USD 20.3 million', 'Php 30 Bn') or joined by a hyphen ('PhP160-million', 'PhP500 - million'). */
const MONEY_SCALE = String.raw`(?:(?:${WS}?[-–]${WS}?|${WS}+)${SCALE})`
/** The upper end of a money range written with blanks: ' to 23.90', ' - 199', ' to $0.88' (the currency may be repeated). */
const MONEY_RANGE_TAIL = String.raw`(?:${WS}+(?:to|[-–])${WS}+(?:${CURRENCY}${WS}?)?${NUM})`
/**
 * 'USD 6.46', 'USD 20.3 million', 'Php 30 Bn', 'PhP160-million', 'USD 6/MT', 'Php 30 per kilogram',
 * 'PhP60-65 per kilo' — and a range written with blanks, but only when a scale or a rate closes it
 * ('Php 20.40 to 23.90/liter', 'PhP124 - 199 per kilogram'): 'PhP 5,000 to 12 farmers' holds no
 * range. The amount never ends inside a number: a fraction or a thousands group that follows
 * ('USD 20' of 'USD 20.3M') refuses the match.
 */
const MONEY = String.raw`(?<![A-Za-z])${CURRENCY}${WS}?${NUM}(?:${MONEY_RANGE_TAIL}(?:${MONEY_SCALE}${RATE}?|${RATE})|${RANGE_TAIL}?${MONEY_SCALE}?${RATE}?)(?!\w|[.,]\d)`
const FIGURE_RE = new RegExp(`${MONEY}|${QUANTITY}`, 'g')
/** The unit label of a PSD table — '(1000 MT)', '(1000 MT CWE)', '(1000 MT / WGE, Corn-Eq.)' — is a header, not a figure: 1000 right after an opening parenthesis. */
const UNIT_LABEL_RE = /^1,?000\s/
/** A bare 19xx / 20xx number before a unit word is a year far more often than a quantity ('in 2027 head counts recover'); the reports print quantities of that size with a comma ('2,085 MT'). */
const YEAR_LIKE_RE = /^(?:19|20)\d{2}\s*[A-Za-z]/
/** A money amount with neither scale, range nor rate ('USD 246', 'Php 17'). */
const BARE_MONEY_RE = new RegExp(`^${CURRENCY}${WS}?${NUM}$`)
/** Sticky, tried right after a bare amount: 'to' / a dash and another amount — the amount is the lower end of a range that was not read whole. */
const RANGE_AHEAD_RE = new RegExp(String.raw`\s*(?:to|[-–])\s*(?:${CURRENCY}\s?)?\d`, 'y')
/** The text ends with an ellipsis: an excerpt that was cut. */
const CUT_END_RE = /…\s*$/
/** Sticky, tried right after a match: at most two words stand before the ellipsis that ends the text. */
const CUT_TAIL_RE = /(?:\s+\S+){0,2}\s*…\s*$/y

/** True when a sticky pattern matches `text` at position `at`. */
function matchesAt(re: RegExp, text: string, at: number): boolean {
  re.lastIndex = at
  return re.test(text)
}

/**
 * The quantities a text states WITH their unit, in reading order and without repeats: percentages,
 * tonnages, areas, head counts ('3.1 percent', '25-30 percent', '3.35 million metric tons',
 * '208,000 MT', '2,765 kt', '7.1 MMT', '3.60 Mn ha') and money amounts ('USD 20.3 million',
 * 'Php 30 Bn', 'PhP160-million', 'Php 30 per kilogram'). The number and its unit are adjacent or
 * one space / one line break apart. A figure is listed whole or not at all:
 * - a quantity range is read only in its unspaced hyphenated spelling ('from 3 to 4 percent'
 *   yields '4 percent': a year before 'to' must never become a range);
 * - a money range is also read with blanks, 'A to B' or 'A - B', when a scale or a rate closes it
 *   ('Php 20.40 to 23.90/liter', 'USD 246 to 269 per MT'); otherwise a bare amount that 'to' / a
 *   dash and another number follow is skipped — it would be a lower bound without the rate or
 *   the scale its range ends with;
 * - a money amount whose magnitude is not understood ('$1.2B', 'USD 20.3M') is skipped, never
 *   shortened to the digits before it;
 * - a match that an ellipsis follows directly, or that stands at most two words before the
 *   ellipsis ending the text, is skipped: the cut of an excerpt may have taken its scale, its
 *   rate or the end of its range ('USD 6 per…' of 'USD 6 per metric ton').
 * A bare number, a year (also right before a unit word), a marketing-year label, a report number
 * and a table's unit label are not figures. Known limit: a rate in a unit outside the list, or
 * one that follows a parenthesis, is not read and its figure is listed without it ('20 kg' of
 * '20 kg/capita', 'PhP6' of 'PhP6 ($0.12) per liter'). Whitespace is collapsed; at most `max`
 * strings come back. PURE.
 */
export function figuresOf(text: string, max: number = GAIN_FIGURES_MAX): string[] {
  if (!Number.isInteger(max) || max < 0) throw new RangeError(`figuresOf: max must be a non-negative integer, got ${String(max)}`)
  const out: string[] = []
  const seen = new Set<string>()
  const cut = CUT_END_RE.test(text)
  for (const m of text.matchAll(FIGURE_RE)) {
    if (out.length >= max) break
    const start = m.index ?? 0
    const end = start + m[0].length
    if (YEAR_LIKE_RE.test(m[0])) continue
    if (UNIT_LABEL_RE.test(m[0]) && text[start - 1] === '(') continue
    // An excerpt cut at or just after this match may have lost the rest of it ('USD 20.3…' of 'USD 20.3 million', 'USD 6 per…' of 'USD 6 per metric ton').
    if (text[end] === '…' || (cut && matchesAt(CUT_TAIL_RE, text, end))) continue
    // 'USD 246' of 'USD 246 to 269 per…', 'Php 50' of 'Php 50 to 60': the lower end alone says less than the text does.
    if (BARE_MONEY_RE.test(m[0]) && matchesAt(RANGE_AHEAD_RE, text, end)) continue
    const figure = m[0].replace(/\s+/g, ' ').trim()
    if (seen.has(figure)) continue
    seen.add(figure)
    out.push(figure)
  }
  return out
}

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------

export interface GainRefreshOpts extends RefreshOpts {
  /** PDF text extractor (default pdf.js); tests inject one. */
  extract?: PdfTextExtractor
  /** The reports to pull (default GAIN_REPORTS). */
  reports?: readonly GainReport[]
  // `force` re-fetches the reports already stored; `since` is accepted for the uniform refresh shape and ignored.
}

const REPORT_KEY_RE = /^[A-Z]{2}\d{4}-\d{4}$/
const PDF_MAGIC = '%PDF-'
/** A report is 0.5–1.1 MB: twice procFetch's default, so a slow link is not an error every week. */
const DOWNLOAD_TIMEOUT_MS = 60_000

/** A list the refresh can trust: report-number keys, each once, a .pdf file name, a title, a real cover date and a stated `verified` flag (a missing one would silently tolerate a file that is not served). */
function assertReports(reports: readonly GainReport[]): void {
  const seen = new Set<string>()
  for (const r of reports) {
    if (typeof r.key !== 'string' || !REPORT_KEY_RE.test(r.key)) throw new Error(`gain: ${JSON.stringify(r.key)} is not a GAIN report number (expected e.g. RP2026-0030)`)
    if (seen.has(r.key)) throw new Error(`gain: report ${r.key} is listed twice`)
    seen.add(r.key)
    if (typeof r.fileName !== 'string' || !/\.pdf$/i.test(r.fileName)) throw new Error(`gain: report ${r.key} needs a .pdf file name, got ${JSON.stringify(r.fileName)}`)
    if (typeof r.title !== 'string' || r.title.trim() === '') throw new Error(`gain: report ${r.key} needs a title`)
    if (typeof r.published !== 'string' || !isCalendarDate(r.published)) throw new Error(`gain: report ${r.key} needs a cover date (YYYY-MM-DD), got ${JSON.stringify(r.published)}`)
    if (typeof r.verified !== 'boolean') throw new Error(`gain: report ${r.key} needs verified: true (the name answered a GET) or false (it did not), got ${JSON.stringify(r.verified)}`)
  }
}

/**
 * Pull the GAIN reports that are not stored yet (every listed report under `force`): procFetch
 * (expect 'pdf') → sha256 → text → gainExcerptOf → upsertDocument({ source: 'gain', docKey:
 * 'gain:<key>', … }). Returns one line in the house format —
 * 'gain: N stored (K new, U unchanged, S skipped) · not found: <keys> · error: <key>: <reason>' —
 * where N counts the listed reports the store holds after the run (read from the store: under
 * `force` a stored report whose re-fetch failed still counts, so N can exceed the counts in the
 * parentheses), 'unchanged' is a forced re-fetch of identical bytes, 'skipped' made no request, and
 * 'R replaced' appears only when a forced re-fetch found other bytes. A file the endpoint does
 * not serve is 'not found' for a name listed `verified: false` and
 * ' · error: <key>: verified file not served — <why>' for a verified one. Throws OfflineError
 * before anything under OFFLINE=1 (and at once if met later), an Error for a list it cannot
 * trust, and an Error when at least one report errored while the store holds no GAIN document
 * at all after the run.
 */
export async function refreshGain(ctx: JobContext, opts: GainRefreshOpts = {}): Promise<string> {
  const reports = opts.reports ?? GAIN_REPORTS
  assertReports(reports)
  // Offline first, before the store is consulted: every network source reads 'skipped (offline)' alike.
  if (process.env.OFFLINE === '1') throw new OfflineError(GAIN_DOWNLOAD_URL)
  const extract = opts.extract ?? extractPdfText
  const stored = new Set(listDocuments('gain').map((d) => d.docKey))
  const counts = { inserted: 0, updated: 0, unchanged: 0 }
  let skipped = 0
  const notFound: string[] = []
  const errors: string[] = []
  for (const [i, r] of reports.entries()) {
    const docKey = gainDocKey(r.key)
    if (!opts.force && stored.has(docKey)) {
      skipped++
      continue
    }
    ctx.progress(i / reports.length, `GAIN ${r.key}`)
    const url = gainUrl(r.fileName)
    try {
      const res = await procFetch(url, { expect: 'pdf', fetchImpl: opts.fetchImpl, timeoutMs: DOWNLOAD_TIMEOUT_MS })
      if (res.body.subarray(0, PDF_MAGIC.length).toString('latin1') !== PDF_MAGIC) {
        throw new Error(`the answer is not a PDF (content-type ${res.contentType || 'missing'}, ${res.body.byteLength} bytes)`)
      }
      const { text, pages } = await extract(res.body)
      if (text.trim() === '') throw new Error(`the PDF has no text layer (${pages} page${pages === 1 ? '' : 's'})`)
      counts[upsertDocument({ source: 'gain', docKey, title: r.title, url, publishedAt: r.published, sha256: sha256(res.body), pages, text, excerpt: gainExcerptOf(text) })]++
      // Said only once the row is written: every published cover prints its number, so its absence is worth a line.
      if (!text.replace(/\s+/g, '').includes(r.key)) ctx.log(`gain: ${r.key} — the text does not print the report number (stored as fetched)`)
    } catch (err) {
      if (isOfflineError(err)) throw err
      if (isNotReleasedError(err)) {
        if (!r.verified) {
          notFound.push(r.key)
          ctx.log(`gain: ${r.key} not found — ${err.message}`)
          continue
        }
        // The name answered when it was verified: not served now is a failure, not a gap in the list.
        // The segment drops procFetch's 'not released: ' label and the URL (the log line keeps both).
        const why = err.message.replace(/^not released: /, '').replace(/ @ \S+$/, '')
        errors.push(`${r.key}: verified file not served — ${why}`)
        ctx.log(`gain: ${r.key} failed — verified file not served — ${err.message}`)
        continue
      }
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${r.key}: ${msg}`)
      ctx.log(`gain: ${r.key} failed — ${msg}`)
    }
  }
  ctx.progress(1)
  const tail = [...(notFound.length ? [`not found: ${notFound.join(', ')}`] : []), ...errors.map((e) => `error: ${e}`)]
  // The store says what is held: under force, a report whose re-fetch failed is still stored.
  const after = new Set(listDocuments('gain').map((d) => d.docKey))
  if (errors.length > 0 && after.size === 0) throw new Error(`gain: no report stored — ${tail.join(' · ')}`)
  const held = reports.filter((r) => after.has(gainDocKey(r.key))).length
  const head = `gain: ${held} stored (${counts.inserted} new, ${counts.updated ? `${counts.updated} replaced, ` : ''}${counts.unchanged} unchanged, ${skipped} skipped)`
  return [head, ...tail].join(' · ')
}

// ---------------------------------------------------------------------------
// Excerpts for the AI block
// ---------------------------------------------------------------------------

export interface GainExcerpt {
  /** The report number ('RP2026-0030'). */
  key: string
  title: string
  /** The cover date; null only for a row written without one. */
  publishedAt: string | null
  /** The download URL — the citation GAIN_NOTICE asks for. */
  url: string
  /** The start of the stored excerpt (the report's abstract), at most `excerptChars` characters. */
  excerpt: string
  /** The quantities with units found in `excerpt` as served here (figuresOf), at most GAIN_FIGURES_MAX: each one can be read in its sentence. */
  figures: string[]
}

/**
 * The latest `n` stored GAIN reports, newest cover date first: the report number, title, date,
 * URL, the first `excerptChars` characters of the stored excerpt (word boundary, ellipsis) and
 * the figures found in THAT served text — never one the reader cannot see in its sentence. The
 * published abstracts state few quantities (the numbers sit in the summary that follows), so the
 * default 600 characters often carry no figure: a caller that wants the citable numbers asks for
 * the whole stored excerpt, gainExcerpts(n, 1500). [] while nothing is stored.
 */
export function gainExcerpts(n = 3, excerptChars: number = GAIN_EXCERPT_CHARS): GainExcerpt[] {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`gainExcerpts: n must be a non-negative integer, got ${String(n)}`)
  if (!Number.isInteger(excerptChars) || excerptChars < 2) throw new RangeError(`gainExcerpts: excerptChars must be an integer of at least 2, got ${String(excerptChars)}`)
  return listDocuments('gain')
    .slice(0, n)
    .map((d) => {
      // excerptOf cuts at maxChars and appends the ellipsis: one character less keeps the total within the bound.
      const excerpt = d.excerpt.length <= excerptChars ? d.excerpt : excerptOf(d.excerpt, excerptChars - 1, 1)
      return { key: d.docKey.replace(/^gain:/, ''), title: d.title, publishedAt: d.publishedAt, url: d.url, excerpt, figures: figuresOf(excerpt) }
    })
}
