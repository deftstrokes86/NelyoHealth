-- Separate professional password-recovery proof; only for the guarded local rehearsal.
CREATE TABLE nelyo_identity.staff_password_recovery(
 user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id) ON DELETE CASCADE,
 role_code TEXT NOT NULL CHECK(role_code IN ('clinician','platform-admin','pharmacist','organization-admin','pharmacy-operations','lab-technician')),
 contact_id UUID NOT NULL REFERENCES nelyo_identity.contact_point(id) ON DELETE CASCADE,
 digest TEXT NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 password_binding TEXT NOT NULL CHECK(length(password_binding)=64),
 issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL,
 failures INT NOT NULL DEFAULT 0 CHECK(failures>=0),
 PRIMARY KEY(user_account_id,tenant_id,role_code)
);
