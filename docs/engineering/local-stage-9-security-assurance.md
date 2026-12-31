# Stage 9 — local runtime and authentication assurance checkpoint

## Bounded implementation

- Synthetic feature switches now fail closed at API startup unless the deployment and listener are local, the database is loopback and explicitly named as a synthetic database, TLS is off, live payment/disclosure switches are off, and any authentication email endpoint is loopback. The guard reports reason codes rather than credential values.
- Password and TOTP identity-session creation, enrollment, confirmation, cancellation and disabling of MFA now use the canonical transactional command path for atomic state changes and audit intent. Secrets, enrollment material and password/TOTP values must not appear in audit payloads.
- Existing patient identity, tenant, authorization, session and revocation behavior is preserved.

## Evidence

- Negative-first authenticated Nest/PostgreSQL regression reproduced missing MFA audit rows; the corrected path passed.
- API TypeScript check passed.
- Actual isolated PostgreSQL rehearsal with 49 migrations: four targeted specifications, 34 tests passed, no failures, including authentication HTTP integration and runtime configuration denials.
- Enforced outbox usage gate passed after the transaction changes.
- Built API process rejected production-mode synthetic activation with a nonzero exit before listening.

## Boundaries

This is local synthetic safety evidence, not a clinical, privacy, legal, security certification or infrastructure release. No real patient data, live payment, external email, production feature flag, or hosting setting was enabled. Independently approved production configuration, credential lifecycle, live integrations, security and privacy review, infrastructure recovery and operational acceptance remain required.
