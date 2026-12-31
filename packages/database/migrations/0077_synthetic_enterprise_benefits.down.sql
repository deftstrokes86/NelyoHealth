DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_benefit_plan) THEN RAISE EXCEPTION 'synthetic benefit history must be preserved'; END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_benefit_allocation;
DROP FUNCTION nelyo_foundation.protect_synthetic_benefit_allocation();
DROP TABLE nelyo_foundation.synthetic_benefit_member;
DROP TABLE nelyo_foundation.synthetic_benefit_plan;
