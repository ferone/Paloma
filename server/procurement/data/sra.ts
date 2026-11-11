// SRA (Sugar Regulatory Administration) weekly millsite prices for the procurement catalog
// (Stage 7): the sra.gov.ph homepage links the current bulletin as /view_file/millsite_prices/
// <opaque token> (the token changes with every upload), the file is a one-page PDF with a text
// layer (a Google-Sheets export), and its table reads PERIOD | "A" US quota | "B" domestic |
// Composite | Molasses (PHP/MT) [| Molasses Negros], prices in pesos per LKg (the 50-kg bag).
// PH_SUGAR_MILLSITE_COMPOSITE stores the composite in PHP/t = PHP/LKg × 20, dated on the week-of
// date as printed. Decisions a reader must know:
// - SOFT FAILURE, the one exception in this layer: a 403, a homepage without the link, an HTML
//   answer where the PDF should be, a PDF that yields no price row, or a parse refusal returns a
//   one-line 'not loaded' summary and writes NOTHING, so every consumer keeps rendering the
//   explicit empty state ('SRA millsite series not loaded — domestic sugar is managed by contract
//   and storage, ICE No. 11 shown as the world reference'). OfflineError is NOT softened: it is
//   rethrown so the job layer can say 'skipped (offline)'.
// - The PDF text layout is UNVERIFIED (research 23 §2a lists the columns and values, not the
//   extracted text): parseSraMillsiteText reads a row as a date followed by the cells in column
//   order, where a dash is an empty cell and 'Terminated' ends the series for that week; a row
//   with fewer than three cells or a composite outside SRA_COMPOSITE_RANGE (PHP/LKg) refuses the
//   file rather than guess which column it read — if the extractor drops empty "A" cells, every
//   row would shift by one and the molasses price would masquerade as the composite.
// - The bulletin is stored in proc_documents under 'sra:millsite_prices:<token>' (DOCUMENT_SOURCES
//   has 'sra'): the sha256 makes a re-run on the same upload a no-op; a new upload is a new row.
//   The series and the document are written in ONE SQLite transaction (series first), so a repo
//   refusal on either side rolls both back and the 'not loaded … unchanged' summary stays true.
// - PERIOD cells are read in the month-name and ISO spellings only; a slashed numeric date
//   ('10/11/2026') is REFUSED because its day/month order is ambiguous and a silent misread would
//   date a week a month off — the bulletin spells the month out (research 23), so this never fires
//   on the known layout and names the fix when it does.
// - `since` / `force` do not apply (the bulletin is the current crop year to date). The PDF text
//   extractor is injectable (`opts.extract`) so tests run on the text fixture, never on pdf.js.
import { getDb } from '../../db/client.js'
import type { JobContext } from '../../jobs/registry.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { parseNumber, toIsoDate } from './csv.js'
import type { RefreshOpts } from './fredSeries.js'
import { isOfflineError, procFetch, textOf } from './http.js'
import { excerptOf, extractPdfText, sha256, type PdfTextExtractor } from './pdf.js'
import { seriesStatus, upsertDocument, upsertSeries } from './repo.js'

export const SRA_HOME_URL = 'https://www.sra.gov.ph/'
export const SRA_MILLSITE_PATH = '/view_file/millsite_prices/'
export const SRA_SERIES_ID = 'PH_SUGAR_MILLSITE_COMPOSITE'
/** Bags of 50 kg per metric tonne: PHP/LKg × 20 = PHP/t. */
export const LKG_PER_TONNE = 20
/** Plausible band of the weekly composite in PHP/LKg (raw sugar millsite ran ~1,000–3,500 in 2020–2026). */
export const SRA_COMPOSITE_RANGE: readonly [number, number] = [500, 6000]
/** The sentence every consumer shows while the series is empty. */
export const SRA_EMPTY_NOTE = 'SRA millsite series not loaded — domestic sugar is managed by contract and storage, ICE No. 11 shown as the world reference'

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}
const pad2 = (n: number): string => String(n).padStart(2, '0')
const BLANK = /^(-|–|—|n\/?a|none|\*|\.{1,3})$/i
const TERMINATED = /^terminated\.?$/i

