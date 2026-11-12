import { describe, expect, it } from 'vitest'
import { GLOSSARY, PROCUREMENT_PAGES, glossaryEntry, glossaryForPage, isProcurementEntry, procurementPageOf } from './glossary.js'
import { DEFAULT_DOA, DEFAULT_HORIZON_BAND, DEFAULT_POLICY, MIN_SCORED_ORIGINS, PERSONAS, PERSONA_LABEL, PROC_COMMODITIES, TRANSITIONS } from './procurement.js'
import { HEDGEHOG_BACKTEST_VINTAGES } from './procurement/forecast.js'
import { SIGNAL_WEIGHTS, STRATEGY_LABEL } from './procurement/strategy.js'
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
    // the desk submits every request, on both ladders; it executes physical, Treasury derivative and FX legs (TRANSITIONS)
    const submit = TRANSITIONS.draft.find((t) => t.action === 'submit')!
    expect(submit.personas).toEqual(['desk'])
    expect(submit.ladders).toBeUndefined()
    expect(TRANSITIONS.approved.filter((t) => t.action === 'execute').map((t) => [t.personas, t.ladders])).toEqual([
      [['desk'], ['physical']],
      [['treasury'], ['derivative']],
    ])
    expect(glossaryEntry('persona-doa').body).toContain('The desk drafts and submits every request and executes physical purchases; Treasury approves and executes derivative and FX legs; no one else executes.')
    // positioning: barley (malt) has no COT market; ethanol and molasses no free price series (strategy/cot.ts, skillGate.ts lineReference)
    expect(UNIVERSE[PROC_COMMODITIES.malt.asset].cot).toBeNull()
    expect(PROC_COMMODITIES.ethanol.priceBasis).toBe('none')
    expect(PROC_COMMODITIES.molasses.subLineOf).toBe('sugar')
    expect(glossaryEntry('cot-crowding').body).toContain('malt has no COT market, and ethanol, like molasses, has no free price series')
    expect(glossaryEntry('cot-crowding').body).not.toContain('ethanol have no COT market')
    // the window check's eligibility includes decision 23's book tag
    expect(glossaryEntry('window-check').body).toContain("a buy-now, layer or wait card of the line's latest run, made on the book as it now stands (a demo book or a live one)")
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
