-- Landed-cost reference data: tariffs by HS heading × regime × quota bucket × validity window,
-- freight routes (Japan proxy × distance factor + parcel premium, a bunker beta, or a fixed
-- estimate), per-line port / VAT / finance parameters, indicative FX forwards and dated policy
-- events (tariff reversions, quota allocations, regulations). Sourced rows are inserted once by
-- ensureReferenceData() from server/procurement/reference-data.ts with tag 'live'.

CREATE TABLE proc_tariff_rates (
  id            TEXT PRIMARY KEY,
  commodity     TEXT NOT NULL REFERENCES proc_commodities (id),
  hs_code       TEXT NOT NULL,
  regime        TEXT NOT NULL CHECK (regime IN ('MFN', 'ATIGA', 'AANZFTA', 'RCEP')),
  quota_bucket  TEXT NOT NULL CHECK (quota_bucket IN ('in', 'out', 'na')),
  rate_pct      REAL NOT NULL CHECK (rate_pct >= 0 AND rate_pct <= 100),
  valid_from    TEXT NOT NULL,
  valid_to      TEXT,
  source        TEXT NOT NULL,
  source_url    TEXT,
  confidence    TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  note          TEXT,
  tag           TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
CREATE INDEX idx_proc_tariff_lookup ON proc_tariff_rates (commodity, regime, quota_bucket, valid_from);

CREATE TABLE proc_freight_routes (
  id                    TEXT PRIMARY KEY,
  origin                TEXT NOT NULL,
  origin_label          TEXT NOT NULL,
  discharge_port        TEXT NOT NULL,
  proxy_series          TEXT,                  -- series id of the proxy route (FRT_GULF_JAPAN, FRT_PNW_JAPAN) or NULL
  distance_factor       REAL NOT NULL DEFAULT 1 CHECK (distance_factor >= 1),
  parcel_premium_usd_t  REAL NOT NULL DEFAULT 0,
  bunker_beta           REAL CHECK (bunker_beta IS NULL OR bunker_beta >= 0),
  fixed_usd_t           REAL,
  low_usd_t             REAL,
  high_usd_t            REAL,
  vessel_class          TEXT,
  as_of                 TEXT NOT NULL,
  confidence            TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  note                  TEXT,
  tag                   TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);

CREATE TABLE proc_landed_params (
  id                    TEXT PRIMARY KEY,      -- '<commodity>:<origin>' or '<commodity>:*'
  commodity             TEXT NOT NULL REFERENCES proc_commodities (id),
  origin                TEXT,
  insurance_pct         REAL NOT NULL DEFAULT 0.001,
  wharfage_php_t        REAL NOT NULL DEFAULT 18.325,   -- PPA half rate at a private port; 36.65 at a government berth
  handling_php_t        REAL,                           -- arrastre / stevedoring: NULL = required input (explicit empty state)
  port_dues_usd_t       REAL NOT NULL DEFAULT 0.2,
  brokerage_php_t       REAL NOT NULL DEFAULT 0,
  sra_fee_php_t         REAL NOT NULL DEFAULT 0,        -- 60 for sugar (₱3 / LKg)
  shrink_pct            REAL NOT NULL DEFAULT 0.005,
  inland_php_t          REAL NOT NULL DEFAULT 0,
  finance_days          INTEGER NOT NULL DEFAULT 45,
  finance_rate          REAL NOT NULL DEFAULT 0.065,
  vat_exempt            INTEGER NOT NULL,
  vat_note              TEXT,
  demurrage_exp_php_t   REAL NOT NULL DEFAULT 0,
  discharge_rate_t_day  REAL,                           -- NULL = required inputs
  demurrage_usd_day     REAL,
  as_of                 TEXT NOT NULL,
  source                TEXT,
  modeled               INTEGER NOT NULL DEFAULT 1,
  tag                   TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);

CREATE TABLE proc_fx_forwards (
  as_of         TEXT NOT NULL,
  pair          TEXT NOT NULL DEFAULT 'USDPHP',
  tenor_months  INTEGER NOT NULL CHECK (tenor_months BETWEEN 1 AND 24),
  mid           REAL NOT NULL CHECK (mid > 0),
  bid           REAL,
  ask           REAL,
  source        TEXT NOT NULL,
  indicative    INTEGER NOT NULL DEFAULT 1,
  tag           TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO')),
  PRIMARY KEY (as_of, pair, tenor_months)
);

CREATE TABLE proc_policy_events (
  id                 TEXT PRIMARY KEY,
  kind               TEXT NOT NULL CHECK (kind IN ('tariff_change', 'quota', 'regulation', 'release', 'fx_rule')),
  commodity          TEXT REFERENCES proc_commodities (id),
  title              TEXT NOT NULL,
  effective_from     TEXT NOT NULL,
  effective_to       TEXT,
  value              TEXT NOT NULL DEFAULT '{}',   -- JSON
  source             TEXT NOT NULL,
  source_url         TEXT,
  confidence         TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  alert_days_before  INTEGER NOT NULL DEFAULT 60,
  tag                TEXT NOT NULL DEFAULT 'live' CHECK (tag IN ('live', 'DEMO'))
);
