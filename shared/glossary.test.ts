import { describe, expect, it } from 'vitest'
import { GLOSSARY, PROCUREMENT_PAGES, glossaryEntry, glossaryForPage, isProcurementEntry, procurementPageOf } from './glossary.js'
import { DEFAULT_DOA, DEFAULT_HORIZON_BAND, DEFAULT_POLICY, MIN_SCORED_ORIGINS, PERSONAS, PERSONA_LABEL, PROC_COMMODITIES, TRANSITIONS } from './procurement.js'
import { HEDGEHOG_BACKTEST_VINTAGES } from './procurement/forecast.js'
import { SIGNAL_WEIGHTS, STRATEGY_LABEL, type StrategyId } from './procurement/strategy.js'
import {
  WINDOW_CHECK_CONFIDENCES,
  WINDOW_CHECK_INELIGIBLE,
  WINDOW_CHECK_LIMITS,
  WINDOW_CHECK_NOT_CONFIGURED_TEXT,
  WINDOW_CHECK_PROMPT_VERSION,
  WINDOW_CHECK_VERDICT_LABEL,
} from './procurement/windowCheck.js'
import { UNIVERSE } from './universe.js'

// The shared glossary (Stage 10, decision 15): ids, links and the procurement entries' contract —
// pages under /procurement, a short definition, lower-case aliases, only the intended overlaps with
// the fund's vocabulary, bodies the on-page renderer can draw — and the page helpers of the in-app
// "Terms on this page". The server engine's constants are pinned in server/ai/assistant/retrieve.test.ts.

const PROC = GLOSSARY.filter(isProcurementEntry)
const FUND = GLOSSARY.filter((e) => !isProcurementEntry(e))
const textOf = (id: string) => {
  const e = glossaryEntry(id)
  return [e.short, e.body, e.more ?? ''].join('\n')
}

/** The ids frozen by decision 9. */
const FROZEN_IDS = [
  'coverage-ladder', 'price-protected', 'p10-cap', 'landed-cost', 'ppv', 'cfar', 'basis-procurement', 'carry-procurement', 'value-percentile', 'futures-benchmark',
  'promotion-gate', 'diebold-mariano', 'fva', 'mase', 'crps', 'hedgehog', 'track-record', 'ratable', 'action-rule', 'decision-backtest', 'validation-chip',
  'window-check', 'me-switch', 'mav-quota', 'sra-millsite', 'persona-doa', 'maker-checker', 'audit-chain', 'modeled-figure', 'national-share', 'hedge-ceiling',
  'wasde-stocks-to-use', 'cot-crowding', 'demo-book',
]

