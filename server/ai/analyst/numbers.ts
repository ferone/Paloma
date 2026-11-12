// PURE helpers: which figures a sentence rests on, and whether they appear in
// the context the model was given. Tolerance is deliberate and documented:
// figures are compared on their canonical numeric value, so "2.90 %", "2.9" and
// "+2.90" agree, "$1,234" equals "1234", and "−0.72" equals "-0.72"; unit
// suffixes (%, bp, d, ×) are ignored. Compact forms stay compact ("$1.2M" is
// 1.2 on both sides). A model that writes "≈ 3%" for a page that says 2.9% is
// therefore flagged — that is the point.
// Dates and months are figures of their own and never yield a negative number:
// an ISO date ("2026-09-28") is one key; a month ("2027-03", either side of a
// range such as "2026-11 → 2027-10") is its own key plus its year ("2027-03" and
// "2027"), so a model's "−3 %" never matches the month of a date. A minus written
// directly before a currency sign or code ("−₱2,600", "−PHP 2,600", "−US$2,600",
// "−USD 2,600") stays with the amount, as in "−2,600 PHP/t": all read -2600. A
// minus or plus joined to a word or figure before it is a hyphen, never a sign
// ("Nov-26" is 26, "WASDE-677" is 677, "2026-2027" is 2026 and 2027, "₱110-₱950"
// is 110 and 950, "USD-PHP 58.2" is 58.2), so a model's "−26 %" never matches a
// month label or a report number. canonical() and numberKeys() read a figure the
// same way.

const DATE_RE = /\d{4}-\d{2}-\d{2}/
const DATE_G = new RegExp(DATE_RE.source, 'g')
/** A calendar month: a year 1900–2099 and a month 01–12, not part of a longer number. */
const MONTH_RE = /(?<!\d)((?:19|20)\d{2})-(0[1-9]|1[0-2])(?!\d)/
const MONTH_G = new RegExp(MONTH_RE.source, 'g')
/** A minus directly before a currency sign or code, not joined to a word or figure before it. */
const SIGNED_MONEY_G = /(?<![\p{L}\p{N}])-(?:US\$|\$|₱|PHP|USD)\s?(?=\d)/gu
/** A figure, its sign counted only when no letter or digit is joined to it before ("Nov-26" reads 26). */
const NUM_RE = /(?:(?<![\p{L}\p{N}])[-+])?\$?\d[\d,]*(?:\.\d+)?/u
const NUM_G = new RegExp(NUM_RE.source, 'gu')

/** The typographic minus as '-', and a signed amount's currency sign or code dropped so the sign stays with it ("−₱2,600" → "-2,600"). */
const withSigns = (s: string): string => s.replace(/−/g, '-').replace(SIGNED_MONEY_G, '-')

/** Canonical key of one figure: an ISO date or a month as-is, else Number(x).toString(); null when there is no figure in it. */
export function canonical(figure: string): string | null {
  const s = String(figure ?? '').trim()
  const date = DATE_RE.exec(s)
  if (date) return date[0]
  const month = MONTH_RE.exec(s)
  if (month) return month[0]
  const m = NUM_RE.exec(withSigns(s))
  if (!m) return null
  const n = Number(m[0].replace(/[$,+\s]/g, ''))
  return Number.isFinite(n) ? n.toString() : null
}

/** Canonical keys of every date, month and number in `text`. */
export function numberKeys(text: string): Set<string> {
  const out = new Set<string>()
  const t = String(text ?? '')
  for (const d of t.match(DATE_G) ?? []) out.add(d)
  // Dates are removed before the numeric scan so "2026-09-28" never yields "2026" and "-9".
  const noDates = t.replace(DATE_G, ' ')
  // A month yields itself and its year, never a negative month: "2027-03" is "2027-03" and "2027", not "-3".
  for (const m of noDates.matchAll(MONTH_G)) {
    out.add(m[0])
    out.add(String(Number(m[1])))
  }
  const rest = withSigns(noDates.replace(MONTH_G, ' '))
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
