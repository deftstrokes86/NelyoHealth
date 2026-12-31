-- Reuse the fictional benefit ledger. Public sponsorship is not government/NGO approval.
ALTER TABLE nelyo_foundation.synthetic_benefit_plan
  ADD COLUMN sponsor_kind TEXT NOT NULL DEFAULT 'employer' CHECK(sponsor_kind IN ('employer','ngo','government')),
  ADD COLUMN scope_ref UUID,
  ADD COLUMN scope_review_state TEXT NOT NULL DEFAULT 'approved-fixture' CHECK(scope_review_state IN ('pending','approved-fixture')),
  ADD COLUMN submitted_by UUID,
  ADD COLUMN reviewed_by UUID,
  ADD CONSTRAINT synthetic_public_program_scope_check CHECK(
    sponsor_kind='employer' OR (
      scope_ref IS NOT NULL AND submitted_by IS NOT NULL
      AND (scope_review_state='pending' OR (reviewed_by IS NOT NULL AND reviewed_by<>submitted_by))
    )
  );
