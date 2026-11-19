-- Options program Stage 4: the price-protection structure behind a recommendation. When the strategy
-- engine compares a futures lock, a cap-at-budget call and a zero-cost collar for a month, the card
-- keeps the comparison: the structure picked and why, each candidate's premium, worst and best case,
-- expected and P90 cost under the outlook and the up / flat / down scenarios, the option legs and the
-- premium in USD and PHP (shared/procurement/strategy.ts RecommendationHedge). JSON, NULL for a month
-- no structure was compared on (a physical-only line, a lead under three months, nothing to cover).
-- proc_recommendations stays insert-only: the column is written with the row and never updated.
ALTER TABLE proc_recommendations ADD COLUMN hedge TEXT;
