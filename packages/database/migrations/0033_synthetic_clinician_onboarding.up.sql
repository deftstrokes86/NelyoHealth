-- Local-only synthetic workflow; the application layer gates every request to
-- an explicitly configured synthetic database and one clinician target tenant.
-- No identity documents, real licence numbers, patient data or auth secrets.
CREATE TABLE nelyo_foundation.synthetic_clinician_application (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  person_id UUID NOT NULL,
  credential_ref TEXT NOT NULL CHECK (credential_ref ~ '^SYN-LIC-[A-Z0-9]{8}$'),
  specialty TEXT NOT NULL CHECK (specialty IN ('general-practice','family-medicine')),
  state TEXT NOT NULL CHECK (state IN ('submitted','needs-information','rejected','approved','suspended')),
  version INT NOT NULL CHECK (version > 0),
  membership_id UUID,
  role_assignment_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, account_id),
  UNIQUE(tenant_id, person_id),
  CHECK (
    (state IN ('approved','suspended') AND membership_id IS NOT NULL AND role_assignment_id IS NOT NULL)
    OR
    (state NOT IN ('approved','suspended') AND membership_id IS NULL AND role_assignment_id IS NULL)
  ),
  FOREIGN KEY (membership_id, tenant_id)
    REFERENCES nelyo_tenancy.organization_membership(id, organization_id)
);
CREATE INDEX synthetic_clinician_application_queue_idx
  ON nelyo_foundation.synthetic_clinician_application(tenant_id,state,updated_at);

CREATE TABLE nelyo_foundation.synthetic_clinician_application_history (
  application_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_clinician_application(id),
  version INT NOT NULL CHECK (version > 0),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL CHECK (action IN ('submit','request-information','reject','approve','suspend','reinstate')),
  reason TEXT NOT NULL CHECK (reason IN ('fixture-submitted','fixture-correction-needed','fixture-ineligible','fixture-verified','fixture-compliance-suspension','fixture-compliance-cleared')),
  state TEXT NOT NULL CHECK (state IN ('submitted','needs-information','rejected','approved','suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(application_id,version)
);
