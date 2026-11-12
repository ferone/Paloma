import { normalizeRoute } from '../../../shared/analyst.js'
import { GENERIC_VARS, GLOSSARY, fillGlossary, isProcurementEntry, type GlossaryEntry } from '../../../shared/glossary.js'

// Glossary retrieval for the assistant: alias/keyword scoring over the shared
// glossary (no embeddings; the corpus is small and the vocabulary is precise).
// Order of inclusion: the entries the question matches FROM THE ROUTE'S SECTION, then the
// always-on core, then entries for the current route, then the question's matches from the
// other section, then one-line definitions of the rest (a question match the budget left
// out of full first), all within a character budget (~4 chars per token). The route rules
// (Stage 10):
//  - the core follows the route: a route under /procurement gets PROCUREMENT_CORE_IDS
//    instead of the quant CORE_IDS (coreIdsFor);
//  - the route boost (questionMatches): among the entries the question (or its recent
//    history) matched, those whose `pages` prefix-match the route rank first, then those of
//    the route's section (procurement under /procurement, the fund's elsewhere), then the
//    rest, each group by score, so the procurement sense of a shared word ('carry', 'basis',
//    'cot') leads anywhere under /procurement and the fund sense leads elsewhere;
//  - the section rule (retrieve): a match from the other section — a procurement word such
//    as 'gate', 'validation' or 'wait' asked on a fund page, a fund word such as 'p-value' or
//    'benchmark' asked on a procurement page — comes after the core and the route's entries,
//    so it never leads the answer nor crowds the page's own entries out of the budget; an
//    explicitly asked term of the other section still comes in full when the budget allows,
//    else as the first one-line definition. On a procurement route the other definitions
//    list the procurement entries first.
// The text never exceeds the budget: its length is counted exactly, separators and the
// "Other terms" header included.

/** Always offered: the rules most answers about this platform rest on. */
export const CORE_IDS = ['qt-rank', 'ou', 'structural', 'verdict', 'month-codes'] as const

/** Always offered on a route under /procurement, in place of CORE_IDS: the figure states, the ladder and the action rule. */
export const PROCUREMENT_CORE_IDS = ['modeled-figure', 'coverage-ladder', 'action-rule'] as const

export const DEFAULT_BUDGET_TOKENS = 3000
const CHARS_PER_TOKEN = 4
const OTHER_TERMS_HEAD = '### Other terms\n'

/** Lower-case, strip punctuation (keep letters, digits and a few math symbols), collapse spaces. PURE. */
export function normalize(s: string): string {
  return ` ${s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}/+().·:−-]+/gu, ' ')
    .replace(/[.:]+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `
}

const ALIASES = new Map(GLOSSARY.map((e) => [e.id, [e.term, ...e.aliases].map((a) => normalize(a).trim()).filter(Boolean)]))
const BY_ID = new Map(GLOSSARY.map((e) => [e.id, e]))

/** A futures symbol or month+year code in the raw question: GCZ26, SIH27, Z26, "Dec 26" style codes. */
const SYMBOL = /\b(?:[A-Z]{1,4})?[FGHJKMNQUVXZ]\d{2}\b/

/** Relevance of each entry to `text` (0 = unrelated). Longer, more specific aliases weigh more. PURE. */
export function scoreEntries(text: string): Map<string, number> {
  const norm = normalize(text)
  const out = new Map<string, number>()
  for (const e of GLOSSARY) {
    let s = 0
    for (const a of ALIASES.get(e.id) ?? []) if (norm.includes(` ${a} `)) s += 1 + a.length / 6
    if (e.id === 'month-codes' && SYMBOL.test(text)) s += 4
    if (s > 0) out.set(e.id, s)
  }
  return out
}

/** A page of an entry matches a route: '/' only itself, any other page its own path and every path under it. PURE. */
function pageMatches(page: string, route: string): boolean {
  return page === '/' ? route === '/' : route === page || route.startsWith(`${page}/`)
}

/** Entries whose `pages` prefix the route (query, hash and a trailing slash ignored), most specific prefix first. PURE. */
export function entriesForRoute(route: string): string[] {
  const r = normalizeRoute(route)
  const hits: { id: string; len: number }[] = []
  for (const e of GLOSSARY) {
    const best = Math.max(-1, ...e.pages.filter((p) => pageMatches(p, r)).map((p) => p.length))
    if (best >= 0) hits.push({ id: e.id, len: best })
  }
  return hits.sort((a, b) => b.len - a.len).map((h) => h.id)
}

/** '/procurement' and every route under it (query and hash ignored). PURE. */
export function isProcurementRoute(route: string): boolean {
  const r = normalizeRoute(route)
  return r === '/procurement' || r.startsWith('/procurement/')
}

