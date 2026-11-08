-- Marketdata: provenance of Databento ledger rows. 'databento' = a paid pull by
-- this install; 'cf-import' = history imported from the CommodityFutures project
-- (paid there, $0 here) recorded so pullCovers() never pays for those windows again.
ALTER TABLE databento_pulls ADD COLUMN source TEXT NOT NULL DEFAULT 'databento';
ALTER TABLE databento_pulls ADD COLUMN note TEXT;
CREATE INDEX IF NOT EXISTS idx_databento_pulls_source ON databento_pulls (source);
