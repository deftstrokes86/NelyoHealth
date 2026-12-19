-- One portal encounter per appointment. Signed follow-up is append-only.
CREATE TABLE nelyo_consultation.portal_visit (
  appointment_ref UUID PRIMARY KEY,
  consultation_ref UUID UNIQUE NOT NULL REFERENCES nelyo_consultation.consultation(consultation_id)
);

CREATE TABLE nelyo_consultation.portal_visit_release (
  consultation_ref UUID PRIMARY KEY REFERENCES nelyo_consultation.portal_visit(consultation_ref),
  signed_by_account_ref UUID NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  patient_summary TEXT NOT NULL CHECK (length(trim(patient_summary)) BETWEEN 1 AND 4000),
  next_steps TEXT NOT NULL CHECK (length(trim(next_steps)) BETWEEN 1 AND 4000)
);

CREATE FUNCTION nelyo_consultation.reject_portal_release_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Signed portal follow-up is immutable.';
END;
$$;

CREATE TRIGGER portal_release_immutable BEFORE UPDATE OR DELETE
ON nelyo_consultation.portal_visit_release FOR EACH ROW
EXECUTE FUNCTION nelyo_consultation.reject_portal_release_mutation();

CREATE FUNCTION nelyo_consultation.protect_portal_signed_note() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.clinical_notes IS DISTINCT FROM NEW.clinical_notes AND EXISTS (
    SELECT 1 FROM nelyo_consultation.portal_visit_release
    WHERE consultation_ref = OLD.consultation_id
  ) THEN
    RAISE EXCEPTION 'Signed portal clinical note is immutable.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER portal_signed_note_immutable BEFORE UPDATE OF clinical_notes
ON nelyo_consultation.consultation FOR EACH ROW
EXECUTE FUNCTION nelyo_consultation.protect_portal_signed_note();
