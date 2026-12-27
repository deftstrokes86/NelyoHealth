-- Local metadata-only association between an appointment and the already
-- governed synthetic operator exception queue. The appointment reference is
-- a soft cross-context reference, validated tenant-scoped in the transaction.
CREATE TABLE nelyo_foundation.synthetic_appointment_exception (
  exception_id UUID PRIMARY KEY REFERENCES nelyo_foundation.synthetic_operator_exception(id),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  appointment_ref UUID NOT NULL,
  appointment_organization_ref UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  reason_code TEXT NOT NULL CHECK (reason_code IN ('booking-handoff','schedule-review','missed-visit-follow-up')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id,appointment_ref,reason_code)
);
