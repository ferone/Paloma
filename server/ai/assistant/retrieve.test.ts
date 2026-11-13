import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GLOSSARY, glossaryEntry, isProcurementEntry } from '../../../shared/glossary.js'
import { PERSONA_LABEL } from '../../../shared/procurement.js'
import { macroLagDays } from '../../procurement/forecast/covariates.js'
import { SPECIES_MIX } from '../../procurement/coverage.js'
import { MIN_SCORED_DECISIONS } from '../../procurement/decisions.js'
import { DEFAULT_DOMESTIC_DISCOUNT_PHP_T, DEFAULT_REFINING_PREMIUM_PHP_T } from '../../procurement/landedCost.js'
import { POLICY_EVENTS, TARIFF_ROWS } from '../../procurement/reference-data.js'
import { OVERRIDE_PERSONAS } from '../../procurement/requirements.js'
import { DEFAULT_PATHS, DEFAULT_SEED, MAX_HORIZON_MONTHS, MIN_OBSERVATIONS, RISK_FACTORS } from '../../procurement/risk.js'
import { BACKTEST_RUN_LINES, BACKTEST_SEED, BLOCK_MONTHS, BOOTSTRAP_DRAWS, COMMISSION_USD_PER_LOT, MIN_DELIVERY_MONTHS, MIN_SHIFT_MONTHS, PHYSICAL_PREMIUM_USD_T } from '../../procurement/strategy/backtest/engine.js'
import { CARRY_FLAT_EPS, CARRY_NEUTRAL_BAND } from '../../procurement/strategy/carry.js'
import { COT_CROWDED_LONG, COT_CROWDED_SHORT } from '../../procurement/strategy/cot.js'
import { CLIP_ORDER } from '../../procurement/strategy/policy.js'
import { ACTION_SCORE, BACKTEST_P_MAX, MAX_TRANCHES, PARCEL_T, TRANCHE_CADENCE_DAYS, VALIDATION_CHIP_LABEL } from '../../procurement/strategy/recommend.js'
import { SEASONAL_LEAD_DAYS } from '../../procurement/strategy/seasonal.js'
import { VALUE_STALE_DAYS } from '../../procurement/strategy/value.js'
import {
  APPROVALS_CORE_IDS,
  CHAT_MAX_FULL,
  CORE_IDS,
  COVERAGE_CORE_IDS,
  DEFAULT_BUDGET_TOKENS,
  EVIDENCE_CORE_IDS,
  FUND_CHAT_BUDGET_TOKENS,
  GOVERNANCE_CORE_IDS,
  LANDED_CORE_IDS,
  OUTLOOK_CORE_IDS,
  PROCUREMENT_CORE_IDS,
  REQUIREMENTS_CORE_IDS,
  coreIdsFor,
  entriesForRoute,
  isProcurementRoute,
  normalize,
  questionMatches,
  retrieve,
} from './retrieve.js'

// Stage 10 (decision 12): the core follows the route, the route boost puts the sense shown on the
// page first, and the text stays within its budget; then the procurement glossary's statements of
// the server engine's constants, pinned to the constants themselves (the shared glossary cannot
// import server code, so these numbers are written out there, in words since Stage 12, A14).
// Stage 12 (A15): the chat (no options) gets the top three of the ranked order in full and one
// line for the rest, in about 5 KB; the Price outlook's core leads with the promotion gate (A14)
// and the Requirements page has its own core.

/** The chat's glossary at most: DEFAULT_BUDGET_TOKENS of text, a little more in UTF-8 bytes (₱, —, ≤). */
const CHAT_MAX_BYTES = 5300
const bytes = (s: string) => Buffer.byteLength(s, 'utf8')
/** The whole ranked order, every entry in full (a budget no glossary fills). */
const ranked = (q: string, route: string) => retrieve(q, route, { budgetTokens: 100_000 }).full

const PROC = new Set(GLOSSARY.filter(isProcurementEntry).map((e) => e.id))

/** The Book's and the Strategy page's tabs with a core of their own (Stage 12, G3). */
const TAB_CORES: readonly (readonly [string, readonly string[]])[] = [
  ['/procurement/book/approvals', APPROVALS_CORE_IDS],
  ['/procurement/book/governance', GOVERNANCE_CORE_IDS],
  ['/procurement/book/coverage', COVERAGE_CORE_IDS],
  ['/procurement/strategy/evidence', EVIDENCE_CORE_IDS],
  ['/procurement/strategy/landed-cost', LANDED_CORE_IDS],
]

/** A Strategy page summary in the words strategySummary writes (summaries-procurement.ts). */
const STRATEGY_SUMMARY = [
  'Strategy for Corn: lines Yellow corn; as of 2026-11-12; run #14; policy v1.',
  'Window score: value +1 (27th percentile of 48 months, real terms); gated: Seasonal window — ZC instrument walk-forward (seasonal-window strategy) failed: winRate 64 %, avg $27.95, t = 0.13 — no window counts; Validated model tilt — futures wins at h5: theta rRMSE 1.14, DM p 0.016, 97 origins; carry −1; Positioning (COT) 0.',
  'Carry (Yellow corn): Curve carry +$3.4 /t vs physical carry $4.9 /t — storing costs more than the curve pays: fix deferred paper or basis.',
  '- Mar ’27: Layer in 13,064 t via CFR basis and fix futures, medium confidence; validation: Strategy backtest: no significant saving vs ratable (p 0.91); forecast: No forecast tilt: futures wins at h5; coverage 41% → target 65%, corridor 50–85%, P10 cap 84%.',
  'Decision backtest: ladder_model saving vs ratable −82 PHP/t [−225, +17]; permutation p 0.91 over 126 circular shifts; not regime-robust.',
].join('\n')

/** A Quant Lab instrument summary in the words of the fund pages. */
const QUANT_SUMMARY = 'Gold butterfly GC.fly.0-1-2: z-score +2.1, effective z +1.8; OU half-life 8 d, tradable yes; structural pass; carry aligned; OOS passed (win rate 67%, t-stat 1.9); verdict SELL (conservative); QT rank 72; seasonal window Jun–Aug; ML model not validated.'

