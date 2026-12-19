# Local patient app navigation, web + iOS/Android

The previous revision placed all 67 experiences in the repository but exposed
them via a preview-only web URL and a directory component in the Expo dev shell.
This revision gives them named destinations in the actual app entry points.
**They are still synthetic workflows, not 67 live features.**

## Exact source owners
| Surface | Files | Behavior |
| --- | --- | --- |
| Next patient entry and routing | `apps/patient-web/app/patient/page.tsx`, `apps/patient-web/app/patient/[screen]/page.tsx`, `apps/patient-web/app/patient/layout.tsx` | `/patient` redirects to `/patient/dashboard`. The directory links to real Next pathnames `/patient/<screen>` using an allowlisted catalog. Unknown slugs and disabled scope return not found. Persistent layout holds demo state across route navigation; browser reload starts a fresh fixture. |
| Next surface and local gate | `apps/patient-web/app/patient-preview/patient-preview.tsx`, `apps/patient-web/app/patient-preview/page.tsx`, `apps/patient-web/src/lib/local-patient-ui.ts` | One renderer and design, with separate named-app and original hash-walkthrough modes. Both are available only when `NELYO_DEPLOYMENT_ENV=local` and `NELYO_LOCAL_PATIENT_UI=1`, never with `RENDER` set. |
| Existing web entry links | `apps/patient-web/app/(portal)/local-workspace-link.tsx`; `apps/patient-web/app/(portal)/dashboard/page.tsx`; `apps/patient-web/app/(portal)/appointments/page.tsx`; `apps/patient-web/app/account/page.tsx` | Add one labeled local workspace link per surface; existing auth, loading, appointment and account behavior remain unchanged. No authentication/session/record data is passed to the workspace. |
| Shared Expo entry and router | `apps/mobile/App.tsx`, `apps/mobile/src/patient-app.tsx`, `apps/mobile/src/patient-preview.tsx` | The existing Expo entry reaches a named patient navigation stack only in development with `EXPO_PUBLIC_NELYO_LOCAL_PATIENT_APP=1`. Prior preview flag remains a dev-only alias. Back visits the previous internal route (visible on iOS and Android, hardware on Android). Non-opt-in or release builds retain the original shell. No OS deep links are registered. |
| Cross-platform route and access rules | `tools/patient-ui-preview/model.ts` and generated `apps/patient-web/src/lib/patient-preview-model.ts`, `apps/mobile/src/patient-preview-model.ts` | All 67 can be addressed in Next and selected in Expo. Destination changes do not confer identity, guardian authority, payment or summary-release entitlement. Protected minor routes remain locked until synthetic fixture steps pass. Emergency fixture remains reachable. |

No backend, auth controller, data schema, provider portal, deployment config,
native permissions or dependencies changed. Working adult services remain in
their original routes. In particular, account and clinical simulators are not
connected to credentials, patient data, an API, care authorizations, visits,
medication orders, payment, or real camera/microphone on mobile.

## Evidence
- `node tools/patient-ui-preview/sync.mjs --check` checks generated model parity.
- `node --test tools/patient-ui-preview/*.test.mjs tests/local-synthetic/*.test.mjs infra/render/start-review.test.mjs`
  checks 67 unique/gated web paths, native history/back logic, no guard bypass
  from direct routes, existing fixture workflows and offline DOM handlers.
- The authorization endpoint and API contract checks are still applicable; the
  new Next routes are local UI, not new API endpoints.
- A clean apply of the cumulative patch can be checked against base
  `7e2f63e0120284a0d06a8fee9f4ef394c5ed0569`. Apply only this cumulative patch
  to clean main, not on top of the previous cumulative patches.
- The prepared runtime smoke `tools/patient-ui-preview/app-browser-smoke.mjs`
  can verify disabled gates, all 67 Next responses, path navigation and guardian
  state persistence/reload. In a local environment with the already-built
  Next app and an already-working Chromium, set
  `NELYO_EXISTING_PATIENT_ORIGIN=http://127.0.0.1:3000` and run it with the gate
  on; run with `--disabled` against the flag-off server. This environment had
  neither built app nor Chromium and could not run the smoke. No claim of Next
  build, browser rendering, accessibility parity, or native device execution
  is made from source and model tests.
