// GAIN adapter (Stage 7 part B, U6a): the report list, the excerpt and figure extractors on lines
// cut from published reports, and refreshGain / gainExcerpts against a fake fetch writing to an
// in-memory database — nothing here reaches the network. Fixture provenance: __fixtures__/gain/
// rp2026-0030.sample.txt and rp2025-0043.sample.txt are the first 52 and 50 lines of the text
// pdf.js extracted from the two reports downloaded on 2026-11-11 (cover, Report Highlights, the
// start of the summary; the second also holds a page-number line and the head of a PSD table).
// The money lines of the figure tests (PUBLISHED) are cut from the same extraction of five of the
// seven reports, blanks and line breaks as pdf.js gave them.
// Only the first test pins the list itself: the scenarios name their reports (SCENARIO) and the
// whole-list cases count GAIN_REPORTS, so a report added later moves no other expectation.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTestDb } from '../../db/client.js'
import type { JobContext } from '../../jobs/registry.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import {
  GAIN_DOWNLOAD_URL,
  GAIN_EXCERPT_CHARS,
  GAIN_FIGURES_MAX,
  GAIN_NOTICE,
  GAIN_REPORTS,
  figuresOf,
  gainDocKey,
  gainExcerptOf,
  gainExcerpts,
  gainUrl,
  refreshGain,
  type GainReport,
} from './gain.js'
import { OfflineError, __resetRateLimitForTests, __setClockForTests } from './http.js'
import { excerptOf, loadPdfjs, sha256, type PdfTextExtractor } from './pdf.js'
import { getDocument, listDocuments, upsertDocument } from './repo.js'

// --- fixtures and fakes ----------------------------------------------------------------

const fixturePath = (name: string): string => fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url))
const lf = (s: string): string => s.replace(/\r\n/g, '\n')
const crlf = (s: string): string => lf(s).replace(/\n/g, '\r\n')
const RP30_TEXT = readFileSync(fixturePath('gain/rp2026-0030.sample.txt'), 'utf8')
const RP43_TEXT = readFileSync(fixturePath('gain/rp2025-0043.sample.txt'), 'utf8')
const TINY_PDF = readFileSync(fixturePath('tiny.pdf'))

// The real extractor is a smoke test: where pdf.js cannot load on this Node the case is skipped.
const pdfjsLoadError = await loadPdfjs().then(
  () => null,
  (e: unknown) => (e instanceof Error ? e.message : String(e)),
)

interface Call {
  url: string
  init: RequestInit & { headers: Record<string, string> }
}

/** A fake fetch: the handler answers per URL; every call is recorded. */
function fake(handler: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: (init ?? {}) as Call['init'] })
    return handler(url)
  }) as unknown as typeof fetch
  return { f, calls }
}

