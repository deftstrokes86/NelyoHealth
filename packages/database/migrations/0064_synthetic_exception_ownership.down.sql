-- Guard rollback against discarding meaningful local fixture history.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_operator_exception WHERE state='escalated')
    OR EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_operator_exception_history WHERE action IN ('escalate','accept-handoff','reclaim'))
    OR EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_patient_support_case WHERE kind='service-complaint')
  THEN RAISE EXCEPTION 'rollback requires empty new synthetic exception and complaint history'; END IF;
END $$;
ALTER TABLE nelyo_foundation.synthetic_patient_support_case
  DROP CONSTRAINT synthetic_patient_support_case_kind_check,
  ADD CONSTRAINT synthetic_patient_support_case_kind_check
    CHECK (kind IN ('account-help','identity-review-help','lost-authenticator'));
ALTER TABLE nelyo_foundation.synthetic_operator_exception_history
  DROP CONSTRAINT synthetic_operator_exception_history_action_check,
  ADD CONSTRAINT synthetic_operator_exception_history_action_check CHECK(action IN ('acknowledge','resolve')),
  DROP CONSTRAINT synthetic_operator_exception_history_reason_check,
  ADD CONSTRAINT synthetic_operator_exception_history_reason_check CHECK(reason IN ('investigation-started','fixture-verified','escalated-to-owner'));
ALTER TABLE nelyo_foundation.synthetic_operator_exception
  DROP COLUMN owner_account_id,
  DROP CONSTRAINT synthetic_operator_exception_state_check,
  ADD CONSTRAINT synthetic_operator_exception_state_check CHECK(state IN ('open','acknowledged','resolved'));
