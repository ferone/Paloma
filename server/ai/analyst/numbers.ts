// PURE helpers: which figures a sentence rests on, and whether they appear in
// the context the model was given. Tolerance is deliberate and documented:
// figures are compared on their canonical numeric value, so "2.90 %", "2.9" and
// "+2.90" agree, "$1,234" equals "1234", and "−0.72" equals "-0.72"; unit
// suffixes (%, bp, d, ×) are ignored. Compact forms stay compact ("$1.2M" is
// 1.2 on both sides). A model that writes "≈ 3%" for a page that says 2.9% is
// therefore flagged — that is the point.

const DATE_G = /\d{4}-\d{2}-\d{2}/g
const NUM_G = /[-+]?\$?\d[\d,]*(?:\.\d+)?/g

/** Canonical key of one figure: an ISO date as-is, else Number(x).toString(); null when there is no figure in it. */
export function canonical(figure: string): string | null {
  const s = String(figure ?? '').trim()
  const date = /\d{4}-\d{2}-\d{2}/.exec(s)
  if (date) return date[0]
  const m = /[-+]?\$?\d[\d,]*(?:\.\d+)?/.exec(s.replace(/−/g, '-'))
  if (!m) return null
  const n = Number(m[0].replace(/[$,+\s]/g, ''))
  return Number.isFinite(n) ? n.toString() : null
}

/** Canonical keys of every date and number in `text`. */
export function numberKeys(text: string): Set<string> {
  const out = new Set<string>()
  const t = String(text ?? '')
  for (const d of t.match(DATE_G) ?? []) out.add(d)
  // Dates are removed before the numeric scan so "2026-09-28" never yields "2026" and "-9".
  const rest = t.replace(DATE_G, ' ').replace(/−/g, '-')
  for (const n of rest.match(NUM_G) ?? []) {
    const k = canonical(n)
    if (k) out.add(k)
  }
  return out
}

/** Every key found in the server blocks and the sanitised page summary. */
export function corpusKeys(blockTexts: readonly string[], summary: string): Set<string> {
  const out = new Set<string>()
  for (const t of [...blockTexts, summary]) for (const k of numberKeys(t)) out.add(k)
  return out
}
