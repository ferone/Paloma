-- Decision log (frozen recommendation / override snapshots with pre-registered benchmarks),
-- their scored outcomes once the target month has passed, the alerts engine's rows and the
-- dated price snapshots the demo seed and the marks fall back to (never contract_bars).

CREATE TABLE proc_decisions (                   -- append-only by convention (no UPDATE / DELETE in code)
  id               TEXT PRIMARY KEY,
  as_of            TEXT NOT NULL,
  commodity        TEXT NOT NULL REFERENCES proc_commodities (id),
  entity_id        TEXT REFERENCES proc_entities (id),
  kind             TEXT NOT NULL CHECK (kind IN ('recommendation', 'override', 'committee')),
  target_month     TEXT NOT NULL CHECK (target_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  action           TEXT NOT NULL CHECK (action IN ('buy_physical', 'fix_price', 'hedge_futures', 'buy_call', 'collar', 'wait', 'reduce')),
  tonnes           REAL NOT NULL CHECK (tonnes >= 0),
  rationale        TEXT NOT NULL,
  signals          TEXT NOT NULL DEFAULT '{}',  -- JSON
  reference_usd_t  REAL,
  reference_php_t  REAL,
  benchmarks       TEXT NOT NULL DEFAULT '{}',  -- JSON {ratablePhpT, budgetLockPhpT, futuresCurvePhpT}
  forecast_run_id  INTEGER,
  policy_version   INTEGER REFERENCES proc_policy_versions (version),
  approval_id      INTEGER,
  override_of      TEXT REFERENCES proc_decisions (id),
  reason_code      TEXT,
  tag              TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_proc_decisions ON proc_decisions (commodity, target_month, as_of);

CREATE TABLE proc_decision_outcomes (
  decision_id       TEXT PRIMARY KEY REFERENCES proc_decisions (id),
  realised_php_t    REAL NOT NULL,
  realised_usd_t    REAL NOT NULL,
  vs_ratable_php_t  REAL,
  vs_budget_php_t   REAL,
  vs_curve_php_t    REAL,
  scored_at         TEXT NOT NULL,
  method            TEXT NOT NULL DEFAULT 'landedCost@v1',
  note              TEXT
);

CREATE TABLE proc_alerts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  kind             TEXT NOT NULL CHECK (kind IN ('coverage_below_min', 'coverage_above_max', 'coverage_capped', 'p10_cap_breach', 'hedge_ceiling', 'time_trigger', 'value_trigger_buy', 'value_trigger_restrict', 'budget_at_risk', 'origin_concentration', 'policy_event', 'data_stale', 'fx_doc_threshold')),
  severity         TEXT NOT NULL CHECK (severity IN ('info', 'watch', 'breach')),
  commodity        TEXT REFERENCES proc_commodities (id),
  month            TEXT,
  dedupe_key       TEXT NOT NULL,
  message          TEXT NOT NULL,
  payload          TEXT NOT NULL DEFAULT '{}',  -- JSON
  raised_at        TEXT NOT NULL,
  resolved_at      TEXT,
  acknowledged_by  TEXT,
  acknowledged_at  TEXT,
  tag              TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
CREATE UNIQUE INDEX idx_proc_alerts_open ON proc_alerts (dedupe_key) WHERE resolved_at IS NULL;

-- Dated observed prices (listed months, FX) kept apart from the market-data store: the last
-- fallback of the price reader, labelled with its source, never invented.
CREATE TABLE proc_price_snapshots (
  as_of   TEXT NOT NULL,
  symbol  TEXT NOT NULL,                        -- ZCH27, ZMF27, SBH27, USDPHP, ...
  price   REAL NOT NULL CHECK (price > 0),
  source  TEXT NOT NULL,
  note    TEXT,
  tag     TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  PRIMARY KEY (as_of, symbol)
);
