-- Procurement strategy engine (Stage 9, S9-1: Blueprint D's strategy tables as the Stage 9 facts
-- sheet §3 adapts them): the strategy run registry, the recommendations of a recommend run with the
-- seam's link to the approval and the decision each became, the decision-backtest rows of a backtest
-- run, feed LP runs (the LP is descoped to the master plan's rung 3 in Stage 9: the table waits for a
-- later job) and the AI window checks (Stage 10). server/procurement/strategy/repo.ts is the only
-- reader and writer; the demo clear of server/procurement/repo.ts deletes their DEMO rows.
-- Conventions a reader must know:
-- - commodity holds a requirement line (shared/procurement.ts PROC_COMMODITY_IDS) and references
--   proc_commodities; only an LP run may leave it NULL (a group-level run).
-- - Vocabulary CHECKs list the frozen unions: RecommendationAction, StrategyInstrument, the confidence
--   levels and StrategyId (shared/procurement/strategy.ts), ValidationStatus
--   (shared/procurement/forecast.ts), the personas (shared/procurement.ts), the run kinds and statuses,
--   the LP and window-check statuses and the tags. strategy/repo.test.ts pins every list against the
--   TS union (each member inserts, a non-member is refused), so a new member is a NEW migration that
--   rebuilds the table, never an edit of this file. The LP species is left open on purpose: the LP
--   lands later and its species list is not frozen.
-- - Shapes: an as-of is a calendar date 'YYYY-MM-DD'; a month (delivery month, backtest period) is
--   'YYYY-MM', the book's shape; an instant is 'YYYY-MM-DDTHH:MM:SSZ' (UTC, whole seconds). `date(x)
--   IS x` refuses '2026-02-30' and '2026-13-01' (date() normalises the first and answers NULL for the
--   second; IS, unlike =, never lets a NULL pass a CHECK). JSON lives in TEXT columns.
-- - A recommendation's lead is the months from its as-of month to its delivery month (0 = the as-of
--   month), checked against both. Its horizon is the forecast horizon of the delivery month counted
--   from the live forecast's ORIGIN month (Stage 9 decision 1): NULL without a live origin, and not
--   bounded to 1..12 (a stale origin puts the far months beyond h12; they are 'untested').
-- - A run's recommendations, backtest rows and LP rows go with it (ON DELETE CASCADE); the repository
--   writes them under the run's line, as-of and tag, so the demo clear removes a DEMO run whole.
-- - Recommendations are insert-only (decision 15), whatever the verb (UPDATE, UPDATE OR REPLACE,
--   INSERT, INSERT OR REPLACE, REPLACE, an upsert). Three triggers hold it:
--   proc_recommendations_insert_only (BEFORE UPDATE) aborts every UPDATE but the seam's: approval_id
--   and decision_id set together, once, from NULL, with every other column unchanged (IS);
--   proc_recommendations_link_once (BEFORE UPDATE) aborts a link to an approval or a decision that
--   already backs another recommendation BEFORE the UNIQUE indexes see it, because an UPDATE OR
--   REPLACE resolves that conflict by deleting the other, linked, recommendation;
--   proc_recommendations_no_replace (BEFORE INSERT) aborts an insert born with a link (a link comes
--   only from the seam's update) and an insert that names a stored id or a stored (run, line, month),
--   because REPLACE resolves such a conflict by deleting the stored row, which no UPDATE trigger
--   sees: it could rewrite a recommendation or wipe its link. A plain duplicate insert therefore
--   reports 'insert-only' rather than UNIQUE. As 086's proc_forecast_live: in a BEFORE INSERT trigger
--   NEW.id is -1 while AUTOINCREMENT picks the id, and a stored id is always positive (CHECK id > 0).
--   The UNIQUE indexes and the CHECK that pairs the links stay as backstops. Deletes stay possible (a
--   run's cascade, the demo clear). The two link columns reference the approval and the decision
--   WITHOUT an ON DELETE action: a SET NULL would be an update the trigger refuses, so a linked
--   recommendation goes before its approval and decision (the demo clear's order).
-- - Window checks: one row per generation (succeeded or failed, both billed); freshness =
--   (commodity, window_id, server_as_of), model-agnostic, as ai_analyses (044). A check keeps its
--   billed row when the recommendation it read is deleted (recommendation_id becomes NULL).
-- - The LP and window-check tables carry vocabulary and shape CHECKs only: their writers come in
--   later stages, so rules between columns (an optimal solve holds a solution, a succeeded check a
--   response, a failed one its error) live in the repository, where a later stage can change them.
-- - Tags: every table carries 'live' | 'DEMO' and joins TAGGED_TABLES (server/procurement/repo.ts).

CREATE TABLE proc_strategy_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  kind            TEXT NOT NULL CHECK (kind IN ('recommend', 'backtest', 'lp')),
  commodity       TEXT REFERENCES proc_commodities (id),
  as_of           TEXT NOT NULL CHECK (date(as_of) IS as_of),
  status          TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  params          TEXT NOT NULL,                  -- JSON object: what the run was asked to do
  manifest        TEXT NOT NULL,                  -- JSON object: the inputs it read
  summary         TEXT,                           -- JSON object: what it produced; NULL until it completes
  error           TEXT,
  started_at      TEXT NOT NULL CHECK (started_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  finished_at     TEXT CHECK (finished_at IS NULL OR finished_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  duration_ms     INTEGER CHECK (duration_ms IS NULL OR (typeof(duration_ms) = 'integer' AND duration_ms >= 0)),
  job_run_id      INTEGER,                        -- job_runs.id of the job that ran it (no FK: the job history is pruned); NULL from the CLI
  policy_version  INTEGER NOT NULL REFERENCES proc_policy_versions (version),
  tag             TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  CHECK (kind = 'lp' OR commodity IS NOT NULL),
  CHECK ((status = 'running') = (finished_at IS NULL)),
  CHECK (status <> 'failed' OR error IS NOT NULL)
);
CREATE INDEX idx_proc_sr_latest ON proc_strategy_runs (kind, commodity, status, as_of, id);

-- One row per (run, line, delivery month): every field of the frozen Recommendation (scalars as
-- columns, objects and arrays as JSON) plus the horizon, the lead, the score S, the approver tier and
-- the seam's two links.
CREATE TABLE proc_recommendations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  run_id            INTEGER NOT NULL REFERENCES proc_strategy_runs (id) ON DELETE CASCADE,
  commodity         TEXT NOT NULL REFERENCES proc_commodities (id),
  as_of             TEXT NOT NULL CHECK (date(as_of) IS as_of),
  delivery_month    TEXT NOT NULL CHECK (length(delivery_month) = 7 AND date(delivery_month || '-01') IS delivery_month || '-01'),
  horizon           INTEGER CHECK (horizon IS NULL OR typeof(horizon) = 'integer'),
  lead              INTEGER NOT NULL CHECK (typeof(lead) = 'integer' AND lead >= 0),
  action            TEXT NOT NULL CHECK (action IN ('buy_now', 'layer', 'wait', 'restrict')),
  tonnes            REAL NOT NULL CHECK (tonnes >= 0),
  tonnes_range      TEXT NOT NULL,                -- JSON [lo, hi]
  instrument        TEXT NOT NULL CHECK (instrument IN ('cfr_basis_fix_futures', 'physical_fixed', 'futures', 'call', 'collar', 'none')),
  tranches          TEXT NOT NULL,                -- JSON {count, cadenceDays, completeBy}
  confidence        TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  expected_saving   TEXT,                         -- JSON {mean, ciLo, ciHi, n}: PHP/t vs ratable; NULL without a strategy backtest
  worst_case_php_t  REAL,
  validation        TEXT NOT NULL CHECK (validation IN ('passed', 'failed', 'untested')),
  evidence          TEXT NOT NULL,                -- JSON EvidenceChip[]
  counter_argument  TEXT NOT NULL CHECK (counter_argument <> ''),
  agreement_score   REAL NOT NULL CHECK (agreement_score >= 0 AND agreement_score <= 1),
  clips             TEXT NOT NULL,                -- JSON PolicyClip[]
  coverage          TEXT NOT NULL,                -- JSON {current, target, min, max, p10Cap}
  policy_version    INTEGER NOT NULL REFERENCES proc_policy_versions (version),
  text              TEXT NOT NULL CHECK (text <> ''),
  modeled           INTEGER NOT NULL DEFAULT 1 CHECK (modeled = 1),
  provenance        TEXT NOT NULL,                -- JSON Provenance
  score             REAL NOT NULL,                -- S = Σ weight × component over the non-gated components (decision 6)
  required_tier     TEXT NOT NULL CHECK (required_tier IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  approval_id       INTEGER REFERENCES proc_approvals (id),
  decision_id       TEXT REFERENCES proc_decisions (id),
  tag               TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  CHECK (lead = (CAST(substr(delivery_month, 1, 4) AS INTEGER) - CAST(substr(as_of, 1, 4) AS INTEGER)) * 12
                + CAST(substr(delivery_month, 6, 2) AS INTEGER) - CAST(substr(as_of, 6, 2) AS INTEGER)),
  CHECK ((approval_id IS NULL) = (decision_id IS NULL))
);
CREATE UNIQUE INDEX idx_proc_reco_key ON proc_recommendations (run_id, commodity, delivery_month);
CREATE INDEX idx_proc_reco ON proc_recommendations (commodity, as_of, delivery_month);
-- One recommendation per approval and per decision (the seam makes one of each per recommendation).
CREATE UNIQUE INDEX idx_proc_reco_approval ON proc_recommendations (approval_id) WHERE approval_id IS NOT NULL;
CREATE UNIQUE INDEX idx_proc_reco_decision ON proc_recommendations (decision_id) WHERE decision_id IS NOT NULL;
CREATE TRIGGER proc_recommendations_insert_only BEFORE UPDATE ON proc_recommendations
WHEN NOT (
  OLD.approval_id IS NULL AND OLD.decision_id IS NULL AND NEW.approval_id IS NOT NULL AND NEW.decision_id IS NOT NULL
  AND NEW.id IS OLD.id AND NEW.run_id IS OLD.run_id AND NEW.commodity IS OLD.commodity AND NEW.as_of IS OLD.as_of
  AND NEW.delivery_month IS OLD.delivery_month AND NEW.horizon IS OLD.horizon AND NEW.lead IS OLD.lead
  AND NEW.action IS OLD.action AND NEW.tonnes IS OLD.tonnes AND NEW.tonnes_range IS OLD.tonnes_range
  AND NEW.instrument IS OLD.instrument AND NEW.tranches IS OLD.tranches AND NEW.confidence IS OLD.confidence
  AND NEW.expected_saving IS OLD.expected_saving AND NEW.worst_case_php_t IS OLD.worst_case_php_t
  AND NEW.validation IS OLD.validation AND NEW.evidence IS OLD.evidence AND NEW.counter_argument IS OLD.counter_argument
  AND NEW.agreement_score IS OLD.agreement_score AND NEW.clips IS OLD.clips AND NEW.coverage IS OLD.coverage
  AND NEW.policy_version IS OLD.policy_version AND NEW.text IS OLD.text AND NEW.modeled IS OLD.modeled
  AND NEW.provenance IS OLD.provenance AND NEW.score IS OLD.score AND NEW.required_tier IS OLD.required_tier
  AND NEW.tag IS OLD.tag AND NEW.created_at IS OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'proc_recommendations is insert-only');
END;
CREATE TRIGGER proc_recommendations_no_replace BEFORE INSERT ON proc_recommendations
WHEN NEW.approval_id IS NOT NULL OR NEW.decision_id IS NOT NULL OR EXISTS (SELECT 1 FROM proc_recommendations r WHERE r.id = NEW.id OR (r.run_id = NEW.run_id AND r.commodity = NEW.commodity AND r.delivery_month = NEW.delivery_month))
BEGIN
  SELECT RAISE(ABORT, 'proc_recommendations is insert-only');
END;
CREATE TRIGGER proc_recommendations_link_once BEFORE UPDATE ON proc_recommendations
WHEN EXISTS (SELECT 1 FROM proc_recommendations r WHERE r.id <> OLD.id AND (r.approval_id = NEW.approval_id OR r.decision_id = NEW.decision_id))
BEGIN
  SELECT RAISE(ABORT, 'proc_recommendations: that approval or decision already backs another recommendation');
END;

-- One row per (run, line, strategy) of the decision backtest; metrics holds the
-- StrategyBacktestResult figures, path and modeled_components the rest.
CREATE TABLE proc_strategy_backtests (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id              INTEGER NOT NULL REFERENCES proc_strategy_runs (id) ON DELETE CASCADE,
  commodity           TEXT NOT NULL REFERENCES proc_commodities (id),
  strategy            TEXT NOT NULL CHECK (strategy IN ('ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'perfect_foresight')),
  period_from         TEXT NOT NULL CHECK (length(period_from) = 7 AND date(period_from || '-01') IS period_from || '-01'),
  period_to           TEXT NOT NULL CHECK (length(period_to) = 7 AND date(period_to || '-01') IS period_to || '-01'),
  metrics             TEXT NOT NULL,              -- JSON {achievedPhpPerT, ratablePhpPerT, savingPhpPerT, pBeatRatable, worst12m, cfar95, turnover, permutation, regimes}
  path                TEXT NOT NULL,              -- JSON [{month, achieved, ratable, coverage}]
  modeled_components  TEXT NOT NULL,              -- JSON string[]
  tag                 TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  CHECK (period_from <= period_to)
);
CREATE UNIQUE INDEX idx_proc_sbt_key ON proc_strategy_backtests (run_id, commodity, strategy);

-- Feed least-cost LP solves (Blueprint D's shape; filled by a later job).
CREATE TABLE proc_lp_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER REFERENCES proc_strategy_runs (id) ON DELETE CASCADE,
  species        TEXT NOT NULL CHECK (species <> ''),
  as_of          TEXT NOT NULL CHECK (date(as_of) IS as_of),
  inputs         TEXT NOT NULL,                   -- JSON: prices, nutrient matrix, constraints
  solution       TEXT,                            -- JSON: the inclusion rates
  shadow_prices  TEXT,                            -- JSON: the duals of the binding constraints
  breakevens     TEXT,                            -- JSON: break-even prices
  status         TEXT NOT NULL CHECK (status IN ('optimal', 'infeasible', 'failed')),
  tag            TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z')
);
CREATE INDEX idx_proc_lp_species ON proc_lp_runs (species, id);

-- AI window checks: one row per generation (succeeded or failed, both billed); freshness = (commodity, window_id, server_as_of).
CREATE TABLE proc_window_checks (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key          TEXT NOT NULL CHECK (cache_key <> ''),
  commodity          TEXT NOT NULL REFERENCES proc_commodities (id),
  window_id          TEXT NOT NULL CHECK (window_id <> ''),
  recommendation_id  INTEGER REFERENCES proc_recommendations (id) ON DELETE SET NULL,
  model              TEXT NOT NULL CHECK (model <> ''),
  fallback           INTEGER NOT NULL DEFAULT 0 CHECK (fallback IN (0, 1)),
  prompt_version     INTEGER NOT NULL CHECK (typeof(prompt_version) = 'integer' AND prompt_version > 0),
  status             TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  response           TEXT,                        -- JSON: the normalised reply (Stage 10 owns its shape)
  context            TEXT NOT NULL DEFAULT '[]',  -- JSON: the blocks read, e.g. [{name, present, asOf}]
  raw_text           TEXT,
  error              TEXT,
  tokens             INTEGER CHECK (tokens IS NULL OR tokens >= 0),
  cost_usd           REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  unsupported_count  INTEGER NOT NULL DEFAULT 0 CHECK (unsupported_count >= 0),
  server_as_of       TEXT,
  tag                TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z')
);
CREATE INDEX idx_proc_wc_fresh ON proc_window_checks (commodity, window_id, server_as_of, status, id);