describe('the core follows the route (decision 12a)', () => {
  it('offers the Outlook’s, the Requirements page’s and the Book and Strategy tabs’ own cores, PROCUREMENT_CORE_IDS elsewhere under /procurement and CORE_IDS everywhere else', () => {
    for (const r of ['/procurement', '/procurement/', '/procurement/strategy', '/procurement/book', '/procurement/book/', '/procurement/report', '/procurement?asset=corn', '/procurement/outlookx', '/procurement/book/coveragex', '/procurement/strategy/evidencex']) {
      expect(isProcurementRoute(r), r).toBe(true)
      expect(coreIdsFor(r), r).toEqual(PROCUREMENT_CORE_IDS)
    }
    for (const r of ['/procurement/outlook', '/procurement/outlook#fan', '/procurement/outlook/', '/procurement/outlook/scorecard?asset=soymeal']) expect(coreIdsFor(r), r).toEqual(OUTLOOK_CORE_IDS)
    for (const r of ['/procurement/requirements', '/procurement/requirements/drivers', '/procurement/requirements?asset=corn']) expect(coreIdsFor(r), r).toEqual(REQUIREMENTS_CORE_IDS)
    // G3: the Book's and the Strategy page's tabs that show their own terms
    for (const [r, ids] of TAB_CORES) {
      expect(coreIdsFor(r), r).toEqual(ids)
      expect(coreIdsFor(`${r}?asset=soymeal#top`), r).toEqual(ids)
      expect(coreIdsFor(`${r}/`), r).toEqual(ids)
    }
    expect(APPROVALS_CORE_IDS).toEqual(['persona-doa', 'maker-checker', 'audit-chain'])
    expect(GOVERNANCE_CORE_IDS).toEqual(['persona-doa', 'audit-chain', 'p10-cap'])
    expect(EVIDENCE_CORE_IDS).toEqual(['decision-backtest', 'ratable', 'validation-chip'])
    expect(LANDED_CORE_IDS).toEqual(['landed-cost', 'modeled-figure', 'basis-procurement'])
    expect(COVERAGE_CORE_IDS).toEqual(['coverage-ladder', 'price-protected', 'p10-cap'])
    // every core id is a glossary entry of the procurement section
    for (const [, ids] of TAB_CORES) for (const id of ids) expect(PROC.has(glossaryEntry(id).id), id).toBe(true)
    for (const r of ['/', '/quant', '/quant/i/GC.fly.0-1-2', '/procurementx', '/markets/procurement', '/portfolio']) {
      expect(isProcurementRoute(r), r).toBe(false)
      expect(coreIdsFor(r), r).toEqual(CORE_IDS)
    }
    expect(PROCUREMENT_CORE_IDS).toEqual(['modeled-figure', 'coverage-ladder', 'action-rule'])
    // A14: the Outlook's core holds the promotion gate, first; every page core's entries are that page's own terms
    expect(OUTLOOK_CORE_IDS[0]).toBe('promotion-gate')
    for (const id of OUTLOOK_CORE_IDS) expect(glossaryEntry(id).pages, id).toContain('/procurement/outlook')
    for (const id of REQUIREMENTS_CORE_IDS) expect(glossaryEntry(id).pages, id).toContain('/procurement/requirements')
  })

  it('a procurement route carries its core in full and not the quant one; a fund route the reverse, its whole core in full (the fund chat’s budget, N15)', () => {
    const proc = retrieve('hello', '/procurement/strategy')
    expect(proc.full).toEqual([...PROCUREMENT_CORE_IDS])
    for (const id of CORE_IDS) expect(proc.full).not.toContain(id)
    const fund = retrieve('hello', '/quant')
    expect(fund.full.slice(0, CORE_IDS.length)).toEqual([...CORE_IDS])
    for (const id of PROCUREMENT_CORE_IDS) expect(fund.full).not.toContain(id)
    // a caller with its own budget gets the whole fund core in full too
    for (const id of CORE_IDS) expect(retrieve('hello', '/quant', { budgetTokens: 3000 }).full).toContain(id)
  })

  it('the three procurement core entries fit in full at 1,000 tokens (the window check’s budget)', () => {
    const r = retrieve('hello', '/procurement/strategy', { budgetTokens: 1000 })
    expect(r.full.slice(0, 3)).toEqual([...PROCUREMENT_CORE_IDS])
    expect(r.text.length).toBeLessThanOrEqual(4000)
  })
})

