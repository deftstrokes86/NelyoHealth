# P01: Account access boundaries and missing-destination recovery

## Scope
- Existing session expiry or revoked access returns to an explanatory sign-in state. Ordinary anonymous entry remains a clean sign-in.
- Account and workspace dependency errors disclose no private content.
- Genuine missing routes return HTTP 404, not a success-page redirect. Patient, provider, operator and organization applications use shared recovery presentation with legitimate destinations. The internal Next.js `/_not-found` route is kept out of marketing chrome.
- No role grants, credentials, production care or customer communications were activated.

## Acceptance evidence
- Four application builds passed; the corrected patient application rebuilt successfully.
- Clinician appointment-operations browser scenario: actual expiry, clinician/patient appointment actions, permission checks passed (desktop, 1 passed).
- Clinic administration browser scenario: actual operator expiry, independent reviews, facility and slot lifecycle, read-only access denial and sign-out passed.
- Missing destinations: provider, operator and organization apps returned HTTP 404, responsive accessibility and working recovery links in actual browser tests. Patient server response returned HTTP 404 and one main landmark without marketing header. The patient browser exercised real expiry and the corrected private missing-destination recovery.
- Focused Unslop scan of the shared missing-destination UI and new stylesheet: no findings.

P01 remains open until the remaining account settings, recovery, role context and configured-persona requirements are proven. Production approval remains separate from local synthetic evidence.

The final full synthetic patient account browser runner exited zero: registration, activation, password recovery, real authenticated expiry, corrected private missing route, loss of the actual local API connection, safe unavailable screen, retry and return to sign-in. A prior MFA-enabled run passed the authenticator journey and the expiry/missing-page checks; the outage test was corrected to establish the real session with a full page reload before stopping the API.
