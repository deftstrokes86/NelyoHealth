# @nelyohealth/provider-web

Next.js clinician portal and P02-ISS-012 shell workspace. The foundation shell
at `/` and its exported descriptors remain available for topology checks.

## Clinician authenticator sign-in

Set `NELYO_CLINICIAN_MFA_ENABLED=1` on the provider web and the matching
API environment to enable the two-step sign-in for eligible, pre-enrolled
clinicians. Password verification starts a short challenge, not a session.
The browser receives its challenge only in a five-minute HttpOnly Secure
cookie. Start over asks the API to cancel the pending challenge and clears
the browser cookie even if the API is unavailable. The portal accepts an authenticator code and issues a clinician
session cookie only after the API confirms the elevated role in the active
organization. With the flag enabled, the schedule and visit changes also
require elevated authentication; a previously issued local synthetic session
won’t unlock them.

Use the exact `NELYO_PROVIDER_WEB_ORIGIN` in staging, over HTTPS, and a
trusted `NELYO_API_BASE_URL`. Enrollment, recovery, and production rollout
are not exposed by this application. Enable this path only where the
separate API enrollment and deployment requirements have been satisfied.

## Synthetic clinician journey

- `/sign-in` authenticates locally provisioned clinicians using a password and
  the separately issued synthetic trusted-device proof. This fixture-only
  mechanism is not production MFA or a production device-enrollment flow.
- `/schedule` lists only visits assigned to the authenticated clinician.
  Appointment times are shown in WAT. A clinician can start a visit, sign the
  private note, and explicitly approve release of a separate patient summary
  and next steps. Private notes are never included in schedule reads.
- Provider Web holds a separate HttpOnly session cookie, forwards API calls
  server-side, and requires same-origin writes. Sign out ends the current
  server session. Nothing here starts a video call or sends an external
  notification.

For a loopback trusted-device synthetic run, leave the MFA flag off and set `NELYO_DEPLOYMENT_ENV=local`,
`NELYO_LOCAL_CARE_JOURNEY_TENANT` to the fixture tenant UUID, and
`NELYO_API_BASE_URL` to the local API. Set `NELYO_PROVIDER_WEB_ORIGIN`
to the exact local clinician portal origin if needed by the test harness.
The API must also be using a dedicated `nelyohealth_synthetic_*` database
and the same tenant. Provision only the fixture's test-domain clinician
accounts and trusted device proof; don't use actual provider or patient data.
