import { normalizeRoute } from '../../../shared/analyst.js'
import { GENERIC_VARS, GLOSSARY, fillGlossary, isProcurementEntry, type GlossaryEntry } from '../../../shared/glossary.js'

// Glossary retrieval for the assistant: alias/keyword scoring over the shared
// glossary (no embeddings; the corpus is small and the vocabulary is precise).
// The ranked order: the entries the question matches FROM THE ROUTE'S SECTION, then the
// always-on core, then entries for the current route, then the question's matches from the
// other section. The full texts come in that order; then one-line definitions: the rest of the
// ranked order (an entry the full texts left out keeps its rank), then the route's other terms
// (its "Terms on this page"), then the rest of the glossary, all within a character budget
// (~4 chars per token). The route rules (Stage 10):
//  - the core follows the route: a route under /procurement gets PROCUREMENT_CORE_IDS
//    instead of the quant CORE_IDS; the Price outlook gets its own, led by the promotion gate,
//    the Requirements page its own, and Book › Approvals, Audit & policy and Coverage & MTM
//    and Strategy › Evidence and Landed cost theirs (Stage 12, G3), so the chat's three full
//    texts are the page's (coreIdsFor);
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
//    else as a one-line definition right after the page's own (Stage 12: the chat's tight
//    budget made "first" crowd the page's lines out). On a procurement route the other
//    definitions list the procurement entries first.
// The chat's budget (Stage 12, A15 and N15): the assistant's router passes no options, so the
// defaults are the chat's, by route — under /procurement the top CHAT_MAX_FULL (three) entries
// of the ranked order in full and one line for the rest, within DEFAULT_BUDGET_TOKENS (about
// 5 KB of text); on a fund route the budget the chat had before, FUND_CHAT_BUDGET_TOKENS (about
// 12 KB), every ranked entry that fits in full. A caller that sets its own budget (the page
// analyst, the AI window check) keeps every ranked entry that fits in full unless it caps them
// with maxFull, on any route.
// The text never exceeds the budget: its length is counted exactly, separators and the
// "Other terms" header included.

/** Always offered: the rules most answers about this platform rest on. */
export const CORE_IDS = ['qt-rank', 'ou', 'structural', 'verdict', 'month-codes'] as const

/** Always offered on a route under /procurement, in place of CORE_IDS: the figure states, the ladder and the action rule. */
export const PROCUREMENT_CORE_IDS = ['modeled-figure', 'coverage-ladder', 'action-rule'] as const

/**
 * Always offered on the Price outlook and its tabs, in place of PROCUREMENT_CORE_IDS (Stage 12, A14): the promotion gate
 * the page's verdict rests on, the futures benchmark the fan falls back to, and the figure states (the landed fan is modeled).
 */
export const OUTLOOK_CORE_IDS = ['promotion-gate', 'futures-benchmark', 'modeled-figure'] as const

/**
 * Always offered on the Requirements page and its tabs (Stage 12, with A15): the figure states the plan's cells carry, the
 * national share check that sizes them and the track record their scorecard waits for — the page's own terms, where the
 * coverage ladder and the action rule are not on screen.
 */
export const REQUIREMENTS_CORE_IDS = ['modeled-figure', 'national-share', 'track-record'] as const

// The Book's and the Strategy page's tabs with a core of their own (Stage 12, G3): a generic question there ('Explain what
// I am seeing') gets the tab's own terms in full, not the ladder and the action rule of the procurement core.
/** Book › Approvals: who may act on a row, the four-eyes rule and the trail that records every action. */
export const APPROVALS_CORE_IDS = ['persona-doa', 'maker-checker', 'audit-chain'] as const
/** Book › Audit & policy: the authority ladders, the trail and the hard rule the policy panel opens with. */
export const GOVERNANCE_CORE_IDS = ['persona-doa', 'audit-chain', 'p10-cap'] as const
/** Book › Coverage & MTM: the ladder the tab draws, what counts as price-protected and the cap that bounds it. */
export const COVERAGE_CORE_IDS = ['coverage-ladder', 'price-protected', 'p10-cap'] as const
/** Strategy › Evidence: the decision backtest, the ratable benchmark it is scored against and the validation chip it gives the cards. */
export const EVIDENCE_CORE_IDS = ['decision-backtest', 'ratable', 'validation-chip'] as const
/** Strategy › Landed cost: the build-up the waterfall draws, the figure states of its modeled legs and the basis it prices. */
export const LANDED_CORE_IDS = ['landed-cost', 'modeled-figure', 'basis-procurement'] as const

