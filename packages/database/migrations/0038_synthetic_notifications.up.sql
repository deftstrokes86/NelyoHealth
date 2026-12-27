-- Explicit opt-in and durable occurrence ledger for the network-free, local
-- notification rehearsal. These tables are never a real address directory.
CREATE TABLE nelyo_notification.synthetic_preference (
  organization_ref UUID NOT NULL,
  account_ref UUID NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_ref, account_ref)
);

CREATE TABLE nelyo_notification.synthetic_occurrence (
  occurrence_id UUID PRIMARY KEY,
  notification_id UUID NOT NULL UNIQUE,
  organization_ref UUID NOT NULL,
  appointment_ref UUID NOT NULL,
  account_ref UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('synthetic-appointment-reminder', 'synthetic-follow-up-ready')),
  scheduled_start TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  suppressed_at TIMESTAMPTZ,
  CHECK ((kind = 'synthetic-appointment-reminder') = (scheduled_start IS NOT NULL))
);

-- Retain occurrences even when an old terminal notification is purged, so a
-- scheduler restart/retention pass can never recreate the same notification.
CREATE UNIQUE INDEX synthetic_reminder_once
  ON nelyo_notification.synthetic_occurrence (organization_ref, appointment_ref, account_ref, scheduled_start)
  WHERE kind = 'synthetic-appointment-reminder';
CREATE UNIQUE INDEX synthetic_followup_once
  ON nelyo_notification.synthetic_occurrence (organization_ref, appointment_ref, account_ref)
  WHERE kind = 'synthetic-follow-up-ready';
CREATE INDEX synthetic_notice_scope_idx
  ON nelyo_notification.synthetic_occurrence (organization_ref, created_at);
