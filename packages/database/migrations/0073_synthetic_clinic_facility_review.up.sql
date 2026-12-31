-- Local synthetic additional-site review, no real facility qualification.
CREATE TABLE nelyo_tenancy.synthetic_clinic_facility_review(
  facility_id UUID PRIMARY KEY REFERENCES nelyo_tenancy.facility(id),
  organization_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  submitted_by_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','active','suspended')),
  reviewed_by_account_id UUID REFERENCES nelyo_identity.user_account(id),
  reviewed_at TIMESTAMPTZ,
  FOREIGN KEY(facility_id,organization_id) REFERENCES nelyo_tenancy.facility(id,organization_id),
  CHECK(reviewed_by_account_id IS NULL OR reviewed_by_account_id<>submitted_by_account_id),
  CHECK(state<>'active' OR (reviewed_by_account_id IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX synthetic_clinic_facility_review_org ON nelyo_tenancy.synthetic_clinic_facility_review(organization_id,facility_id);
