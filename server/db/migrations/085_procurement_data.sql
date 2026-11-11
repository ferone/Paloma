-- Procurement external data (Stage 7, D): the single vintage store with the availableAt leakage
-- contract, the release calendar and the fetched documents. Tag-free: these tables hold DATA
-- fetched from publishers or hand-written schedules, never demo book rows, so no `tag` column.
-- Dated scalar series (IMF/FRED, agtransport, BSP/ECB FX, PSA, NOAA, SRA, derived) are NOT here:
-- they live in macro_series (040) under the catalog ids of shared/procurement/series.ts.

-- One value of one series as published in one vintage. The same (series_key, effective_date) is
-- stored once PER VINTAGE, so a revision never overwrites what an earlier publication said and a
-- backtest can read the vintage that existed at its origin:
--   readReleases(key, { availableAt }) = per effective_date, the latest vintage with pub_timestamp ≤ availableAt.
-- pub_timestamp is the instant the value became public ('YYYY-MM-DDTHH:MM:SSZ'; WASDE: release
-- date + 17:00Z, never T00:00Z) and the GLOB pins the one shape, so the ≤ above compares instants.
CREATE TABLE proc_releases (
  source          TEXT NOT NULL CHECK (source IN ('wasde', 'psd', 'nass')),
  report          TEXT NOT NULL,                -- 'WASDE', 'PSD grains', 'NASS Quick Stats', ...
  series_key      TEXT NOT NULL,                -- 'WASDE:Corn:United States:Ending Stocks', 'PSD:0440000:RP:Imports', 'NASS:CORN_STOCKS'
  effective_date  TEXT NOT NULL CHECK (effective_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  pub_timestamp   TEXT NOT NULL CHECK (pub_timestamp GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  vintage         TEXT NOT NULL CHECK (vintage <> ''),  -- WASDE number, 'YYYY-MM' (PSD), load date (NASS)
  value           REAL NOT NULL,
  unit            TEXT,
  meta            TEXT NOT NULL DEFAULT '{}',   -- JSON: market year, projection flag, ...
  PRIMARY KEY (source, series_key, effective_date, vintage)
);
CREATE INDEX idx_proc_releases_series_pub ON proc_releases (series_key, pub_timestamp);
CREATE INDEX idx_proc_releases_source_pub ON proc_releases (source, report, pub_timestamp);

-- Scheduled publications: the verified anchors and pattern-derived placeholders (tentative = 1),
-- seeded by ensureCalendar() with INSERT OR IGNORE so an edited row is never overwritten by boot.
CREATE TABLE proc_release_calendar (
  source      TEXT NOT NULL,                    -- 'usda', 'cftc', 'noaa', 'worldbank', 'fao'
  report      TEXT NOT NULL,                    -- 'WASDE', 'Crop Production', 'COT', 'ENSO diagnostic discussion', ...
  release_at  TEXT NOT NULL CHECK (release_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'),
  label       TEXT NOT NULL,
  tentative   INTEGER NOT NULL DEFAULT 0 CHECK (tentative IN (0, 1)),
  note        TEXT,
  PRIMARY KEY (source, report, release_at)
);

-- Fetched documents (GAIN reports, SRA bulletins) with their extracted text; sha256 of the bytes
-- lets a re-fetch of an unchanged file be a no-op.
CREATE TABLE proc_documents (
  source        TEXT NOT NULL CHECK (source IN ('gain', 'sra')),
  doc_key       TEXT PRIMARY KEY,               -- 'gain:<reportKey>', 'sra:<token>'
  title         TEXT NOT NULL,
  url           TEXT NOT NULL,
  published_at  TEXT,                           -- ISO date or instant as the publisher gives it
  sha256        TEXT NOT NULL CHECK (length(sha256) = 64),
  pages         INTEGER CHECK (pages IS NULL OR pages >= 0),
  text          TEXT NOT NULL,
  excerpt       TEXT NOT NULL,
  fetched_at    TEXT NOT NULL CHECK (fetched_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z')
);
CREATE INDEX idx_proc_documents_source ON proc_documents (source, published_at);
