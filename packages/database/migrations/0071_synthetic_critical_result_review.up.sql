-- Fixed fictional review marker only; no clinical classification or live escalation.
CREATE TABLE nelyo_marketplace.synthetic_lab_critical_review(
  request_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_diagnostic_request(request_id),
  request_version INTEGER NOT NULL CHECK(request_version>0),
  specimen_ref UUID NOT NULL,
  reviewer_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  state TEXT NOT NULL DEFAULT 'review-required' CHECK(state='review-required'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(request_id,request_version)
);
CREATE FUNCTION nelyo_marketplace.reject_synthetic_critical_review_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic critical review is append-only'; END; $$;
CREATE TRIGGER synthetic_critical_review_immutable BEFORE UPDATE OR DELETE ON nelyo_marketplace.synthetic_lab_critical_review
FOR EACH ROW EXECUTE FUNCTION nelyo_marketplace.reject_synthetic_critical_review_mutation();
