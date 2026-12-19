# NelyoHealth patient UI: web, iOS and Android

This change adds a local, synthetic UI layer. It does not expand native pilot
release scope or replace existing authenticated screens. The 34 screen designs
are 22 adult patient inventory items (MED-PAT), eight shared account/security
items (MED-AUTH) and four additional operational surfaces: Verify Email,
Your Account, ID Review, and Provider Options. Authorized fulfillment is
represented on Medication Fulfillment. Public marketing, other roles, and the
guardian/minor inventory are not counted.

| Target | How to inspect | What is actually wired |
| --- | --- | --- |
| Web | Existing Next app built with pinned dependencies. Run locally with `NELYO_DEPLOYMENT_ENV=local` and `NELYO_LOCAL_PATIENT_UI=1`; visit `/patient-preview`. | Directory, hash navigation, choices and in-memory demo actions. The route is off by default and refuses Render. Existing account/dashboard/appointment routes are unchanged. |
| iOS | Existing Expo dev client with `EXPO_PUBLIC_NELYO_PATIENT_UI_PREVIEW=1`, using the repo's existing offline start command. | Shared React Native directory, views and in-memory demo actions. No modules, app permissions or release configuration added. |
| Android | Same Expo dev-only switch; separately test Android layout, back navigation and TalkBack. | Same shared code, with Android back navigation. |
| Offline | Open the exported HTML locally with JavaScript enabled. | Interactive browser reference using the same content and state model, not the Next or Expo runtime. |

The source of truth is `tools/patient-ui-preview/model.ts`. Run
`node tools/patient-ui-preview/sync.mjs` after edits; `--check` verifies the
generated platform copies are identical. The walkthrough is intentionally
unconnected: no auth tokens, real ID evidence, notes, uploads, consent grants,
AI requests, payments, partner orders, notifications, camera or microphone.
Only fixed synthetic values are shown. No state persists after reload/restart.

## What was verified
- Node tests enumerate all 34 IDs, compare web/native navigation, and exercise
  demo ID review, slot selection, guarded booking, signaling states, reset and
  read status. The offline walkthrough DOM handlers were tested with a stub.
- Existing 19 local service/Render regressions, static route authorization and
  contract checks also passed in this tree. They do not upgrade the preview
  status of unfinished features.
- Re-run: `node --test tools/patient-ui-preview/*.test.mjs` and
  `node tools/patient-ui-preview/sync.mjs --check`.
- Export locally: `node tools/patient-ui-preview/export-preview.mjs /tmp/nelyo-patient-walkthrough.html`.

## What must still be exercised on real runtimes
- Existing pinned workspace dependencies and a working Chromium are needed for
  an actual Next build/visual pass. Do not count tested JavaScript state as
  browser layout/accessibility, real booking or video.
- A working Expo dev runtime and existing devices/simulators are needed for
  separate iOS/Android rendering, scrolling, safe areas, Android Back, large
  text, screen-reader, network/recovery and permission testing.
- Wire and verify identity/booking/first-visit on a disposable synthetic
  PostgreSQL/PostGIS stack first. Verify real media and resolve the room-cap
  finding before considering integration. Keep real identity proofing policy,
  clinical content, consent, payment and provider workflows independently gated.

## Screen-specific controls revision

All 34 views have their own task heading, controls, primary action, relevant
status/empty/error states and contextual navigation. The action model drives the
web, native development preview and offline walkthrough. Create Account uses
labeled name/email/password/confirmation inputs with matching-password
validation and an explicit fictional-adult acknowledgment. Demo emails accept
only `@example.invalid` or `@example.test`; demo codes use `123456`.
Passwords and symptom/support free-text are not retained in the shared state.
No real identity files, camera/mic access, payment credentials or contact are
accepted by these flows. A demo account is not a real sign-in or service account.

Try Create Account → Verify Email → Profile → Medical History → Identity.
Submit `SYN-ID-DEMO0001`, then use the explicitly labeled reviewer simulation.
Choose a time, confirm the mock booking, and use the waiting room, simulated
media controls and sample follow-up. Filters show read, empty and sample-result
states. Every screen remains reachable independently from the directory.

The offline JavaScript handler test uses a stub DOM and checks all 34 form
layouts and a fresh simulated first visit. A separate real Chromium smoke script
is supplied for desktop and phone widths. Run it against the exported HTML:
`node tools/patient-ui-preview/browser-smoke.mjs /tmp/nelyo-patient-walkthrough.html`
with an existing Playwright/Chromium installation. The available executable in
the authoring environment was missing, so this browser test did not start.
This does not verify Next.js rendering, Expo runtime layout, VoiceOver/TalkBack,
or any live service. No change is made to the existing care/account routes.