describe('the route boost (decision 12b)', () => {
  it('puts the procurement sense of carry first on a procurement route and the fund sense first elsewhere', () => {
    expect(retrieve('what is carry?', '/procurement/strategy').full[0]).toBe('carry-procurement')
    expect(retrieve('what is carry?', '/procurement/strategy/landed-cost').full[0]).toBe('carry-procurement')
    expect(retrieve('what is carry?', '/quant').full[0]).toBe('carry')
    // a route that shows neither keeps the glossary order: the fund sense first
    expect(retrieve('what is carry?', '/').full[0]).toBe('carry')
  })

  it('does the same for basis, COT and backtest', () => {
    expect(retrieve('what is the basis?', '/procurement/book').full[0]).toBe('basis-procurement')
    expect(retrieve('what is the basis?', '/quant/relative-value').full[0]).toBe('basis')
    expect(retrieve('what does the COT positioning say?', '/procurement/outlook').full[0]).toBe('cot-crowding')
    expect(retrieve('what does the COT positioning say?', '/macro').full[0]).toBe('cot')
    expect(retrieve('how does the backtest work?', '/procurement/strategy/evidence').full[0]).toBe('decision-backtest')
    expect(retrieve('how does the backtest work?', '/quant/backtest').full[0]).toBe('backtest')
  })

  it('keeps the procurement sense on a procurement page that lists neither entry, and the fund sense on a fund page that lists neither', () => {
    // carry-procurement and decision-backtest list only the Strategy page, cot-crowding the Outlook and the Strategy
    for (const r of ['/procurement', '/procurement/book', '/procurement/outlook', '/procurement/requirements/drivers']) expect(questionMatches('what is carry?', r)[0], r).toBe('carry-procurement')
    expect(questionMatches('how does the backtest work?', '/procurement/outlook')[0]).toBe('decision-backtest')
    expect(questionMatches('what does the COT positioning say?', '/procurement/book')[0]).toBe('cot-crowding')
    for (const r of ['/', '/settings', '/data']) expect(questionMatches('what is carry?', r)[0], r).toBe('carry')
    // a fund route listing no matched entry still ranks the fund's entries before procurement's generic words
    const top = questionMatches('should I wait or buy now? what is the cover?', '/settings')
    expect(top[0]).toBe('verdict')
    expect(top.slice(1)).toEqual(expect.arrayContaining(['action-rule', 'coverage-ladder']))
  })

  it('keeps a follow-up on the procurement sense through the history', () => {
    const r = retrieve('and how is it computed?', '/procurement/strategy', { history: ['what is carry?'] })
    expect(r.full[0]).toBe('carry-procurement')
  })

  it('a strategy page summary fills the question slots with procurement entries', () => {
    const top = questionMatches(STRATEGY_SUMMARY, '/procurement/strategy', { maxQuestionMatches: 3 })
    expect(top).toHaveLength(3)
    for (const id of top) expect(PROC.has(id), id).toBe(true)
  })

  it('a quant page summary never gives a question slot to a procurement entry', () => {
    const top = questionMatches(QUANT_SUMMARY, '/quant/i/GC.fly.0-1-2', { maxQuestionMatches: 5 })
    expect(top).toHaveLength(5)
    for (const id of top) expect(PROC.has(id), id).toBe(false)
  })

  it('the analyst’s retrieval on a procurement page leads with procurement entries', () => {
    const r = retrieve(STRATEGY_SUMMARY, '/procurement/strategy', { budgetTokens: 1200, maxQuestionMatches: 3 })
    expect(r.full.length).toBeGreaterThan(0)
    for (const id of r.full) expect(PROC.has(id), id).toBe(true)
    expect(r.text.length).toBeLessThanOrEqual(1200 * 4)
  })
})

const FUND_ROUTES = ['/', '/quant', '/quant/seasonality', '/quant/backtest', '/quant/relative-value', '/quant/i/GC.fly.0-1-2', '/markets', '/markets/curve', '/macro', '/portfolio', '/investor', '/intelligence', '/data', '/settings']
const PROC_ROUTES = ['/procurement', '/procurement/requirements', '/procurement/requirements/drivers', '/procurement/outlook', '/procurement/outlook/scorecard', '/procurement/strategy', '/procurement/strategy/landed-cost', '/procurement/book', '/procurement/book/approvals', '/procurement/report']
// words only one section aliases (the procurement ones sit inside fund phrases: 'ou gate', 'validation status', 'avoid override'), and shared words
const QUESTIONS = [
  'why did the gate fail?', 'what does validation mean?', 'why does it say wait?', 'how much confidence should I have?', 'is this demo data?', 'what does the Modeled chip mean?',
  'what is the strip?', 'what does the percentile mean?', 'what does crowded long mean?', 'what is the p-value?', 'what does the signal say?', 'what is the score?', 'how is the sizing decided?',
  'what regime are we in?', 'how does this page work?', 'what is carry?', 'what is the seasonal window?', 'what is the benchmark?', 'hello', STRATEGY_SUMMARY, QUANT_SUMMARY,
]

