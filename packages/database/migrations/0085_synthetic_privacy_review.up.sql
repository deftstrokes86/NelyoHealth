-- Dormant fictional data-rights review; no actual data export or deletion.
CREATE TABLE nelyo_foundation.synthetic_privacy_case(
 case_id UUID PRIMARY KEY,tenant_ref UUID NOT NULL,subject_ref UUID NOT NULL,requester_ref UUID NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('access','correction','restriction','erase')),
 state TEXT NOT NULL DEFAULT 'submitted' CHECK(state IN ('submitted','identity-verified-fixture','blocked-hold','ready-for-controlled-review')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),legal_hold BOOLEAN NOT NULL DEFAULT false,
 identity_reviewer UUID,reviewed_by UUID,
 CHECK(identity_reviewer IS NULL OR identity_reviewer<>requester_ref),
 CHECK(reviewed_by IS NULL OR (reviewed_by<>requester_ref AND reviewed_by<>identity_reviewer)),
 CHECK(state='submitted' OR identity_reviewer IS NOT NULL),
 CHECK(state NOT IN ('blocked-hold','ready-for-controlled-review') OR reviewed_by IS NOT NULL),
 CHECK(state<>'blocked-hold' OR (kind='erase' AND legal_hold)),
 CHECK(state<>'ready-for-controlled-review' OR NOT(kind='erase' AND legal_hold))
);
CREATE TABLE nelyo_foundation.synthetic_privacy_history(
 case_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_privacy_case(case_id),
 version INTEGER NOT NULL CHECK(version>1),command_key UUID NOT NULL,actor_ref UUID NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('verify-identity','review')),state TEXT NOT NULL CHECK(state IN ('identity-verified-fixture','blocked-hold','ready-for-controlled-review')),
 binding JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(case_id,version),UNIQUE(case_id,command_key)
);
CREATE FUNCTION nelyo_foundation.reject_synthetic_privacy_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic privacy history is append-only'; END; $$;
CREATE TRIGGER synthetic_privacy_history_immutable BEFORE UPDATE OR DELETE ON nelyo_foundation.synthetic_privacy_history
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_privacy_history_mutation();
