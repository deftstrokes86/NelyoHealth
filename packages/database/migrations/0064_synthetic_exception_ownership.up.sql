-- Local fixture exception ownership; no production complaint approval or SLA.
ALTER TABLE nelyo_foundation.synthetic_operator_exception
  ADD COLUMN owner_account_id UUID REFERENCES nelyo_identity.user_account(id),
  DROP CONSTRAINT synthetic_operator_exception_state_check,
  ADD CONSTRAINT synthetic_operator_exception_state_check
    CHECK (state IN ('open','acknowledged','escalated','resolved'));
ALTER TABLE nelyo_foundation.synthetic_operator_exception_history
  DROP CONSTRAINT synthetic_operator_exception_history_action_check,
  ADD CONSTRAINT synthetic_operator_exception_history_action_check
    CHECK (action IN ('acknowledge','resolve','escalate','accept-handoff','reclaim')),
  DROP CONSTRAINT synthetic_operator_exception_history_reason_check,
  ADD CONSTRAINT synthetic_operator_exception_history_reason_check
    CHECK (reason IN ('investigation-started','fixture-verified','escalated-to-owner',
      'requires-owner-follow-up','owner-handoff-accepted','previous-owner-unavailable'));
UPDATE nelyo_foundation.synthetic_operator_exception e
SET owner_account_id=h.actor_account_id
FROM nelyo_foundation.synthetic_operator_exception_history h
WHERE e.id=h.exception_id AND h.version=e.version AND e.state='acknowledged'
  AND h.action='acknowledge';
ALTER TABLE nelyo_foundation.synthetic_patient_support_case
  DROP CONSTRAINT synthetic_patient_support_case_kind_check,
  ADD CONSTRAINT synthetic_patient_support_case_kind_check
    CHECK (kind IN ('account-help','identity-review-help','lost-authenticator','service-complaint'));
