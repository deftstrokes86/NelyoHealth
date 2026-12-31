DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_tenancy.synthetic_clinic_facility_review) THEN
    RAISE EXCEPTION 'synthetic facility review evidence must be preserved';
  END IF;
END $$;
DROP TABLE nelyo_tenancy.synthetic_clinic_facility_review;
