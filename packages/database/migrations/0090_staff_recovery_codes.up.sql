-- Local synthetic staff recovery proofs, explicitly scoped to tenant and role.
CREATE TABLE nelyo_identity.staff_recovery_code(
 user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id) ON DELETE CASCADE,
 role_code TEXT NOT NULL CHECK(role_code IN ('clinician','platform-admin','pharmacist','organization-admin','pharmacy-operations','lab-technician')),
 digest TEXT NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 used_at TIMESTAMPTZ,
 PRIMARY KEY(user_account_id,tenant_id,role_code,digest)
);
CREATE TABLE nelyo_identity.staff_recovery_session(
 session_id UUID PRIMARY KEY REFERENCES nelyo_identity.session(id) ON DELETE CASCADE,
 user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id) ON DELETE CASCADE,
 role_code TEXT NOT NULL CHECK(role_code IN ('clinician','platform-admin','pharmacist','organization-admin','pharmacy-operations','lab-technician')),
 expires_at TIMESTAMPTZ NOT NULL,
 failures INT NOT NULL DEFAULT 0 CHECK(failures>=0)
);
CREATE TABLE nelyo_identity.staff_totp_replacement(
 session_id UUID PRIMARY KEY REFERENCES nelyo_identity.staff_recovery_session(session_id) ON DELETE CASCADE,
 secret_box TEXT NOT NULL,
 password_binding TEXT NOT NULL CHECK(length(password_binding)=64),
 expires_at TIMESTAMPTZ NOT NULL
);