const pdf = (bytes: Uint8Array) => new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf' } })
const notFound = () => new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } })
const htmlPage = () => new Response('<!doctype html><html><body>GAIN search</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
const serverError = () => new Response('boom', { status: 500, headers: { 'content-type': 'text/plain' } })
const jsonError = () => new Response('{"Message":"An error has occurred."}', { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })

function ctx(): JobContext & { logs: string[]; steps: [number, string | undefined][] } {
  const logs: string[] = []
  const steps: [number, string | undefined][] = []
  return { logs, steps, runId: null, progress: (fraction, message) => void steps.push([fraction, message]), log: (m) => void logs.push(m) }
}

const headerOf = (init: Call['init'], name: string): string | undefined => Object.entries(init.headers ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]

/** The bytes the fake endpoint serves for a report: a PDF header and the report number (`version` makes a re-issue). */
const bytesOf = (key: string, version = 1): Uint8Array => new TextEncoder().encode(`%PDF-1.7 fake ${key} v${version}`)
const keyOfBytes = (buf: Uint8Array): string => /fake (\S+) v/.exec(new TextDecoder().decode(buf))?.[1] ?? ''
const pagesOf = (key: string): number => 10 + Number(key.slice(-2))

/** The text the fake extractor yields: the two real samples, a cover in the published layout for the others. */
function textOf(key: string): string {
  if (key === 'RP2026-0030') return RP30_TEXT
  if (key === 'RP2025-0043') return RP43_TEXT
  return [
    'THIS REPORT CONTAINS ASSESSMENTS OF COMMODITY AND TRADE ISSUES MADE BY USDA STAFF AND NOT NECESSARILY',
    'STATEMENTS OF OFFICIAL U.S. GOVERNMENT POLICY',
    `Report Number:   ${key}`,
    'Country:   Philippines',
    'Report Highlights:',
    `Post forecasts imports of 1,${key.slice(-3)} TMT in the coming year, up 3.5 percent on firm feed demand.`,
    '',
  ].join('\n')
}

const fakeExtract: PdfTextExtractor = async (buf) => {
  const key = keyOfBytes(buf)
  return { text: textOf(key), pages: pagesOf(key) }
}

const reportOf = (key: string): GainReport => {
  const r = GAIN_REPORTS.find((x) => x.key === key)
  if (!r) throw new Error(`no report ${key} in GAIN_REPORTS`)
  return r
}
/** The same report listed as a name that never answered a GET (`verified: false`). */
const unverified = (key: string): GainReport => ({ ...reportOf(key), verified: false })
const keyOfUrl = (url: string): string => /_(RP\d{4}-\d{4})\.pdf$/.exec(decodeURIComponent(url))?.[1] ?? ''
const storedKeys = (): string[] => listDocuments('gain').map((d) => d.docKey.replace(/^gain:/, '')).sort()

/** The endpoint: every report answers its bytes unless `answers` says otherwise for that report number. */
const gainFake = (answers: Record<string, () => Response> = {}) =>
  fake((url) => {
    const key = keyOfUrl(url)
    if (answers[key]) return answers[key]()
    if (url.startsWith(`${GAIN_DOWNLOAD_URL}?fileName=`) && key) return pdf(bytesOf(key))
    return notFound()
  })

/** The whole list, counted. */
const N = GAIN_REPORTS.length
const ALL_KEYS = GAIN_REPORTS.map((r) => r.key)
/** The seven reports the scenarios name, in list order. */
const SCENARIO: GainReport[] = ['RP2026-0007', 'RP2026-0030', 'RP2025-0022', 'RP2026-0013', 'RP2025-0043', 'RP2026-0022', 'RP2026-0029'].map(reportOf)
const scenario = (f: typeof fetch, extract: PdfTextExtractor = fakeExtract, force = false) => refreshGain(ctx(), { fetchImpl: f, extract, force, reports: SCENARIO })

beforeEach(() => {
  useTestDb()
  vi.stubEnv('OFFLINE', '0')
  __resetRateLimitForTests()
  __setClockForTests({ now: () => 0, sleep: async () => undefined })
})

afterEach(() => {
  vi.unstubAllEnvs()
  __setClockForTests(null)
})

// --- the list ---------------------------------------------------------------------------

describe('GAIN_REPORTS', () => {
  it('pins the seven report numbers, file names and cover dates the 2026-11-11 probe verified', () => {
    expect(GAIN_REPORTS.map((r) => [r.key, r.fileName, r.published, r.verified])).toEqual([
      ['RP2026-0007', 'Grain and Feed Annual_Manila_Philippines_RP2026-0007.pdf', '2026-03-30', true],
      ['RP2026-0030', 'Grain and Feed Update_Manila_Philippines_RP2026-0030.pdf', '2026-09-23', true],
      ['RP2025-0022', 'Oilseeds and Products Annual_Manila_Philippines_RP2025-0022.pdf', '2025-04-08', true],
      ['RP2026-0013', 'Sugar Annual_Manila_Philippines_RP2026-0013.pdf', '2026-04-29', true],
      ['RP2025-0043', 'Sugar Semi-annual_Manila_Philippines_RP2025-0043.pdf', '2025-11-26', true],
      ['RP2026-0022', 'Livestock and Products Annual_Manila_Philippines_RP2026-0022.pdf', '2026-09-10', true],
      ['RP2026-0029', 'Poultry and Products Annual_Manila_Philippines_RP2026-0029.pdf', '2026-09-17', true],
    ])
  })

  it('every entry is storable: a report number once, the Manila file-name pattern, a title naming the number and a real cover date', () => {
    expect(new Set(ALL_KEYS).size).toBe(N)
    for (const r of GAIN_REPORTS) {
      expect(r.key, r.key).toMatch(/^RP\d{4}-\d{4}$/)
      expect(r.fileName, r.key).toMatch(new RegExp(`^[A-Za-z -]+_Manila_Philippines_${r.key}\\.pdf$`))
      expect(r.title, r.key).toBe(`Philippines: ${r.fileName.split('_')[0]} (GAIN ${r.key})`)
      // A month-only date ('2026-09', as the blueprint wrote one) would be refused by upsertDocument.
      expect(isCalendarDate(r.published), r.key).toBe(true)
      expect(typeof r.verified, r.key).toBe('boolean')
    }
  })

  it('builds the download URL with encodeURIComponent (spaces as %20, never +) and the document key from the number', () => {
    expect(gainUrl('Grain and Feed Update_Manila_Philippines_RP2026-0030.pdf')).toBe(
      'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Update_Manila_Philippines_RP2026-0030.pdf',
    )
    expect(gainUrl('A & B+C.pdf')).toBe(`${GAIN_DOWNLOAD_URL}?fileName=A%20%26%20B%2BC.pdf`)
    expect(new URL(gainUrl(reportOf('RP2025-0043').fileName)).searchParams.get('fileName')).toBe('Sugar Semi-annual_Manila_Philippines_RP2025-0043.pdf')
    expect(gainDocKey('RP2026-0030')).toBe('gain:RP2026-0030')
  })

  it('the notice says public domain and asks for the report number and the URL', () => {
    expect(GAIN_NOTICE).toMatch(/public domain/)
    expect(GAIN_NOTICE).toMatch(/report number/)
    expect(GAIN_NOTICE).toMatch(/download URL/)
    expect(GAIN_NOTICE).toMatch(/not necessarily official U\.S\. government policy/)
  })
})

// --- excerpt ----------------------------------------------------------------------------

describe('gainExcerptOf', () => {
  it('starts at the Report Highlights of a published report, not at the cover disclaimer the house excerpt would serve', () => {
    expect(excerptOf(RP30_TEXT).startsWith('THIS REPORT CONTAINS ASSESSMENTS')).toBe(true)
    const out = gainExcerptOf(RP30_TEXT)
    expect(out.startsWith('FAS Manila lowers its milled rice production forecast and maintains its consumption forecast for Marketing Year 2026/27, as a moderate to strong El Niño')).toBe(true)
    expect(out).not.toMatch(/THIS REPORT CONTAINS|Report Number|Prepared By|Report Highlights/)
    // The abstract is one paragraph; the summary follows as the next one, its heading joined to its first line.
    expect(out).toContain('while peso depreciation adds to import costs.\n\nExecutive Summary FAS Manila lowers its milled rice production forecast for Marketing Year (MY) 2026/27 at 12.25 million metric tons (MMT)')
    expect(out.length).toBeLessThanOrEqual(1501)
    expect(out.endsWith('…')).toBe(true)
  })

  it('drops a page-number line and keeps the paragraph break around it', () => {
    expect(RP43_TEXT).toMatch(/\n2\r?\nProduction:\r?\n/)
    const out = gainExcerptOf(RP43_TEXT)
    expect(out.startsWith('Post forecasts sugar production in Marketing Year (MY) 2026 to remain flat at 2.085 million metric tons (MT).')).toBe(true)
    expect(out).toContain('approved under Sugar Order No. 8 released in July 2025.\n\nProduction: Centrifugal Sugar (Raw Sugar ). FAS Manila revised the PSD historical data')
    expect(out).not.toMatch(/\n2 /)
  })

  it('reads an abstract that starts on the heading line, starts at a short first line, and matches the heading whatever its case', () => {
    expect(gainExcerptOf('Report Number: RP2026-0030\nReport Highlights: Corn imports rise.\nWheat is steady.\n\n3\nSummary\nMore text.')).toBe('Corn imports rise. Wheat is steady.\n\nSummary More text.')
    expect(gainExcerptOf('Cover\nREPORT HIGHLIGHTS:\nShort.\nA much longer second line of the abstract that goes well beyond the eighty-character body threshold.')).toBe(
      'Short. A much longer second line of the abstract that goes well beyond the eighty-character body threshold.',
    )
  })

  it('reads CRLF text as it reads LF text', () => {
    expect(gainExcerptOf(crlf(RP30_TEXT))).toBe(gainExcerptOf(lf(RP30_TEXT)))
    expect(gainExcerptOf(crlf(RP43_TEXT))).toBe(gainExcerptOf(lf(RP43_TEXT)))
    expect(gainExcerptOf(crlf(RP43_TEXT))).toContain('released in July 2025.\n\nProduction: Centrifugal Sugar')
  })

  it('falls back to the house excerpt without the field, or when nothing follows it', () => {
    expect(gainExcerptOf('Grain and Feed Update\nCorn imports 2,765 kt')).toBe('Grain and Feed Update Corn imports 2,765 kt')
    // Nothing but a page number follows the field: the house excerpt of the whole text, page number and all.
    expect(gainExcerptOf('Grain and Feed Update\nReport Highlights:\n\n2\n')).toBe('Grain and Feed Update Report Highlights:\n\n2')
    expect(gainExcerptOf('')).toBe('')
  })
})

// --- figures ----------------------------------------------------------------------------

describe('figuresOf', () => {
  it('reads the quantities of a published abstract and summary in reading order', () => {
    const figures = ['12.25 million metric tons', '4.65 million hectares', '17.65 MMT', '5.20 MMT', '8.05 MMT', '9.0 percent']
    expect(figuresOf(RP30_TEXT)).toEqual(figures)
    // The number ends a line of the PDF and its unit starts the next one — under either line ending.
    expect(RP30_TEXT).toMatch(/at 12\.25\r?\nmillion metric tons/)
    expect(figuresOf(lf(RP30_TEXT))).toEqual(figures)
    expect(figuresOf(crlf(RP30_TEXT))).toEqual(figures)
    expect(figuresOf('imports of 208,000\r\nMT at USD 6\r\nper metric\r\nton, up 3.1\r\npercent')).toEqual(['208,000 MT', 'USD 6 per metric ton', '3.1 percent'])
  })

  it('takes no figure from a table: the unit label in the caption, the (1000 MT) column label and the bare cells', () => {
    expect(RP43_TEXT).toContain('in ‘000 MT')
    expect(RP43_TEXT).toContain('Beginning Stocks (1000 MT)   1,465   821')
    expect(figuresOf(RP43_TEXT, 50)).toEqual(['2.085 million metric tons', '100 percent', '2.2 million MT', '208,000 MT'])
    expect(figuresOf('Table 3: Animal Protein Production (1000 MT) (a)\nProduction   (1000 MT CWE)   975   990\nArea Harvested   (1000 HA)   4701\nEnergy Supply (1000 MT / WGE, Corn-Eq.)')).toEqual([])
    // The same number in a sentence is a figure.
    expect(figuresOf('stocks stay marginal at 1,000 MT, production under 1,000 metric tons (MT)')).toEqual(['1,000 MT', '1,000 metric tons'])
  })

  it('reads tonnages, areas, head counts, percentages and yields with the unit as printed', () => {
    expect(figuresOf('Corn imports 2,765 kt; wheat 7.1 MMT, up 5 percent.')).toEqual(['2,765 kt', '7.1 MMT', '5 percent'])
    expect(figuresOf('795 TMT of pork, 841 thousand metric ton liveweight, 13 million head, 392,356 hectares and 6,333 ha at 4.18 MT/ha')).toEqual([
      '795 TMT',
      '841 thousand metric ton',
      '13 million head',
      '392,356 hectares',
      '6,333 ha',
      '4.18 MT/ha',
    ])
    expect(figuresOf('a share of 80%, down 5 percentage points; 1.41 MMT per year; 1.5 kg per day; 0.159 MT')).toEqual(['80%', '5 percentage points', '1.41 MMT per year', '1.5 kg per day', '0.159 MT'])
  })

  it('reads money with its currency, scale and rate; a bare P is never a currency', () => {
    expect(figuresOf('USD 20.3 million of aid; freight USD 6/MT (USD 6 per metric ton); Php 30 per kilogram; PhP1.2 billion; PhP3/LKG; US$ 21.77 Mn; $1.14/kg')).toEqual([
      'USD 20.3 million',
      'USD 6/MT',
      'USD 6 per metric ton',
      'Php 30 per kilogram',
      'PhP1.2 billion',
      'PhP3/LKG',
      'US$ 21.77 Mn',
      '$1.14/kg',
    ])
    expect(figuresOf('PhP860,000, PhP 5,000 and ₱27.50/kg')).toEqual(['PhP860,000', 'PhP 5,000', '₱27.50/kg'])
    expect(figuresOf('GAIN RP2026-0030 puts the P10 at P2026 levels')).toEqual([])
  })

  // Lines cut from the texts pdf.js extracted from the published reports (2026-11-11): the runs of
  // blanks and the line breaks are the PDF's. The money amounts of these lines were once listed
  // without the scale, the upper end or the rate printed after them ('Php 30', 'PhP160', 'USD 246').
  const PUBLISHED: [report: string, text: string, figures: string[]][] = [
    ['RP2026-0007', 'Enhancement Fund (RCEF) from Php 10 billion (Bn) to Php 30 Bn annually and extended it until 2031.', ['Php 10 billion', 'Php 30 Bn']],
    ['RP2026-0007', '(Php 9 Bn), seed development and distribution (Php 6 Bn), and other priority initiatives such as training', ['Php 9 Bn', 'Php 6 Bn']],
    ['RP2026-0007', 'Administration (Php 15 Bn). The National Rice Program (NRP), with a budget of   Php 30.2 Bn for Fiscal\nYear (FY) 2026 , complements the RCEF through funding additional agricultural inputs (seeds, fertilizer,', ['Php 15 Bn', 'Php 30.2 Bn']],
    ['RP2026-0007', 'palay and helps stabilize their income. In March 2025, the NFA initiated a Php 10 Bn modernization', ['Php 10 Bn']],
    ['RP2026-0007', 'amounting to Php 131 Mn (USD 2.21 Mn) in Calendar Year (CY) 2026. Of the total clusters, 659 are', ['Php 131 Mn', 'USD 2.21 Mn']],
    ['RP2026-0007', 'compared to the previous marketing year. The DA’s National Corn Program, with a   Php 6.7 Bn budget', ['Php 6.7 Bn']],
    ['RP2025-0022', 'total budget of Php 1.25 Bn (approximately US$ 21.77 Mn) to enhance biosecurity, modernize farm', ['Php 1.25 Bn', 'US$ 21.77 Mn']],
    ['RP2025-0022', 'amounting to Php 5.0 billion (Bn) , aiming to support the cultivation of various crops, including soybeans.', ['Php 5.0 billion']],
    ['RP2026-0029', 'launched a PhP160-million investment to expand its poultry operations from 124,000 to 320,000 birds.', ['PhP160-million', '320,000 birds']],
    ['RP2026-0029', 'PhP500 - million, 40 - hectare poultry facility in Central Luzon. Once completed, the facility will supply', ['PhP500 - million']],
    ['RP2026-0029', 'production company in southern Philippines in a PhP280 - million deal. The acquired firm operates a 4.6 -\nhectare facility that supplies hatching eggs to poultry aggregators. According to reports, the purchase', ['PhP280 - million']],
    ['RP2026-0029', 'In the same spirit, the same   company   announced a PhP800 - million investment to build a new', ['PhP800 - million']],
    // The abbreviation is a scale for a quantity too.
    ['RP2025-0022', 'FAS Manila forecasts area harvested to rebound by 1.4 percent to 3.60 Mn ha in MY 2025/26 compared to the', ['1.4 percent', '3.60 Mn ha']],
    ['RP2026-0007', 'compared to the previous marketing year. While total hog population declined from more than 12.70 Mn\nhead in January 2019 (pre-ASF) to approximately 8.79 Mn head in January 2026 due to ongoing ASF', ['12.70 Mn head', '8.79 Mn head']],
    // A range written with blanks is one figure with the rate that closes it — also across a line break.
    [
      'RP2026-0007',
      '17, 2026 , diesel prices in the country spiked, increasing between Php 20.40 to 23.90/liter (USD 0.34 to\n0.40/liter), gasoline between Php 12.90 to 16.60/liter (USD 0.22 to 0.28/liter), and kerosene between\nPhp 6.90 to 8.90/liter (USD 0.12 to 0.15/liter) — the   highest since 2022 . On March 10, 2026, the',
      ['Php 20.40 to 23.90/liter', 'USD 0.34 to 0.40/liter', 'Php 12.90 to 16.60/liter', 'USD 0.22 to 0.28/liter', 'Php 6.90 to 8.90/liter', 'USD 0.12 to 0.15/liter'],
    ],
    ['RP2026-0007', 'purchases fresh and wet palay from local farmers at Php 17 to 23/kilogram (kg) and clean and dry palay\nat Php 23 to 30/kg — also supports rice cultivation by providing an additional market for local palay at', ['Php 17 to 23/kilogram', 'Php 23 to 30/kg']],
    ['RP2026-0007', 'were USD 6.46 to 19.97 per MT more expensive compared to imported feed corn, reducing its price', ['USD 6.46 to 19.97 per MT']],
    ['RP2026-0007', 'between USD 6.46 to 19.97/MT beginning September to December 2025. However, from September to', ['USD 6.46 to 19.97/MT']],
    ['RP2026-0030', 'From January to July 2026, U.S. milling wheat prices ranged from USD 246 to 269 per MT, remaining', ['USD 246 to 269 per MT']],
    ['RP2025-0043', 'muscovado   increased by 4 percent and   ranged from   PhP124 - 199 per\nkilogram ($2.18 - 3.49/kg) , with the average price at', ['4 percent', 'PhP124 - 199 per kilogram', '$2.18 - 3.49/kg']],
    // No scale or rate closes this range inside the parenthesis: the lower end is not listed alone and the
    // upper end stays, as for a quantity (its 'per LKG bag' behind the parenthesis is not read).
    ['RP2025-0043', 'buyers, but normally it will not differ more than P10-50 ($0.18 to $0.88) per LKG bag.', ['$0.88']],
  ]

  it('keeps the magnitude, the range and the rate a published line prints with a money amount', () => {
    for (const [report, text, figures] of PUBLISHED) {
      expect(figuresOf(text), `${report}: ${text}`).toEqual(figures)
      expect(figuresOf(crlf(text)), `${report} (CRLF): ${text}`).toEqual(figures)
    }
  })

  it('never shortens a money amount: a magnitude it cannot read drops the figure', () => {
    // The fraction used to be backtracked away ('$1', 'PhP1', 'USD 20'): wrong by six to nine orders of magnitude.
    expect(figuresOf('an investment of $1.2B, a budget of PhP1.25Bn, losses of USD 20.3M and USD 20M, a fine of USD 1,5 million')).toEqual([])
    expect(figuresOf('a budget of Php 6.7 bn, Php 131 mn of it spent, and US$ 2.21 Mn left')).toEqual(['Php 6.7 bn', 'Php 131 mn', 'US$ 2.21 Mn'])
    expect(figuresOf('PhP160–million, PhP280 -\nmillion and USD 20.3\r\nmillion')).toEqual(['PhP160–million', 'PhP280 - million', 'USD 20.3 million'])
    // An amount that ends a sentence, a clause or a parenthesis is whole.
    expect(figuresOf('It cost USD 83. The tax is $0.12, the fee PhP 5,000 (USD 83).')).toEqual(['USD 83', '$0.12', 'PhP 5,000'])
  })

  it('reads a range only in its unspaced hyphenated spelling, so a year never becomes the start of one', () => {
    expect(figuresOf('broilers at 25-30 percent, layers 38–44 percent, palay Php 17–23/kg, sugar PhP60-65 per kilo')).toEqual(['25-30 percent', '38–44 percent', 'Php 17–23/kg', 'PhP60-65 per kilo'])
    expect(figuresOf('blending rises from 3 to 4 percent in October 2025')).toEqual(['4 percent'])
    expect(figuresOf('consumption rises in 2026 to 2.2 million MT and by 2030 – 5 percent more')).toEqual(['2.2 million MT', '5 percent'])
  })

  it('reads a money range written with blanks only when a scale or a rate closes it; a bare lower end is never listed alone', () => {
    expect(figuresOf('the fee rises from $5 to $3.50 per kg, the fund from Php 10 to Php 30 billion, the grant from USD 5 – 7 million')).toEqual(['$5 to $3.50 per kg', 'Php 10 to Php 30 billion', 'USD 5 – 7 million'])
    // Nothing closes the range: it may not be one at all ('to 12 farmer groups'), so the lower amount is skipped, not shortened.
    expect(figuresOf('retail prices of Php 50 to 60 in Metro Manila, and PhP124 - 199 in the provinces')).toEqual([])
    expect(figuresOf('a grant of PhP 5,000 to 12 farmer groups')).toEqual([])
    expect(figuresOf('prices ranged from USD 246 to 269 per sack')).toEqual([])
    // An amount that carries its own scale or rate is whole, whatever follows.
    expect(figuresOf('USD 5 million to 12 provinces, and Php 21 per kilogram to 30 buying stations')).toEqual(['USD 5 million', 'Php 21 per kilogram'])
    expect(figuresOf('a budget of PhP 20 billion – 5 percent more than in 2025')).toEqual(['PhP 20 billion', '5 percent'])
    // 'to' inside a word, or a dash before a word, starts no range.
    expect(figuresOf('USD 83 today, USD 90 - more than before')).toEqual(['USD 83', 'USD 90'])
  })

  it('keeps the sign of a change', () => {
    expect(figuresOf('imports fell (-33.9 percent) and stocks −2 percent, exports +5 percent')).toEqual(['-33.9 percent', '−2 percent', '+5 percent'])
  })

  it('a bare number, a year, a label or a malformed number is not a figure', () => {
    const none = [
      'MY 2026/27 and MY2025/26',
      'RP2026-0030, September 23, 2026',
      '4,650 and 17.65 without a unit',
      'the 90th percentile',
      'Sugar Order No. 8 of 2025',
      'COVID-19, H5N1 and the four-month ban',
      'in ‘000 MT',
      '50-kg bags',
      '1,84 kt',
      '3.5.2 MT',
      '7 MTs',
      'in 2027 head counts recover and by 2026 tons of cane are milled',
      'the herd of 2027\r\nhead counts and 2026\nbirds',
      'a gap of two blanks: 3.1  percent, or a blank line: 3.1\n\npercent',
    ]
    for (const text of none) expect(figuresOf(text), text).toEqual([])
    // A quantity of that size carries its comma in the reports, and money is never a year.
    expect(figuresOf('2,026 MT at USD 2026 per MT')).toEqual(['2,026 MT', 'USD 2026 per MT'])
  })

  it('does not list a figure the cut of an excerpt may have shortened', () => {
    // excerptOf() cuts on a word boundary and appends the ellipsis: 'USD 20.3 million' can end as 'USD 20.3…'.
    const cut = excerptOf('Feed demand lifts imports by 3.1 percent and the programme receives USD 20.3 million in the first year.', 80, 1)
    expect(cut).toBe('Feed demand lifts imports by 3.1 percent and the programme receives USD 20.3…')
    expect(figuresOf(cut)).toEqual(['3.1 percent'])
    expect(figuresOf('up 3.1 percent… and then 5 percent')).toEqual(['5 percent'])
    expect(figuresOf('up 3.1 percent … and then 5 percent')).toEqual(['3.1 percent', '5 percent'])
  })

  it('does not list a figure that stands within two words of the cut: its rate or the end of its range may be what was cut', () => {
    const sentence = 'Feed wheat traded at a premium of USD 6 per metric ton above corn in July and the mills booked 1.41 MMT per year of capacity.'
    expect(figuresOf(sentence)).toEqual(['USD 6 per metric ton', '1.41 MMT per year'])
    // The cut falls inside the rate: 'USD 6' alone would be a price without its unit.
    expect(excerptOf(sentence, 44, 1)).toBe('Feed wheat traded at a premium of USD 6 per…')
    expect(figuresOf(excerptOf(sentence, 44, 1))).toEqual([])
    expect(excerptOf(sentence, 51, 1)).toBe('Feed wheat traded at a premium of USD 6 per metric…')
    expect(figuresOf(excerptOf(sentence, 51, 1))).toEqual([])
    expect(excerptOf(sentence, 112, 1).endsWith('the mills booked 1.41 MMT per…')).toBe(true)
    expect(figuresOf(excerptOf(sentence, 112, 1))).toEqual(['USD 6 per metric ton'])
    // Three words on, the figure is safely read: no rate the grammar knows is longer than three words ('per metric ton').
    expect(figuresOf('the mills booked 1.41 MMT per year of capacity in…')).toEqual(['1.41 MMT per year'])
    expect(figuresOf('the mills booked 1.41 MMT per year of capacity…')).toEqual([])
    // The end of a range, or the scale joined by a hyphen, taken by the cut.
    expect(figuresOf('wheat prices ranged from USD 246 to…')).toEqual([])
    expect(figuresOf('wheat prices ranged from USD 246 to 269…')).toEqual([])
    expect(figuresOf('wheat prices ranged from USD 246 to 269 per…')).toEqual([])
    expect(figuresOf('wheat prices ranged from USD 246 to 269 per MT, remaining broadly competitive with…')).toEqual(['USD 246 to 269 per MT'])
    expect(figuresOf('the company is establishing a PhP500 -…')).toEqual([])
    // Only the ellipsis that ENDS the text is a cut: one in the middle hides nothing after a blank.
    expect(figuresOf('up 3.1 percent in 2026 … and then 5 percent in all')).toEqual(['3.1 percent', '5 percent'])
    expect(figuresOf('up 3.1 percent in 2026 … and then 5 percent in all…')).toEqual(['3.1 percent'])
    expect(figuresOf('up 3.1 percent in 2026 … and then 5 percent in all of them…\n')).toEqual(['3.1 percent', '5 percent'])
  })

  it('collapses whitespace, lists a repeated figure once and stops at max', () => {
    expect(figuresOf('3.35 million\nmetric tons … 3.35 million metric tons … 3.1 percent … 3.1\npercent')).toEqual(['3.35 million metric tons', '3.1 percent'])
    const many = Array.from({ length: 20 }, (_, i) => `${i + 1} percent`).join(', ')
    expect(GAIN_FIGURES_MAX).toBe(8)
    expect(figuresOf(many)).toEqual(['1 percent', '2 percent', '3 percent', '4 percent', '5 percent', '6 percent', '7 percent', '8 percent'])
    expect(figuresOf(many, 2)).toEqual(['1 percent', '2 percent'])
    expect(figuresOf(many, 100)).toHaveLength(20)
    expect(figuresOf(many, 0)).toEqual([])
    expect(figuresOf('')).toEqual([])
    expect(() => figuresOf(many, -1)).toThrow(RangeError)
    expect(() => figuresOf(many, 1.5)).toThrow(/non-negative integer/)
  })
})

// --- refresh ----------------------------------------------------------------------------

describe('refreshGain', () => {
  it('downloads every listed report once and stores it with its sha256, pages, text and excerpt', async () => {
    const { f, calls } = gainFake()
    const c = ctx()
    const summary = await refreshGain(c, { fetchImpl: f, extract: fakeExtract })
    expect(summary).toBe(`gain: ${N} stored (${N} new, 0 unchanged, 0 skipped)`)
    expect(calls.map((x) => x.url)).toEqual(GAIN_REPORTS.map((r) => gainUrl(r.fileName)))
    expect(calls.map((x) => x.url)).toContain('https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Update_Manila_Philippines_RP2026-0030.pdf')
    for (const call of calls) expect(headerOf(call.init, 'accept')).toContain('application/pdf')
    expect(c.logs).toEqual([])
    expect(c.steps.map((s) => s[1])).toEqual([...ALL_KEYS.map((k) => `GAIN ${k}`), undefined])
    expect(c.steps[0][0]).toBe(0)
    expect(c.steps[c.steps.length - 1][0]).toBe(1)

    expect(listDocuments('gain')).toHaveLength(N)
    for (const r of GAIN_REPORTS) {
      expect(getDocument(gainDocKey(r.key)), r.key).toMatchObject({
        source: 'gain',
        docKey: `gain:${r.key}`,
        title: r.title,
        url: gainUrl(r.fileName),
        publishedAt: r.published,
        sha256: sha256(bytesOf(r.key)),
        pages: pagesOf(r.key),
        text: textOf(r.key),
        excerpt: gainExcerptOf(textOf(r.key)),
      })
    }
    expect(getDocument('gain:RP2026-0030')?.excerpt.startsWith('FAS Manila lowers its milled rice production forecast')).toBe(true)
    expect(getDocument('gain:RP2026-0007')?.excerpt).toBe('Post forecasts imports of 1,007 TMT in the coming year, up 3.5 percent on firm feed demand.')
  })

  it('a stored report is immutable: the next run asks for nothing and leaves every row untouched', async () => {
    const { f, calls } = gainFake()
    await refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract })
    const before = listDocuments('gain')
    calls.length = 0
    const c = ctx()
    expect(await refreshGain(c, { fetchImpl: f, extract: fakeExtract })).toBe(`gain: ${N} stored (0 new, 0 unchanged, ${N} skipped)`)
    expect(calls).toHaveLength(0)
    expect(listDocuments('gain')).toEqual(before)
    expect(c.steps).toEqual([[1, undefined]])
  })

  it('force re-fetches every report: identical bytes are unchanged, other bytes replace the row', async () => {
    await scenario(gainFake().f)
    const before = listDocuments('gain')

    const same = gainFake()
    expect(await scenario(same.f, fakeExtract, true)).toBe('gain: 7 stored (0 new, 7 unchanged, 0 skipped)')
    expect(same.calls).toHaveLength(7)
    expect(listDocuments('gain')).toEqual(before)

    const reissued = gainFake({ 'RP2026-0013': () => pdf(bytesOf('RP2026-0013', 2)) })
    expect(await scenario(reissued.f, fakeExtract, true)).toBe('gain: 7 stored (0 new, 1 replaced, 6 unchanged, 0 skipped)')
    expect(getDocument('gain:RP2026-0013')?.sha256).toBe(sha256(bytesOf('RP2026-0013', 2)))
    expect(getDocument('gain:RP2026-0013')?.sha256).not.toBe(sha256(bytesOf('RP2026-0013')))
    expect(listDocuments('gain').filter((d) => d.docKey !== 'gain:RP2026-0013')).toEqual(before.filter((d) => d.docKey !== 'gain:RP2026-0013'))
  })

  it('N is read from the store: a forced re-fetch that fails leaves its report stored and counted', async () => {
    await scenario(gainFake().f)
    const before = listDocuments('gain')

    // One HTTP 500 and one verified file not served: both reports are still held, so N stays 7 beside 5 unchanged.
    const failing = gainFake({ 'RP2026-0007': serverError, 'RP2026-0030': notFound })
    expect(await scenario(failing.f, fakeExtract, true)).toBe(
      `gain: 7 stored (0 new, 5 unchanged, 0 skipped) · error: RP2026-0007: HTTP 500 @ ${gainUrl(reportOf('RP2026-0007').fileName)} · error: RP2026-0030: verified file not served — HTTP 404`,
    )
    expect(failing.calls).toHaveLength(7)
    expect(listDocuments('gain')).toEqual(before)

    // Every re-fetch fails: nothing was lost, and the line does not read '0 stored'.
    const down = fake(serverError)
    const all = await scenario(down.f, fakeExtract, true)
    expect(all.startsWith('gain: 7 stored (0 new, 0 unchanged, 0 skipped) · error: RP2026-0007: HTTP 500 @ ')).toBe(true)
    expect(all.split(' · error: ')).toHaveLength(8)
    expect(listDocuments('gain')).toEqual(before)

    // N counts the LISTED reports the store holds, not every GAIN document in it.
    const one = [reportOf('RP2026-0029')]
    expect(await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: one })).toBe('gain: 1 stored (0 new, 0 unchanged, 1 skipped)')
    expect(await refreshGain(ctx(), { fetchImpl: fake(serverError).f, extract: fakeExtract, reports: one, force: true })).toBe(
      `gain: 1 stored (0 new, 0 unchanged, 0 skipped) · error: RP2026-0029: HTTP 500 @ ${gainUrl(reportOf('RP2026-0029').fileName)}`,
    )
    expect(listDocuments('gain')).toHaveLength(7)
  })

  it('pulls only the reports it is given, and only the one that is new on a later run', async () => {
    const { f, calls } = gainFake()
    expect(await refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract, reports: [reportOf('RP2026-0030')] })).toBe('gain: 1 stored (1 new, 0 unchanged, 0 skipped)')
    expect(calls.map((x) => keyOfUrl(x.url))).toEqual(['RP2026-0030'])
    calls.length = 0
    expect(await refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract, reports: [reportOf('RP2026-0030'), reportOf('RP2025-0043')] })).toBe('gain: 2 stored (1 new, 0 unchanged, 1 skipped)')
    expect(calls.map((x) => keyOfUrl(x.url))).toEqual(['RP2025-0043'])
    expect(await refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract, reports: [] })).toBe('gain: 0 stored (0 new, 0 unchanged, 0 skipped)')
    expect(storedKeys()).toEqual(['RP2025-0043', 'RP2026-0030'])
  })

  it('a name listed unverified that the endpoint does not serve is not found; a verified one is an error', async () => {
    const answers = { 'RP2026-0013': notFound, 'RP2026-0022': htmlPage }
    const five = ['RP2025-0022', 'RP2025-0043', 'RP2026-0007', 'RP2026-0029', 'RP2026-0030']

    // Listed as names that never answered: tolerated, the log line carries the URL.
    const tolerated = SCENARIO.map((r) => (r.key in answers ? unverified(r.key) : r))
    const c = ctx()
    expect(await refreshGain(c, { fetchImpl: gainFake(answers).f, extract: fakeExtract, reports: tolerated })).toBe('gain: 5 stored (5 new, 0 unchanged, 0 skipped) · not found: RP2026-0013, RP2026-0022')
    expect(storedKeys()).toEqual(five)
    expect(c.logs).toEqual([
      expect.stringMatching(/^gain: RP2026-0013 not found — not released: HTTP 404 @ https:\/\/apps\.fas\.usda\.gov\//),
      expect.stringMatching(/^gain: RP2026-0022 not found — not released: HTML page instead of the file/),
    ])

    // Listed verified (as every shipped name is): the same answers are errors — the segment names the reason
    // without the URL, the log line keeps it.
    useTestDb()
    const v = ctx()
    expect(await refreshGain(v, { fetchImpl: gainFake(answers).f, extract: fakeExtract, reports: SCENARIO })).toBe(
      'gain: 5 stored (5 new, 0 unchanged, 0 skipped) · error: RP2026-0013: verified file not served — HTTP 404 · error: RP2026-0022: verified file not served — HTML page instead of the file (content-type text/html; charset=utf-8)',
    )
    expect(storedKeys()).toEqual(five)
    expect(v.logs).toEqual([
      `gain: RP2026-0013 failed — verified file not served — not released: HTTP 404 @ ${gainUrl(reportOf('RP2026-0013').fileName)}`,
      `gain: RP2026-0022 failed — verified file not served — not released: HTML page instead of the file (content-type text/html; charset=utf-8) @ ${gainUrl(reportOf('RP2026-0022').fileName)}`,
    ])
  })

  // What an outage serves in place of a file, and how procFetch names it.
  const apologyRedirect = () => new Response('', { status: 302, headers: { location: 'https://www.usda.gov/please_wait/apology.htm' } })
  const placeholderBody = () => new Response('This file is not yet available. Please check back later.', { status: 200, headers: { 'content-type': 'text/plain' } })
  const OUTAGES: [shape: string, answer: () => Response, why: string][] = [
    ['HTTP 404', notFound, 'HTTP 404'],
    ['an HTML page', htmlPage, 'HTML page instead of the file (content-type text/html; charset=utf-8)'],
    ['a redirect to the apology page', apologyRedirect, 'redirected to the apology page (302 → https://www.usda.gov/please_wait/apology.htm)'],
    ['the placeholder body', placeholderBody, 'placeholder body'],
  ]

  it.each(OUTAGES)('an outage that answers every verified report with %s fails a first run', async (_shape, answer, why) => {
    const { f, calls } = fake(answer)
    await expect(refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract })).rejects.toThrow(`gain: no report stored — ${ALL_KEYS.map((k) => `error: ${k}: verified file not served — ${why}`).join(' · ')}`)
    expect(calls).toHaveLength(N)
    expect(listDocuments('gain')).toEqual([])
  })

  it('with one report in the store the same outage is a partial run: every other report is an error segment', async () => {
    await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: [reportOf('RP2026-0007')] })
    const partial = await scenario(fake(htmlPage).f)
    expect(partial.startsWith('gain: 1 stored (0 new, 0 unchanged, 1 skipped) · error: RP2026-0030: verified file not served — HTML page instead of the file')).toBe(true)
    expect(partial.split(' · error: ')).toHaveLength(7)
    expect(partial).not.toContain('not found')
    expect(storedKeys()).toEqual(['RP2026-0007'])
  })

  it('a list of names that never answered is tolerated to the end: not found alone is no error and never throws', async () => {
    const guesses = GAIN_REPORTS.map((r) => unverified(r.key))
    const none = fake(notFound)
    expect(await refreshGain(ctx(), { fetchImpl: none.f, extract: fakeExtract, reports: guesses })).toBe(`gain: 0 stored (0 new, 0 unchanged, 0 skipped) · not found: ${ALL_KEYS.join(', ')}`)
    expect(none.calls).toHaveLength(N)
    expect(listDocuments('gain')).toEqual([])
    // An unverified name that does answer is stored like any other.
    expect(await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: guesses })).toBe(`gain: ${N} stored (${N} new, 0 unchanged, 0 skipped)`)
  })

  it('isolates a failing report as an error segment while the others are stored', async () => {
    const { f } = gainFake({ 'RP2026-0007': serverError, 'RP2026-0030': jsonError, 'RP2026-0013': notFound })
    const extract: PdfTextExtractor = async (buf) => {
      const key = keyOfBytes(buf)
      if (key === 'RP2025-0022') throw new Error('pdf.js could not parse the file')
      if (key === 'RP2025-0043') return { text: ' \n\n ', pages: 16 }
      if (key === 'RP2026-0022') return { text: textOf(key), pages: 1.5 }
      return fakeExtract(buf)
    }
    const c = ctx()
    const summary = await refreshGain(c, { fetchImpl: f, extract, reports: SCENARIO.map((r) => (r.key === 'RP2026-0013' ? unverified(r.key) : r)) })
    expect(summary.split(' · ')).toEqual([
      'gain: 1 stored (1 new, 0 unchanged, 0 skipped)',
      'not found: RP2026-0013',
      `error: RP2026-0007: HTTP 500 @ ${gainUrl(reportOf('RP2026-0007').fileName)}`,
      'error: RP2026-0030: the answer is not a PDF (content-type application/json; charset=utf-8, 36 bytes)',
      'error: RP2025-0022: pdf.js could not parse the file',
      'error: RP2025-0043: the PDF has no text layer (16 pages)',
      'error: RP2026-0022: upsertDocument "gain:RP2026-0022": pages must be null or a non-negative integer',
    ])
    expect(storedKeys()).toEqual(['RP2026-0029'])
    expect(c.logs.filter((l) => / failed — /.test(l))).toHaveLength(5)
    expect(c.logs).toContain('gain: RP2025-0043 failed — the PDF has no text layer (16 pages)')
  })

  it('throws only when a report errored AND the store holds no GAIN document after the run', async () => {
    const down = fake(serverError)
    await expect(scenario(down.f)).rejects.toThrow(/^gain: no report stored — error: RP2026-0007: HTTP 500 @ .* · error: RP2026-0029: HTTP 500 @ /)
    expect(down.calls).toHaveLength(7)

    const mixed = gainFake({ 'RP2026-0030': serverError, 'RP2025-0043': notFound })
    await expect(refreshGain(ctx(), { fetchImpl: mixed.f, extract: fakeExtract, reports: [reportOf('RP2026-0030'), unverified('RP2025-0043')] })).rejects.toThrow(
      `gain: no report stored — not found: RP2025-0043 · error: RP2026-0030: HTTP 500 @ ${gainUrl(reportOf('RP2026-0030').fileName)}`,
    )
    expect(listDocuments('gain')).toEqual([])

    // With one document in the store the same outage is a partial run, not a failed source.
    await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: [reportOf('RP2026-0007')] })
    const again = fake(serverError)
    const summary = await scenario(again.f)
    expect(summary.startsWith('gain: 1 stored (0 new, 0 unchanged, 1 skipped) · error: RP2026-0030: HTTP 500 @ ')).toBe(true)
    expect(summary.split(' · error: ')).toHaveLength(7)
    expect(again.calls).toHaveLength(6)
  })

  it('OFFLINE=1 is refused before the store is looked at: empty, fully stored or forced, never a request', async () => {
    const { f, calls } = gainFake()
    vi.stubEnv('OFFLINE', '1')
    await expect(refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract })).rejects.toBeInstanceOf(OfflineError)
    vi.stubEnv('OFFLINE', '0')
    await refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract })
    expect(listDocuments('gain')).toHaveLength(N)
    calls.length = 0
    vi.stubEnv('OFFLINE', '1')
    await expect(refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract })).rejects.toThrow('apps.fas.usda.gov disabled (OFFLINE=1)')
    await expect(refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract, force: true })).rejects.toBeInstanceOf(OfflineError)
    expect(calls).toHaveLength(0)
  })

  it('OFFLINE=1 met in the middle of a run is rethrown at once: no error segment, and what was stored stays', async () => {
    let served = 0
    const { f, calls } = fake((url) => {
      // The switch flips while the second report is being served: procFetch refuses the third request.
      if (++served === 2) vi.stubEnv('OFFLINE', '1')
      return pdf(bytesOf(keyOfUrl(url)))
    })
    const c = ctx()
    const run = refreshGain(c, { fetchImpl: f, extract: fakeExtract })
    await expect(run).rejects.toBeInstanceOf(OfflineError)
    await expect(run).rejects.toThrow('apps.fas.usda.gov disabled (OFFLINE=1)')
    expect(calls).toHaveLength(2)
    expect(storedKeys()).toEqual(ALL_KEYS.slice(0, 2).sort())
    expect(c.logs).toEqual([])
  })

  it('refuses a list it cannot trust before any request', async () => {
    const { f, calls } = gainFake()
    const base = reportOf('RP2026-0030')
    const run = (reports: GainReport[]) => refreshGain(ctx(), { fetchImpl: f, extract: fakeExtract, reports })
    await expect(run([base, { ...base }])).rejects.toThrow('gain: report RP2026-0030 is listed twice')
    await expect(run([{ ...base, key: 'sugar-semi-annual-2026' }])).rejects.toThrow(/"sugar-semi-annual-2026" is not a GAIN report number/)
    await expect(run([{ ...base, fileName: 'Grain and Feed Update_Manila_Philippines_RP2026-0030' }])).rejects.toThrow(/needs a \.pdf file name/)
    await expect(run([{ ...base, title: ' ' }])).rejects.toThrow(/needs a title/)
    await expect(run([{ ...base, published: '2026-09' }])).rejects.toThrow(/needs a cover date \(YYYY-MM-DD\), got "2026-09"/)
    await expect(run([{ ...base, published: '2026-02-30' }])).rejects.toThrow(/needs a cover date/)
    // The flag decides between an error and a tolerated gap: a row without it is not guessed.
    await expect(run([{ ...base, verified: undefined as unknown as boolean }])).rejects.toThrow('gain: report RP2026-0030 needs verified: true (the name answered a GET) or false (it did not), got undefined')
    await expect(run([{ ...base, verified: 'yes' as unknown as boolean }])).rejects.toThrow(/needs verified: true .* got "yes"/)
    expect(calls).toHaveLength(0)
    expect(listDocuments('gain')).toEqual([])
  })

  it('stores a PDF whose text does not print the report number, and says so in the log', async () => {
    const { f } = gainFake()
    const c = ctx()
    const extract: PdfTextExtractor = async () => ({ text: 'Grain and Feed Update\nCorn imports 2,765 kt', pages: 1 })
    expect(await refreshGain(c, { fetchImpl: f, extract, reports: [reportOf('RP2026-0030')] })).toBe('gain: 1 stored (1 new, 0 unchanged, 0 skipped)')
    expect(c.logs).toEqual(['gain: RP2026-0030 — the text does not print the report number (stored as fetched)'])
    expect(getDocument('gain:RP2026-0030')?.text).toBe('Grain and Feed Update\nCorn imports 2,765 kt')

    // A row the repository refuses was not stored, so the line is not written for it.
    useTestDb()
    const refused = ctx()
    const badPages: PdfTextExtractor = async () => ({ text: 'Grain and Feed Update\nCorn imports 2,765 kt', pages: -1 })
    await expect(refreshGain(refused, { fetchImpl: f, extract: badPages, reports: [reportOf('RP2026-0030')] })).rejects.toThrow(/gain: no report stored — error: RP2026-0030: .*pages must be null or a non-negative integer/)
    expect(refused.logs).toEqual([expect.stringMatching(/^gain: RP2026-0030 failed — /)])
  })

  it.skipIf(!!pdfjsLoadError)('with the real extractor (no extract option, as the refresh layer calls it) a served PDF is read and stored', async () => {
    const { f, calls } = fake(() => pdf(TINY_PDF))
    expect(await refreshGain(ctx(), { fetchImpl: f })).toBe(`gain: ${N} stored (${N} new, 0 unchanged, 0 skipped)`)
    expect(calls).toHaveLength(N)
    const doc = getDocument('gain:RP2026-0030')
    expect(doc).toMatchObject({ pages: 1, text: 'Grain and Feed Update\nCorn imports 2,765 kt', excerpt: 'Grain and Feed Update Corn imports 2,765 kt', sha256: sha256(TINY_PDF) })
    expect(gainExcerpts(1)[0].figures).toEqual(['2,765 kt'])
  })
})

