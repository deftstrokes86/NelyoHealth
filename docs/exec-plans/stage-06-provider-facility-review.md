# Stage 06 — provider credential and facility operations (local rehearsal)

This stage builds on the existing clinician application, clinic registration,
pharmacy credentialing, and diagnostic partner management flows. The new work
does not create a competing provider registry.

- An authorized independent reviewer records a synthetic clinician credential's
  confirmed expiry. The existing suspension lane revokes target-tenant sessions,
  consumes outstanding challenges, suspends clinical role aliases, and closes
  only unbooked availability. Other role access and booked visits are preserved.
  The applicant and operations review queue visibly distinguish recorded expiry.
  Reinstatement is a separately authorized and version-checked review, requiring
  the existing synthetic clinician MFA checks; no automatic reinstatement.
- New local synthetic clinic registrations remain inactive until a different
  authorized operator with clinics.manage reviews and activates them. The
  registration and review account references and review time are persisted.
  Unknown legacy pending registrants fail closed, rather than asserting review
  provenance that was not recorded. Existing approved partner records are not
  perturbed by the migration. Clinic operations continue to use canonical
  facilities, memberships and availability, including revocation on suspension.
- Existing deployment/loopback synthetic database, identity, active tenant,
  elevated authentication and granular capability checks remain required.
  Nothing grants real clinical privileges or makes network calls.

Acceptance: apply migration 0055 on PostgreSQL; extend existing integration
scenarios for cross-operator activation, own-registration denial, concurrent
review, actual HTTP rejection/approval, explicit expiry, stale expiry/reinstate
requests, role suspension and renewal. No real credentials, licence registry,
document intake, compliance certification, automatic expiry-date polling or
production facility onboarding is implied. Automatic expiry schedule and
official licence verification need a separately reviewed real-world source and
policy before production.