describe('the section rule: a match from the other section comes after the core and the route’s entries', () => {
  it('on a fund page, a word only procurement aliases never leads and never crowds out the fund core or the route’s entries', () => {
    const r = retrieve('why did the gate fail?', '/quant/i/GC.fly.0-1-2')
    expect(r.full[0]).not.toBe('promotion-gate')
    expect(r.full.slice(0, CORE_IDS.length)).toEqual([...CORE_IDS])
    // the asked procurement term still comes — in full after every entry of the page's own, or as a line after theirs
    const own = [...CORE_IDS, ...entriesForRoute('/quant/i/GC.fly.0-1-2').slice(0, 3)]
    if (r.full.includes('promotion-gate')) for (const id of own.filter((x) => r.full.includes(x))) expect(r.full.indexOf('promotion-gate')).toBeGreaterThan(r.full.indexOf(id))
    else {
      expect(r.brief).toContain('promotion-gate')
      for (const id of own.filter((x) => r.brief.includes(x))) expect(r.brief.indexOf('promotion-gate')).toBeGreaterThan(r.brief.indexOf(id))
    }
    for (const [route, q] of [
      ['/quant/i/GC.fly.0-1-2', 'why did the gate fail?'],
      ['/markets', 'what does the Modeled chip mean?'],
      ['/markets/curve', 'what is the strip?'],
      ['/macro', 'what does the percentile mean?'],
      ['/macro', 'what does crowded long mean?'],
      ['/intelligence', 'what does validation mean?'],
      ['/intelligence', 'how much confidence should I have?'],
      ['/', 'is this demo data?'],
      ['/quant', 'why does it say wait?'],
    ] as const) {
      const { full, brief } = retrieve(q, route)
      expect(PROC.has(full[0]), `${route} '${q}': ${full[0]}`).toBe(false)
      // the fund's own full texts first (a procurement entry in full only after every one of them: the fund chat's budget
      // has the room, N15); the core and the route's entries all come, in full or as one line
      const lastFund = Math.max(...full.map((id, i) => (PROC.has(id) ? -1 : i)))
      full.forEach((id, i) => {
        if (PROC.has(id)) expect(i, `${route} '${q}': ${id}`).toBeGreaterThan(lastFund)
      })
      for (const id of [...CORE_IDS, ...entriesForRoute(route).slice(0, 3)]) expect([...full, ...brief], `${route} '${q}'`).toContain(id)
      // and with room for every ranked entry, the procurement word's entry still comes after them all
      const all = ranked(q, route)
      const own = [...CORE_IDS, ...entriesForRoute(route).slice(0, 3)]
      for (const id of all.filter((x) => PROC.has(x))) expect(all.indexOf(id), `${route} '${q}' ${id}`).toBeGreaterThan(Math.max(...own.map((x) => all.indexOf(x))))
    }
  })

  it('on a procurement page, a word only the fund aliases never leads and never crowds out the page’s core or the route’s entries', () => {
    for (const [route, q, fund] of [
      ['/procurement/outlook/scorecard', 'what is the p-value?', 'ml-gate'],
      ['/procurement/strategy', 'what does the signal say?', 'ml-gate'],
      ['/procurement/strategy', 'what is the score?', 'tiers'],
      ['/procurement/strategy', 'how is the sizing decided?', 'kelly'],
      ['/procurement/outlook', 'what regime are we in?', 'regimes'],
      ['/procurement', 'how does this page work?', 'platform'],
    ] as const) {
      const { full, brief } = retrieve(q, route)
      expect(full, `${route} '${q}'`).toEqual([...coreIdsFor(route)])
      const own = [...coreIdsFor(route), ...entriesForRoute(route).slice(0, 3)]
      for (const id of own) expect([...full, ...brief], `${route} '${q}'`).toContain(id)
      // the fund entry the word matched never takes a full text: it comes as a one-line definition after the page's own,
      // and with room for every ranked entry, after the page's own too
      expect(full, `${route} '${q}'`).not.toContain(fund)
      expect(brief, `${route} '${q}'`).toContain(fund)
      for (const id of own.filter((x) => brief.includes(x))) expect(brief.indexOf(fund), `${route} '${q}' ${id}`).toBeGreaterThan(brief.indexOf(id))
      const all = ranked(q, route)
      expect(all.indexOf(fund), `${route} '${q}'`).toBeGreaterThan(Math.max(...own.map((id) => all.indexOf(id))))
    }
  })

  it('gives back the route entries an out-of-section sense used to crowd out', () => {
    const relativeValue = retrieve('what is carry?', '/quant/relative-value')
    expect(relativeValue.full[0]).toBe('carry')
    expect([...relativeValue.full, ...relativeValue.brief]).toEqual(expect.arrayContaining(['basis', 'zscore']))
    expect(relativeValue.full).not.toContain('carry-procurement')
    expect(ranked('what is carry?', '/quant/relative-value')).toEqual(expect.arrayContaining(['carry', 'basis', 'zscore']))
    // the macro page's own entries come before the procurement sense of the shared words, in full with room; in the chat's
    // budget the long seasonality text and the core leave room for a few lines only, and the procurement sense never
    // takes a line ahead of them
    const macro = retrieve('what is the seasonal window?', '/macro')
    expect(macro.full[0]).toBe('seasonality')
    const macroAll = ranked('what is the seasonal window?', '/macro')
    for (const id of ['cot', 'macro']) expect(macroAll.indexOf(id), id).toBeLessThan(macroAll.indexOf('action-rule'))
    expect(macro.full).not.toContain('action-rule')
    for (const id of ['cot', 'macro'].filter((x) => macro.brief.includes(x))) expect(macro.brief.indexOf(id)).toBeLessThan(macro.brief.includes('action-rule') ? macro.brief.indexOf('action-rule') : Infinity)
    const curve = retrieve('what is carry?', '/markets/curve')
    expect(curve.full[0]).toBe('carry')
    expect([...curve.full, ...curve.brief]).toEqual(expect.arrayContaining(['carry', 'calendar', 'ratio']))
    // the procurement sense comes after the page's own, in full (the fund chat's room) or as a line
    const pos = (id: string): number => (curve.full.includes(id) ? curve.full.indexOf(id) : curve.brief.includes(id) ? curve.full.length + curve.brief.indexOf(id) : Number.POSITIVE_INFINITY)
    expect(pos('carry-procurement')).toBeGreaterThan(Math.max(pos('calendar'), pos('ratio')))
    expect(Math.max(pos('calendar'), pos('ratio'))).toBeLessThan(Number.POSITIVE_INFINITY)
    // at the analyst's budget (where the fund core alone does not fit whole) a procurement-only word changes nothing ahead of it
    const analyst = { budgetTokens: 1200, maxQuestionMatches: 3 }
    const unmatched = retrieve('hello', '/quant', analyst).full
    for (const q of ['why did the gate fail?', 'what does validation mean?', 'is this demo data?']) expect(retrieve(q, '/quant', analyst).full.slice(0, unmatched.length), q).toEqual(unmatched)
  })

  it('lists the route’s section first in full, on every route, question and budget', () => {
    for (const route of [...FUND_ROUTES, ...PROC_ROUTES])
      for (const q of QUESTIONS)
        for (const opts of [{}, { budgetTokens: 1200, maxQuestionMatches: 3 }, { budgetTokens: 1000 }]) {
          const own = retrieve(q, route, opts).full.map((id) => PROC.has(id) === isProcurementRoute(route))
          const firstOther = own.indexOf(false)
          expect(firstOther < 0 || !own.slice(firstOther).some(Boolean), `${route} '${q.slice(0, 40)}' ${JSON.stringify(opts)}`).toBe(true)
        }
  })

  it('still answers an explicitly asked term of the other section: in full when the budget allows, else as the first definition', () => {
    // a caller with room (its own budget): in full, after the page's own
    const ppv = retrieve('what is PPV?', '/quant', { budgetTokens: 3000 })
    expect(ppv.full).toContain('ppv')
    expect(ppv.full.indexOf('ppv')).toBe(ppv.full.length - 1)
    const ou = retrieve('what is the OU half-life?', '/procurement/strategy', { budgetTokens: 3000 })
    expect(ou.full).toContain('ou')
    expect(ou.full.slice(0, PROCUREMENT_CORE_IDS.length)).toEqual([...PROCUREMENT_CORE_IDS])
    // the chat's three full texts are the page's own: the asked term gets its line right after the page's own lines
    const afterOwn = (r: { brief: string[] }, route: string, id: string) => {
      const own = [...coreIdsFor(route), ...entriesForRoute(route).slice(0, 3)].filter((x) => r.brief.includes(x))
      expect(r.brief, `${route} ${id}`).toContain(id)
      for (const x of own) expect(r.brief.indexOf(id), `${route} ${id} after ${x}`).toBeGreaterThan(r.brief.indexOf(x))
    }
    // N15: the chat on a fund route keeps the budget it had — the same as a caller's 3,000 tokens
    expect(retrieve('what is PPV?', '/quant')).toEqual(ppv)
    const chatOu = retrieve('what is the OU half-life?', '/procurement/strategy')
    expect(chatOu.full).toEqual([...PROCUREMENT_CORE_IDS])
    afterOwn(chatOu, '/procurement/strategy', 'ou')
    // the carry signal on a fund route: never ahead of the page's own, in full or as a line
    const carry = retrieve('what is the carry signal?', '/quant')
    const ownQuant = [...CORE_IDS, ...entriesForRoute('/quant').slice(0, 3)]
    if (carry.full.includes('carry-procurement')) for (const id of ownQuant.filter((x) => carry.full.includes(x))) expect(carry.full.indexOf('carry-procurement'), id).toBeGreaterThan(carry.full.indexOf(id))
    else {
      afterOwn(carry, '/quant', 'carry-procurement')
      expect(carry.text).toContain(`- **${glossaryEntry('carry-procurement').term}**: `)
    }
  })

  it('answers "Ask about this" with the asked entry first, on every page that lists it and on a tab under it', () => {
    // the prompt askPrompt (src/features/assistant/context.ts) sends
    const ask = (term: string) => `Explain ${term} in the context of what I'm looking at.`
    for (const e of GLOSSARY)
      for (const page of e.pages)
        for (const route of page === '/' ? ['/'] : [page, `${page}/some-tab`]) {
          expect(questionMatches(ask(e.term), route)[0], `${route} ${e.id}`).toBe(e.id)
          expect(retrieve(ask(e.term), route).full, `${route} ${e.id}`).toContain(e.id)
        }
  })
})

