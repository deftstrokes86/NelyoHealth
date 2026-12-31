ALTER TABLE nelyo_tenancy.synthetic_clinic_partner
  DROP CONSTRAINT synthetic_clinic_independent_review,
  DROP COLUMN reviewed_at,
  DROP COLUMN reviewed_by_account_id,
  DROP COLUMN submitted_by_account_id;
-- Preserve expiry events in history as suspension events for the older schema.
ALTER TABLE nelyo_foundation.synthetic_clinician_application_history
  DROP CONSTRAINT synthetic_clinician_application_history_action_check,
  DROP CONSTRAINT synthetic_clinician_application_history_reason_check;
UPDATE nelyo_foundation.synthetic_clinician_application_history
  SET action='suspend',reason='fixture-compliance-suspension' WHERE action='expire';
ALTER TABLE nelyo_foundation.synthetic_clinician_application_history
  ADD CONSTRAINT synthetic_clinician_application_history_action_check CHECK (action IN ('submit','request-information','reject','approve','suspend','reinstate')),
  ADD CONSTRAINT synthetic_clinician_application_history_reason_check CHECK (reason IN ('fixture-submitted','fixture-correction-needed','fixture-ineligible','fixture-verified','fixture-compliance-suspension','fixture-compliance-cleared'));
ALTER TABLE nelyo_foundation.synthetic_clinician_application
  DROP CONSTRAINT synthetic_credential_expiry_state,
  DROP COLUMN credential_expired_at;
