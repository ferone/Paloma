-- Procurement book: physical contracts, price fixations, stock on hand, hedges (commodity and
-- FX legs) and the daily marks written by procurement.mark. Hedge roots are the frozen
-- HEDGE_ROOTS of shared/procurement.ts (KC HRW wheat KE sized like ZW; USDPHP is the FX leg).
-- Derivatives are executed through group treasury and nothing is hedge-accounted (PFRS 9):
-- MTM goes through P&L, which the exposure view states on every hedge row.

CREATE TABLE proc_contracts (
  id               TEXT PRIMARY KEY,
  entity_id        TEXT NOT NULL REFERENCES proc_entities (id),
  commodity        TEXT NOT NULL REFERENCES proc_commodities (id),
  supplier_id      TEXT REFERENCES proc_suppliers (id),
  origin           TEXT NOT NULL,              -- ISO-3166 alpha-2 (US, BR, AR, MM, VN, AU, CA, EU, TH; PH = domestic)
  load_port        TEXT,
  discharge_port   TEXT,
  incoterm         TEXT NOT NULL CHECK (incoterm IN ('FOB', 'CFR', 'CIF', 'DAP', 'EXW')),
  quantity_t       REAL NOT NULL CHECK (quantity_t > 0),
  tolerance_pct    REAL NOT NULL DEFAULT 0.05,
  shipment_start   TEXT NOT NULL,
  shipment_end     TEXT NOT NULL,
  delivery_month   TEXT NOT NULL CHECK (delivery_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  price_type       TEXT NOT NULL CHECK (price_type IN ('fixed', 'basis', 'index', 'tbf')),
  currency         TEXT NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'AUD', 'PHP')),
  fixed_price      REAL,                       -- per tonne in `currency` at the incoterm
  basis            REAL,                       -- USD/t over futures_root / futures_month
  futures_root     TEXT CHECK (futures_root IS NULL OR futures_root IN ('ZC', 'ZW', 'KE', 'ZM', 'SB')),
  futures_month    TEXT CHECK (futures_month IS NULL OR futures_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  index_ref        TEXT,
  fx_rate_locked   REAL,                       -- PHP per currency unit when the FX leg is locked
  quota_bucket     TEXT NOT NULL DEFAULT 'na' CHECK (quota_bucket IN ('in', 'out', 'na')),
  status           TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'open', 'shipped', 'delivered', 'cancelled')),
  approval_id      INTEGER,
  vessel           TEXT,
  notes            TEXT,
  tag              TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_proc_contracts_month ON proc_contracts (commodity, delivery_month, status);

CREATE TABLE proc_fixations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id    TEXT NOT NULL REFERENCES proc_contracts (id),
  fixed_at       TEXT NOT NULL,
  tonnes         REAL NOT NULL CHECK (tonnes > 0),
  futures_price  REAL NOT NULL,                -- native quote of the contract's futures leg
  note           TEXT,
  tag            TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
CREATE INDEX idx_proc_fixations_contract ON proc_fixations (contract_id);

-- Stock on hand: the first layer of the coverage ladder (days of cover).
CREATE TABLE proc_inventory (
  id              TEXT PRIMARY KEY,
  entity_id       TEXT NOT NULL REFERENCES proc_entities (id),
  commodity       TEXT NOT NULL REFERENCES proc_commodities (id),
  as_of           TEXT NOT NULL,
  location        TEXT NOT NULL,
  tonnes          REAL NOT NULL CHECK (tonnes >= 0),
  avg_cost_php_t  REAL CHECK (avg_cost_php_t IS NULL OR avg_cost_php_t > 0),
  source          TEXT NOT NULL DEFAULT 'manual',
  tag             TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (entity_id, commodity, as_of, location)
);
CREATE INDEX idx_proc_inventory_lookup ON proc_inventory (commodity, as_of);

CREATE TABLE proc_hedges (
  id                   TEXT PRIMARY KEY,
  entity_id            TEXT REFERENCES proc_entities (id),   -- NULL = group level (the parent executes)
  commodity            TEXT NOT NULL REFERENCES proc_commodities (id),
  instrument           TEXT NOT NULL CHECK (instrument IN ('futures', 'option_call', 'option_put', 'swap', 'fx_forward', 'fx_ndf', 'fx_option')),
  root                 TEXT NOT NULL CHECK (root IN ('ZC', 'ZW', 'KE', 'ZM', 'SB', 'USDPHP')),
  contract_month       TEXT NOT NULL CHECK (contract_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  side                 TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  lots                 REAL NOT NULL CHECK (lots > 0),
  notional_usd         REAL,                   -- FX legs
  price                REAL NOT NULL,
  strike               REAL,
  premium              REAL,
  delta                REAL NOT NULL DEFAULT 1 CHECK (delta >= -1 AND delta <= 1),
  delta_source         TEXT NOT NULL DEFAULT 'linear' CHECK (delta_source IN ('linear', 'black76', 'manual')),
  trade_date           TEXT NOT NULL,
  counterparty         TEXT,
  linked_months        TEXT NOT NULL DEFAULT '[]',   -- JSON [{month, share}], shares sum to 1
  status               TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'open', 'closed', 'expired', 'cancelled')),
  close_price          REAL,
  close_date           TEXT,
  approval_id          INTEGER,
  executed_via         TEXT NOT NULL DEFAULT 'SMC' CHECK (executed_via IN ('SMC', 'bank', 'broker')),
  hedge_accounted      INTEGER NOT NULL DEFAULT 0,
  doc_threshold_met    INTEGER,                -- BSP documentation threshold (FX legs)
  ndf_no_preterminate  INTEGER NOT NULL DEFAULT 1,
  notes                TEXT,
  tag                  TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_proc_hedges_lookup ON proc_hedges (commodity, contract_month, status);

-- Daily snapshot per line written by procurement.mark (prices, ladder, exposure, risk contribution).
CREATE TABLE proc_marks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  as_of       TEXT NOT NULL,
  commodity   TEXT NOT NULL REFERENCES proc_commodities (id),
  prices      TEXT NOT NULL,                   -- JSON PriceSnapshot
  coverage    TEXT NOT NULL,                   -- JSON CoverageLadder
  exposure    TEXT NOT NULL,                   -- JSON ExposureView['byCommodity'][i]
  risk        TEXT,                            -- JSON CfarResult['byCommodity'][i]
  job_run_id  INTEGER,
  tag         TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (as_of, commodity)
);

-- One row per as-of: the group CFaR / earnings-at-risk result and the group totals.
CREATE TABLE proc_marks_group (
  as_of       TEXT PRIMARY KEY,
  risk        TEXT NOT NULL,                   -- JSON CfarResult
  totals      TEXT NOT NULL,                   -- JSON {requirementT, openUsd, hedgeMtmUsd, ...}
  job_run_id  INTEGER,
  tag         TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
