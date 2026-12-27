# Appointment operations: local synthetic pilot

The local appointment-operations controller is an adapter over the canonical
appointment commands. It does not duplicate booking, rescheduling or cancel
state. The local pilot requires a loopback synthetic PostgreSQL database and
the configured care tenant. The assigned-clinician no-show path additionally
requires an elevated organization session. Operator paths use explicit
`appointments.read` / `appointments.manage` capabilities and current tenant
membership, with an in-transaction permission check.

| Method and path (prefix `/api/local-appointment-operations`) | Purpose |
| --- | --- |
| GET `/patient` | Own pilot bookings, allowed scheduling actions; no clinical text |
| GET `/patient/:id/replacement-slots` | Future open slots belonging to the already assigned clinician |
| POST `/patient/:id/reschedule` | Body `{newSlotId}`; atomically claim replacement/release old slot |
| POST `/patient/:id/cancel` | Body `{}`; record self-requested cancellation |
| GET `/clinician` | Own assigned pilot appointments and elapsed no-show windows |
| POST `/clinician/:id/no-show` | Body `{}`; mark unstarted confirmed appointment after scheduled end with current consent |
| GET `/operator` | Own operator tenant, explicitly configured care pilot and registered managed clinics; aggregate/recent metadata, no patient or clinician references |
| POST `/operator/:id/exception` | Body `{reason}`; deduplicated booking-handoff exception linked to an appointment in the explicit authorized scope |

Allowed exception reasons are `booking-handoff`, `schedule-review` (requested
or confirmed booking), and `missed-visit-follow-up` (no-show). Each linked exception remains in the authorized operator tenant’s queue, with an explicit source clinic reference. The existing
operator exception queue owns acknowledge/resolve and its versioned history.
Raising an exception does not change a booking, create a clinical visit, send
a notification, collect a payment, or override consent. Admins cannot perform
patient/clinician appointment mutations. Authorized invalid transitions return
409; missing and denied resources use canonical opaque 404 responses.

Canonical transactional commands now recheck status under a row lock. The
local patient operations additionally check pilot ownership, future start
times and same clinician. No-show requires a server-derived assigned-clinician
scope, a fully elapsed confirmed appointment, no linked consultation and
current/live consent, rechecked under lock. Clinic/clinician availability
mutations serialize canonical organization, account, active membership and
role before slot writes in configured pilot and managed synthetic clinics.
Cancellation still works after suspension, but the slot closes rather than
reopening. A no-show keeps the elapsed slot booked; it cannot be rescheduled
into future availability by that action.

## Verification

Use an explicitly local disposable migrated database and the standard
`NELYO_RUN_DB_INTEGRATION=1` harness:

```sh
pnpm exec vitest run tests/integration/database-appointment-operations.spec.ts tests/integration/database-appointment.spec.ts --maxWorkers=1
```

6 new PostgreSQL integration checks plus 8 existing appointment lifecycle checks
passed on PostgreSQL 18.7 / PostGIS 3.6.4, with all 38 migrations applied in
the test environment. Coverage includes identity restriction, foreign
patient/clinician/tenant and wrong-slot rejection, concurrent claim,
reschedule/cancel, active consent, suspended-clinic/clinician booking and
slot-release protection, elapsed no-show/vs visit-start race, and metadata-only
operator capability/exception deduplication and command audit. A direct
service test resolves persisted synthetic identities and sessions, not real
patients or clinicians.

Opt-in dedicated browser journey (requires compiled applications, Chromium,
existing care-portal seed, and local synthetic MFA configuration):

```sh
NELYO_TEST_APPOINTMENT_OPERATIONS=1 bash tests/care-portal/run.sh --project=desktop
```

This adds a separate fixture and actual Patient/Clinician portal sign-in,
reschedule, cancellation and no-show actions without sharing the original
care-test fixture's appointments, authenticator seeds or patient accounts.
It is desktop-only and does not start video. Other viewport care-journey
tests are unaffected. The admin `AppointmentPanel` uses the existing
authenticated operator BFF, showing scheduling counts and operational
exceptions only.

The scope is local synthetic rehearsal; production policy, deployment,
external invitations, patient communications, payments, device testing,
clinical enrollment and live video are not approved or proven by these tests.
The canonical generic routes outside the synthetic pilot preserve their
previous appointment semantics apart from the safer state-transition lock
and explicit no-show scope; production cancellation windows and other
scheduling rules require their own policy review.
