# Restricted operator exception rehearsal (local only)

The initial operations portal is not a production administration console. It
lists and transitions three closed categories of synthetic exception fixtures;
no clinical records, identity evidence, payment credentials, patient search,
impersonation, clinical decisions, or external notifications are exposed.
The `escalated-to-owner` reason is a recorded fixture disposition, not a message
or transfer to an actual owner.

An operator has a separate, active platform-admin membership in a dedicated
synthetic operator tenant and a pre-enrolled authenticator. The server must be
configured for local deployment, a loopback synthetic PostgreSQL database,
a distinct operator tenant and a separate ephemeral 32-byte key. The
clinician and personal patient authenticators do not grant operator access.
The challenge is held in a Secure HttpOnly cookie; the browser never receives
the challenge token or session ID. The API independently validates elevated
tenant-scoped access. State transitions require the current revision and
persist actor, reason and revision alongside the audit command. The fixture
queue cannot change booking, identity approval or clinical state.

Run after building the shared packages, API and admin-web, applying all
migrations to an **empty disposable** synthetic PostgreSQL/PostGIS database,
and configuring `NELYO_DEPLOYMENT_ENV=local` and the usual local database
settings. The runner generates ephemeral keys and accounts, starts loopback
API and admin web processes, checks direct API authorization, challenge
replay, tenant isolation, revision conflicts, audit, sign-out, and exercises
the same workflow through a local Chromium browser. It stops the web/API
processes on completion. Supply the pinned local browser path via
`NELYO_TEST_CHROMIUM`.

```sh
node tests/operator-portal/run.mjs
```

The authorized development scope excludes all live video transmission,
production deployment, actual patient/clinician/operator accounts, and
production credential provisioning or access delegation.

## Next-priorities control centre

Migration 0032 adds explicit per-account operator capabilities. The
synthetic tenant's fixture owner is bootstrapped in the local test database;
an elevated platform-admin role by itself grants no operational access.
Separate read/manage grants control the dashboard, exceptions, clinician,
clinic, patient-support, appointment, finance, and notification panels.
Permission administration cannot be delegated through the UI/API, and
self-grants and cross-tenant targets are denied. Revocation is enforced on
subsequent requests and rechecked inside mutations.

Set `NELYO_TEST_NEXT_PRIORITIES=1` for the broader isolated browser
rehearsal. It seeds explicit specialist grants and local-only flags, checks
all panel BFF reads, then exercises clinic registration/activation/
suspension, scoped permission grant/revoke, and exception closure.
Specialist browser harnesses are documented in their own test folders.
The synthetic dashboards do not imply real operations, access, payments,
clinician licensing, recoverable lost authentication, external messaging,
or production go-live authority.