// --- excerpts for the AI block ----------------------------------------------------------

describe('gainExcerpts', () => {
  it('answers an explicit empty list while nothing is stored', () => {
    expect(gainExcerpts()).toEqual([])
    expect(gainExcerpts(10)).toEqual([])
  })

  it('serves the latest n reports by cover date with the start of the abstract and the figures of the text it serves', async () => {
    await scenario(gainFake().f)
    expect(gainExcerpts().map((e) => [e.key, e.publishedAt])).toEqual([
      ['RP2026-0030', '2026-09-23'],
      ['RP2026-0029', '2026-09-17'],
      ['RP2026-0022', '2026-09-10'],
    ])
    expect(gainExcerpts(100).map((e) => e.key)).toEqual(['RP2026-0030', 'RP2026-0029', 'RP2026-0022', 'RP2026-0013', 'RP2026-0007', 'RP2025-0043', 'RP2025-0022'])
    expect(gainExcerpts(0)).toEqual([])

    const [update] = gainExcerpts(1)
    expect(update).toEqual({
      key: 'RP2026-0030',
      title: 'Philippines: Grain and Feed Update (GAIN RP2026-0030)',
      publishedAt: '2026-09-23',
      url: 'https://apps.fas.usda.gov/newgainapi/api/Report/DownloadReportByFileName?fileName=Grain%20and%20Feed%20Update_Manila_Philippines_RP2026-0030.pdf',
      excerpt: expect.stringMatching(/^FAS Manila lowers its milled rice production forecast .*…$/s),
      // The published abstract states no quantity in its first 600 characters: the numbers sit in the summary after it.
      figures: [],
    })
    expect(GAIN_EXCERPT_CHARS).toBe(600)
    expect(update.excerpt.length).toBeLessThanOrEqual(600)
    expect(update.excerpt.length).toBeGreaterThan(580)
    const stored = getDocument('gain:RP2026-0030')?.excerpt ?? ''
    expect(stored.startsWith(update.excerpt.slice(0, -1))).toBe(true)
    // The whole stored excerpt carries the summary's figures, each in its sentence.
    const [whole] = gainExcerpts(1, 1500)
    expect(whole.excerpt).toBe(stored)
    expect(whole.figures).toEqual(['12.25 million metric tons', '4.65 million hectares'])
    expect(whole.excerpt).toContain('at 12.25 million metric tons (MMT), while maintaining area harvested at 4.65 million hectares')
  })

  it('lists only the figures the served text states: a longer cut serves more of the excerpt and more of its figures', async () => {
    await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: [reportOf('RP2025-0043')] })
    const stored = getDocument('gain:RP2025-0043')?.excerpt ?? ''
    const all = ['2.085 million metric tons', '100 percent', '2.2 million MT', '208,000 MT']
    expect(figuresOf(stored)).toEqual(all)

    const [short] = gainExcerpts(1)
    expect(short.excerpt.length).toBeLessThanOrEqual(600)
    expect(short.figures).toEqual(['2.085 million metric tons', '100 percent'])
    expect(short.excerpt).not.toContain('2.2 million MT')
    expect(short.excerpt).not.toContain('208,000 MT')

    const [whole] = gainExcerpts(1, 1500)
    expect(whole.excerpt).toBe(stored)
    expect(whole.figures).toEqual(all)
    expect(whole.excerpt).toContain('with imports of 208,000 MT expected')

    // Whatever the cut, a listed figure is in the text beside it — and one the cut may have shortened is not listed.
    for (const chars of [40, 104, 112, 130, 300, 600, 900, 1200, 1500]) {
      const [e] = gainExcerpts(1, chars)
      expect(e.excerpt.length, String(chars)).toBeLessThanOrEqual(chars)
      expect(e.figures, String(chars)).toEqual(figuresOf(e.excerpt))
      for (const figure of e.figures) expect(e.excerpt, `${chars}: ${figure}`).toContain(figure)
    }
    expect(gainExcerpts(1, 40)[0]).toMatchObject({ excerpt: 'Post forecasts sugar production in…', figures: [] })
    // The cut falls two words after the tonnage: it is not listed, a few words on it is.
    expect(gainExcerpts(1, 112)[0]).toMatchObject({ excerpt: 'Post forecasts sugar production in Marketing Year (MY) 2026 to remain flat at 2.085 million metric tons (MT).…', figures: [] })
    expect(gainExcerpts(1, 130)[0].figures).toEqual(['2.085 million metric tons'])
  })

  it('a short excerpt is served whole, and documents of other sources are not GAIN excerpts', async () => {
    await refreshGain(ctx(), { fetchImpl: gainFake().f, extract: fakeExtract, reports: [reportOf('RP2026-0007')] })
    upsertDocument({ source: 'sra', docKey: 'sra:millsite_prices:abc', title: 'SRA weekly millsite prices', url: 'https://www.sra.gov.ph/view_file/millsite_prices/abc', publishedAt: '2026-11-01', sha256: sha256('sra'), pages: 1, text: 'x', excerpt: 'x' })
    expect(gainExcerpts(5)).toEqual([
      {
        key: 'RP2026-0007',
        title: 'Philippines: Grain and Feed Annual (GAIN RP2026-0007)',
        publishedAt: '2026-03-30',
        url: gainUrl('Grain and Feed Annual_Manila_Philippines_RP2026-0007.pdf'),
        excerpt: 'Post forecasts imports of 1,007 TMT in the coming year, up 3.5 percent on firm feed demand.',
        figures: ['1,007 TMT', '3.5 percent'],
      },
    ])
  })

  it('refuses a count or a cut it cannot honour', () => {
    expect(() => gainExcerpts(-1)).toThrow(RangeError)
    expect(() => gainExcerpts(1.5)).toThrow(/non-negative integer/)
    expect(() => gainExcerpts(3, 1)).toThrow(/excerptChars/)
    expect(() => gainExcerpts(3, Number.NaN)).toThrow(RangeError)
  })
})
