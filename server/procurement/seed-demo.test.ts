// The SMC demo seed on a fresh in-memory database: counts, the DEMO tag everywhere, idempotence
// (the audit chain included), the hedge-share rule, the refusal over live rows, decisions recorded
// only once a benchmark resolves, clearDemo keeping the audit rows, the stored strip left alone,
// DEMO-APR-0001 at the CFO sized at the one governance tick, the ids after a clear, the first mark
// and the real-database refusal.
import { beforeEach, describe, expect, it } from 'vitest'
import { getDb, useTestDb } from '../db/client.js'
import { upsertMacro } from '../db/shared-repo.js'
import { PROC_COMMODITY_IDS } from '../../shared/procurement.js'
import { DEMO_AS_OF, DEMO_KE_HEDGE } from '../../shared/procurement/demo-book.js'
import { governanceFx } from './fx.js'
import { notionalFor } from './governance.js'
import {
  demoCounts,
  ensureProcurement,
  getApproval,
  getContract,
  getHedge,
  latestGroupMark,
  latestSnapshot,
  listApprovals,
  listAudit,
  listDecisions,
  listInventory,
  listLandedParams,
  listMarks,
  listRequirements,
  upsertInventory,
  upsertLandedParams,
  upsertPriceSnapshots,
  verifyChain,
} from './repo.js'
import { DEMO_BOOK, DEMO_MONTHS, assertHedgeShare, clearDemo, demoLadder, derivativeShares, liveRowClashes, seedDemo, seedRefusal } from './seed-demo.js'

const AS_OF = '2026-11-08'
const CLOCK = '2026-11-08T01:00:00Z'
const OPTS = { asOf: AS_OF, clock: CLOCK }
/** The 1M…12M mean of the stored 2026-11-06 strip: the budget rate governance sizes with. */
const BUDGET_FX = 63.650667
const AUD_USD = 0.655

