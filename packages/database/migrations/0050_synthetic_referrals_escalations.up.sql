-- Local synthetic fixtures only; never routes real referral packets or contacts third parties.
CREATE TABLE nelyo_foundation.synthetic_referral_directory (
  facility_id UUID NOT NULL,
  receiver_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  source_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  receiver_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  display_name TEXT NOT NULL CHECK (display_name ~ '^SYN-[A-Za-z0-9 -]{2,60}$'),
  capability TEXT NOT NULL CHECK (capability IN ('primary-care-fixture','specialist-fixture','in-person-fixture')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (source_tenant_id,facility_id),
  FOREIGN KEY (facility_id,receiver_tenant_id) REFERENCES nelyo_tenancy.facility(id,organization_id),
  CHECK (receiver_tenant_id<>source_tenant_id)
);
CREATE TABLE nelyo_foundation.synthetic_referral (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  appointment_id UUID NOT NULL REFERENCES nelyo_appointment.appointment(appointment_id),
  consultation_id UUID NOT NULL REFERENCES nelyo_consultation.consultation(consultation_id),
  patient_person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  owner_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  facility_id UUID NOT NULL,
  receiver_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  receiver_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  priority TEXT NOT NULL CHECK (priority IN ('routine','priority','urgent','emergency')),
  reason TEXT NOT NULL CHECK (reason IN ('follow-up-fixture','in-person-review-fixture','capability-fixture')),
  facility_name TEXT NOT NULL CHECK (facility_name ~ '^SYN-[A-Za-z0-9 -]{2,60}$'),
  capability TEXT NOT NULL CHECK (capability IN ('primary-care-fixture','specialist-fixture','in-person-fixture')),
  state TEXT NOT NULL CHECK(state IN ('issued','sent','accepted','scheduled','attended','outcome-returned','declined','no-show','escalated','cancelled','expired','closed')),
  share_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (source_tenant_id,facility_id) REFERENCES nelyo_foundation.synthetic_referral_directory(source_tenant_id,facility_id),
  CHECK (state='closed' OR (state IN ('issued','cancelled','expired') AND NOT share_authorized) OR (state NOT IN ('issued','cancelled','expired') AND share_authorized)),
  CHECK(owner_account_id<>receiver_account_id)
);
CREATE UNIQUE INDEX synthetic_referral_active_facility ON nelyo_foundation.synthetic_referral(consultation_id,facility_id)
  WHERE state NOT IN ('cancelled','expired','closed','declined','no-show');
CREATE INDEX synthetic_referral_patient ON nelyo_foundation.synthetic_referral(source_tenant_id,patient_person_id);
CREATE TABLE nelyo_foundation.synthetic_referral_history (
  referral_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_referral(id),
  version INTEGER NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(referral_id,version)
);
CREATE TABLE nelyo_foundation.synthetic_acute_escalation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  patient_person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  owner_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  intake_id UUID REFERENCES nelyo_patient.synthetic_intake(intake_id),
  intake_version INTEGER,
  referral_id UUID REFERENCES nelyo_foundation.synthetic_referral(id),
  severity TEXT NOT NULL CHECK(severity IN ('urgent','emergency-or-unsure')),
  state TEXT NOT NULL CHECK(state IN ('open','contact-failed','contact-confirmed','outcome-confirmed','closed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((intake_id IS NOT NULL AND intake_version IS NOT NULL AND referral_id IS NULL)
      OR (intake_id IS NULL AND intake_version IS NULL AND referral_id IS NOT NULL)),
  UNIQUE(intake_id,intake_version),
  UNIQUE(referral_id)
);
CREATE INDEX synthetic_acute_escalation_owner ON nelyo_foundation.synthetic_acute_escalation(source_tenant_id,owner_account_id,state);
CREATE TABLE nelyo_foundation.synthetic_acute_escalation_history (
  escalation_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_acute_escalation(id),
  version INTEGER NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(escalation_id,version)
);
