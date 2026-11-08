-- AI analyst page readings: one row per generation (succeeded or failed, both billed).
-- Freshness lookup = (route, asset, summary_digest, server_as_of); cache_key also carries
-- the model and the prompt version. Monthly spend for the shared assistant cap =
-- ai_chat_messages + ai_reports + THIS table. Depends on nothing from later ranges
-- (on a fresh database this file runs right after 043, before 050).
CREATE TABLE ai_analyses (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key         TEXT NOT NULL,
  route             TEXT NOT NULL,
  asset             TEXT,
  model             TEXT NOT NULL,
  fallback          INTEGER NOT NULL DEFAULT 0,
  summary_digest    TEXT NOT NULL,
  server_as_of      TEXT,
  status            TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  response          TEXT,                       -- JSON: {headline, reading, caveats, watch, confidence}
  context           TEXT NOT NULL DEFAULT '[]', -- JSON: [{name, present, asOf}]
  raw_text          TEXT,
  error             TEXT,
  tokens            INTEGER,
  cost_usd          REAL,                       -- OpenRouter usage.cost (USD) when reported
  unsupported_count INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_ai_analyses_fresh ON ai_analyses (route, asset, summary_digest, server_as_of, status, id);
CREATE INDEX idx_ai_analyses_route ON ai_analyses (route, asset, id);
CREATE INDEX idx_ai_analyses_created ON ai_analyses (created_at);
