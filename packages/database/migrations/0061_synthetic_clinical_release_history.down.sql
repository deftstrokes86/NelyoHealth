-- Remove only conversations created by this synthetic feature before removing
-- their narrower scope mapping. Do not leave them readable as generic threads.
WITH mapped_threads AS (
  DELETE FROM nelyo_consultation.synthetic_visit_message_thread RETURNING thread_ref
)
DELETE FROM nelyo_messaging.message_thread WHERE thread_id IN (SELECT thread_ref FROM mapped_threads);
DROP TABLE nelyo_consultation.synthetic_visit_message_thread;
DROP TABLE nelyo_consultation.synthetic_visit_share_history;
DROP VIEW nelyo_consultation.portal_visit_release_versions;
DROP TABLE nelyo_consultation.synthetic_visit_release_amendment;
CREATE OR REPLACE FUNCTION nelyo_medical_record.reject_clinical_content_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.clinical_content IS DISTINCT FROM OLD.clinical_content
     OR NEW.author_ref IS DISTINCT FROM OLD.author_ref
     OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
     OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at THEN
    RAISE EXCEPTION 'medical record entry clinical content is immutable (entry_id=%)', OLD.entry_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
