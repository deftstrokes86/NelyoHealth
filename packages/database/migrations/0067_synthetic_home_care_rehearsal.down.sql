DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_home_visit) THEN
    RAISE EXCEPTION 'synthetic visit history must be preserved; rollback requires empty rehearsal data';
  END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_home_visit_history;
DROP FUNCTION nelyo_foundation.reject_synthetic_home_history_mutation();
DROP TABLE nelyo_foundation.synthetic_home_visit;
