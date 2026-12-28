-- Synthetic credential review records are seeded only by approved local fixtures.
-- Pharmacy owners can assign verified staff, never verify credentials themselves.
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_staff_credential (
  pharmacy_org_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  status TEXT NOT NULL CHECK(status IN ('verified-fixture','suspended')),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(pharmacy_org_id,account_id)
);
ALTER TABLE nelyo_marketplace.synthetic_pharmacy_order ADD COLUMN assigned_pharmacist_id UUID REFERENCES nelyo_identity.user_account(id);
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_staff_event (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_org_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  branch_id UUID REFERENCES nelyo_tenancy.facility(id),
  action TEXT NOT NULL CHECK(action IN ('assign','remove-branch','offboard')),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