const count = (table: string, where = ''): number => (getDb().prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n
const live = (table: string): number => count(table, `WHERE tag = 'live'`)
const labelOf = (entry: string): string => entry.slice(0, entry.indexOf(':'))

/** Stores what the fresh database lacks for the US-origin lines: the two freight proxies and the handling input every landed-params row leaves null. */
function completePriceChain(): void {
  upsertMacro([
    { seriesId: 'FRT_GULF_JAPAN', date: '2026-10-01', value: 76, source: 'agtransport' },
    { seriesId: 'FRT_PNW_JAPAN', date: '2026-10-01', value: 50, source: 'agtransport' },
  ])
  for (const p of listLandedParams()) if (p.handlingPhpT == null) upsertLandedParams({ ...p, handlingPhpT: 120 }, 'live')
}

beforeEach(() => {
  useTestDb()
  delete process.env.MODULES
})

describe('seedDemo', () => {
  it('writes the modeled dataset, the book, the snapshot prices, the governance history, the resolvable decision and the first mark, and reports the counts', async () => {
    const r = await seedDemo(OPTS)
    expect(r).toMatchObject({ asOf: AS_OF, clock: CLOCK, prices: { snapshots: 17, stripSource: 'snapshot' }, requirements: { models: 8, modeled: 8 * DEMO_MONTHS.length, plan: 2 }, book: { suppliers: 7, inventory: 6, contracts: 21, fixations: 5, hedges: 9 } })
    expect(DEMO_MONTHS).toHaveLength(25)
    expect(DEMO_MONTHS[0]).toBe('2026-11')
    expect(r.counts).toMatchObject({
      proc_consumption_models: 8,
      proc_requirements: 8 * 25 + 2,
      proc_suppliers: 7,
      proc_inventory: 6,
      proc_contracts: 21,
      proc_fixations: 5,
      proc_hedges: 9,
      proc_price_snapshots: 17,
      proc_approvals: 8,
      proc_decisions: 5,
      proc_marks: 8,
      proc_marks_group: 1,
      proc_budgets: 12,
      proc_landed_params: 15,
    })
    expect(r.counts.proc_audit_log).toBeGreaterThan(10)
    expect(r.counts.proc_alerts).toBeGreaterThan(0)
    expect(r.counts).toEqual(demoCounts())
    expect(r.governance.applied).toHaveLength(8 + 2 + 8) // eight submits, the two option approvals’ advice, eight later steps
    expect(r.governance.skipped).toEqual([])
    // The DEMO per-origin landed-params rows carry the modeled arrastre charge, so the strip-priced lines resolve on the first run.
    expect(r.landedParams).toBe(15)
    expect(r.decisions).toMatchObject({ recorded: ['DEC-2026-11-08-corn-001', 'DEC-2026-11-08-corn-002', 'DEC-2026-11-08-soymeal-001', 'DEC-2026-11-08-milling_wheat-001', 'DEC-2026-11-08-feed_wheat-001'], skipped: [] })
    expect(r.decisions.unresolved).toHaveLength(1)
    expect(r.mark).toMatch(/^marked 8 lines · /)
    // Ethanol stays the explicit empty state; the corn plan rows stand beside the modeled ones.
    expect(listRequirements({ commodity: 'ethanol' })).toEqual([])
    expect(listRequirements({ commodity: 'corn', source: 'plan' }).map((x) => [x.entityId, x.month])).toEqual([
      ['bmeg', '2027-07'],
      ['magnolia', '2027-07'],
    ])
    const plan = listRequirements({ commodity: 'corn', source: 'plan', entityId: 'bmeg' })[0]
    const modeled = listRequirements({ commodity: 'corn', source: 'modeled', entityId: 'bmeg', from: '2027-07', to: '2027-07' })[0]
    expect(plan.p50).toBe(modeled.p50)
    expect(plan.p10).toBeCloseTo(0.25 * modeled.p50, 6)
    expect(modeled.derivation?.scalePrior).toMatchObject({ low: 760_000 * 0.75, high: 1_490_000 * 0.75 })
    // The snapshot is the only price store written: never contract_bars or prices_daily, and the stored strip is not re-seeded.
    expect(count('contract_bars')).toBe(0)
    expect(count('prices_daily')).toBe(0)
    expect(count('proc_price_snapshots', `WHERE symbol IN ('USDPHP', 'AUDUSD', 'ZCK27', 'KEH27', 'SBH27', 'ZC')`)).toBe(6)
    expect(latestSnapshot('AUDUSD', AS_OF)).toMatchObject({ asOf: DEMO_AS_OF, price: AUD_USD, source: 'Yahoo AUDUSD=X' })
    // The book: the domestic PH corn leg, the BR/AR origins, quota buckets, the KE hedge and the USD/PHP forward.
    expect(getContract('DEMO-CT-0008')).toMatchObject({ origin: 'PH', currency: 'PHP', quotaBucket: 'na' })
    expect(getContract('DEMO-CT-0002')).toMatchObject({ origin: 'BR', quotaBucket: 'in' })
    expect(getContract('DEMO-CT-0003')).toMatchObject({ origin: 'AR', quotaBucket: 'in' })
    expect(getHedge('DEMO-HG-0005')).toMatchObject({ root: 'KE', commodity: 'milling_wheat', status: 'open', executedVia: 'SMC', hedgeAccounted: false })
    expect(getHedge('DEMO-HG-0004')).toMatchObject({ instrument: 'fx_forward', root: 'USDPHP', notionalUsd: 10_000_000, executedVia: 'SMC', hedgeAccounted: false, approvalId: null })
  })

  it('tags every seeded row DEMO: requirements, contracts, hedges, suppliers, inventory, approvals, decisions, marks, alerts and the audit rows carry no live row', async () => {
    await seedDemo(OPTS)
    for (const table of ['proc_requirements', 'proc_contracts', 'proc_hedges', 'proc_suppliers', 'proc_inventory', 'proc_approvals', 'proc_decisions', 'proc_marks', 'proc_alerts', 'proc_audit_log', 'proc_price_snapshots', 'proc_consumption_models']) {
      expect(count(table), table).toBeGreaterThan(0)
      expect(live(table), table).toBe(0)
    }
    expect(verifyChain().ok).toBe(true)
  })

  it('seeding twice yields identical counts in every table, the audit log included, the same approval and decision ids, and a verified chain', async () => {
    const first = await seedDemo(OPTS)
    const audit = count('proc_audit_log')
    const approvals = listApprovals().map((a) => [a.id, a.state])
    const decisions = listDecisions().map((d) => d.id)
    const second = await seedDemo(OPTS)
    expect(second.counts).toEqual(first.counts)
    expect(demoCounts()).toEqual(first.counts)
    expect(count('proc_audit_log')).toBe(audit)
    expect(second.governance.applied).toEqual([])
    // six approvals' submit and steps, plus the two option approvals' submit, advice and steps (Stage 8)
    expect(second.governance.skipped).toHaveLength(18)
    expect(second.governance.approvals).toEqual(first.governance.approvals)
    expect(second.decisions.recorded).toEqual([])
    expect(second.decisions.skipped).toHaveLength(5)
    for (const s of second.decisions.skipped) expect(s).toMatch(/: already recorded$/)
    expect(second.decisions.unresolved.map(labelOf)).toEqual(first.decisions.unresolved.map(labelOf))
    expect(second.budgets).toMatchObject({ written: 0, existing: 12 })
    expect(listApprovals().map((a) => [a.id, a.state])).toEqual(approvals)
    expect(listDecisions().map((d) => d.id)).toEqual(decisions)
    expect(getContract('DEMO-CT-0011')).toMatchObject({ status: 'submitted', approvalId: first.governance.approvals['DEMO-APR-0001'] })
    expect(verifyChain().ok).toBe(true)
  })

  it('asserts the disclosed hedge ceiling: the shared book is under 20 % on every covered line, a doctored book throws before anything is written', async () => {
    const shares = derivativeShares(AS_OF)
    for (const line of ['milling_wheat', 'feed_wheat', 'soymeal'] as const) {
      expect(shares[line]).not.toBeNull()
      expect(shares[line]!).toBeLessThanOrEqual(20)
    }
    expect(shares.milling_wheat!).toBeGreaterThan(0)
    const doctored = { ...DEMO_BOOK, hedges: [...DEMO_BOOK.hedges, { ...DEMO_KE_HEDGE, id: 'DEMO-HG-9999', lots: 2_000 }] }
    expect(() => assertHedgeShare(AS_OF, doctored)).toThrow(/hedge ceiling.*milling_wheat .* above 20 %/)
    expect(() => assertHedgeShare(AS_OF)).not.toThrow()
    expect(demoCounts().proc_requirements).toBe(0)
  })

  it('refuses to seed over a live row on a key it writes (a price snapshot, a stock count), names the rows and writes nothing; a live row on another key does not block', async () => {
    ensureProcurement()
    upsertPriceSnapshots([{ asOf: '2026-11-05', symbol: 'ZCH27', price: 998, source: 'a real feed', tag: 'live' }])
    expect(liveRowClashes()).toEqual([])
    upsertPriceSnapshots([{ asOf: DEMO_AS_OF, symbol: 'ZCH27', price: 999, source: 'a real feed', tag: 'live' }])
    upsertInventory({ id: 'LIVE-INV-1', entityId: 'bmeg', commodity: 'corn', asOf: DEMO_AS_OF, location: 'Mariveles silo', tonnes: 1, avgCostPhpT: null, source: 'a real count', tag: 'live' })
    expect(liveRowClashes()).toEqual(['proc_price_snapshots 2026-11-06/ZCH27', 'proc_inventory bmeg/corn/2026-11-06/Mariveles silo'])
    await expect(seedDemo(OPTS)).rejects.toThrow(/^refusing to seed: proc_price_snapshots 2026-11-06\/ZCH27 is a live row; proc_inventory bmeg\/corn\/2026-11-06\/Mariveles silo is a live row; a DEMO write may not replace it \(nothing was written\)$/)
    expect(latestSnapshot('ZCH27', DEMO_AS_OF)).toMatchObject({ asOf: DEMO_AS_OF, price: 999, source: 'a real feed' })
    expect(listInventory({ tag: 'live' })).toMatchObject([{ id: 'LIVE-INV-1', tonnes: 1, source: 'a real count' }])
    expect(count('proc_price_snapshots')).toBe(2)
    expect(count('proc_inventory')).toBe(1)
    for (const [table, n] of Object.entries(demoCounts())) expect(n, table).toBe(0)
    expect(count('proc_audit_log')).toBe(0)
  })

  it('records a decision only once a benchmark resolves: the fresh database records the five strip-priced calls, malt waits for a contract price, and a later run records nothing twice', async () => {
    const first = await seedDemo(OPTS)
    expect(first.decisions.recorded).toEqual(['DEC-2026-11-08-corn-001', 'DEC-2026-11-08-corn-002', 'DEC-2026-11-08-soymeal-001', 'DEC-2026-11-08-milling_wheat-001', 'DEC-2026-11-08-feed_wheat-001'])
    // Malt budgets at an AU origin while the demo book's maltster is EU: no contract price, so the call-off stays unresolved.
    expect(first.decisions.unresolved.map(labelOf)).toEqual(['malt buy_physical 2027-01'])
    expect(first.decisions.unresolved[0]).toMatch(/^malt buy_physical 2027-01: no benchmark resolves at 2026-11-08 — complete the price chain \(npm run proc:data, the landed-params inputs\) and re-run the seed, which records it once: AU 2027-01: missing price — no open or approved Barley malt contract from AU/)
    expect(listDecisions()).toHaveLength(5)
    // Corn is the one line the 2026-11-06 snapshot prices for every month of FY2027; the other strips stop at their listed months until real settles are stored.
    expect(first.budgets).toMatchObject({ written: 12, existing: 0 })
    expect(first.budgets.skipped.map((s) => s.commodity).sort()).toEqual(['ethanol', 'feed_wheat', 'malt', 'milling_wheat', 'molasses', 'soymeal', 'sugar'])
    expect(first.budgets.skipped.find((s) => s.commodity === 'feed_wheat')?.reason).toMatch(/No stored settlements for ZW/)
    completePriceChain()
    const second = await seedDemo(OPTS)
    expect(second.decisions.recorded).toEqual([])
    expect(second.decisions.skipped).toHaveLength(5)
    expect(second.decisions.unresolved).toHaveLength(1)
    expect(second.decisions.unresolved[0]).toMatch(/^malt buy_physical 2027-01: .*no open or approved Barley malt contract from AU/)
    expect(second.budgets).toMatchObject({ written: 0, existing: 12 })
    const soy = listDecisions().find((d) => d.commodity === 'soymeal')!
    expect(soy).toMatchObject({ approvalId: second.governance.approvals['DEMO-APR-0002'], tag: 'DEMO', asOf: AS_OF })
    expect(soy.benchmarks.ratablePhpT).toBeGreaterThan(0)
    expect(soy.benchmarks.futuresCurvePhpT).toBeGreaterThan(0)
    // Engine fields and narrative never mix: the book's references stay top-level, the fixture's figures sit under `narrative`, flagged.
    expect(soy.signals).toMatchObject({ hedgeId: 'DEMO-HG-0002', narrative: { valuePercentile: 83, modeled: true, source: expect.stringMatching(/^DEMO seed: the page fixture/) } })
    expect(soy.signals.valuePercentile).toBeUndefined()
    const corn = listDecisions().find((d) => d.id === 'DEC-2026-11-08-corn-001')!
    expect(corn.signals.narrative).toMatchObject({ valuePercentile: 27, seasonalMeanPct: 4.1, carryUsdT: 3.4, recommendationId: 101, modeled: true })
    expect(Object.keys(corn.signals).sort()).toEqual(['benchmarkSources', 'narrative'])
    const third = await seedDemo(OPTS)
    expect(third.counts).toEqual(second.counts)
    expect(third.decisions.recorded).toEqual([])
    expect(third.decisions.unresolved.map(labelOf)).toEqual(['malt buy_physical 2027-01'])
    expect(third.budgets).toMatchObject({ written: 0, existing: 12 })
    expect(verifyChain().ok).toBe(true)
  })

  it('clearDemo removes every DEMO row but keeps the audit rows and reports them; the stored strip is untouched by seed and clear', async () => {
    ensureProcurement() // the reference strip of a fresh database
    const strip = count('proc_fx_forwards')
    expect(strip).toBeGreaterThan(0)
    expect(live('proc_fx_forwards')).toBe(strip)
    await seedDemo(OPTS)
    expect(count('proc_fx_forwards')).toBe(strip)
    expect(live('proc_fx_forwards')).toBe(strip)
    const audit = count('proc_audit_log')
    const r = clearDemo()
    expect(r.proc_audit_log_kept).toBe(audit)
    expect(count('proc_audit_log')).toBe(audit)
    expect(r).toMatchObject({ proc_requirements: 8 * 25 + 2, proc_contracts: 21, proc_hedges: 9, proc_fixations: 5 })
    const after = demoCounts()
    for (const [table, n] of Object.entries(after)) expect(n, table).toBe(table === 'proc_audit_log' ? audit : 0)
    expect(count('proc_requirements')).toBe(0)
    expect(count('proc_contracts')).toBe(0)
    expect(count('proc_hedges')).toBe(0)
    expect(count('proc_fx_forwards')).toBe(strip)
    expect(verifyChain().ok).toBe(true)
  })

  it('DEMO-APR-0001 is the corn 60 kt basis contract at ≈ US$14.2 M / ₱903.8 M at the one governance tick (the budget rate, as the router sizes), routed to the CFO; the other approvals end executed, escalated, approved, rejected and withdrawn', async () => {
    const r = await seedDemo(OPTS)
    const ids = r.governance.approvals
    expect(ids['DEMO-APR-0001']).toBe(1)
    const a = getApproval(1)!
    expect(a).toMatchObject({ subjectType: 'contract', subjectId: 'DEMO-CT-0011', commodity: 'corn', ladder: 'physical', state: 'submitted', requiredTier: 'cfo', makerPersona: 'desk', policyBreach: false, volumeT: 60_000, tag: 'DEMO', createdAt: expect.stringMatching(/^2026-11-08T01:01:00/) })
    expect(a.notionalUsd).toBeCloseTo(14_199_441, 0)
    expect(Math.round(a.notionalPhp / 1e5) / 10).toBe(903.8)
    // One FX tick on every surface: fx.ts governanceFx (the router's) sizes the subject to the peso the seed stored, labelled as the budget rate.
    const fx = governanceFx(AS_OF)
    expect(fx).toMatchObject({ source: expect.stringMatching(/^12M forward-strip average .*· Modeled$/), audSource: expect.stringMatching(/^snapshot:Yahoo AUDUSD=X 0\.655 × 12M forward-strip average/), asOf: DEMO_AS_OF })
    expect(fx.usdPhp).toBeCloseTo(BUDGET_FX, 5)
    expect(fx.audPhp).toBeCloseTo(AUD_USD * BUDGET_FX, 5)
    expect(notionalFor('contract', 'DEMO-CT-0011', fx, {}, AS_OF).notionalPhp).toBe(a.notionalPhp)
    expect(a.evidence.notional).toMatchObject({ notionalPhp: a.notionalPhp, fxSource: expect.stringMatching(/^USD\/PHP 63\.65\d* \(12M forward-strip average .*· Modeled 2026-11-06\)$/) })
    // The evidence carries engine figures: the April cover is the pure ladder's cell before this contract counts.
    const april = demoLadder('corn', AS_OF).cells.find((c) => c.month === '2027-04')!
    expect(a.evidence).toMatchObject({ pricesAsOf: DEMO_AS_OF, zck27: 450, coverage: { month: '2027-04', volumeSecuredPct: april.pct.volumeSecured, priceProtectedPct: april.pct.priceProtected, status: april.status, source: expect.stringMatching(/^pure coverage ladder/) } })
    expect(april.pct.volumeSecured).toBeCloseTo(14.04, 2)
    expect(a.evidence.narrative).toBeUndefined()
    expect(getContract('DEMO-CT-0011')).toMatchObject({ status: 'submitted', approvalId: 1 })
    const zm = getApproval(ids['DEMO-APR-0002'])!
    expect(zm).toMatchObject({ subjectId: 'DEMO-HG-0002', ladder: 'derivative', state: 'executed', requiredTier: 'treasury', decidedBy: 'cfo', evidence: { zmn27: 300, fill: 296.5 } })
    expect(getHedge('DEMO-HG-0002')).toMatchObject({ status: 'open', approvalId: ids['DEMO-APR-0002'] })
    // The AUD contract crosses the seeded AUD/USD driver with the same USD leg, both legs named.
    const aud = getApproval(ids['DEMO-APR-0003'])!
    expect(aud).toMatchObject({ subjectId: 'DEMO-CT-0013', state: 'escalated', requiredTier: 'cfo' })
    expect(aud.notionalPhp).toBeCloseTo(25_000 * 445 * AUD_USD * fx.usdPhp!, 2)
    expect(aud.evidence.notional).toMatchObject({ fxSource: expect.stringMatching(/^AUD\/PHP 41\.69\d* \(snapshot:Yahoo AUDUSD=X 0\.655 × 12M forward-strip average .*\); USD\/PHP 63\.65\d* \(12M forward-strip average/) })
    expect(getApproval(ids['DEMO-APR-0004'])).toMatchObject({ subjectId: 'DEMO-CT-0017', state: 'approved', decidedBy: 'head_procurement' })
    expect(getContract('DEMO-CT-0017')).toMatchObject({ status: 'approved' })
    const exception = getApproval(ids['DEMO-APR-0005'])!
    expect(exception).toMatchObject({ subjectType: 'policy_exception', state: 'rejected', requiredTier: 'risk_committee', decidedBy: 'risk_committee', policyBreach: true, evidence: { rule: 'originMaxShare', narrative: { share: 0.68, modeled: true } } })
    expect(exception.evidence.share).toBeUndefined()
    expect(getApproval(ids['DEMO-APR-0006'])).toMatchObject({ subjectType: 'supplier_award', subjectId: 'S-06', state: 'withdrawn', requiredTier: 'risk_committee' })
  })

  it('after a clear the approval ids continue: the label map resolves DEMO-APR-0001 to the new row and the old #1 keeps its own audit trail', async () => {
    const first = await seedDemo(OPTS)
    expect(first.governance.approvals['DEMO-APR-0001']).toBe(1)
    const trail = listAudit({ entity: 'approval', entityId: '1' })
    expect(trail.length).toBeGreaterThan(0)
    clearDemo()
    const again = await seedDemo(OPTS)
    expect(again.governance.approvals).toEqual({ 'DEMO-APR-0001': 9, 'DEMO-APR-0002': 10, 'DEMO-APR-0003': 11, 'DEMO-APR-0004': 12, 'DEMO-APR-0005': 13, 'DEMO-APR-0006': 14, 'DEMO-APR-0007': 15, 'DEMO-APR-0008': 16 })
    expect(getApproval(1)).toBeNull()
    expect(getApproval(9)).toMatchObject({ subjectId: 'DEMO-CT-0011', state: 'submitted', requiredTier: 'cfo' })
    expect(listApprovals({ subjectType: 'contract', subjectId: 'DEMO-CT-0011' }).map((a) => a.id)).toEqual([9])
    expect(getContract('DEMO-CT-0011')).toMatchObject({ approvalId: 9 })
    expect(listAudit({ entity: 'approval', entityId: '1' })).toEqual(trail)
    // The chain keeps the first seeding's rows and gains the second's; the 'seed' row itself is written once per database.
    expect(again.counts).toMatchObject({ proc_approvals: 8, proc_audit_log: first.counts.proc_audit_log * 2 - 1 })
    expect(listAudit({ entity: 'seed', entityId: 'DEMO' })).toHaveLength(1)
    expect(verifyChain().ok).toBe(true)
  })

  it('writes the first mark: one proc_marks row per line and the group row, all DEMO at the as-of, the FX block crossing the seeded AUD driver at the spot', async () => {
    await seedDemo(OPTS)
    const marks = listMarks()
    expect(marks).toHaveLength(8)
    expect(marks.map((m) => m.commodity).sort()).toEqual([...PROC_COMMODITY_IDS].sort())
    expect(marks.every((m) => m.asOf === AS_OF && m.tag === 'DEMO')).toBe(true)
    const corn = marks.find((m) => m.commodity === 'corn')!
    expect(corn.prices.months.find((m) => m.month === '2027-03')).toMatchObject({ settle: 441.5, source: 'snapshot:CME settle' })
    expect(corn.prices.fx).toMatchObject({ usdPhp: 63.143, asOf: DEMO_AS_OF, source: 'snapshot:Yahoo AUDUSD=X 0.655 × snapshot:BSP weighted average' })
    expect(corn.prices.fx.audPhp).toBeCloseTo(AUD_USD * 63.143, 6)
    expect(latestGroupMark()).toMatchObject({ asOf: AS_OF, tag: 'DEMO' })
  })

  it('the CLI guard refuses gold.db and an unset DB_PATH, and accepts a demo database', () => {
    const message = /^Refusing to seed .*: set DB_PATH=data\/demo\.db \(the real database is never seeded\)$/
    expect(seedRefusal('C:\\Development Projects\\Paloma\\data\\gold.db', 'data/gold.db')).toMatch(message)
    expect(seedRefusal('/srv/paloma/data/GOLD.DB', 'data/GOLD.DB')).toMatch(message)
    expect(seedRefusal('/srv/paloma/data/gold.db', undefined)).toMatch(message)
    expect(seedRefusal('/srv/paloma/data/demo.db', undefined)).toMatch(message)
    expect(seedRefusal('/srv/paloma/data/demo.db', '  ')).toMatch(message)
    expect(seedRefusal('C:\\Development Projects\\Paloma\\data\\demo.db', 'data/demo.db')).toBeNull()
    expect(seedRefusal('/tmp/e2e.db', 'data/e2e.db')).toBeNull()
  })
})
