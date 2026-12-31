DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_lab_critical_review) THEN
    RAISE EXCEPTION 'critical fixture review history must be preserved';
  END IF;
END $$;
DROP TABLE nelyo_marketplace.synthetic_lab_critical_review;
DROP FUNCTION nelyo_marketplace.reject_synthetic_critical_review_mutation();