describe('glossary', () => {
  it('has unique ids, and every related id exists', () => {
    const ids = GLOSSARY.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const e of GLOSSARY) for (const r of e.related) expect(ids, `${e.id} → ${r}`).toContain(r)
  })

  it('holds exactly the procurement entries decision 9 froze', () => {
    expect(PROC.map((e) => e.id).sort()).toEqual([...FROZEN_IDS].sort())
    // the fund's entries come first and none of them is procurement's
    expect(GLOSSARY.findIndex(isProcurementEntry)).toBe(FUND.length)
  })

  it('gives every procurement entry pages under /procurement, a short of at most 200 characters and lower-case aliases', () => {
    for (const e of PROC) {
      expect(e.pages.length, e.id).toBeGreaterThan(0)
      for (const p of e.pages) expect(PROCUREMENT_PAGES as readonly string[], `${e.id}: ${p}`).toContain(p)
      expect(new Set(e.pages).size, e.id).toBe(e.pages.length)
      expect(e.short.length, e.id).toBeLessThanOrEqual(200)
      expect(e.short.length, e.id).toBeGreaterThan(20)
      expect(e.aliases.length, e.id).toBeGreaterThan(0)
      for (const a of e.aliases) expect(a, e.id).toBe(a.toLowerCase().trim())
      expect(new Set(e.aliases).size, e.id).toBe(e.aliases.length)
    }
  })

  it('shares aliases with fund entries only in the intended senses: carry, basis, COT, seasonality, backtest', () => {
    const keys = (e: (typeof GLOSSARY)[number]) => new Set([e.term.toLowerCase(), ...e.aliases])
    const shared: string[] = []
    for (const p of PROC) for (const f of FUND) for (const k of keys(p)) if (keys(f).has(k)) shared.push(`${k}: ${p.id} ~ ${f.id}`)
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

  it('writes procurement bodies the on-page renderer can draw: balanced bold, whole list blocks, no unfilled value', () => {
    for (const e of PROC) {
      for (const field of [e.short, e.body, e.more ?? '']) {
        expect(field, e.id).not.toMatch(/undefined|NaN|\[object Object\]|\{\w+\}/)
        expect((field.match(/\*\*/g) ?? []).length % 2, e.id).toBe(0)
      }
      for (const block of e.body.split(/\n\n+/)) {
        const lines = block.split('\n')
        const listed = lines.filter((l) => l.startsWith('- ')).length
        expect(listed === 0 || listed === lines.length, `${e.id}: a block mixes list and prose lines`).toBe(true)
      }
      // identifiers stay in `more` (the assistant's), never in what the page shows
      expect(e.body, e.id).not.toMatch(/`|DEFAULT_|[a-z]+[A-Z][a-zA-Z]*\(/)
    }
  })

  it('states the figures the shared contracts hold', () => {
    expect(textOf('action-rule')).toContain(`**value** (weight ${SIGNAL_WEIGHTS.value})`)
    expect(textOf('action-rule')).toContain(`**carry** (${SIGNAL_WEIGHTS.carry}) and **positioning** (${SIGNAL_WEIGHTS.cot})`)
    expect(textOf('value-percentile')).toContain(`**${DEFAULT_POLICY.hardRules.valuePctBuy}th** percentile`)
    expect(textOf('value-percentile')).toContain(`**${DEFAULT_POLICY.hardRules.valuePctRestrict}th**`)
    expect(textOf('promotion-gate')).toContain(`at least ${MIN_SCORED_ORIGINS} origins were scored`)
    expect(textOf('hedgehog')).toContain(`up to the ${HEDGEHOG_BACKTEST_VINTAGES} latest backtest vintages`)
    expect(textOf('hedge-ceiling')).toContain(`**${DEFAULT_POLICY.hedgeCeilingPct.milling_wheat?.pct} %** for milling wheat, feed wheat and soybean meal`)
    expect(textOf('hedge-ceiling')).toContain(`**${DEFAULT_POLICY.hedgeCeilingPct.corn?.pct} %** for corn`)
    expect(textOf('me-switch')).toContain(`${DEFAULT_POLICY.substitution.meRatio.poultry} for poultry`)
    expect(textOf('me-switch')).toContain(`(${+(DEFAULT_POLICY.substitution.meRatio.poultry - DEFAULT_POLICY.substitution.hurdlePct).toFixed(3)} for poultry)`)
    expect(textOf('p10-cap')).toContain(`±${DEFAULT_HORIZON_BAND.h12Pct * 100} % at 12 months`)
    expect(textOf('p10-cap')).toContain(`to the ${PERSONA_LABEL[DEFAULT_DOA.breachRoutesTo]} whatever its size`)
    expect(textOf('persona-doa')).toContain(`Five roles: ${PERSONAS.map((p) => PERSONA_LABEL[p]).join(', ')}.`)
    expect(textOf('persona-doa')).toContain('**Physical** (contracts, budgets, supplier awards, policy exceptions): Head of Procurement ₱320 M → CFO ₱1.6 B → Risk Committee unlimited.')
    expect(textOf('persona-doa')).toContain('**Derivative and FX**: Treasury ₱320 M → CFO ₱1.6 B → Risk Committee unlimited.')
    expect(textOf('coverage-ladder')).toContain('M0-2 90/100/105 %, M3-4 70/85/100 %')
    expect(textOf('coverage-ladder')).toContain('M19-24 0/0/25 % (calls and collars only)')
    for (const s of Object.values(STRATEGY_LABEL)) expect(textOf('decision-backtest')).toContain(`**${s}**`)
  })

  it('states the rules the code applies where a first draft did not', () => {
    // confidence counts supporting evidence CHIPS (the five signals, coverage, substitution), not signals (recommend.ts)
    expect(glossaryEntry('action-rule').body).toContain('high needs three supporting evidence chips (the coverage and substitution chips count)')
    expect(glossaryEntry('action-rule').body).not.toContain('three supporting signals')
    // the desk submits every request, on both ladders; it executes physical; Treasury, the CFO or the Risk Committee — never the approver — derivative and FX legs (TRANSITIONS)
    const submit = TRANSITIONS.draft.find((t) => t.action === 'submit')!
    expect(submit.personas).toEqual(['desk'])
    expect(submit.ladders).toBeUndefined()
    expect(TRANSITIONS.approved.filter((t) => t.action === 'execute').map((t) => [t.personas, t.ladders])).toEqual([
      [['desk'], ['physical']],
      [['treasury', 'cfo', 'risk_committee'], ['derivative']],
    ])
    expect(glossaryEntry('persona-doa').body).toContain('The desk drafts and submits every request and executes physical purchases. Derivative and FX legs are approved on the derivative ladder and executed by Treasury, the CFO or the Risk Committee, never by the persona that approved them (four-eyes)')
    // positioning: barley (malt) has no COT market; ethanol and molasses no free price series (strategy/cot.ts, skillGate.ts lineReference)
    expect(UNIVERSE[PROC_COMMODITIES.malt.asset].cot).toBeNull()
    expect(PROC_COMMODITIES.ethanol.priceBasis).toBe('none')
    expect(PROC_COMMODITIES.molasses.subLineOf).toBe('sugar')
    expect(glossaryEntry('cot-crowding').body).toContain('malt has no COT market, and ethanol, like molasses, has no free price series')
    expect(glossaryEntry('cot-crowding').body).not.toContain('ethanol have no COT market')
    // the window check's eligibility includes decision 23's book tag
    expect(glossaryEntry('window-check').body).toContain("a buy-now, layer or wait card of the line's latest run, made on the book as it now stands (a demo book or a live one)")
  })

  it('states the AI window check as the code runs it (A5): labels, confidence, reasons, the not-configured wording, stale and billed attempts', () => {
    const e = glossaryEntry('window-check')
    for (const label of Object.values(WINDOW_CHECK_VERDICT_LABEL)) expect(e.body).toContain(`*${label}*`)
    expect(e.body).toContain(`its confidence (${WINDOW_CHECK_CONFIDENCES[0]}, ${WINDOW_CHECK_CONFIDENCES[1]} or ${WINDOW_CHECK_CONFIDENCES[2]})`)
    expect(e.body).toContain('supporting points each marked *in the data* or *not found in the data*')
    expect(e.body).toContain('landed cost (of the line in focus only)')
    expect(e.body).toContain('billed to the shared monthly AI budget (failed attempts too)')
    expect(e.body).toContain('shows as stale, dimmed, with Regenerate and its cost')
    // The key holds the blocks' text (an edit under the same date makes a check stale), and the capped card offers no paid button.
    expect(e.body).toContain('once the data move on — a new figure, even one entered under the same date — the last check shows as stale')
    expect(e.more).toContain("the book's tag, the data date and the text of the eight blocks, never the model")
    expect(e.body).toContain("once the month's AI budget is used up the card says so in place of its paid button")
    expect(e.more).toContain('a demo clear keeps them, without their cards: the cap sums them')
    expect(WINDOW_CHECK_NOT_CONFIGURED_TEXT.startsWith('AI not configured')).toBe(true)
    expect(e.body).toContain('*AI not configured*')
    for (const reason of [WINDOW_CHECK_INELIGIBLE.replaced, WINDOW_CHECK_INELIGIBLE.bookChanged, WINDOW_CHECK_INELIGIBLE.regulated]) expect(e.more).toContain(`'${reason}'`)
    expect(e.more).toContain(`The prompt (version ${WINDOW_CHECK_PROMPT_VERSION})`)
    expect(e.more).toContain(`about ${WINDOW_CHECK_LIMITS.estimatePromptTokens.toLocaleString('en-US')} prompt and ${WINDOW_CHECK_LIMITS.estimateCompletionTokens} completion tokens`)
    expect(e.more).toContain('never the model')
    expect(e.pages).toEqual(['/procurement/strategy'])
  })

  it('says what the code does in words in every assistant-only text (Stage 12, A14): no file, function, constant, table, job, command or API path', () => {
    // An id the screen itself prints (a strategy id on a chip or in a summary) is allowed, given with its words; so is a
    // one-letter subscript of a formula (q_k, τ_k).
    const SCREEN_IDS = new Set<string>(Object.keys(STRATEGY_LABEL) as StrategyId[])
    const RULES: [string, RegExp][] = [
      ['a file', /\b[\w./-]+\.(?:ts|tsx|js|mjs|py|md|sql|json)\b/g],
      ['a camelCase name', /\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/g],
      ['a constant', /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g],
      ['a snake_case name', /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g],
      ['a command', /\bnpm run\b/g],
      ['an API path', /\/api\//g],
      ['a job name', /\bprocurement\.[a-z]+/g],
      ['an HTTP status', /\bHTTP \d{3}\b/g],
    ]
    const found: string[] = []
    for (const e of GLOSSARY)
      for (const [what, re] of RULES)
        for (const m of (e.more ?? '').matchAll(re)) if (!SCREEN_IDS.has(m[0]) && !/^\p{L}_\p{L}$/u.test(m[0])) found.push(`${e.id}: ${what} '${m[0]}'`)
    expect(found).toEqual([])
    // the screen ids a text names come with their words
    expect(glossaryEntry('validation-chip').more).toContain(`ladder_model being '${STRATEGY_LABEL.ladder_model}'`)
    expect(glossaryEntry('decision-backtest').more).toContain(`ladder_time is '${STRATEGY_LABEL.ladder_time}', ladder_model '${STRATEGY_LABEL.ladder_model}'`)
    // and the rules the code references stood for are still said, in words
    expect(glossaryEntry('p10-cap').more).toContain('judged Capped at P10 before Below min')
    expect(glossaryEntry('cfar').more).toContain('The daily mark job stores the result')
    expect(glossaryEntry('decision-backtest').more).toContain('the Decision backtest variant of the forecast backtest job (Data Center › Jobs)')
    expect(glossaryEntry('persona-doa').more).toContain('is the action allowed from the request\'s state, is the persona allowed to take it, maker-checker, then the limit')
  })

  it('lets the approval words reach the delegation of authority (Stage 12, A14): approve and approval are its aliases and no other entry’s', () => {
    expect(glossaryEntry('persona-doa').aliases).toEqual(expect.arrayContaining(['approve', 'approval']))
    for (const e of GLOSSARY.filter((x) => x.id !== 'persona-doa')) for (const a of ['approve', 'approval']) expect(e.aliases, `${e.id}: ${a}`).not.toContain(a)
  })
})

describe('the page helpers of "Terms on this page"', () => {
  it('procurementPageOf reads a pathname as its procurement base path', () => {
    expect(procurementPageOf('/procurement')).toBe('/procurement')
    expect(procurementPageOf('/procurement/')).toBe('/procurement')
    expect(procurementPageOf('/procurement/strategy')).toBe('/procurement/strategy')
    expect(procurementPageOf('/procurement/strategy/landed-cost')).toBe('/procurement/strategy')
    expect(procurementPageOf('/procurement/book/coverage?asset=corn#m')).toBe('/procurement/book')
    expect(procurementPageOf('/procurement/report')).toBe('/procurement/report')
    expect(procurementPageOf('/procurement/unknown')).toBeNull()
    expect(procurementPageOf('/procurementx')).toBeNull()
    expect(procurementPageOf('/quant')).toBeNull()
    expect(procurementPageOf('/')).toBeNull()
  })

  it('glossaryForPage matches pages exactly, in glossary order', () => {
    const order = GLOSSARY.map((e) => e.id)
    for (const page of PROCUREMENT_PAGES) {
      const ids = glossaryForPage(page).map((e) => e.id)
      expect(ids).toEqual([...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
      for (const id of ids) expect(glossaryEntry(id).pages).toContain(page)
    }
    expect(glossaryForPage('/procurement').map((e) => e.id)).toContain('demo-book')
    expect(glossaryForPage('/procurement').map((e) => e.id)).not.toContain('decision-backtest')
    expect(glossaryForPage('/procurement/strategy').map((e) => e.id)).toEqual(expect.arrayContaining(['action-rule', 'carry-procurement', 'decision-backtest', 'validation-chip', 'window-check']))
    expect(glossaryForPage('/procurement/strategy').map((e) => e.id)).not.toContain('demo-book')
    expect(glossaryForPage('/procurement/strategy/landed-cost')).toEqual([])
    // the Book's variance panel prices the open book against the current landed cost; a regulated line's Outlook names the SRA millsite
    // price; the Outlook's regime flags show the COT release dates
    expect(glossaryForPage('/procurement/book').map((e) => e.id)).toContain('landed-cost')
    expect(glossaryForPage('/procurement/outlook').map((e) => e.id)).toEqual(expect.arrayContaining(['sra-millsite', 'cot-crowding']))
    // every in-layout page lists its terms; fund entries never show there
    for (const page of PROCUREMENT_PAGES.filter((p) => p !== '/procurement/report')) {
      expect(glossaryForPage(page).length, page).toBeGreaterThan(0)
      expect(glossaryForPage(page).every(isProcurementEntry), page).toBe(true)
    }
  })
})