/** The always-offered entries of a route: PROCUREMENT_CORE_IDS under /procurement, CORE_IDS everywhere else. PURE. */
export function coreIdsFor(route: string): readonly string[] {
  return isProcurementRoute(route) ? PROCUREMENT_CORE_IDS : CORE_IDS
}

/**
 * The entries a question matches, best first, at most `maxQuestionMatches` (default 5): the question's
 * scores plus 0.3 × those of the last three earlier user turns. The route boost orders them by three
 * keys: shown on the route (entriesForRoute) first, then of the route's section (a procurement entry
 * on a /procurement route, a fund entry elsewhere — so a shared word keeps its section's sense on a
 * page that lists neither entry), then by score; ties keep the glossary order. PURE.
 */
export function questionMatches(question: string, route: string, opts: { history?: string[]; maxQuestionMatches?: number } = {}): string[] {
  const scores = scoreEntries(question)
  for (const h of (opts.history ?? []).slice(-3)) for (const [id, s] of scoreEntries(h)) scores.set(id, (scores.get(id) ?? 0) + s * 0.3)
  const onRoute = new Set(entriesForRoute(route))
  const procRoute = isProcurementRoute(route)
  const inSection = new Set(GLOSSARY.filter((e) => isProcurementEntry(e) === procRoute).map((e) => e.id))
  const rank = (id: string): [number, number] => [onRoute.has(id) ? 1 : 0, inSection.has(id) ? 1 : 0]
  return [...scores.entries()]
    .sort((a, b) => {
      const [ra, rb] = [rank(a[0]), rank(b[0])]
      return rb[0] - ra[0] || rb[1] - ra[1] || b[1] - a[1]
    })
    .map(([id]) => id)
    .slice(0, opts.maxQuestionMatches ?? 5)
}

export function entryText(e: GlossaryEntry): string {
  const body = fillGlossary([e.body, e.more].filter(Boolean).join('\n\n'), GENERIC_VARS)
  return `### ${e.term}\n${body}`
}

export interface Retrieval {
  /** Entry ids included in full, in order. */
  full: string[]
  /** Entry ids included as one-line definitions. */
  brief: string[]
  text: string
}

/**
 * The order of the one-line definitions: the question's matches that did not fit in full first (so an
 * asked term the budget left out still gets its definition), then the glossary's order, procurement
 * entries first on a procurement route. PURE.
 */
function briefOrder(route: string, asked: readonly string[]): GlossaryEntry[] {
  const rest = isProcurementRoute(route) ? [...GLOSSARY.filter(isProcurementEntry), ...GLOSSARY.filter((e) => !isProcurementEntry(e))] : GLOSSARY
  return [...new Set([...asked.map((id) => BY_ID.get(id)!), ...rest])]
}

/**
 * Pick glossary text for a question asked on `route`. `history` (earlier user
 * turns) adds a little weight so follow-ups keep their topic. In full, in this order:
 * the question's matches of the route's section, the core, the route's first three
 * entries, then the question's matches of the other section (the header's section rule). PURE.
 */
export function retrieve(question: string, route: string, opts: { history?: string[]; budgetTokens?: number; maxQuestionMatches?: number } = {}): Retrieval {
  const budget = (opts.budgetTokens ?? DEFAULT_BUDGET_TOKENS) * CHARS_PER_TOKEN
  const byQuestion = questionMatches(question, route, opts)
  const procRoute = isProcurementRoute(route)
  const ofSection = (id: string) => isProcurementEntry(BY_ID.get(id)!) === procRoute
  const byRoute = entriesForRoute(route).slice(0, 3)
  const order = [...new Set([...byQuestion.filter(ofSection), ...coreIdsFor(route), ...byRoute, ...byQuestion.filter((id) => !ofSection(id))])]

  const parts: string[] = []
  const full: string[] = []
  const brief: string[] = []
  // `used` is the exact length of parts.join('\n\n') so far.
  let used = 0
  for (const id of order) {
    const t = entryText(BY_ID.get(id)!)
    const cost = (parts.length ? 2 : 0) + t.length
    if (used + cost > budget) continue
    parts.push(t)
    full.push(id)
    used += cost
  }
  // The definitions' block costs its separator and header before its first line.
  const lines: string[] = []
  let briefUsed = used + (parts.length ? 2 : 0) + OTHER_TERMS_HEAD.length
  for (const e of briefOrder(route, byQuestion.filter((id) => !full.includes(id)))) {
    if (full.includes(e.id)) continue
    const line = `- **${e.term}**: ${fillGlossary(e.short, GENERIC_VARS)}`
    const cost = (lines.length ? 1 : 0) + line.length
    if (briefUsed + cost > budget) continue
    lines.push(line)
    brief.push(e.id)
    briefUsed += cost
  }
  if (lines.length) parts.push(`${OTHER_TERMS_HEAD}${lines.join('\n')}`)
  return { full, brief, text: parts.join('\n\n') }
}