/** The chat's glossary budget on a procurement route, in tokens (about 5 KB of text): the default when a caller sets none there. */
export const DEFAULT_BUDGET_TOKENS = 1250
/** The chat's glossary budget on a fund route, in tokens (about 12 KB of text; Stage 12, N15): the budget it had before, every ranked entry that fits in full. */
export const FUND_CHAT_BUDGET_TOKENS = 3000
/** Entries the chat gets in full (the top of the ranked order); every other ranked entry gets one line. */
export const CHAT_MAX_FULL = 3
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

/** The procurement pages and tabs with a core of their own (the path and every tab under it). */
const PAGE_CORE_IDS: readonly (readonly [string, readonly string[]])[] = [
  ['/procurement/outlook', OUTLOOK_CORE_IDS],
  ['/procurement/requirements', REQUIREMENTS_CORE_IDS],
  ['/procurement/book/approvals', APPROVALS_CORE_IDS],
  ['/procurement/book/governance', GOVERNANCE_CORE_IDS],
  ['/procurement/book/coverage', COVERAGE_CORE_IDS],
  ['/procurement/strategy/evidence', EVIDENCE_CORE_IDS],
  ['/procurement/strategy/landed-cost', LANDED_CORE_IDS],
]

/**
 * The always-offered entries of a route: the page's own core on the Price outlook (OUTLOOK_CORE_IDS), the Requirements
 * page (REQUIREMENTS_CORE_IDS) and the Book and Strategy tabs PAGE_CORE_IDS names, PROCUREMENT_CORE_IDS elsewhere under
 * /procurement, CORE_IDS everywhere else. PURE.
 */
export function coreIdsFor(route: string): readonly string[] {
  const r = normalizeRoute(route)
  for (const [page, ids] of PAGE_CORE_IDS) if (r === page || r.startsWith(`${page}/`)) return ids
  return isProcurementRoute(r) ? PROCUREMENT_CORE_IDS : CORE_IDS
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
 * The order of the one-line definitions: the ranked order (every question match is in it, so an
 * asked term the full texts left out still gets its definition, at its rank), then the route's
 * other terms, then the glossary's order, procurement entries first on a procurement route. PURE.
 */
function briefOrder(route: string, ranked: readonly string[], routeIds: readonly string[]): GlossaryEntry[] {
  const rest = isProcurementRoute(route) ? [...GLOSSARY.filter(isProcurementEntry), ...GLOSSARY.filter((e) => !isProcurementEntry(e))] : GLOSSARY
  return [...new Set([...[...ranked, ...routeIds].map((id) => BY_ID.get(id)!), ...rest])]
}

/**
 * Pick glossary text for a question asked on `route`. `history` (earlier user
 * turns) adds a little weight so follow-ups keep their topic. In full, in this order and at
 * most `maxFull` of them: the question's matches of the route's section, the core, the
 * route's first three entries, then the question's matches of the other section (the
 * header's section rule); one line for the rest. Without a budget (the chat) at most
 * CHAT_MAX_FULL are in full within DEFAULT_BUDGET_TOKENS under /procurement, and every entry
 * that fits within FUND_CHAT_BUDGET_TOKENS elsewhere (N15); with one, every entry that fits
 * unless `maxFull` caps them. PURE.
 */
export function retrieve(question: string, route: string, opts: { history?: string[]; budgetTokens?: number; maxQuestionMatches?: number; maxFull?: number } = {}): Retrieval {
  const procRoute = isProcurementRoute(route)
  const budget = (opts.budgetTokens ?? (procRoute ? DEFAULT_BUDGET_TOKENS : FUND_CHAT_BUDGET_TOKENS)) * CHARS_PER_TOKEN
  const maxFull = opts.maxFull ?? (opts.budgetTokens === undefined && procRoute ? CHAT_MAX_FULL : Number.POSITIVE_INFINITY)
  const byQuestion = questionMatches(question, route, opts)
  const ofSection = (id: string) => isProcurementEntry(BY_ID.get(id)!) === procRoute
  const routeIds = entriesForRoute(route)
  const order = [...new Set([...byQuestion.filter(ofSection), ...coreIdsFor(route), ...routeIds.slice(0, 3), ...byQuestion.filter((id) => !ofSection(id))])]

  const parts: string[] = []
  const full: string[] = []
  const brief: string[] = []
  // `used` is the exact length of parts.join('\n\n') so far.
  let used = 0
  for (const id of order) {
    if (full.length >= maxFull) break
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
  for (const e of briefOrder(route, order, routeIds)) {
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
