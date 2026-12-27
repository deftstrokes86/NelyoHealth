-- Deny by default even for an authenticated platform operator. Explicit grants
-- are scoped to the dedicated synthetic operations tenant.
CREATE TABLE nelyo_foundation.synthetic_operator_capability (
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  capability TEXT NOT NULL CHECK (capability IN (
    'dashboard.read','exceptions.read','exceptions.manage','permissions.read','permissions.manage',
    'clinicians.read','clinicians.manage','clinics.read','clinics.manage',
    'patients.read','patients.manage','appointments.read','appointments.manage',
    'finance.read','finance.manage','notifications.read','notifications.manage'
  )),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(tenant_id,account_id,capability)
);
