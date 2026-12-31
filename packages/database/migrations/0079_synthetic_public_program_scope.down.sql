DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_benefit_plan WHERE sponsor_kind<>'employer') THEN
    RAISE EXCEPTION 'synthetic public programme evidence must be preserved';
  END IF;
END $$;
ALTER TABLE nelyo_foundation.synthetic_benefit_plan
  DROP CONSTRAINT synthetic_public_program_scope_check,
  DROP COLUMN reviewed_by,DROP COLUMN submitted_by,DROP COLUMN scope_review_state,DROP COLUMN scope_ref,DROP COLUMN sponsor_kind;