/** The current millsite-prices token on the homepage HTML, or null. PURE. */
export function sraMillsiteToken(html: string): string | null {
  const m = html.match(/\/view_file\/millsite_prices\/([A-Za-z0-9_-]{5,})/)
  return m ? m[1] : null
}

/**
 * The date at the start of a PERIOD cell — 'October 11, 2026', 'Oct. 11, 2026', '11 Oct 2026',
 * '11-Oct-26' or '2026-10-11', optionally after 'Week of' / 'Week ending' — with the rest of the
 * line; null when the line does not start with a date (a title or summary row). A slashed numeric
 * date ('10/11/2026') THROWS: its day/month order is ambiguous, and guessing would date a week a
 * month off. An impossible day (February 30) throws too. PURE.
 */
export function sraPeriodDate(line: string): { date: string; rest: string } | null {
  const s = line.trim().replace(/^(?:for\s+the\s+)?week\s+(?:of|ending)\s*:?\s*/i, '')
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(s)) throw new Error(`SRA: the period ${JSON.stringify(line.trim())} is a slashed numeric date — the day/month order is ambiguous; refusing rather than guess (the bulletin spells the month out)`)
  let date: string | null = null
  let rest = ''
  let m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b(.*)$/)
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    date = `${m[3]}-${pad2(MONTHS[m[1].toLowerCase()])}-${pad2(Number(m[2]))}`
    rest = m[4]
  } else if ((m = s.match(/^(\d{1,2})[\s\-/]([A-Za-z]{3,9})\.?[\s\-/](\d{4}|\d{2})\b(.*)$/)) && MONTHS[m[2].toLowerCase()] !== undefined) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    date = `${y}-${pad2(MONTHS[m[2].toLowerCase()])}-${pad2(Number(m[1]))}`
    rest = m[4]
  } else if ((m = s.match(/^(\d{4}-\d{2}-\d{2})\b(.*)$/))) {
    date = toIsoDate(m[1])
    rest = m[2]
  }
  if (date === null) return null
  if (!isCalendarDate(date)) throw new Error(`SRA: the period ${JSON.stringify(line.trim())} names an impossible date`)
  return { date, rest: rest.trim() }
}

export interface SraMillsiteRow {
  /** The week-of date as printed (YYYY-MM-DD). */
  weekOf: string
  aUsQuotaPhpPerLkg: number | null
  bDomesticPhpPerLkg: number | null
  compositePhpPerLkg: number
  molassesPhpPerT: number | null
}

/**
 * The priced weeks of a millsite bulletin's text: rows that start with a date followed by the
 * cells A, B, Composite[, Molasses[, Molasses Negros]] (a dash is an empty cell); a week marked
 * 'Terminated' or without a composite is skipped; title, header and month-to-date lines are not
 * data rows. Throws when a dated row has fewer than three cells or a non-numeric cell, or when a
 * composite falls outside SRA_COMPOSITE_RANGE (the columns were misread). Ascending by date. PURE.
 */
export function parseSraMillsiteText(text: string): SraMillsiteRow[] {
  const rows = new Map<string, SraMillsiteRow>()
  for (const raw of text.split(/\r?\n/)) {
    const period = sraPeriodDate(raw)
    if (!period) continue
    const tokens = period.rest.split(/\s+/).filter((t) => t !== '')
    if (tokens.some((t) => TERMINATED.test(t))) continue
    const cells = tokens.map((t) => {
      if (BLANK.test(t)) return null
      const n = parseNumber(t)
      if (n === null) throw new Error(`SRA: unexpected cell ${JSON.stringify(t)} in the row for ${period.date}`)
      return n
    })
    if (cells.length < 3) throw new Error(`SRA: the row for ${period.date} has ${cells.length} cell(s); expected A, B, Composite[, Molasses]`)
    const composite = cells[2]
    if (composite === null) continue
    if (composite < SRA_COMPOSITE_RANGE[0] || composite > SRA_COMPOSITE_RANGE[1]) throw new Error(`SRA: composite ${composite} PHP/LKg for ${period.date} is outside ${SRA_COMPOSITE_RANGE[0]}–${SRA_COMPOSITE_RANGE[1]} — the columns were misread`)
    if (rows.has(period.date)) throw new Error(`SRA: the week of ${period.date} appears twice`)
    rows.set(period.date, { weekOf: period.date, aUsQuotaPhpPerLkg: cells[0], bDomesticPhpPerLkg: cells[1], compositePhpPerLkg: composite, molassesPhpPerT: cells[3] ?? null })
  }
  return [...rows.values()].sort((a, b) => (a.weekOf < b.weekOf ? -1 : a.weekOf > b.weekOf ? 1 : 0))
}

