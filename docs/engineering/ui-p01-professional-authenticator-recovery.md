# P01 professional authenticator recovery
## Local synthetic backend checkpoint
- New tenant/role/account-bound one-use backup proof digests, generated only with an elevated current staff session, current password, fresh TOTP, live membership and credential checks. The raw codes are returned once; neither the status endpoint nor audit details return them.
- Password challenge and recovery proof are consumed transactionally, concurrent redemption produces one session, previous account sessions are revoked, and a ten-minute recovery session permits a replacement. Cancellation preserves the original factor. Confirmation requires the new authenticator code and current password, clears previous proof/challenges and revokes sessions.
- Explicit local synthetic flags, loopback non-SSL synthetic database and fictional account checks. No production, real credentials, notifications or external mail enabled.
- Database RED/GREEN tests exercised proof issuance, incorrect password, wrong session, cancelled challenge, concurrent redemption, revocation, cancellation of replacement, incorrect new proof, changed authenticator, cleared old codes, new sign-in, and protected API status and forged scope rejection.
- API build, authorization/outbox/projection/registry gates, seven contract tests and 315 unit tests passed.
- **Still open:** adjoining role-specific recovery UI and browser verification across sign-in and settings, separate professional password-loss recovery, release policies and real physical-device/production approval. Do not count this as priority-one closure.
