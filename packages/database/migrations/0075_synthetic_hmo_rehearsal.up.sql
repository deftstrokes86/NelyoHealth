-- Dormant fictional coverage facts; not insurance, clinical authority or a payment ledger.
CREATE TABLE nelyo_foundation.synthetic_hmo_case(
  case_id UUID PRIMARY KEY,
  tenant_ref UUID NOT NULL,
  payer_ref UUID NOT NULL,
  patient_ref UUID NOT NULL,
  service_ref UUID NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  eligibility TEXT NOT NULL DEFAULT 'unknown' CHECK(eligibility IN ('unknown','verified-fixture','ineligible-fixture')),
  eligibility_until TIMESTAMPTZ,
  prior_auth TEXT NOT NULL DEFAULT 'not-requested' CHECK(prior_auth IN ('not-requested','requested','approved-fixture','denied')),
  claim TEXT NOT NULL DEFAULT 'none' CHECK(claim IN ('none','submitted','adjudicated-approved','denied','remittance-recorded')),
  claim_amount_minor INTEGER CHECK(claim_amount_minor BETWEEN 1 AND 100000000),
  approved_amount_minor INTEGER CHECK(approved_amount_minor BETWEEN 1 AND 100000000 AND approved_amount_minor<=claim_amount_minor),
  requested_by UUID,
  claim_submitted_by UUID,
  remittance_ref TEXT CHECK(remittance_ref ~ '^SYN-[A-Z0-9-]{1,60}$'),
  UNIQUE(tenant_ref,payer_ref,patient_ref,service_ref),
  UNIQUE(payer_ref,remittance_ref),
  CHECK(eligibility<>'verified-fixture' OR eligibility_until IS NOT NULL),
  CHECK(prior_auth='not-requested' OR requested_by IS NOT NULL),
  CHECK(claim='none' OR (claim_amount_minor IS NOT NULL AND claim_submitted_by IS NOT NULL)),
  CHECK(claim NOT IN ('adjudicated-approved','remittance-recorded') OR approved_amount_minor IS NOT NULL),
  CHECK(claim<>'remittance-recorded' OR remittance_ref IS NOT NULL)
);
CREATE TABLE nelyo_foundation.synthetic_hmo_history(
  case_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_hmo_case(case_id),
  version INTEGER NOT NULL CHECK(version>1),
  command_key UUID NOT NULL,
  actor_ref UUID NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('verify-eligibility','deny-eligibility','request-authorization','approve-authorization','deny-authorization','submit-claim','adjudicate','deny-claim','record-remittance')),
  binding JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(case_id,version),
  UNIQUE(case_id,command_key)
);
CREATE FUNCTION nelyo_foundation.reject_synthetic_hmo_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic HMO history is append-only'; END; $$;
CREATE TRIGGER synthetic_hmo_history_immutable BEFORE UPDATE OR DELETE ON nelyo_foundation.synthetic_hmo_history
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_hmo_history_mutation();
