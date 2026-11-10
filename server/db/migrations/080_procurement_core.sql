-- Procurement domain (Commodity Procurement module), core: the requirement-line reference
-- table, business units, technical coefficients, consumption models, modeled/plan/actual
-- requirements, budgets, the append-only versioned policy and suppliers. Tables are prefixed
-- proc_. Every mutable table carries tag ('live' | 'DEMO'); the demo seed writes tag 'DEMO' and
-- clearDemo deletes by tag (proc_requirements.source keeps its own meaning: modeled | plan | actual).
-- Requirement lines are rows of proc_commodities (ids frozen in shared/procurement.ts
-- PROC_COMMODITY_IDS) referenced by foreign keys, so adding a line never rewrites a CHECK list.
-- Descriptive columns are filled at boot by ensureCommodities() from the shared spec.
-- Depends on nothing from later ranges (on a fresh database this file runs after 074).

CREATE TABLE proc_commodities (
  id           TEXT PRIMARY KEY,
  sort         INTEGER NOT NULL,
  label        TEXT,
  asset        TEXT,
  price_basis  TEXT CHECK (price_basis IS NULL OR price_basis IN ('futures', 'contract', 'regulated', 'none')),
  hs_code      TEXT,
  hedgeable    INTEGER NOT NULL DEFAULT 0,
  sub_line_of  TEXT REFERENCES proc_commodities (id)
);
INSERT INTO proc_commodities (id, sort) VALUES
  ('corn', 1), ('feed_wheat', 2), ('milling_wheat', 3), ('soymeal', 4), ('malt', 5), ('sugar', 6), ('molasses', 7), ('ethanol', 8);

CREATE TABLE proc_entities (
  id              TEXT PRIMARY KEY,            -- shared/procurement.ts BUSINESS_UNITS, seeded by ensureEntities()
  name            TEXT NOT NULL,
  short           TEXT NOT NULL,
  segment         TEXT NOT NULL CHECK (segment IN ('beer', 'spirits', 'food')),
  vat_creditable  INTEGER NOT NULL DEFAULT 1,
  buys            TEXT NOT NULL DEFAULT '[]',  -- JSON ProcCommodityId[]
  notes           TEXT
);

CREATE TABLE proc_coefficients (
  id                TEXT PRIMARY KEY,
  label             TEXT NOT NULL,
  value             REAL NOT NULL,
  unit              TEXT NOT NULL,
  low               REAL,
  high              REAL,
  profile           TEXT,                      -- JSON number[] seasonal index profile (index coefficients)
  tier              TEXT NOT NULL CHECK (tier IN ('A', 'B', 'C')),
  ask_smc           INTEGER NOT NULL DEFAULT 0,
  ask_smc_question  TEXT,
  source            TEXT,
  source_url        TEXT,
  as_of             TEXT,
  applies_to        TEXT NOT NULL DEFAULT '[]', -- JSON [{entityId?, commodity?}]
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE proc_consumption_models (
  id          TEXT PRIMARY KEY,
  entity_id   TEXT NOT NULL REFERENCES proc_entities (id),
  commodity   TEXT NOT NULL REFERENCES proc_commodities (id),
  spec        TEXT NOT NULL,                   -- JSON ConsumptionModelSpec (driver, coefficient ids, scale prior, horizon band, loss, note)
  tag         TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE proc_requirements (
  id          TEXT PRIMARY KEY,
  entity_id   TEXT NOT NULL REFERENCES proc_entities (id),
  commodity   TEXT NOT NULL REFERENCES proc_commodities (id),
  month       TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  scenario    TEXT NOT NULL DEFAULT 'base',
  source      TEXT NOT NULL CHECK (source IN ('modeled', 'plan', 'actual')),
  p10         REAL NOT NULL CHECK (p10 >= 0),
  p50         REAL NOT NULL CHECK (p50 >= p10),
  p90         REAL NOT NULL CHECK (p90 >= p50),
  derivation  TEXT,                            -- JSON Derivation (modeled rows); NULL for plan/actual rows
  model_id    TEXT REFERENCES proc_consumption_models (id),
  as_of       TEXT NOT NULL,
  tag         TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (entity_id, commodity, month, scenario, source)
);
CREATE INDEX idx_proc_req_lookup ON proc_requirements (commodity, month, scenario, source);

CREATE TABLE proc_budgets (
  id             TEXT PRIMARY KEY,
  fiscal_year    INTEGER NOT NULL,
  version        INTEGER NOT NULL DEFAULT 1,
  commodity      TEXT NOT NULL REFERENCES proc_commodities (id),
  month          TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  budget_usd_t   REAL NOT NULL CHECK (budget_usd_t > 0),
  budget_php_t   REAL NOT NULL CHECK (budget_php_t > 0),
  fx_assumption  REAL NOT NULL CHECK (fx_assumption > 0),
  components     TEXT,                         -- JSON LandedCostResult the budget was built from
  set_at         TEXT NOT NULL,
  set_by         TEXT NOT NULL DEFAULT 'admin',
  tag            TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  UNIQUE (fiscal_year, version, commodity, month)
);

-- Append-only: approvals reference the exact version they were judged against.
CREATE TABLE proc_policy_versions (
  version  INTEGER PRIMARY KEY AUTOINCREMENT,
  policy   TEXT NOT NULL,                      -- JSON ProcPolicy (policyInputSchema)
  note     TEXT,
  set_by   TEXT NOT NULL DEFAULT 'admin',
  set_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE proc_suppliers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('trader', 'maltster', 'sugar', 'dairy', 'alcohol', 'domestic', 'other')),
  country      TEXT,
  origins      TEXT NOT NULL DEFAULT '[]',     -- JSON string[]
  commodities  TEXT NOT NULL DEFAULT '[]',     -- JSON ProcCommodityId[]
  accredited   INTEGER NOT NULL DEFAULT 1,
  notes        TEXT,
  source_note  TEXT,
  tag          TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
