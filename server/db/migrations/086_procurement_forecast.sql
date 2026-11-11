-- Procurement forecasting (Stage 8; Blueprint D's forecast tables, adapted): the run registry, the
-- backtest's points / scores / tests / forecast-value-added rows, the immutable live vintages with
-- their actuals and scores, and analyst overrides. server/procurement/forecast/repo.ts is the only
-- reader and writer. Conventions a reader must know:
-- - commodity holds a requirement line (shared/procurement.ts PROC_COMMODITY_IDS) and references
--   proc_commodities; only a group-level run (kind lp | cfar) may leave commodity and target NULL.
-- - Vocabulary CHECKs list the ids of shared/procurement/forecast.ts and shared/procurement.ts:
--   targets, windows, run kinds and statuses, horizon buckets, FVA steps and metrics, test names and
--   losses, method ids, personas, tags. forecast/repo.test.ts pins every list against the TS
--   constants (each member inserts, a non-member is refused), so a new id is a NEW migration that
--   rebuilds the table, never an edit of this file. Score metric ids, regimes and the reason code of
--   an override are left open on purpose: FORECAST_METRICS is the list most likely to grow, and the
--   contract types a regime and a reason code as free text.
-- - Shapes: a month is 'YYYY-MM-01'; an origin is the LAST calendar day of its month; a row that
--   carries both has target_month = the origin's month + horizon (an integer 1..12); an instant is
--   'YYYY-MM-DDTHH:MM:SSZ' (UTC, whole seconds). `date(x) IS x` refuses '2026-02-30' and '2026-13-01':
--   date() normalises the first and answers NULL for the second, and IS, unlike =, never lets a NULL
--   pass a CHECK.
-- - A run's points, scores, tests and fva rows go with it (ON DELETE CASCADE). Live vintages never
--   do: proc_forecast_live is append-only at the database level, by its key AND by its id. UPDATE and
--   DELETE abort. The BEFORE INSERT trigger proc_forecast_live_first_vintage applies two rules, in
--   this order, whatever the verb (INSERT, INSERT OR IGNORE, INSERT OR REPLACE, REPLACE, an upsert):
--   (1) an insert that names a stored id ABORTS ('proc_forecast_live is append-only'); (2) a second
--   insert of a stored (commodity, target, method, origin, horizon) is DROPPED (RAISE(IGNORE): no
--   error, the row counts no change), so the FIRST vintage is the one that stays. Both are needed
--   because REPLACE resolves a key or id conflict by deleting the stored row WITHOUT firing the
--   DELETE trigger (recursive_triggers is off): it could otherwise rewrite a vintage under its key,
--   or under its id with another key, and the vintage's live score would re-attach to the new row.
--   Rule (1) never fires on a normal insert: in a BEFORE INSERT trigger NEW.id is -1 while the id is
--   left to AUTOINCREMENT, and a stored id is always positive (CHECK id > 0). A plain INSERT of a
--   stored key therefore changes nothing instead of raising UNIQUE; the UNIQUE key stays as the
--   backstop and as the conflict target of the repository's upsert. A run that a vintage names can no
--   longer be deleted (no cascade).
-- - Tags: runs carry 'live' | 'DEMO' (as ForecastRun has it), and so do overrides, the only rows a
--   person types; every other table hangs off a run.

CREATE TABLE proc_forecast_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('backtest', 'live', 'score', 'lp', 'cfar')),
  commodity     TEXT REFERENCES proc_commodities (id),
  target        TEXT CHECK (target IS NULL OR target IN ('price_usd', 'price_php', 'demand')),
  status        TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  params        TEXT NOT NULL,                  -- JSON ForecastParams
  manifest      TEXT NOT NULL,                  -- JSON InputManifest plus the hand-off extras (origins, gaps, notes, ...)
  env           TEXT NOT NULL,                  -- JSON { interpreter, mode, versions }
  started_at    TEXT NOT NULL CHECK (started_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  finished_at   TEXT CHECK (finished_at IS NULL OR finished_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  duration_sec  REAL CHECK (duration_sec IS NULL OR duration_sec >= 0),
  data_through  TEXT CHECK (data_through IS NULL OR date(data_through) IS data_through),
  result_path   TEXT,                           -- the RESULT JSON the pipeline wrote
  summary       TEXT,                           -- JSON ForecastRunSummary
  error         TEXT,
  job_run_id    INTEGER,                        -- job_runs.id of the job that ran it (no FK: the job history is pruned)
  tag           TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  CHECK (kind IN ('lp', 'cfar') OR (commodity IS NOT NULL AND target IS NOT NULL)),
  CHECK ((status = 'running') = (finished_at IS NULL)),
  CHECK (status <> 'failed' OR error IS NOT NULL)
);
CREATE INDEX idx_proc_fr_lookup ON proc_forecast_runs (kind, commodity, target, status, id);

CREATE TABLE proc_forecast_points (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        INTEGER NOT NULL REFERENCES proc_forecast_runs (id) ON DELETE CASCADE,
  commodity     TEXT NOT NULL REFERENCES proc_commodities (id),
  target        TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  method        TEXT NOT NULL CHECK (method IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  window        TEXT NOT NULL CHECK (window IN ('expanding', 'fixed', 'live')),
  origin        TEXT NOT NULL CHECK (date(origin) IS origin AND date(origin, '+1 day') GLOB '*-01'),
  horizon       INTEGER NOT NULL CHECK (typeof(horizon) = 'integer' AND horizon BETWEEN 1 AND 12),
  target_month  TEXT NOT NULL,
  point         REAL,
  quantiles     TEXT NOT NULL DEFAULT '{}',     -- JSON {"0.05": ..., "0.95": ...} (QUANTILES keys)
  clean         INTEGER NOT NULL DEFAULT 1 CHECK (clean IN (0, 1)),  -- 0 when the origin precedes the model's weights release
  CHECK (target_month IS date(origin, 'start of month', '+' || horizon || ' months'))
);
CREATE UNIQUE INDEX idx_proc_fp_key ON proc_forecast_points (run_id, method, window, horizon, origin);

CREATE TABLE proc_forecast_scores (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER NOT NULL REFERENCES proc_forecast_runs (id) ON DELETE CASCADE,
  commodity  TEXT NOT NULL REFERENCES proc_commodities (id),
  target     TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  method     TEXT NOT NULL CHECK (method IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  window     TEXT NOT NULL CHECK (window IN ('expanding', 'fixed', 'live')),
  horizon    INTEGER CHECK (horizon IS NULL OR (typeof(horizon) = 'integer' AND horizon BETWEEN 1 AND 12)),
  bucket     TEXT NOT NULL CHECK (bucket IN ('h1', 'h1-3', 'h4-6', 'h7-12', 'all')),
  metric     TEXT NOT NULL CHECK (metric <> ''),  -- a FORECAST_METRICS id (open on purpose, see above)
  value      REAL,
  ci_lo      REAL,
  ci_hi      REAL,
  n          INTEGER NOT NULL CHECK (n >= 0),
  benchmark  TEXT CHECK (benchmark IS NULL OR benchmark IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  regime     TEXT,
  -- A horizon row sits in its horizon's bucket; a bucket row (horizon NULL) pools the bucket's horizons.
  CHECK (horizon IS NULL OR bucket = CASE WHEN horizon <= 3 THEN 'h1-3' WHEN horizon <= 6 THEN 'h4-6' ELSE 'h7-12' END)
);
CREATE UNIQUE INDEX idx_proc_fs_key ON proc_forecast_scores (run_id, method, window, metric, bucket, COALESCE(horizon, 0), COALESCE(regime, ''));

CREATE TABLE proc_forecast_tests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER NOT NULL REFERENCES proc_forecast_runs (id) ON DELETE CASCADE,
  commodity  TEXT NOT NULL REFERENCES proc_commodities (id),
  target     TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  method_a   TEXT NOT NULL CHECK (method_a IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  method_b   TEXT NOT NULL CHECK (method_b IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  horizon    INTEGER NOT NULL CHECK (typeof(horizon) = 'integer' AND horizon BETWEEN 1 AND 12),
  test       TEXT NOT NULL CHECK (test IN ('dm_hln', 'gw', 'pt')),
  statistic  REAL,
  p_value    REAL,
  n          INTEGER NOT NULL CHECK (n >= 0),
  loss       TEXT CHECK (loss IS NULL OR loss IN ('se', 'ae', 'pinball'))
);
CREATE UNIQUE INDEX idx_proc_ft_key ON proc_forecast_tests (run_id, method_a, method_b, horizon, test, COALESCE(loss, ''));

-- Live forecasts are append-only: a vintage is never edited; scoring lives in proc_forecast_live_scores.
CREATE TABLE proc_forecast_live (
  id             INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  run_id         INTEGER NOT NULL REFERENCES proc_forecast_runs (id),
  commodity      TEXT NOT NULL REFERENCES proc_commodities (id),
  target         TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  method         TEXT NOT NULL CHECK (method IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  origin         TEXT NOT NULL CHECK (date(origin) IS origin AND date(origin, '+1 day') GLOB '*-01'),
  horizon        INTEGER NOT NULL CHECK (typeof(horizon) = 'integer' AND horizon BETWEEN 1 AND 12),
  target_month   TEXT NOT NULL,
  point          REAL,
  quantiles      TEXT NOT NULL DEFAULT '{}',    -- JSON {"0.05": ..., "0.95": ...}
  model_version  TEXT NOT NULL CHECK (model_version <> ''),
  input_hash     TEXT NOT NULL CHECK (input_hash <> ''),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  UNIQUE (commodity, target, method, origin, horizon),
  CHECK (target_month IS date(origin, 'start of month', '+' || horizon || ' months'))
);
CREATE INDEX idx_proc_fl_run ON proc_forecast_live (run_id);
CREATE INDEX idx_proc_fl_target ON proc_forecast_live (commodity, target, target_month);
CREATE TRIGGER proc_forecast_live_first_vintage BEFORE INSERT ON proc_forecast_live
BEGIN
  SELECT RAISE(ABORT, 'proc_forecast_live is append-only') WHERE EXISTS (SELECT 1 FROM proc_forecast_live l WHERE l.id = NEW.id);
  SELECT RAISE(IGNORE) WHERE EXISTS (SELECT 1 FROM proc_forecast_live l
    WHERE l.commodity = NEW.commodity AND l.target = NEW.target AND l.method = NEW.method AND l.origin = NEW.origin AND l.horizon = NEW.horizon);
END;
CREATE TRIGGER proc_forecast_live_no_update BEFORE UPDATE ON proc_forecast_live BEGIN SELECT RAISE(ABORT, 'proc_forecast_live is append-only'); END;
CREATE TRIGGER proc_forecast_live_no_delete BEFORE DELETE ON proc_forecast_live BEGIN SELECT RAISE(ABORT, 'proc_forecast_live is append-only'); END;

-- The realised target of a month (one writer: server/procurement/forecast/actuals.ts).
CREATE TABLE proc_forecast_actuals (
  commodity     TEXT NOT NULL REFERENCES proc_commodities (id),
  target        TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  target_month  TEXT NOT NULL CHECK (date(target_month, 'start of month') IS target_month),
  actual        REAL NOT NULL,
  source        TEXT NOT NULL CHECK (source <> ''),  -- 'contract_bars:ZCZ26', ...
  computed_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (computed_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  PRIMARY KEY (commodity, target, target_month)
);

-- The score of a live vintage against its month's actual; `actual` is the value it was scored on.
CREATE TABLE proc_forecast_live_scores (
  live_id    INTEGER PRIMARY KEY REFERENCES proc_forecast_live (id),
  actual     REAL NOT NULL,
  error      REAL NOT NULL,                     -- e = actual - point (shared/procurement/metrics.ts)
  abs_err    REAL NOT NULL CHECK (abs_err >= 0),
  pct_err    REAL,                              -- error / actual as a fraction
  pinball    TEXT NOT NULL DEFAULT '{}',        -- JSON {"0.05": loss, ...}
  crps       REAL,
  in80       INTEGER CHECK (in80 IS NULL OR in80 IN (0, 1)),
  in90       INTEGER CHECK (in90 IS NULL OR in90 IN (0, 1)),
  pit        REAL,
  scored_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (scored_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z')
);

CREATE TABLE proc_forecast_overrides (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  commodity       TEXT NOT NULL REFERENCES proc_commodities (id),
  target          TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  origin          TEXT NOT NULL CHECK (date(origin) IS origin AND date(origin, '+1 day') GLOB '*-01'),
  horizon         INTEGER NOT NULL CHECK (typeof(horizon) = 'integer' AND horizon BETWEEN 1 AND 12),
  target_month    TEXT NOT NULL,
  base_method     TEXT NOT NULL CHECK (base_method IN ('naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'chronos', 'ensemble', 'override', 'committee')),
  base_point      REAL NOT NULL,
  override_point  REAL NOT NULL,
  reason_code     TEXT NOT NULL CHECK (reason_code <> ''),
  note            TEXT,
  persona         TEXT NOT NULL CHECK (persona IN ('desk', 'head_procurement', 'treasury', 'cfo', 'risk_committee')),
  tag             TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  CHECK (target_month IS date(origin, 'start of month', '+' || horizon || ' months'))
);
CREATE INDEX idx_proc_fo_key ON proc_forecast_overrides (commodity, target, origin, horizon);

CREATE TABLE proc_forecast_fva (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id         INTEGER NOT NULL REFERENCES proc_forecast_runs (id) ON DELETE CASCADE,
  commodity      TEXT NOT NULL REFERENCES proc_commodities (id),
  target         TEXT NOT NULL CHECK (target IN ('price_usd', 'price_php', 'demand')),
  bucket         TEXT NOT NULL CHECK (bucket IN ('h1', 'h1-3', 'h4-6', 'h7-12', 'all')),
  step           TEXT NOT NULL CHECK (step IN ('naive', 'futures', 'stat', 'ml', 'ensemble', 'override', 'committee')),
  metric         TEXT NOT NULL CHECK (metric IN ('mae', 'wape')),
  value          REAL,
  delta_vs_prev  REAL,
  n              INTEGER NOT NULL CHECK (n >= 0)
);
CREATE UNIQUE INDEX idx_proc_ffva_key ON proc_forecast_fva (run_id, bucket, step, metric);
