-- A local-only registry of synthetic partner clinics. Core organization, facility,
-- membership, role assignment and availability remain the canonical domain records.
CREATE TABLE nelyo_tenancy.synthetic_clinic_partner (
  organization_id UUID PRIMARY KEY REFERENCES nelyo_tenancy.organization(id) ON DELETE RESTRICT,
  operator_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id) ON DELETE RESTRICT,
  fixture_code TEXT NOT NULL CHECK (fixture_code ~ '^SYN-CLINIC-[A-Z0-9]{4,16}$'),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','active','suspended')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (organization_id <> operator_tenant_id),
  UNIQUE(operator_tenant_id, fixture_code)
);
CREATE INDEX synthetic_clinic_partner_operator_idx
  ON nelyo_tenancy.synthetic_clinic_partner(operator_tenant_id, state);
-- Explicitly track only the non-clinical administrative role this workflow
-- provisioned; do not modify unrelated memberships or clinical privileges.
CREATE TABLE nelyo_tenancy.synthetic_clinic_staff (
  role_assignment_id UUID PRIMARY KEY REFERENCES nelyo_tenancy.role_assignment(id) ON DELETE RESTRICT,
  organization_id UUID NOT NULL REFERENCES nelyo_tenancy.synthetic_clinic_partner(organization_id) ON DELETE RESTRICT,
  membership_id UUID NOT NULL,
  FOREIGN KEY(membership_id, organization_id)
    REFERENCES nelyo_tenancy.organization_membership(id, organization_id) ON DELETE RESTRICT,
  UNIQUE(organization_id, membership_id)
);
