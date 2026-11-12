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
import { ACTION_SCORE, BACKTEST_P_MAX, MAX_TRANCHES, TRANCHE_CADENCE_DAYS } from '../../procurement/strategy/recommend.js'
import { SEASONAL_LEAD_DAYS } from '../../procurement/strategy/seasonal.js'
import { VALUE_STALE_DAYS } from '../../procurement/strategy/value.js'
import { CORE_IDS, PROCUREMENT_CORE_IDS, coreIdsFor, entriesForRoute, isProcurementRoute, normalize, questionMatches, retrieve } from './retrieve.js'

// Stage 10 (decision 12): the core follows the route, the route boost puts the sense shown on the
// page first, and the text stays within its budget; then the procurement glossary's statements of
// the server engine's constants, pinned to the constants themselves (the shared glossary cannot
// import server code, so these numbers are written out there).

const PROC = new Set(GLOSSARY.filter(isProcurementEntry).map((e) => e.id))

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
  it('offers PROCUREMENT_CORE_IDS under /procurement and CORE_IDS everywhere else', () => {
    for (const r of ['/procurement', '/procurement/', '/procurement/strategy', '/procurement/strategy/landed-cost', '/procurement/book/coverage', '/procurement/report', '/procurement?asset=corn', '/procurement/outlook#fan']) {
      expect(isProcurementRoute(r), r).toBe(true)
      expect(coreIdsFor(r), r).toEqual(PROCUREMENT_CORE_IDS)
    }
    for (const r of ['/', '/quant', '/quant/i/GC.fly.0-1-2', '/procurementx', '/markets/procurement', '/portfolio']) {
      expect(isProcurementRoute(r), r).toBe(false)
      expect(coreIdsFor(r), r).toEqual(CORE_IDS)
    }
    expect(PROCUREMENT_CORE_IDS).toEqual(['modeled-figure', 'coverage-ladder', 'action-rule'])
  })

  it('a procurement route carries the procurement core in full and not the quant one; a fund route the reverse', () => {
    const proc = retrieve('hello', '/procurement/strategy')
    for (const id of PROCUREMENT_CORE_IDS) expect(proc.full).toContain(id)
    for (const id of CORE_IDS) expect(proc.full).not.toContain(id)
    const fund = retrieve('hello', '/quant')
    for (const id of CORE_IDS) expect(fund.full).toContain(id)
    for (const id of PROCUREMENT_CORE_IDS) expect(fund.full).not.toContain(id)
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

describe('the section rule: a match from the other section comes after the core and the route’s entries', () => {
  const FUND_ROUTES = ['/', '/quant', '/quant/seasonality', '/quant/backtest', '/quant/relative-value', '/quant/i/GC.fly.0-1-2', '/markets', '/markets/curve', '/macro', '/portfolio', '/investor', '/intelligence', '/data', '/settings']
  const PROC_ROUTES = ['/procurement', '/procurement/requirements/drivers', '/procurement/outlook', '/procurement/outlook/scorecard', '/procurement/strategy', '/procurement/strategy/landed-cost', '/procurement/book', '/procurement/book/approvals', '/procurement/report']
  // words only one section aliases (the procurement ones sit inside fund phrases: 'ou gate', 'validation status', 'avoid override'), and shared words
  const QUESTIONS = [
    'why did the gate fail?', 'what does validation mean?', 'why does it say wait?', 'how much confidence should I have?', 'is this demo data?', 'what does the Modeled chip mean?',
    'what is the strip?', 'what does the percentile mean?', 'what does crowded long mean?', 'what is the p-value?', 'what does the signal say?', 'what is the score?', 'how is the sizing decided?',
    'what regime are we in?', 'how does this page work?', 'what is carry?', 'what is the seasonal window?', 'what is the benchmark?', 'hello', STRATEGY_SUMMARY, QUANT_SUMMARY,
  ]

  it('on a fund page, a word only procurement aliases never leads and never crowds out the fund core or the route’s entries', () => {
    const r = retrieve('why did the gate fail?', '/quant/i/GC.fly.0-1-2')
    expect(r.full[0]).not.toBe('promotion-gate')
    expect(r.full.slice(0, CORE_IDS.length)).toEqual([...CORE_IDS])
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
      const full = retrieve(q, route).full
      expect(PROC.has(full[0]), `${route} '${q}': ${full[0]}`).toBe(false)
      for (const id of [...CORE_IDS, ...entriesForRoute(route).slice(0, 3)]) expect(full, `${route} '${q}'`).toContain(id)
    }
  })

  it('on a procurement page, a word only the fund aliases never leads and never crowds out the procurement core or the route’s entries', () => {
    for (const [route, q, fund] of [
      ['/procurement/outlook/scorecard', 'what is the p-value?', 'ml-gate'],
      ['/procurement/strategy', 'what does the signal say?', 'ml-gate'],
      ['/procurement/strategy', 'what is the score?', 'tiers'],
      ['/procurement/strategy', 'how is the sizing decided?', 'kelly'],
      ['/procurement/outlook', 'what regime are we in?', 'regimes'],
      ['/procurement', 'how does this page work?', 'platform'],
    ] as const) {
      const full = retrieve(q, route).full
      expect(full.slice(0, PROCUREMENT_CORE_IDS.length), `${route} '${q}'`).toEqual([...PROCUREMENT_CORE_IDS])
      const own = [...PROCUREMENT_CORE_IDS, ...entriesForRoute(route).slice(0, 3)]
      for (const id of own) expect(full, `${route} '${q}'`).toContain(id)
      // the fund entry the word matched still comes, after the page's own
      expect(full.indexOf(fund), `${route} '${q}'`).toBeGreaterThan(Math.max(...own.map((id) => full.indexOf(id))))
    }
  })

  it('gives back the route entries an out-of-section sense used to crowd out', () => {
    const relativeValue = retrieve('what is carry?', '/quant/relative-value').full
    expect(relativeValue[0]).toBe('carry')
    expect(relativeValue).toEqual(expect.arrayContaining(['basis', 'zscore']))
    expect(relativeValue.indexOf('carry-procurement')).toBe(-1)
    expect(retrieve('what is the seasonal window?', '/macro').full).toEqual(expect.arrayContaining(['seasonality', 'cot', 'macro']))
    expect(retrieve('what is carry?', '/markets/curve').full).toEqual(expect.arrayContaining(['carry', 'calendar', 'ratio']))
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
    const ppv = retrieve('what is PPV?', '/quant')
    expect(ppv.full).toContain('ppv')
    expect(ppv.full.indexOf('ppv')).toBe(ppv.full.length - 1)
    const ou = retrieve('what is the OU half-life?', '/procurement/strategy')
    expect(ou.full).toContain('ou')
    expect(ou.full.slice(0, PROCUREMENT_CORE_IDS.length)).toEqual([...PROCUREMENT_CORE_IDS])
    // the carry signal does not fit after the fund core and the fund carry entry: its one-line definition leads the rest
    const carry = retrieve('what is the carry signal?', '/quant')
    expect(carry.full).not.toContain('carry-procurement')
    expect(carry.brief[0]).toBe('carry-procurement')
    expect(carry.text).toContain(`- **${glossaryEntry('carry-procurement').term}**: `)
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
      expect(full.indexOf('regimes'), q).toBeGreaterThan(full.indexOf('action-rule'))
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

  it('lists the procurement definitions first on a procurement route and keeps the glossary order elsewhere', () => {
    const proc = retrieve('hello', '/procurement', { budgetTokens: 6000 })
    const firstFund = proc.brief.findIndex((id) => !PROC.has(id))
    expect(firstFund).toBeGreaterThan(0)
    expect(proc.brief.slice(firstFund).every((id) => !PROC.has(id))).toBe(true)
    const fund = retrieve('hello', '/quant', { budgetTokens: 6000 })
    const order = GLOSSARY.map((e) => e.id)
    expect(fund.brief).toEqual([...fund.brief].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
  })

  it('reads the route without its query, hash or trailing slash', () => {
    expect(entriesForRoute('/procurement/strategy?asset=corn#rec-12')).toEqual(entriesForRoute('/procurement/strategy'))
    expect(entriesForRoute('/procurement/')).toEqual(entriesForRoute('/procurement'))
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
    expect(text('action-rule')).toContain(`ACTION_SCORE ${ACTION_SCORE}`)
    expect(TRANCHE_CADENCE_DAYS).toBe(7)
    expect(text('action-rule')).toContain('a week apart')
    expect(text('action-rule')).toContain(`at most ${MAX_TRANCHES}`)
    expect(text('action-rule')).toContain(`CLIP_ORDER ${CLIP_ORDER.join(' → ')}`)
    expect(text('action-rule')).toContain(`within ${SEASONAL_LEAD_DAYS} days`)
    expect(text('action-rule')).toContain(`SEASONAL_LEAD_DAYS ${SEASONAL_LEAD_DAYS}`)
  })

  it('value, carry and positioning (value.ts, covariates.ts, carry.ts, cot.ts)', () => {
    expect(text('value-percentile')).toContain(`more than ${VALUE_STALE_DAYS} days old`)
    expect(text('value-percentile')).toContain(`VALUE_STALE_DAYS ${VALUE_STALE_DAYS}`)
    expect(text('value-percentile')).toContain(`${macroLagDays('CPIAUCSL')} days after its date`)
    expect(text('carry-procurement')).toContain(`within ${CARRY_NEUTRAL_BAND * 100} % of physical carry`)
    expect(text('carry-procurement')).toContain(`CARRY_NEUTRAL_BAND ${CARRY_NEUTRAL_BAND}`)
    expect(text('carry-procurement')).toContain(`≤ ${CARRY_FLAT_EPS} × c0`)
    expect(text('cot-crowding')).toContain(`≤ ${COT_CROWDED_SHORT})`)
    expect(text('cot-crowding')).toContain(`(≥ ${COT_CROWDED_LONG})`)
    expect(text('cot-crowding')).toContain(`COT_CROWDED_SHORT ${COT_CROWDED_SHORT}, COT_CROWDED_LONG ${COT_CROWDED_LONG}`)
  })

  it('the decision backtest and the validation chip (backtest/engine.ts, recommend.ts)', () => {
    const t = text('decision-backtest')
    expect(t).toContain(`${grp(BOOTSTRAP_DRAWS)} draws`)
    expect(t).toContain(`${BLOCK_MONTHS}-month moving-block bootstrap`)
    expect(t).toContain(`by at least ${MIN_SHIFT_MONTHS} months`)
    expect(t).toContain(`Under ${MIN_DELIVERY_MONTHS} delivery months`)
    expect(t).toContain(`p < ${BACKTEST_P_MAX.toFixed(2)}`)
    expect(t).toContain(`BACKTEST_SEED ${BACKTEST_SEED}, BOOTSTRAP_DRAWS ${BOOTSTRAP_DRAWS}, BLOCK_MONTHS ${BLOCK_MONTHS}, MIN_SHIFT_MONTHS ${MIN_SHIFT_MONTHS} (n − ${2 * MIN_SHIFT_MONTHS - 1} shifts), MIN_DELIVERY_MONTHS ${MIN_DELIVERY_MONTHS}`)
    expect(t).toContain(`COMMISSION_USD_PER_LOT ${COMMISSION_USD_PER_LOT}`)
    expect(t).toContain(`PHYSICAL_PREMIUM_USD_T ${PHYSICAL_PREMIUM_USD_T}`)
    expect([...BACKTEST_RUN_LINES]).toEqual(['corn', 'milling_wheat', 'feed_wheat', 'soymeal'])
    expect(t).toContain('Corn, milling wheat, feed wheat and soybean meal are backtested')
    expect(text('validation-chip')).toContain(`BACKTEST_P_MAX ${BACKTEST_P_MAX}`)
    expect(text('validation-chip')).toContain(`below ${BACKTEST_P_MAX.toFixed(2)}`)
  })

  it('cost at risk (risk.ts)', () => {
    const t = text('cfar')
    expect(t).toContain(`RISK_FACTORS ${RISK_FACTORS.join(', ')}`)
    expect(t).toContain(`DEFAULT_PATHS ${grp(DEFAULT_PATHS)}, DEFAULT_SEED ${DEFAULT_SEED}, MAX_HORIZON_MONTHS ${MAX_HORIZON_MONTHS}`)
    expect(t).toContain(`at least ${MIN_OBSERVATIONS} monthly observations`)
  })

  it('governance, the pool, quotas, prices and track records (requirements.ts, coverage.ts, reference-data.ts, landedCost.ts, decisions.ts)', () => {
    const who = OVERRIDE_PERSONAS.map((p) => PERSONA_LABEL[p])
    expect(new Set(who)).toEqual(new Set(['CFO', 'Head of Procurement']))
    for (const id of ['modeled-figure', 'persona-doa']) expect(text(id)).toContain('the CFO or the Head of Procurement')
    expect(text('me-switch')).toContain(`SPECIES_MIX poultry ${SPECIES_MIX.poultry} / swine ${SPECIES_MIX.swine}`)
    const mav = text('mav-quota')
    expect(mav).toContain(`corn pays ${rate('corn_mfn_in_eo62')} % in-quota and ${rate('corn_mfn_out_eo62')} % out-quota, reverting to ${rate('corn_mfn_in_2029')} % and ${rate('corn_mfn_out_2029')} % from 1 January 2029`)
    expect(mav).toContain(`sugar pays ${rate('sugar_mfn_in')} % and ${rate('sugar_mfn_out')} %, or ${rate('sugar_atiga')} % from an ASEAN origin`)
    const eo129 = POLICY_EVENTS.find((e) => e.id === 'eo129_mav_2026')!.value as { mavT: number; baselineT: number }
    expect(mav).toContain(`${grp(eo129.mavT)} t for 2026 only`)
    expect(mav).toContain(`baseline ${grp(eo129.baselineT)} t`)
    expect(text('landed-cost')).toContain(`(−${grp(Math.abs(DEFAULT_DOMESTIC_DISCOUNT_PHP_T))} PHP/t)`)
    expect(text('landed-cost')).toContain(`(${grp(DEFAULT_REFINING_PREMIUM_PHP_T)} PHP/t)`)
    expect(text('sra-millsite')).toContain(`DEFAULT_REFINING_PREMIUM_PHP_T ${grp(DEFAULT_REFINING_PREMIUM_PHP_T)}`)
    expect(text('track-record')).toContain(`n of ${MIN_SCORED_DECISIONS} decisions scored`)
  })

  it('the Python pipeline’s benchmark and MASE constants (ml/procurement)', () => {
    const constant = (file: string, name: string) => Number(new RegExp(`^${name} = (\\d+)`, 'm').exec(readFileSync(new URL(`../../../ml/procurement/${file}`, import.meta.url), 'utf8'))?.[1])
    const minPast = constant('benchmarks.py', 'MIN_PAST_ERRORS')
    expect(minPast).toBeGreaterThan(0)
    expect(text('futures-benchmark')).toContain(`with fewer than ${minPast} of them`)
    expect(text('futures-benchmark')).toContain(`MIN_PAST_ERRORS ${minPast}`)
    const season = constant('score.py', 'MASE_SEASON')
    expect(season).toBeGreaterThan(0)
    expect(text('mase')).toContain(`m = ${season} (MASE_SEASON`)
    expect(text('mase')).toContain(`the value ${season} months earlier`)
  })
})
