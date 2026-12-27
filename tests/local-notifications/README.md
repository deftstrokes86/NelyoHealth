# Local notification scheduling rehearsal

This is a **synthetic-only, network-free** rehearsal of reminder and signed
follow-up availability notifications. It is not evidence of actual email, SMS
or push delivery and cannot be enabled for production.

## Enable the isolated lane

The database/worker and Nest API require all of:

- `NELYO_DEPLOYMENT_ENV=local`, without Render environment flags.
- PostgreSQL on `127.0.0.1`, SSL off, database named `nelyohealth_synthetic_...`.
- `NELYO_LOCAL_NOTIFICATIONS_ENABLED=1`.
- `NELYO_LOCAL_CARE_JOURNEY_TENANT`: UUID of the single synthetic clinic, distinct
  from the operator tenant.
- Optional `NELYO_LOCAL_NOTIFICATION_SIMULATION=reject` to rehearse controlled
  delivery rejection (default `accept`). This setting is server-side only.
- Existing operator authenticator configuration and explicit
  `notifications.read` / `notifications.manage` grants for the operator
  monitor and manual tick. The worker's regular notification maintenance tick
  also invokes this gated lane automatically.

The patient preference defaults to disabled. It can be changed only by the
active personal account and verified identity with its own active session.
Preferences are scoped to the configured care tenant. This is separate from
clinical consultation consent; both an enabled preference and a current care
consent grant are needed before scheduling or simulating acceptance.

An upcoming confirmed appointment within 24 hours creates one reminder per
scheduled start. A completed appointment with an exactly matching, signed
portal release within the past seven days creates one follow-up-availability
alert. The signed release is never read or copied into the notification or the
outbox. Reschedules create a new occurrence only for a new start time; cancelled,
expired, revoked-consent and opted-out pending deliveries are suppressed.
A durable occurrence ledger prevents recreating reminders after a worker
restart, repeated tick or terminal-record retention purge.

Accept mode records a deterministic **local-synthetic** receipt using the
existing reference-only delivery message/idempotency key contract. Reject mode
reuses the existing bounded exponential-backoff policy and emits existing
failure/dead-letter events. These reserved synthetic notification types are
excluded from the general delivery worker, ensuring they never reach any
network provider adapter even if that adapter is added later. The local
scheduler holds a tenant advisory transaction lock and re-reads the current
appointment, identity and consent under shared locks before simulated acceptance.

## API and UI

- GET/POST `/api/local-notifications/preferences`, self-scoped.
  POST accepts only `{ "enabled": true|false }`.
- GET `/api/local-notifications/monitor`, elevated configured operator with
  `notifications.read`. Exposes aggregate counts only, no patient identifiers
  or clinical/provider data.
- POST `/api/local-notifications/sweep`, elevated operator with
  `notifications.manage`, empty body. It invokes the same local scheduler as the
  worker. This respects existing backoff and never retries terminal records.
- Patient UI: `/notification-preferences`; synthetic accepted records appear in
  the existing personal inbox. Operator UI: Notifications section of
  `/operations`, via the existing operator BFF.

## Rehearsal checks

Apply migrations through 0038 and use a new disposable local PostgreSQL/PostGIS
database. No existing data or real accounts are required. With the exact pinned
Node/pnpm runtime and compiled shared packages, run:

```sh
NELYO_RUN_DB_INTEGRATION=1 NELYO_RUN_LOCAL_NOTIFICATIONS_INTEGRATION=1 \
  pnpm exec vitest run tests/integration/database-local-notifications.spec.ts \
    tests/integration/database-notification.spec.ts --maxWorkers=1
```

The optional notification integration writes an immutable signed follow-up
fixture, so never run it in a real database. On a **disposable** database only,
build the API, worker, admin and patient web, and then run:

```sh
NELYO_DEPLOYMENT_ENV=local NELYO_TEST_CHROMIUM=/path/to/pinned/chromium \
  node tests/local-notifications/run.mjs
```

This runner starts the built local API on 4423, patient web on 4292, admin web on
4293, and the worker on 4123. It asserts the registered HTTP route authorization,
patient preference UX, actual worker-loop scheduling, personal inbox isolation,
and operator authenticator + dashboard sweep. It uses generated synthetic
credentials, no third-party calls and no video. Stop the disposable DB after
the rehearsal. No production providers, real contact preferences, real user
delivery, provider-receipt verification, production scheduling scale, or
credential setup is in scope.

The existing general notification consumer does not currently perform the
patient-person-UUID to account-UUID mapping for legacy booking notifications.
This new synthetic reminder/follow-up lane resolves the correct account and
uses the existing inbox correctly; the legacy consumer is not part of this
change. Production recipient resolution/provider configuration, template
review, notification consent/privacy policy and delivery receipt validation
remain before launch.
