import { describe, expect, it } from 'vitest'
import { useTestDb } from '../db/client.js'
import { PROC_COMMODITY_IDS } from '../../shared/procurement.js'
import { ensureProcurement } from './repo.js'

describe('procurement migrations 080–088', () => {
  it('applies the eight files, seeds the eight requirement lines and keeps foreign keys clean', () => {
    const db = useTestDb()
    const applied = (db.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name)
    for (const f of ['080_procurement_core.sql', '081_procurement_book.sql', '082_procurement_landed_cost.sql', '083_procurement_governance.sql', '084_procurement_decisions_alerts.sql', '085_procurement_data.sql', '086_procurement_forecast.sql', '087_procurement_strategy.sql', '088_procurement_options.sql']) expect(applied).toContain(f)
    const lines = (db.prepare('SELECT id FROM proc_commodities ORDER BY sort').all() as { id: string }[]).map((r) => r.id)
    expect(lines).toEqual([...PROC_COMMODITY_IDS])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('088: option columns on proc_hedges with their vocabularies, and insert-only advice', () => {
    const db = useTestDb()
    const cols = (db.prepare('PRAGMA table_info(proc_hedges)').all() as { name: string }[]).map((c) => c.name)
    for (const c of ['structure_id', 'structure_kind', 'option_expiry', 'quote_source', 'quote_at', 'implied_vol', 'parent_hedge_id', 'close_reason']) expect(cols).toContain(c)
    db.prepare(`INSERT INTO proc_hedges (id, commodity, instrument, root, contract_month, side, lots, price, trade_date, status) VALUES ('H1', 'corn', 'futures', 'ZC', '2027-03', 'buy', 1, 450, '2026-11-10', 'draft')`).run()
    expect(() => db.prepare(`UPDATE proc_hedges SET structure_kind = 'spread' WHERE id = 'H1'`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`UPDATE proc_hedges SET close_reason = 'gone' WHERE id = 'H1'`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`UPDATE proc_hedges SET option_expiry = '2027-02-30' WHERE id = 'H1'`).run()).toThrow(/CHECK/)
    db.prepare(`UPDATE proc_hedges SET structure_kind = 'collar', close_reason = 'exercised', option_expiry = '2027-02-19', implied_vol = 0.24 WHERE id = 'H1'`).run()
    ensureProcurement()
    const version = (db.prepare('SELECT MAX(version) AS v FROM proc_policy_versions').get() as { v: number }).v
    db.prepare(`INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version) VALUES ('hedge', 'H1', 'corn', 'derivative', 1, 'submitted', 'treasury', 'desk', ?)`).run(version)
    db.prepare(`INSERT INTO proc_advice (approval_id, persona, stance, note) VALUES (1, 'head_procurement', 'support', 'Physical is 60 % fixed; the cap protects the rest')`).run()
    expect(() => db.prepare(`UPDATE proc_advice SET stance = 'oppose'`).run()).toThrow(/insert-only/)
    expect(() => db.prepare(`INSERT INTO proc_advice (approval_id, persona, stance, note) VALUES (1, 'head_procurement', 'maybe', 'x')`).run()).toThrow(/CHECK/)
  })

  it('makes the audit log append-only with the first triggers in the repo', () => {
    const db = useTestDb()
    const triggers = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'proc_audit_log'`).all() as { name: string }[]).map((r) => r.name).sort()
    expect(triggers).toEqual(['proc_audit_no_delete', 'proc_audit_no_update'])
    db.prepare(`INSERT INTO proc_audit_log (entity, entity_id, action, actor_persona, at, row_hash) VALUES ('approval', '1', 'submit', 'desk', '2026-11-10T00:00:00Z', 'abc')`).run()
    expect(() => db.prepare(`UPDATE proc_audit_log SET reason = 'x' WHERE id = 1`).run()).toThrow(/append-only/)
    expect(() => db.prepare(`DELETE FROM proc_audit_log WHERE id = 1`).run()).toThrow(/append-only/)
    expect((db.prepare('SELECT reason FROM proc_audit_log WHERE id = 1').get() as { reason: string | null }).reason).toBeNull()
  })

  it('enforces the vocabulary and the shape of requirements, hedges, tariffs and freight routes', () => {
    const db = useTestDb()
    db.prepare(`INSERT INTO proc_entities (id, name, short, segment) VALUES ('bmeg', 'B-MEG', 'B-MEG', 'food')`).run()
    const req = (p10: number, p50: number, p90: number, month = '2027-01') =>
      db.prepare(`INSERT INTO proc_requirements (id, entity_id, commodity, month, source, p10, p50, p90, as_of) VALUES (?, 'bmeg', 'corn', ?, 'modeled', ?, ?, ?, '2026-11-10')`).run(`${month}-${p50}`, month, p10, p50, p90)
    expect(() => req(100, 90, 120)).toThrow(/CHECK/)
    expect(() => req(60, 90, 120, '2027-1')).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_requirements (id, entity_id, commodity, month, source, p10, p50, p90, as_of) VALUES ('x', 'bmeg', 'barley', '2027-01', 'modeled', 1, 2, 3, '2026-11-10')`).run()).toThrow(/FOREIGN KEY/)
    req(60, 90, 120)
    expect(() => req(60, 90, 120)).toThrow(/UNIQUE/)

    const hedge = (instrument: string, root: string, delta: number) =>
      db.prepare(`INSERT INTO proc_hedges (id, commodity, instrument, root, contract_month, side, lots, price, delta, trade_date, status) VALUES (?, 'corn', ?, ?, '2027-03', 'buy', 10, 455, ?, '2026-11-06', 'open')`).run(`${instrument}-${root}-${delta}`, instrument, root, delta)
    expect(() => hedge('futures', 'ZC', 1.5)).toThrow(/CHECK/)
    expect(() => hedge('cfd', 'ZC', 1)).toThrow(/CHECK/)
    expect(() => hedge('futures', 'GC', 1)).toThrow(/CHECK/)
    hedge('futures', 'KE', 1)

    expect(() => db.prepare(`INSERT INTO proc_tariff_rates (id, commodity, hs_code, regime, quota_bucket, rate_pct, valid_from, source, confidence) VALUES ('t', 'corn', '1005.90', 'MFN', 'in', 101, '2024-07-01', 'x', 'high')`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_freight_routes (id, origin, origin_label, discharge_port, distance_factor, as_of, confidence) VALUES ('r', 'US', 'US Gulf', 'Batangas', 0.9, '2026-11-08', 'low')`).run()).toThrow(/CHECK/)
    expect(() => db.prepare(`INSERT INTO proc_inventory (id, entity_id, commodity, as_of, location, tonnes) VALUES ('i', 'bmeg', 'corn', '2026-11-08', 'Golden Bay', -1)`).run()).toThrow(/CHECK/)
  })

  it('keeps one open alert per dedupe key and ties approvals to an existing policy version', () => {
    const db = useTestDb()
    const alert = () =>
      db.prepare(`INSERT INTO proc_alerts (kind, severity, commodity, month, dedupe_key, message, raised_at) VALUES ('coverage_below_min', 'breach', 'corn', '2027-01', 'corn:2027-01:below', 'Corn Jan-2027 below minimum', '2026-11-10T00:00:00Z')`).run()
    alert()
    expect(() => alert()).toThrow(/UNIQUE/)
    db.prepare(`UPDATE proc_alerts SET resolved_at = '2026-11-11T00:00:00Z' WHERE id = 1`).run()
    alert()
    expect(() => db.prepare(`INSERT INTO proc_alerts (kind, severity, dedupe_key, message, raised_at) VALUES ('mystery', 'info', 'k', 'm', '2026-11-10T00:00:00Z')`).run()).toThrow(/CHECK/)

    const approval = (version: number) =>
      db.prepare(`INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version) VALUES ('contract', 'DEMO-CT-0001', 'corn', 'physical', 903830000, 'submitted', 'cfo', 'desk', ?)`).run(version)
    expect(() => approval(1)).toThrow(/FOREIGN KEY/)
    db.prepare(`INSERT INTO proc_policy_versions (policy, set_by) VALUES ('{}', 'system')`).run()
    approval(1)
    expect(() => db.prepare(`INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version) VALUES ('hedge', 'H', 'corn', 'derivative', 1, 'submitted', 'treasury', 'desk', 1)`).run()).not.toThrow()
    expect(() => db.prepare(`INSERT INTO proc_approvals (subject_type, subject_id, commodity, ladder, notional_php, state, required_tier, maker_persona, policy_version) VALUES ('hedge', 'H', 'corn', 'options', 1, 'submitted', 'treasury', 'desk', 1)`).run()).toThrow(/CHECK/)
    expect(db.pragma('foreign_key_check')).toEqual([])
  })
})
