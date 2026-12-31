-- Dormant local synthetic home-care coordination, not a clinical record or live agency service.
CREATE TABLE nelyo_foundation.synthetic_home_visit (
  visit_id UUID PRIMARY KEY,
  tenant_ref UUID NOT NULL,
  patient_ref UUID NOT NULL,
  state TEXT NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','scheduling','assignment-pending','assigned','en-route','checked-in','in-progress','completed','supervisor-review','closed','missed','cancelled','incident-open')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  assigned_worker_ref UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX synthetic_home_visit_scope_idx ON nelyo_foundation.synthetic_home_visit(tenant_ref,patient_ref,visit_id);
CREATE TABLE nelyo_foundation.synthetic_home_visit_history (
  visit_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_home_visit(visit_id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>1),
  command_key TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('schedule','request-assignment','assign','en-route','check-in','start','complete','request-review','close','missed','cancel','incident')),
  actor_ref UUID NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('requested','scheduling','assignment-pending','assigned','en-route','checked-in','in-progress','completed','supervisor-review','closed','missed','cancelled','incident-open')),
  binding JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(visit_id,version),
  UNIQUE(visit_id,command_key)
);
CREATE FUNCTION nelyo_foundation.reject_synthetic_home_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic home visit history is append-only'; END; $$;
CREATE TRIGGER synthetic_home_history_immutable BEFORE UPDATE OR DELETE ON nelyo_foundation.synthetic_home_visit_history
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_home_history_mutation();