describe('procurement words the fund vocabulary used to take (multi-word aliases, no new shared alias)', () => {
  it('the benchmark: the futures benchmark on the Outlook, ratable on the Strategy page, the risk ratios on the Portfolio', () => {
    expect(retrieve('what is the benchmark?', '/procurement/outlook').full[0]).toBe('futures-benchmark')
    expect(retrieve('what is the benchmark?', '/procurement/strategy').full.slice(0, 2)).toEqual(['ratable', 'futures-benchmark'])
    expect(retrieve('does the model beat the benchmark?', '/procurement/outlook/scorecard').full[0]).toBe('futures-benchmark')
    expect(retrieve('what is the benchmark?', '/portfolio').full[0]).toBe('risk-ratios')
  })

  it('tariffs, premiums and discounts on the landed-cost tab', () => {
    for (const q of ['what tariff applies to corn?', 'what is the corn tariff?', 'what are the tariff rates for sugar?']) {
      const full = retrieve(q, '/procurement/strategy/landed-cost').full
      expect(full[0], q).toBe('mav-quota')
      // the fund's tariff episode never takes one of the chat's full texts there, and with room it comes after the page's own
      expect(full, q).not.toContain('regimes')
      const all = ranked(q, '/procurement/strategy/landed-cost')
      expect(all.indexOf('regimes'), q).toBeGreaterThan(all.indexOf('action-rule'))
    }
    expect(retrieve('what is the tariff episode?', '/quant').full[0]).toBe('regimes')
    for (const q of ['what is the refining premium?', 'what is the domestic corn discount?']) expect(retrieve(q, '/procurement/strategy/landed-cost').full[0], q).toBe('landed-cost')
  })

  it('models, tests, the fan, hedged shares and who executes', () => {
    expect(retrieve('which model is used?', '/procurement/outlook').full[0]).toBe('promotion-gate')
    expect(retrieve('which model is used?', '/intelligence').full[0]).toBe('ml-gate')
    expect(retrieve('what is the DM p-value?', '/procurement/outlook/scorecard').full[0]).toBe('diebold-mariano')
    expect(retrieve('is the fan calibrated?', '/procurement/outlook').full[0]).toBe('crps')
    expect(retrieve('what is the hedged share?', '/procurement/book').full[0]).toBe('hedge-ceiling')
    expect(retrieve('who can execute the trade?', '/procurement/book/approvals').full[0]).toBe('persona-doa')
  })
})

