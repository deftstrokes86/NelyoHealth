-- Local fixture review metadata. No real provider credential references.
ALTER TABLE nelyo_foundation.synthetic_clinician_application
  ADD COLUMN credential_expired_at TIMESTAMPTZ,
  ADD CONSTRAINT synthetic_credential_expiry_state CHECK (credential_expired_at IS NULL OR state='suspended');
ALTER TABLE nelyo_foundation.synthetic_clinician_application_history
  DROP CONSTRAINT synthetic_clinician_application_history_action_check,
  DROP CONSTRAINT synthetic_clinician_application_history_reason_check,
  ADD CONSTRAINT synthetic_clinician_application_history_action_check CHECK (action IN ('submit','request-information','reject','approve','suspend','reinstate','expire')),
  ADD CONSTRAINT synthetic_clinician_application_history_reason_check CHECK (reason IN ('fixture-submitted','fixture-correction-needed','fixture-ineligible','fixture-verified','fixture-compliance-suspension','fixture-compliance-cleared','fixture-credential-expired'));
ALTER TABLE nelyo_tenancy.synthetic_clinic_partner
  ADD COLUMN submitted_by_account_id UUID,
  ADD COLUMN reviewed_by_account_id UUID,
  ADD COLUMN reviewed_at TIMESTAMPTZ,
  ADD CONSTRAINT synthetic_clinic_independent_review CHECK (
    (reviewed_by_account_id IS NULL AND reviewed_at IS NULL) OR
    (submitted_by_account_id IS NOT NULL AND reviewed_by_account_id IS NOT NULL AND reviewed_at IS NOT NULL AND submitted_by_account_id<>reviewed_by_account_id)
  );
