DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_hmo_case) THEN RAISE EXCEPTION 'synthetic HMO case history must be preserved'; END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_hmo_history;
DROP FUNCTION nelyo_foundation.reject_synthetic_hmo_history_mutation();
DROP TABLE nelyo_foundation.synthetic_hmo_case;
