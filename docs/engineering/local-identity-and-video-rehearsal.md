# Local patient identity review and appointment video rehearsal

This is a separate, **local synthetic prototype** based on the Render v2 candidate
and its verified clinician MFA/sign-out revision. Neither feature is enabled on
Render. Do not apply this cumulative patch on top of other cumulative patches.

## Identity review

- An activated self-registered fixture account at `@example.invalid` sees its
  own review state and may submit only an invented `SYN-ID-XXXXXXXX` reference.
  No file upload, real documents, or external identity provider.
- A single expressly configured fixture account with clinician MFA and the
  matching active test tenant can see assigned submissions, request more
  information, or approve. This is not a production identity-operations role.
- Approving updates the existing account's booking flag, after scoped and
  versioned checks, in the same PostgreSQL transaction as the history entry.
  It does not create a Person, link another account, or merge records. No
  automatic duplicate detection or production proofing policy was introduced.
  Patient responses disclose status and version only. Approval clears the
  submitted reference; audit history contains transition metadata, not evidence.
- The 0029 SQL migration and actual PostgreSQL concurrency/rollback still require
  verification. The lightweight test executes the service and repository paths on
  an in-memory SQLite adapter, including the existing booking flag query, with
  SQLite's simpler locking; it does not claim PostgreSQL parity.

## Video

- Both portals have an opt-in, native WebRTC rehearsal on the same active
  appointment ID. The API checks the appointment participant, active tenant and
  checked-in/in-progress consultation. Clinicians must have elevated MFA.
- It is deliberately loopback-only, single process, with no external ICE servers,
  vendor, recording or persisted signaling. Only in-memory offer/answer are
  exchanged. Hang-up is separate from completing, signing, or releasing a visit.
  Disconnect prompts the participants; it never changes a clinical record.
- Joining across networks, real mic/camera, poor-network performance, consent,
  routing/data residency and production reliability are not evaluated. The draft
  ADR-0009 decision remains open; this is not a vendor recommendation.

## Tests

Existing Node 24, no dependencies installed, no network services used:

```sh
node --test tests/local-synthetic/*.test.mjs infra/render/start-review.test.mjs
node tools/checks/authorization-endpoint-coverage-gate.mjs
node tools/checks/contract-invariant-gate.mjs
```

The above checks cover synthetic identity transitions, booking gate, replay
denial, role/tenant isolation and failure rollback; scoped video eligibility,
signaling isolation/expiry, and media orchestration with browser APIs mocked;
and eleven preexisting Render-launcher regression tests.

An optional `tests/local-synthetic/video-browser.mjs` streams generated fake
audio/video between two real Chromium tabs against a fixture signaling server.
It still needs a compatible Chromium binary and Playwright. Point
`NELYO_EXISTING_CHROMIUM` and (if necessary) `NELYO_EXISTING_PLAYWRIGHT` at already
installed executables/modules only. Chromium launch in the authoring environment
failed because the wrapper's target executable was missing.

After the repository is built on a workstation that already has project
dependencies, Chromium, and a disposable PostgreSQL/PostGIS test database, use
the preexisting care portal harness with both `NELYO_LOCAL_SYNTHETIC_ID_REVIEW=1`
and `NELYO_LOCAL_SYNTHETIC_VIDEO=1`, `NELYO_CLINICIAN_MFA_ENABLED=1`, and the
existing ephemeral test MFA configuration. The harness selects the seeded
reviewer and local synthetic mail file. Run the desktop project first via
`bash tests/care-portal/run.sh --project=desktop`. The extended test starts with
fresh signup/activation using local captured mail, then the same patient submits,
revises, receives approval, books, joins the clinician's video, hangs up, and
receives only the separately signed summary. This full run was authored but not
executed in this environment. No claim about real IDs, actual video transmission
or production readiness is made.

## December 27 local verification milestone

The previously unverified real care-portal harness was run against the built
patient and clinician portals and Nest API, with a fresh disposable PostgreSQL
18.7 + PostGIS 3.6.4 database. Node 24.18.0, pnpm 11.9.0 and Playwright 1.61.1's
Chromium 149.0.7827.55 headless shell were used.

- The pinned frozen dependency install, root build and full topology typecheck
  passed. The database package now exports the existing video eligibility
  function required by the API.
- All 29 migrations applied. Unit: 313 passed; database integration: 183 passed;
  local synthetic and review launcher: 21 passed; contract: 7 passed. The
  authorization endpoint coverage and contract drift gates passed (existing
  governed mirror exemptions remain).
- The desktop extended identity-review path passed against actual PostgreSQL.
  It registered and activated a fresh fictional account, denied booking until
  approval, accepted a revised fictional identity reference, booked once,
  denied duplicate booking and wrong-clinician access, and refreshed the
  assigned clinician's existing schedule.
- The new **local-only** consent control is deliberately explicit: absence or
  withdrawal blocks consultation start; the fictional patient grants consent
  using their own active session and the configured synthetic tenant. Client
  supplied subject identifiers are rejected. This is not a production
  consent policy or a clinical consent form.
- With `NELYO_LOCAL_SYNTHETIC_ID_REVIEW=1`, `NELYO_CLINICIAN_MFA_ENABLED=1`,
  `NELYO_LOCAL_SYNTHETIC_VIDEO=0`, and `NELYO_CARE_RACE=1`, desktop, tablet and
  mobile browser profiles passed; desktop ran the fresh registration/review/
  consent path. Concurrent booking, start, and completion requests preserved
  single successful transitions. The patient saw only the released summary and
  next steps, not the private fixture note. Clinician MFA denial and replay
  checks passed separately.
- **Video media is not verified.** With the video flag enabled, both controls
  opened and joined, but peer-to-peer media never connected in this environment.
  An isolated headless Chromium probe also gathered no ICE candidates, and the
  full Chromium executable failed to start because a socket operation was not
  permitted. The video harness remains a failing test here; the non-media
  run above is separate evidence. No LiveKit service, external ICE server,
  real media, actual patient data, deployment or production activation was used.
- Open work: actual media transmission and reconnection in an appropriate
  test environment, patient MFA enrollment and challenge/recovery, a restricted
  operator exception workflow, and final pilot go/no-go review. Web browser
  viewports do not establish physical Expo device coverage.
