DROP TABLE nelyo_identity.account_email_challenge;
ALTER TABLE nelyo_identity.user_account
  DROP COLUMN identity_verified_at,
  DROP COLUMN email_activated_at,
  DROP COLUMN patient_self_service;
