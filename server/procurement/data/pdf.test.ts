import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { excerptOf, extractPdfText, loadPdfjs, sha256, type PdfTextExtractor } from './pdf.js'

const TINY = fileURLToPath(new URL('./__fixtures__/tiny.pdf', import.meta.url))

// The real extractor is a smoke test: where pdf.js cannot load on this Node the case is
// skipped with the reason printed, never a red suite (facts.md §1, Node deps).
const pdfjsLoadError = await loadPdfjs().then(
  () => null,
  (e: unknown) => (e instanceof Error ? e.message : String(e)),
)
if (pdfjsLoadError) console.warn(`[pdf.test] pdfjs-dist could not load, skipping the real-extractor smoke test: ${pdfjsLoadError}`)

describe('sha256', () => {
  it('hashes bytes and text identically to the NIST vector', () => {
    const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    expect(sha256('abc')).toBe(abc)
    expect(sha256(Buffer.from('abc'))).toBe(abc)
    expect(sha256(new Uint8Array([97, 98, 99]))).toBe(abc)
    expect(sha256('abd')).not.toBe(abc)
  })
})

describe('excerptOf', () => {
  const body1 = 'Post reports that the Philippines will import 2,765 kt of corn in MY2025/26 as feed demand recovers and domestic yellow corn stays short.'
  const body2 = 'Wheat imports are forecast at 7,100 kt on flat flour demand; feed wheat substitutes for corn when the landed price ratio allows it.'
  const text = `Grain and Feed Update\nManila, Philippines\nRP2026-0030\n\n${body1}\nSecond line of the paragraph.\n\n${body2}\n`

  it('skips the short title lines and starts at the first body line, joining lines and keeping paragraph breaks', () => {
    const out = excerptOf(text)
    expect(out.startsWith(body1)).toBe(true)
    expect(out).toContain(`${body1} Second line of the paragraph.\n\n${body2}`)
    expect(out).not.toContain('RP2026-0030')
  })

  it('cuts at maxChars on a word boundary with an ellipsis', () => {
    const out = excerptOf(text, 60)
    expect(out.length).toBeLessThanOrEqual(61)
    expect(out.endsWith('…')).toBe(true)
    expect(out).toBe('Post reports that the Philippines will import 2,765 kt of…')
  })

  it('falls back to the first non-empty line when no line reaches the body threshold, and collapses whitespace', () => {
    expect(excerptOf('Grain and Feed Update\n\nCorn   imports\t2,765 kt\n')).toBe('Grain and Feed Update\n\nCorn imports 2,765 kt')
    expect(excerptOf('\n\n   \n')).toBe('')
    expect(excerptOf('')).toBe('')
    expect(excerptOf('short title\r\nanother\r\n', 1500, 5)).toBe('short title another')
  })
})

describe('PdfTextExtractor seam', () => {
  it('a fake extractor satisfies the seam the adapters take', async () => {
    const fake: PdfTextExtractor = async (buf) => ({ text: `fake text of ${buf.byteLength} bytes`, pages: 1 })
    expect(await fake(new Uint8Array(3))).toEqual({ text: 'fake text of 3 bytes', pages: 1 })
  })

  it.skipIf(!!pdfjsLoadError)('the real extractor reads the sentence from tiny.pdf (Buffer input accepted, line break kept)', async () => {
    const buf = readFileSync(TINY)
    const r = await extractPdfText(buf)
    expect(r.pages).toBe(1)
    expect(r.text).toContain('Corn imports 2,765 kt')
    expect(r.text).toBe('Grain and Feed Update\nCorn imports 2,765 kt')
    // The caller's bytes are untouched (pdf.js transfers the buffer it is handed; we hand it a copy).
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(sha256(buf)).toBe(sha256(readFileSync(TINY)))
  })

  it.skipIf(!!pdfjsLoadError)('a non-PDF buffer rejects instead of returning empty text', async () => {
    await expect(extractPdfText(Buffer.from('<html>not a pdf</html>'))).rejects.toThrow()
  })
})
