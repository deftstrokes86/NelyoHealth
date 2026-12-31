-- Dormant internal fixture transport; no external partner or clinical data exchange.
CREATE TABLE nelyo_foundation.synthetic_partner_stream(
  partner_id UUID NOT NULL,tenant_id UUID NOT NULL,resource_ref UUID NOT NULL,approved_fixture BOOLEAN NOT NULL DEFAULT false,
  sequence INTEGER NOT NULL DEFAULT 0 CHECK(sequence>=0),state TEXT CHECK(state IN ('acknowledged-fixture','completed-fixture')),
  PRIMARY KEY(partner_id,tenant_id,resource_ref),CHECK((sequence=0)=(state IS NULL))
);
CREATE TABLE nelyo_foundation.synthetic_partner_receipt(
  event_id UUID PRIMARY KEY,partner_id UUID NOT NULL,tenant_id UUID NOT NULL,resource_ref UUID NOT NULL,
  sequence INTEGER NOT NULL CHECK(sequence>0),digest TEXT NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  state TEXT NOT NULL CHECK(state IN ('acknowledged-fixture','completed-fixture')),issued_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY(partner_id,tenant_id,resource_ref) REFERENCES nelyo_foundation.synthetic_partner_stream(partner_id,tenant_id,resource_ref),
  UNIQUE(partner_id,tenant_id,resource_ref,sequence)
);
CREATE FUNCTION nelyo_foundation.reject_synthetic_partner_receipt_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic partner receipt is append-only'; END; $$;
CREATE TRIGGER synthetic_partner_receipt_immutable BEFORE UPDATE OR DELETE ON nelyo_foundation.synthetic_partner_receipt
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_partner_receipt_mutation();
