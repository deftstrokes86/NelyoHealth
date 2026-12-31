-- Completed portal releases remain immutable. Corrections append a successor.
-- Consent history binds each grant to the exact currently effective consent version
-- so regranting general consent cannot silently restore an old visit grant.
CREATE TABLE nelyo_consultation.synthetic_visit_release_amendment (
  consultation_ref UUID NOT NULL REFERENCES nelyo_consultation.portal_visit_release(consultation_ref),
  version INTEGER NOT NULL CHECK(version >= 2),
  signed_by_account_ref UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  patient_summary TEXT NOT NULL CHECK(patient_summary ~ '^SYN-[A-Z0-9 -]{1,240}$'),
  next_steps TEXT NOT NULL CHECK(next_steps ~ '^SYN-[A-Z0-9 -]{1,240}$'),
  correction_reason TEXT NOT NULL CHECK(correction_reason ~ '^SYN-[A-Z0-9 -]{1,240}$'),
  PRIMARY KEY(consultation_ref,version)
);
CREATE TRIGGER synthetic_release_amendment_immutable BEFORE UPDATE OR DELETE
ON nelyo_consultation.synthetic_visit_release_amendment FOR EACH ROW
EXECUTE FUNCTION nelyo_consultation.reject_portal_release_mutation();

CREATE VIEW nelyo_consultation.portal_visit_release_versions AS
SELECT consultation_ref,1 AS version,signed_by_account_ref,signed_at,patient_summary,next_steps,NULL::text AS correction_reason
FROM nelyo_consultation.portal_visit_release
UNION ALL
SELECT consultation_ref,version,signed_by_account_ref,signed_at,patient_summary,next_steps,correction_reason
FROM nelyo_consultation.synthetic_visit_release_amendment;

CREATE TABLE nelyo_consultation.synthetic_visit_share_history (
  consultation_ref UUID NOT NULL REFERENCES nelyo_consultation.portal_visit_release(consultation_ref),
  version INTEGER NOT NULL CHECK(version > 0),
  authorized BOOLEAN NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  consent_id UUID NOT NULL,
  consent_version INTEGER NOT NULL CHECK(consent_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(consultation_ref,version)
);
CREATE TRIGGER synthetic_visit_share_immutable BEFORE UPDATE OR DELETE
ON nelyo_consultation.synthetic_visit_share_history FOR EACH ROW
EXECUTE FUNCTION nelyo_consultation.reject_portal_release_mutation();

-- One exact visit conversation, linked to the existing secure messaging store.
-- No external channel or delivery job is created by these records.
CREATE TABLE nelyo_consultation.synthetic_visit_message_thread (
  consultation_ref UUID PRIMARY KEY REFERENCES nelyo_consultation.portal_visit_release(consultation_ref),
  thread_ref UUID UNIQUE NOT NULL REFERENCES nelyo_messaging.message_thread(thread_id)
);

-- Protect coding and provenance alongside content (only legal lifecycle status
-- and operational updated_at can change on signed medical-record entries).
CREATE OR REPLACE FUNCTION nelyo_medical_record.reject_clinical_content_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.clinical_content IS DISTINCT FROM OLD.clinical_content
     OR NEW.author_ref IS DISTINCT FROM OLD.author_ref
     OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
     OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at
     OR NEW.code_system IS DISTINCT FROM OLD.code_system
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.supersedes_entry_ref IS DISTINCT FROM OLD.supersedes_entry_ref
     OR NEW.entry_id IS DISTINCT FROM OLD.entry_id
     OR NEW.record_id IS DISTINCT FROM OLD.record_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'medical record entry clinical content is immutable (including coding and provenance) (entry_id=%)', OLD.entry_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
