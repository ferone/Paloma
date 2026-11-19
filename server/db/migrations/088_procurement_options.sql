-- Options hedging (options program Stage 2): what a booked option needs beyond 081's columns, added
-- in place (ALTER TABLE … ADD COLUMN, no table rebuild), and the advice the Head of Procurement
-- gives on a derivative proposal.
-- - structure_id / structure_kind: the legs of one structure share an id. A collar is a bought call
--   (the cap) and a sold put (the floor) with structure_kind 'collar'; a single option or a future
--   leaves both NULL. A written leg never stands alone: the API refuses a sold put without its
--   collar call (shared/procurement.ts hedgeInputSchema), which a CHECK across rows cannot say.
-- - option_expiry: the option's last trading day as booked (shared/procurement/optionExpiry.ts at
--   trade, or the broker's confirmation), NULL for futures and FX legs.
-- - quote_source / quote_at / implied_vol: where the premium came from. 'model' = Black-76 on the
--   realised-vol chain (optionPricer.ts); 'broker' = a quoted premium, whose implied vol is solved at
--   trade (black76.ts impliedVol) and then prices every later mark of the hedge.
-- - parent_hedge_id: the option a future came from when an option is exercised (the option closes at
--   its intrinsic value with close_reason 'exercised'; the new futures row points back to it), so
--   no new status is needed and 081's status CHECK stays as it is.
-- - close_reason: why a hedge left the book — sold back, exercised, assigned (a written leg), lapsed
--   (expired out of the money) or unwound (bought back when physical took over).
ALTER TABLE proc_hedges ADD COLUMN structure_id TEXT;
ALTER TABLE proc_hedges ADD COLUMN structure_kind TEXT CHECK (structure_kind IS NULL OR structure_kind IN ('collar'));
ALTER TABLE proc_hedges ADD COLUMN option_expiry TEXT CHECK (option_expiry IS NULL OR date(option_expiry) IS option_expiry);
ALTER TABLE proc_hedges ADD COLUMN quote_source TEXT CHECK (quote_source IS NULL OR quote_source IN ('model', 'broker'));
ALTER TABLE proc_hedges ADD COLUMN quote_at TEXT;
ALTER TABLE proc_hedges ADD COLUMN implied_vol REAL CHECK (implied_vol IS NULL OR (implied_vol > 0 AND implied_vol < 5));
ALTER TABLE proc_hedges ADD COLUMN parent_hedge_id TEXT REFERENCES proc_hedges (id);
ALTER TABLE proc_hedges ADD COLUMN close_reason TEXT CHECK (close_reason IS NULL OR close_reason IN ('sold', 'exercised', 'assigned', 'lapsed', 'unwound'));
CREATE INDEX idx_proc_hedges_structure ON proc_hedges (structure_id) WHERE structure_id IS NOT NULL;

-- Advice on an approval: a stance and a note from a persona without authority on its ladder (the
-- Head of Procurement and the desk on a derivative). Advice never changes the approval's state; each
-- row is mirrored as an 'advise' entry in proc_audit_log. Insert-only.
CREATE TABLE proc_advice (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  approval_id  INTEGER NOT NULL REFERENCES proc_approvals (id),
  persona      TEXT NOT NULL CHECK (persona IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  stance       TEXT NOT NULL CHECK (stance IN ('support', 'oppose', 'note')),
  note         TEXT NOT NULL CHECK (note <> '' AND length(note) <= 1000),
  tag          TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_proc_advice_approval ON proc_advice (approval_id);
CREATE TRIGGER proc_advice_no_update BEFORE UPDATE ON proc_advice BEGIN SELECT RAISE(ABORT, 'proc_advice is insert-only'); END;
