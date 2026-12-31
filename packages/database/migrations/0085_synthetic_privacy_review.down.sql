DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_privacy_case) THEN RAISE EXCEPTION 'synthetic privacy case history must be preserved'; END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_privacy_history;
DROP FUNCTION nelyo_foundation.reject_synthetic_privacy_history_mutation();
DROP TABLE nelyo_foundation.synthetic_privacy_case;