/** The composite in PHP/t (× LKG_PER_TONNE, 4 decimals) dated on the week-of date. PURE. */
export function sraPoints(rows: SraMillsiteRow[]): SeriesPoint[] {
  return rows.map((r) => ({ date: r.weekOf, value: Math.round(r.compositePhpPerLkg * LKG_PER_TONNE * 1e4) / 1e4 }))
}

export interface SraRefreshOpts extends RefreshOpts {
  /** PDF text extractor (default pdf.js); tests inject one that returns the text fixture. */
  extract?: PdfTextExtractor
}

/**
 * Refresh PH_SUGAR_MILLSITE_COMPOSITE (source 'sra'): homepage → current millsite token → PDF →
 * text → parseSraMillsiteText → points (PHP/t), the bulletin stored in proc_documents — series and
 * document in one transaction. Any failure but OfflineError is SOFT: the summary says 'not loaded —
 * <reason>' and nothing is written (a refused write rolls the other back).
 */
export async function refreshSra(ctx: JobContext, opts: SraRefreshOpts = {}): Promise<string> {
  const extract = opts.extract ?? extractPdfText
  const soft = (reason: string): string => {
    ctx.log(`sra: soft error — ${reason}`)
    return `sra: not loaded — ${reason}; ${SRA_SERIES_ID} unchanged (${seriesStatus(SRA_SERIES_ID).rows} rows stored)`
  }
  try {
    ctx.progress(0, 'SRA homepage')
    const home = await procFetch(SRA_HOME_URL, { expect: 'html', fetchImpl: opts.fetchImpl })
    const token = sraMillsiteToken(textOf(home))
    if (!token) return soft(`no ${SRA_MILLSITE_PATH}<token> link found on ${SRA_HOME_URL}`)
    const url = `${SRA_HOME_URL.replace(/\/$/, '')}${SRA_MILLSITE_PATH}${token}`
    ctx.progress(0.3, 'SRA millsite PDF')
    const pdf = await procFetch(url, { expect: 'pdf', fetchImpl: opts.fetchImpl })
    const { text, pages } = await extract(pdf.body)
    const rows = parseSraMillsiteText(text)
    if (rows.length === 0) return soft(`the millsite bulletin ${url} yielded no price row`)
    const points = sraPoints(rows)
    const latest = rows[rows.length - 1].weekOf
    const docKey = `sra:millsite_prices:${token}`
    // One transaction, series first: a repo refusal on the document rolls the series back (and vice
    // versa), so the soft summary's 'unchanged' is never a half-truth.
    const { n, doc } = getDb().transaction(() => {
      const written = upsertSeries(SRA_SERIES_ID, points, 'sra')
      const stored = upsertDocument({ source: 'sra', docKey, title: `SRA weekly millsite prices (week of ${latest})`, url, publishedAt: latest, sha256: sha256(pdf.body), pages, text, excerpt: excerptOf(text) })
      return { n: written, doc: stored }
    })()
    ctx.progress(1)
    return `sra: ${SRA_SERIES_ID} ${n} points ${points[0].date} → ${latest} (PHP/t = composite PHP/LKg × ${LKG_PER_TONNE}; document ${docKey} ${doc})`
  } catch (err) {
    if (isOfflineError(err)) throw err
    return soft(err instanceof Error ? err.message : String(err))
  }
}
