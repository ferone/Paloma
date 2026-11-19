-- Options program Stage 7: the decision backtest gains the strategy 'ladder_options' (ladder_model's tonnes, the
-- dear-price tranches bought through a call or a zero-cost collar on the futures leg). The strategy column's CHECK
-- is rebuilt to admit it: create, copy, drop, rename, then the one index again. Nothing references this table.
CREATE TABLE proc_strategy_backtests_new (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id              INTEGER NOT NULL REFERENCES proc_strategy_runs (id) ON DELETE CASCADE,
  commodity           TEXT NOT NULL REFERENCES proc_commodities (id),
  strategy            TEXT NOT NULL CHECK (strategy IN ('ratable', 'budget_lock', 'ladder_time', 'ladder_model', 'ladder_options', 'perfect_foresight')),
  period_from         TEXT NOT NULL CHECK (length(period_from) = 7 AND date(period_from || '-01') IS period_from || '-01'),
  period_to           TEXT NOT NULL CHECK (length(period_to) = 7 AND date(period_to || '-01') IS period_to || '-01'),
  metrics             TEXT NOT NULL,              -- JSON {achievedPhpPerT, ratablePhpPerT, savingPhpPerT, pBeatRatable, worst12m, cfar95, turnover, permutation, regimes}
  path                TEXT NOT NULL,              -- JSON [{month, achieved, ratable, coverage}]
  modeled_components  TEXT NOT NULL,              -- JSON string[]
  tag                 TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  CHECK (period_from <= period_to)
);
INSERT INTO proc_strategy_backtests_new (id, run_id, commodity, strategy, period_from, period_to, metrics, path, modeled_components, tag)
  SELECT id, run_id, commodity, strategy, period_from, period_to, metrics, path, modeled_components, tag FROM proc_strategy_backtests;
DROP TABLE proc_strategy_backtests;
ALTER TABLE proc_strategy_backtests_new RENAME TO proc_strategy_backtests;
CREATE UNIQUE INDEX idx_proc_sbt_key ON proc_strategy_backtests (run_id, commodity, strategy);
