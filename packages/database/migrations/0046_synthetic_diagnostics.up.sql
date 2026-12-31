-- Synthetic-only local diagnostic journey. No real credentials, tests, payment or clinical approval.
CREATE TABLE nelyo_marketplace.synthetic_lab_catalog (
  code TEXT PRIMARY KEY CHECK (code ~ '^SYN-LAB-[A-Z0-9-]{2,40}$'),
  display_name TEXT NOT NULL CHECK (display_name LIKE 'SYN-%'),
  self_request_allowed BOOLEAN NOT NULL DEFAULT false,
  enabled BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE nelyo_marketplace.synthetic_lab_branch (
  branch_id UUID PRIMARY KEY REFERENCES nelyo_tenancy.facility(id),
  lab_org_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  care_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  provider_display_name TEXT NOT NULL CHECK (provider_display_name LIKE 'SYN-%'),
  position geography(Point,4326) NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY (branch_id,lab_org_id) REFERENCES nelyo_tenancy.facility(id,organization_id)
);
CREATE INDEX synthetic_lab_branch_geo_idx ON nelyo_marketplace.synthetic_lab_branch USING GIST(position);
CREATE TABLE nelyo_marketplace.synthetic_lab_staff (
  branch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_lab_branch(branch_id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  qualified_reviewer BOOLEAN NOT NULL DEFAULT false,
  verified BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY(branch_id,account_id)
);
CREATE TABLE nelyo_marketplace.synthetic_lab_slot (
  slot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_lab_branch(branch_id),
  test_code TEXT NOT NULL REFERENCES nelyo_marketplace.synthetic_lab_catalog(code),
  starts_at TIMESTAMPTZ NOT NULL,
  price_minor INTEGER NOT NULL CHECK(price_minor BETWEEN 1 AND 100000000),
  enabled BOOLEAN NOT NULL DEFAULT false,
  UNIQUE(branch_id,test_code,starts_at)
);
CREATE TABLE nelyo_marketplace.synthetic_diagnostic_request (
  request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  care_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  test_code TEXT NOT NULL REFERENCES nelyo_marketplace.synthetic_lab_catalog(code),
  clinical_order_ref UUID UNIQUE REFERENCES nelyo_laboratory.lab_order(order_id),
  clinician_account_id UUID REFERENCES nelyo_identity.user_account(id),
  consultation_ref UUID,
  slot_id UUID REFERENCES nelyo_marketplace.synthetic_lab_slot(slot_id),
  price_minor INTEGER CHECK(price_minor > 0),
  state TEXT NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','selected','booked','collected','recollection-required','review','verified','released','cancelled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  share_with_clinician BOOLEAN NOT NULL DEFAULT false,
  specimen_ref UUID,
  result_value TEXT CHECK(result_value ~ '^SYN-[A-Z0-9-]{1,60}$'),
  result_author UUID REFERENCES nelyo_identity.user_account(id),
  result_reviewer UUID REFERENCES nelyo_identity.user_account(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((clinical_order_ref IS NULL AND clinician_account_id IS NULL AND consultation_ref IS NULL) OR
    (clinical_order_ref IS NOT NULL AND clinician_account_id IS NOT NULL AND consultation_ref IS NOT NULL)),
  CHECK (result_reviewer IS NULL OR result_reviewer <> result_author)
);
CREATE UNIQUE INDEX synthetic_lab_slot_once ON nelyo_marketplace.synthetic_diagnostic_request(slot_id) WHERE state NOT IN ('requested','cancelled');
CREATE TABLE nelyo_marketplace.synthetic_lab_offer (
  token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_diagnostic_request(request_id),
  slot_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_lab_slot(slot_id),
  patient_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  price_minor INTEGER NOT NULL CHECK(price_minor > 0),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE nelyo_marketplace.synthetic_lab_event (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_diagnostic_request(request_id),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL,
  version INTEGER NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(request_id,version)
);
-- Retry of the same active fixture request does not create another order.
CREATE UNIQUE INDEX synthetic_lab_open_self_request ON nelyo_marketplace.synthetic_diagnostic_request(care_tenant_id,patient_person_id,test_code)
  WHERE clinical_order_ref IS NULL AND state NOT IN ('released','cancelled');
CREATE UNIQUE INDEX synthetic_lab_encounter_test ON nelyo_marketplace.synthetic_diagnostic_request(care_tenant_id,consultation_ref,test_code)
  WHERE clinical_order_ref IS NOT NULL AND state <> 'cancelled';
