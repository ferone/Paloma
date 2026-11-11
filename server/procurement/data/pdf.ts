// PDF text for the document adapters (GAIN reports, SRA millsite tables). The real extractor
// is pdfjs-dist's legacy build, imported LAZILY inside extractPdfText so this module (and every
// adapter that imports it) loads even where pdf.js cannot; callers take a PdfTextExtractor so
// tests inject a fake. pdfjs-dist 6.x runs an in-process fake worker in Node by itself (the old
// `disableWorker` option no longer exists), so no worker thread is ever spawned.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export type PdfTextExtractor = (buf: Uint8Array) => Promise<{ text: string; pages: number }>

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

let pdfjsPromise: Promise<PdfJs> | null = null

/** The pdf.js legacy build, imported once on first use (rejects where it cannot load). */
export function loadPdfjs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').catch((e: unknown) => {
      pdfjsPromise = null
      throw e
    })
  }
  return pdfjsPromise
}

/** pdfjs-dist/standard_fonts/ on disk (trailing slash, as pdf.js's Node font factory expects), or null. */
function standardFontDir(): string | null {
  try {
    const pkg = createRequire(import.meta.url).resolve('pdfjs-dist/package.json')
    return `${join(dirname(pkg), 'standard_fonts')}/`
  } catch {
    return null
  }
}

/**
 * Text of every page: items joined with spaces, a line break where pdf.js marks an end of
 * line, pages separated by a blank line. Trailing spaces are trimmed per line.
 */
export const extractPdfText: PdfTextExtractor = async (buf) => {
  const pdfjs = await loadPdfjs()
  // pdf.js rejects a Node Buffer and transfers the bytes it is given: hand it a private copy.
  const data = new Uint8Array(buf.byteLength)
  data.set(buf)
  const fonts = standardFontDir()
  const task = pdfjs.getDocument({
    data,
    verbosity: 0,
    useSystemFonts: false,
    ...(fonts ? { standardFontDataUrl: fonts } : {}),
  })
  try {
    const doc = await task.promise
    const pages: string[] = []
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const content = await page.getTextContent()
      let s = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        s += item.str
        if (item.hasEOL) s += '\n'
        else if (item.str) s += ' '
      }
      pages.push(
        s
          .split('\n')
          .map((l) => l.replace(/\s+$/g, ''))
          .join('\n')
          .trim(),
      )
    }
    return { text: pages.join('\n\n'), pages: doc.numPages }
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

/** Hex SHA-256 of bytes or text (the document store's change detector). PURE. */
export function sha256(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim()

/**
 * A readable excerpt: title and boilerplate lines are skipped up to the first line of body
 * text (≥ `minLineChars`, 80 by default — a justified paragraph line; titles are shorter);
 * from there consecutive lines join with spaces and blank lines become paragraph breaks, cut
 * to `maxChars` on a word boundary with an ellipsis. Without a long line the excerpt starts
 * at the first non-empty line. PURE.
 */
export function excerptOf(text: string, maxChars = 1500, minLineChars = 80): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(collapse)
  let start = lines.findIndex((l) => l.length >= minLineChars)
  if (start < 0) start = lines.findIndex((l) => l.length > 0)
  if (start < 0) return ''
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of lines.slice(start)) {
    if (line) current.push(line)
    else if (current.length) {
      paragraphs.push(current.join(' '))
      current = []
    }
  }
  if (current.length) paragraphs.push(current.join(' '))
  const out = paragraphs.join('\n\n')
  if (out.length <= maxChars) return out
  const cut = out.slice(0, maxChars)
  const space = cut.lastIndexOf(' ')
  return `${(space > maxChars * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}
