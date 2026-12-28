-- Local-only emergency/intake routing rehearsal; no clinical thresholds,
-- free text, medical diagnosis, or real patient records are introduced.
CREATE TABLE nelyo_patient.synthetic_intake (
  intake_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  profile_id UUID NOT NULL REFERENCES nelyo_patient.patient_profile(patient_id),
  reviewer_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  fixture_ref TEXT NOT NULL CHECK (fixture_ref ~ '^SYN-INTAKE-[A-Z0-9]{8}$'),
  reason TEXT NOT NULL CHECK (reason IN ('general-concern','follow-up','medication-question','other')),
  urgency TEXT NOT NULL CHECK (urgency IN ('routine','urgent','emergency-or-unsure')),
  communication TEXT NOT NULL CHECK (communication IN ('video-capable','audio-or-text-needed','unsure')),
  state TEXT NOT NULL CHECK (state IN ('pending-review','urgent-review','emergency-guidance','cleared-for-rehearsal','in-person-guidance','withdrawn')),
  share_authorized BOOLEAN NOT NULL,
  version INTEGER NOT NULL CHECK (version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id,account_id),
  CHECK(account_id<>reviewer_id),
  CHECK(state <> 'cleared-for-rehearsal' OR (urgency='routine' AND share_authorized)),
  CHECK(state <> 'withdrawn' OR NOT share_authorized)
);
CREATE TABLE nelyo_patient.synthetic_intake_history (
  intake_id UUID NOT NULL REFERENCES nelyo_patient.synthetic_intake(intake_id),
  version INT NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  state TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(intake_id,version)
);
