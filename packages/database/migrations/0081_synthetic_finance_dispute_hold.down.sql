DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_finance_dispute) THEN RAISE EXCEPTION 'synthetic dispute evidence must be preserved'; END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_finance_dispute;
DROP FUNCTION nelyo_foundation.reject_synthetic_finance_dispute_update();
