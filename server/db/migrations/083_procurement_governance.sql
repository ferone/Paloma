-- Governance: approvals (typed state machine, two delegation-of-authority ladders in pesos, the
-- policy version they were judged against) and the append-only, hash-chained audit log.
-- First CREATE TRIGGER statements in the repo: an UPDATE or DELETE on proc_audit_log aborts at
-- the database level, so append-only is a property of the file, not a convention of the code.
-- `at` is set by TypeScript (ISO) inside the same transaction as the mutation, so it is part of
-- the hashed payload: row_hash = sha256(prev_hash ?? '' | canonical JSON of the row's fields).

CREATE TABLE proc_approvals (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_type    TEXT NOT NULL CHECK (subject_type IN ('contract', 'hedge', 'budget', 'supplier_award', 'policy_exception')),
  subject_id      TEXT NOT NULL,
  commodity       TEXT NOT NULL REFERENCES proc_commodities (id),
  ladder          TEXT NOT NULL CHECK (ladder IN ('physical', 'derivative')),
  notional_php    REAL NOT NULL CHECK (notional_php >= 0),
  notional_usd    REAL CHECK (notional_usd IS NULL OR notional_usd >= 0),
  volume_t        REAL,
  window_start    TEXT,
  window_end      TEXT,
  state           TEXT NOT NULL CHECK (state IN ('draft', 'submitted', 'escalated', 'approved', 'rejected', 'withdrawn', 'executed', 'superseded')),
  required_tier   TEXT NOT NULL CHECK (required_tier IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  maker_persona   TEXT NOT NULL CHECK (maker_persona IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  decided_by      TEXT CHECK (decided_by IS NULL OR decided_by IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  decision_note   TEXT,
  policy_version  INTEGER NOT NULL REFERENCES proc_policy_versions (version),
  policy_breach   INTEGER NOT NULL DEFAULT 0,
  evidence        TEXT NOT NULL DEFAULT '{}',   -- JSON snapshot: forecast run id, AI reading id + hash, prices as-of, coverage cell
  tag             TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_proc_approvals_state ON proc_approvals (state, commodity);
CREATE INDEX idx_proc_approvals_subject ON proc_approvals (subject_type, subject_id);

CREATE TABLE proc_audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  entity         TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  action         TEXT NOT NULL,
  actor_persona  TEXT NOT NULL,                -- desk | head_procurement | treasury | cfo | risk_committee | admin | system
  actor_note     TEXT,
  reason         TEXT,
  before         TEXT,
  after          TEXT,
  context        TEXT,
  at             TEXT NOT NULL,
  prev_hash      TEXT,
  row_hash       TEXT NOT NULL,
  tag            TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
CREATE INDEX idx_proc_audit_entity ON proc_audit_log (entity, entity_id);
CREATE TRIGGER proc_audit_no_update BEFORE UPDATE ON proc_audit_log BEGIN SELECT RAISE(ABORT, 'proc_audit_log is append-only'); END;
CREATE TRIGGER proc_audit_no_delete BEFORE DELETE ON proc_audit_log BEGIN SELECT RAISE(ABORT, 'proc_audit_log is append-only'); END;
