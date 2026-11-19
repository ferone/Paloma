-- Options program Stage 4, follow-up of 089 (applied before this fix was written, so it is a migration
-- of its own: an applied migration is never edited). 087's insert-only trigger lists every column it
-- protects; 089 added hedge without it, so the column could be updated. Recreated with hedge included.
DROP TRIGGER proc_recommendations_insert_only;
CREATE TRIGGER proc_recommendations_insert_only BEFORE UPDATE ON proc_recommendations
WHEN NOT (
  OLD.approval_id IS NULL AND OLD.decision_id IS NULL AND NEW.approval_id IS NOT NULL AND NEW.decision_id IS NOT NULL
  AND NEW.id IS OLD.id AND NEW.run_id IS OLD.run_id AND NEW.commodity IS OLD.commodity AND NEW.as_of IS OLD.as_of
  AND NEW.delivery_month IS OLD.delivery_month AND NEW.horizon IS OLD.horizon AND NEW.lead IS OLD.lead
  AND NEW.action IS OLD.action AND NEW.tonnes IS OLD.tonnes AND NEW.tonnes_range IS OLD.tonnes_range
  AND NEW.instrument IS OLD.instrument AND NEW.tranches IS OLD.tranches AND NEW.confidence IS OLD.confidence
  AND NEW.expected_saving IS OLD.expected_saving AND NEW.worst_case_php_t IS OLD.worst_case_php_t
  AND NEW.validation IS OLD.validation AND NEW.evidence IS OLD.evidence AND NEW.counter_argument IS OLD.counter_argument
  AND NEW.agreement_score IS OLD.agreement_score AND NEW.clips IS OLD.clips AND NEW.coverage IS OLD.coverage
  AND NEW.policy_version IS OLD.policy_version AND NEW.text IS OLD.text AND NEW.modeled IS OLD.modeled
  AND NEW.provenance IS OLD.provenance AND NEW.score IS OLD.score AND NEW.required_tier IS OLD.required_tier
  AND NEW.tag IS OLD.tag AND NEW.created_at IS OLD.created_at AND NEW.hedge IS OLD.hedge
)
BEGIN
  SELECT RAISE(ABORT, 'proc_recommendations is insert-only');
END;