describe('the budget', () => {
  it('never lets the text exceed the budget, the "Other terms" header included', () => {
    for (const route of ['/', '/quant', '/portfolio', '/procurement', '/procurement/strategy', '/procurement/outlook/scorecard']) {
      for (const tokens of [150, 400, 1000, 1200, 3000]) {
        for (const q of ['hello', 'what is carry?', STRATEGY_SUMMARY, QUANT_SUMMARY]) {
          const r = retrieve(q, route, { budgetTokens: tokens })
          expect(r.text.length, `${route} ${tokens}`).toBeLessThanOrEqual(tokens * 4)
        }
      }
    }
  })

  it('lists the route’s own terms first, then the procurement definitions first on a procurement route and the glossary order elsewhere', () => {
    const order = GLOSSARY.map((e) => e.id)
    const inGlossaryOrder = (ids: string[]) => [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    const proc = retrieve('hello', '/procurement', { budgetTokens: 6000 })
    const firstFund = proc.brief.findIndex((id) => !PROC.has(id))
    expect(firstFund).toBeGreaterThan(0)
    expect(proc.brief.slice(firstFund).every((id) => !PROC.has(id))).toBe(true)
    const fund = retrieve('hello', '/quant', { budgetTokens: 6000 })
    const onRoute = new Set(entriesForRoute('/quant'))
    const firstOff = fund.brief.findIndex((id) => !onRoute.has(id))
    expect(firstOff).toBeGreaterThan(0)
    expect(fund.brief.slice(firstOff).every((id) => !onRoute.has(id))).toBe(true)
    expect(fund.brief.slice(0, firstOff)).toEqual(inGlossaryOrder(fund.brief.slice(0, firstOff)))
    expect(fund.brief.slice(firstOff)).toEqual(inGlossaryOrder(fund.brief.slice(firstOff)))
    // on a procurement tab the page's own terms (the Outlook's) come before the Overview's and the Strategy page's
    const outlook = retrieve('hello', '/procurement/outlook', { budgetTokens: 6000 })
    const own = new Set(GLOSSARY.filter((e) => e.pages.includes('/procurement/outlook')).map((e) => e.id))
    const firstNotOwn = outlook.brief.findIndex((id) => !own.has(id))
    expect(firstNotOwn).toBeGreaterThan(0)
    expect(outlook.brief.slice(firstNotOwn).some((id) => own.has(id))).toBe(false)
  })

  it('reads the route without its query, hash or trailing slash', () => {
    expect(entriesForRoute('/procurement/strategy?asset=corn#rec-12')).toEqual(entriesForRoute('/procurement/strategy'))
    expect(entriesForRoute('/procurement/')).toEqual(entriesForRoute('/procurement'))
  })
})

describe('the chat’s glossary (Stage 12, A15): under /procurement the top three in full, one line for the rest, about 5 KB', () => {
  it('keeps the fund routes’ chat budget as it was (N15): every ranked entry that fits within about 12 KB in full, on every fund route and question', () => {
    expect(FUND_CHAT_BUDGET_TOKENS).toBe(3000)
    for (const route of FUND_ROUTES)
      for (const q of QUESTIONS) {
        const where = `${route} '${q.slice(0, 40)}'`
        const chat = retrieve(q, route)
        // the chat on a fund route is exactly a caller's 3,000-token budget: no cap on the full texts
        expect(chat, where).toEqual(retrieve(q, route, { budgetTokens: FUND_CHAT_BUDGET_TOKENS }))
        expect(chat.text.length, where).toBeLessThanOrEqual(FUND_CHAT_BUDGET_TOKENS * 4)
      }
    // the fund core in full on every fund route (it was cut to three under the procurement chat's budget)
    for (const route of FUND_ROUTES) for (const id of CORE_IDS) expect(retrieve('hello', route).full, `${route} ${id}`).toContain(id)
    expect(retrieve('hello', '/quant').full.length).toBeGreaterThan(CHAT_MAX_FULL)
  })

  it('gets the Book’s and the Strategy page’s tabs their own terms in full for a generic question (G3)', () => {
    for (const [route, ids] of TAB_CORES)
      for (const r of [route, `${route}?asset=soymeal`]) {
        const g = retrieve('Explain what I am seeing', r)
        expect(g.full, r).toEqual([...ids])
        expect(bytes(g.text), r).toBeLessThanOrEqual(CHAT_MAX_BYTES)
        for (const id of ids) expect(g.text, `${r} ${id}`).toContain(`### ${glossaryEntry(id).term}\n`)
      }
    // the Positions tab and the Windows & actions tab keep the procurement core
    expect(retrieve('Explain what I am seeing', '/procurement/book').full).toEqual([...PROCUREMENT_CORE_IDS])
    expect(retrieve('Explain what I am seeing', '/procurement/strategy').full).toEqual([...PROCUREMENT_CORE_IDS])
  })

  it('gives the top of the ranked order in full, at most three, within the chat budget, on every procurement route and question', () => {
    expect(CHAT_MAX_FULL).toBe(3)
    for (const route of [...PROC_ROUTES, ...TAB_CORES.map(([r]) => r)])
      for (const q of QUESTIONS) {
        const r = retrieve(q, route)
        const all = ranked(q, route)
        const where = `${route} '${q.slice(0, 40)}'`
        expect(r.full.length, where).toBeLessThanOrEqual(CHAT_MAX_FULL)
        expect(r.full.length, where).toBeGreaterThan(0)
        expect(r.text.length, where).toBeLessThanOrEqual(DEFAULT_BUDGET_TOKENS * 4)
        expect(bytes(r.text), where).toBeLessThanOrEqual(CHAT_MAX_BYTES)
        // the full texts are the ranked order's first entries (none of these questions brings one too long to fit)
        expect(r.full, where).toEqual(all.slice(0, r.full.length))
        // and one line for the rest of it: what the full texts left out comes, in its order, before any other definition
        const rest = all.filter((id) => !r.full.includes(id))
        const restLines = r.brief.filter((id) => rest.includes(id))
        expect(restLines, where).toEqual(rest.filter((id) => restLines.includes(id)))
        expect(r.brief.slice(0, restLines.length), where).toEqual(restLines)
        // the first line of that rest is the first one tried: it is missing only when the full texts left no room for it
        // (three long full texts can fill the budget; the cap wins)
        if (rest.length && r.text.length <= DEFAULT_BUDGET_TOKENS * 4 - 400) expect(r.brief, where).toContain(rest[0])
      }
  })

  it('skips a ranked entry too long for what is left (a later one that fits may take its place) and gives the skipped ones a line', () => {
    // the window check (2.8 KB) and the action rule (1.8 KB) leave no room for the coverage ladder after the Modeled entry
    const r = retrieve('is this window aligned? should we wait or layer in?', '/procurement/strategy')
    expect(r.full.slice(0, 2)).toEqual(['window-check', 'action-rule'])
    expect(r.full.length).toBeLessThanOrEqual(CHAT_MAX_FULL)
    expect(bytes(r.text)).toBeLessThanOrEqual(CHAT_MAX_BYTES)
    for (const id of ['modeled-figure', 'coverage-ladder'].filter((x) => !r.full.includes(x))) expect(r.brief, id).toContain(id)
  })

  it('the user’s example: soybean meal on the Price outlook gets the gate, the benchmark and the figure states in full, the page’s scores as lines', () => {
    for (const q of ['Explain what I am seeing', 'Where does the soybean meal price fan go over the next 3 to 6 months?', 'Does the soybean meal forecast beat the futures benchmark?']) {
      const r = retrieve(q, '/procurement/outlook')
      expect(r.full, q).toEqual(expect.arrayContaining(['promotion-gate', 'futures-benchmark']))
      expect(r.brief, q).toEqual(expect.arrayContaining(['crps', 'diebold-mariano', 'track-record']))
      expect(bytes(r.text), q).toBeLessThanOrEqual(CHAT_MAX_BYTES)
      // the full texts say the rules in words: no code reference reaches the chat
      expect(r.text, q).not.toMatch(/\.ts\b|\.py\b|[A-Z]+_[A-Z_]+|npm run|\/api\//)
    }
    expect(retrieve('Explain what I am seeing', '/procurement/outlook/scorecard').full).toEqual([...OUTLOOK_CORE_IDS])
    // the Requirements page: its own terms in full, not the ladder and the action rule it does not show
    for (const r of ['/procurement/requirements', '/procurement/requirements/drivers']) expect(retrieve('Explain what I am seeing', r).full, r).toEqual([...REQUIREMENTS_CORE_IDS])
  })

  it('a caller with its own budget (the analyst, the window check) keeps every ranked entry that fits in full, unless it caps them', () => {
    const roomy = retrieve('hello', '/procurement/strategy', { budgetTokens: 3000 })
    expect(roomy.full.length).toBeGreaterThan(CHAT_MAX_FULL)
    expect(roomy.full.slice(0, 3)).toEqual([...PROCUREMENT_CORE_IDS])
    expect(retrieve('hello', '/procurement/strategy', { budgetTokens: 3000, maxFull: 2 }).full).toEqual(roomy.full.slice(0, 2))
    expect(retrieve('hello', '/procurement/strategy', { maxFull: 1 }).full).toEqual(['modeled-figure'])
    // the analyst's budget on the Outlook carries the promotion gate in full
    expect(retrieve('Price outlook for Soybean meal: promotion gate Not validated; futures wins', '/procurement/outlook', { budgetTokens: 1200, maxQuestionMatches: 3 }).full).toContain('promotion-gate')
  })

  it('lets the approval words reach the delegation of authority (A14)', () => {
    expect(retrieve('Can I approve the soybean meal item in the queue?', '/procurement/book/approvals').full[0]).toBe('persona-doa')
    expect(questionMatches('what happens to this approval?', '/procurement/book/approvals')[0]).toBe('persona-doa')
    expect(questionMatches('who has to approve it?', '/procurement/book')[0]).toBe('persona-doa')
  })
})

describe('procurement aliases shared with fund entries', () => {
  it('are exactly the intended senses (carry, basis, COT, seasonality, backtest), compared as retrieval reads them', () => {
    const keys = (id: string) => {
      const e = glossaryEntry(id)
      return [e.term, ...e.aliases].map((a) => normalize(a).trim())
    }
    const shared: string[] = []
    for (const p of GLOSSARY.filter(isProcurementEntry))
      for (const f of GLOSSARY.filter((e) => !isProcurementEntry(e))) for (const k of new Set(keys(p.id))) if (keys(f.id).includes(k)) shared.push(`${k}: ${p.id} ~ ${f.id}`)
    expect(shared.sort()).toEqual(
      [
        'backtest: decision-backtest ~ backtest',
        'basis: basis-procurement ~ basis',
        'carry: carry-procurement ~ carry',
        'cot: cot-crowding ~ cot',
        'managed money: cot-crowding ~ cot',
        'positioning: cot-crowding ~ cot',
        'seasonal window: action-rule ~ seasonality',
      ].sort(),
    )
  })
})

describe('the procurement glossary states the server engine’s constants', () => {
  const text = (id: string) => {
    const e = glossaryEntry(id)
    return [e.short, e.body, e.more ?? ''].join('\n')
  }
  const grp = (x: number) => x.toLocaleString('en-US')
  const rate = (id: string) => TARIFF_ROWS.find((r) => r.id === id)!.ratePct

  it('the action rule (recommend.ts, policy.ts, seasonal.ts)', () => {
    expect(ACTION_SCORE).toBe(1)
    expect(text('action-rule')).toContain(`S ≥ ${ACTION_SCORE}`)
    expect(text('action-rule')).toContain(`S ≤ −${ACTION_SCORE}`)
    expect(text('action-rule')).toContain(`at a window score of ±${ACTION_SCORE}`)
    expect(TRANCHE_CADENCE_DAYS).toBe(7)
    expect(text('action-rule')).toContain('a week apart')
    expect(text('action-rule')).toContain(`at most ${MAX_TRANCHES}`)
    // the clip order in the words the cards use
    const CLIP_WORDS: Record<(typeof CLIP_ORDER)[number], string> = { max: 'max', p10cap: 'P10 cap', min: 'min', authority: 'authority', liquidity: 'liquidity', margin: 'margin', value_restrict: 'value restrict', release_blackout: 'release blackout' }
    expect(text('action-rule')).toContain(`Clips, in order: ${CLIP_ORDER.map((c) => CLIP_WORDS[c]).join(' → ')}`)
    expect(text('action-rule')).toContain(`within ${SEASONAL_LEAD_DAYS} days`)
    expect(text('action-rule')).toContain(`counts from ${SEASONAL_LEAD_DAYS} days before it opens`)
    // the parcel a tranche is sized on
    expect(PARCEL_T.feed_wheat).toBe(PARCEL_T.milling_wheat)
    expect(new Set([PARCEL_T.sugar, PARCEL_T.molasses, PARCEL_T.ethanol, PARCEL_T.malt]).size).toBe(1)
    expect(text('action-rule')).toContain(`corn ${grp(PARCEL_T.corn)} t, wheat ${grp(PARCEL_T.milling_wheat)} t, soybean meal ${grp(PARCEL_T.soymeal)} t, other lines ${grp(PARCEL_T.sugar)} t`)
  })

  it('value, carry and positioning (value.ts, covariates.ts, carry.ts, cot.ts)', () => {
    expect(text('value-percentile')).toContain(`more than ${VALUE_STALE_DAYS} days old`)
    expect(text('value-percentile')).toContain(`a settle older than ${VALUE_STALE_DAYS} days gates the signal`)
    expect(text('value-percentile')).toContain(`${macroLagDays('CPIAUCSL')} days after its date`)
    expect(text('value-percentile')).toContain(`the deflator is US CPI, usable ${macroLagDays('CPIAUCSL')} days after its date`)
    expect(text('carry-procurement')).toContain(`within ${CARRY_NEUTRAL_BAND * 100} % of physical carry`)
    expect(text('carry-procurement')).toContain(`|spread − physical carry| ≤ ${CARRY_NEUTRAL_BAND} × |physical carry|`)
    expect(text('carry-procurement')).toContain(`≤ ${CARRY_FLAT_EPS} × c0`)
    expect(text('cot-crowding')).toContain(`≤ ${COT_CROWDED_SHORT})`)
    expect(text('cot-crowding')).toContain(`(≥ ${COT_CROWDED_LONG})`)
    expect(text('cot-crowding')).toContain(`The thresholds ${COT_CROWDED_SHORT} (crowded short) and ${COT_CROWDED_LONG} (crowded long) are inclusive`)
  })

  it('the decision backtest and the validation chip (backtest/engine.ts, recommend.ts)', () => {
    const t = text('decision-backtest')
    expect(t).toContain(`${grp(BOOTSTRAP_DRAWS)} draws`)
    expect(t).toContain(`${BLOCK_MONTHS}-month moving-block bootstrap`)
    expect(t).toContain(`by at least ${MIN_SHIFT_MONTHS} months`)
    expect(t).toContain(`Under ${MIN_DELIVERY_MONTHS} delivery months`)
    expect(t).toContain(`p < ${BACKTEST_P_MAX.toFixed(2)}`)
    expect(t).toContain(
      `Seed ${BACKTEST_SEED}; ${grp(BOOTSTRAP_DRAWS)} bootstrap draws in ${BLOCK_MONTHS}-month blocks; circular shifts of at least ${MIN_SHIFT_MONTHS} months (n − ${2 * MIN_SHIFT_MONTHS - 1} shifts over n months); at least ${MIN_DELIVERY_MONTHS} delivery months`,
    )
    expect(t).toContain(`$${COMMISSION_USD_PER_LOT} commission per lot`)
    expect(t).toContain(`a physical premium of $${PHYSICAL_PREMIUM_USD_T}/t (modeled)`)
    expect([...BACKTEST_RUN_LINES]).toEqual(['corn', 'milling_wheat', 'feed_wheat', 'soymeal'])
    expect(t).toContain('Corn, milling wheat, feed wheat and soybean meal are backtested')
    expect(text('validation-chip')).toContain(`p is below ${BACKTEST_P_MAX}`)
    expect(text('validation-chip')).toContain(`below ${BACKTEST_P_MAX.toFixed(2)}`)
    // the label the card prints, as the engine writes it
    expect(text('validation-chip')).toContain(`labelled '${VALIDATION_CHIP_LABEL}'`)
  })

  it('cost at risk (risk.ts)', () => {
    const t = text('cfar')
    expect([...RISK_FACTORS]).toEqual(['corn', 'wheat', 'soymeal', 'sugar', 'barley', 'basis', 'usdphp', 'audphp'])
    expect(t).toContain('the corn, wheat, soybean meal, sugar and barley prices, the FOB basis, USD/PHP and AUD/PHP')
    expect(t).toContain(`${grp(DEFAULT_PATHS)} paths, seed ${DEFAULT_SEED}, a horizon of at most ${MAX_HORIZON_MONTHS} months`)
    expect(t).toContain(`at least ${MIN_OBSERVATIONS} monthly observations`)
  })

  it('governance, the pool, quotas, prices and track records (requirements.ts, coverage.ts, reference-data.ts, landedCost.ts, decisions.ts)', () => {
    const who = OVERRIDE_PERSONAS.map((p) => PERSONA_LABEL[p])
    expect(new Set(who)).toEqual(new Set(['CFO', 'Head of Procurement']))
    for (const id of ['modeled-figure', 'persona-doa']) expect(text(id)).toContain('the CFO or the Head of Procurement')
    expect(text('me-switch')).toContain(`The species mix is poultry ${SPECIES_MIX.poultry} / swine ${SPECIES_MIX.swine}`)
    const mav = text('mav-quota')
    expect(mav).toContain(`corn pays ${rate('corn_mfn_in_eo62')} % in-quota and ${rate('corn_mfn_out_eo62')} % out-quota, reverting to ${rate('corn_mfn_in_2029')} % and ${rate('corn_mfn_out_2029')} % from 1 January 2029`)
    expect(mav).toContain(`sugar pays ${rate('sugar_mfn_in')} % and ${rate('sugar_mfn_out')} %, or ${rate('sugar_atiga')} % from an ASEAN origin`)
    const eo129 = POLICY_EVENTS.find((e) => e.id === 'eo129_mav_2026')!.value as { mavT: number; baselineT: number }
    expect(mav).toContain(`${grp(eo129.mavT)} t for 2026 only`)
    expect(mav).toContain(`baseline ${grp(eo129.baselineT)} t`)
    expect(text('landed-cost')).toContain(`(−${grp(Math.abs(DEFAULT_DOMESTIC_DISCOUNT_PHP_T))} PHP/t)`)
    expect(text('landed-cost')).toContain(`(${grp(DEFAULT_REFINING_PREMIUM_PHP_T)} PHP/t)`)
    expect(text('sra-millsite')).toContain(`the refining premium is ${grp(DEFAULT_REFINING_PREMIUM_PHP_T)} PHP/t (modeled)`)
    expect(text('track-record')).toContain(`n of ${MIN_SCORED_DECISIONS} decisions scored`)
    expect(text('track-record')).toContain(`until ${MIN_SCORED_DECISIONS} are scored`)
  })

  it('the Python pipeline’s benchmark and MASE constants (ml/procurement)', () => {
    const constant = (file: string, name: string) => Number(new RegExp(`^${name} = (\\d+)`, 'm').exec(readFileSync(new URL(`../../../ml/procurement/${file}`, import.meta.url), 'utf8'))?.[1])
    const minPast = constant('benchmarks.py', 'MIN_PAST_ERRORS')
    expect(minPast).toBeGreaterThan(0)
    expect(text('futures-benchmark')).toContain(`with fewer than ${minPast} of them`)
    expect(text('futures-benchmark')).toContain(`from at least ${minPast} past errors`)
    const season = constant('score.py', 'MASE_SEASON')
    expect(season).toBeGreaterThan(0)
    expect(text('mase')).toContain(`m = ${season} (the season length`)
    expect(text('mase')).toContain(`the value ${season} months earlier`)
  })
})
