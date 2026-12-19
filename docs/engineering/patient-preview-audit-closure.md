# NelyoHealth patient preview: audit closure (local only)

The previous 34-view preview is expanded to **67 distinct UI states/views**:

- 34 prior patient/account views: 22 adult, 8 shared auth, 4 supporting.
- 4 formerly missing surfaces: PAGE-EMERGENCY, MED-HSP-003/004/005.
- 1 separate authorized fulfillment view: PAGE-PAT-FULFILMENT. The original
  medication fulfillment view remains the general workflow. The additional
  view rehearses exact paid-order and actor/organization authorization instead
  of exposing a listing location in the pre-payment path.
- 22 guardian and minor views: MED-MIN-001 through MED-MIN-022. These are local,
  fictional and do not change the adult pilot scope. The guardian dashboard
  selects an explicitly fictional authority scenario. Without a verified
  fixture, protected minor screens refuse access even when opened directly.
- 6 journey recovery views: visit interruptions/cancellation, payment/refunds,
  account and device recovery, lab result detail, complaint status and care
  invitations. These are workflow surfaces, not six retroactively numbered
  original routes.

**Experimental code boundaries:** the same catalog and transitions are used
by the existing local-only Next patient preview and one shared Expo dev
preview for Android/iOS. The HTML walkthrough is a separate offline output
using the same model; the 67 views are not 67 independently deployed app
routes. Existing web auth/care routes, API, clinician portal, and release
configuration are unchanged.

## Rehearse the safety rules
- Emergency guidance remains reachable before sign-in, with failed payment,
  a missing location or disputed guardian authority. No dispatch, health
  assessment, location collection, real directory, or hotline lookup was
  implemented. Seek real local emergency help outside the demo if needed.
- Demo booking requires email verification, fictional ID approval, clinical
  consent, a slot and a successful payment fixture bound to that slot.
  Cancellation/rescheduling/no-show reset the booking and held payment fixture.
  Separate no-show, failure/expiry, reconnect and clinician-approved audio
  fallback states are observable. Ending video never signs the visit.
- Paid details only appear in the matching fictional order + patient +
  organization + paid fixture. Pending, reversed, wrong-order and wrong-actor
  or organization states stay locked. Payment changes clear that fixture
  disclosure; no real location or contact is included.
- Guardian pending/funding-only/disputed scenarios cannot open child data.
  Possible matches are held without auto-linking. Adolescent assent is separate
  and required for this fictional adolescent booking. Pediatric video checks
  guardian presence; disconnection pauses the simulation. Its signed summary
  requires a separate fixture release. Withdrawal/revocation clears access.
  Prescription, lab, growth, school, delegated access and audit views contain
  fictional or non-clinical data only. No coverage/licensing or real authority
  decision is made by these views.
- The screen-state panel includes Loading, Empty, Partial data, Request error,
  Offline, Unauthorized, Forbidden, Expired, Pending, Cancelled, Success and
  Warning as test conditions. It is not proof of real offline persistence or
  network retry. Emergency access does not depend on these fixture states.

## Verify with existing tools
Node 24, no module install or server required:

```sh
node tools/patient-ui-preview/sync.mjs --check
node --test tools/patient-ui-preview/*.test.mjs tests/local-synthetic/*.test.mjs infra/render/start-review.test.mjs
node tools/checks/authorization-endpoint-coverage-gate.mjs
node tools/checks/contract-invariant-gate.mjs
node tools/patient-ui-preview/export-preview.mjs /tmp/nelyo-patient-ui.html
```

Authoring verification confirms the shared model, source mapping, offline DOM
handler paths (stub DOM), and synthetic ID, booking/release, payment disclosure,
pediatric access/revocation, and recovery assertions. The full Next build and
native iOS/Android rendering remain unverified: the current environment has no
installed workspace dependencies, running PostgreSQL/PostGIS integration
stack, usable Chromium executable, or native devices/simulators. Separate
device verification must exercise keyboard/safe areas, VoiceOver/TalkBack,
real permissions and recovery. No claims are made about production eligibility,
medications/dosing, secure document upload, caregiver staffing or live services.
