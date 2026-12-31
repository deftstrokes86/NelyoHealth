# UI/UX P01 — verified account entry and recovery (slice 2)

**Status:** working local synthetic vertical slice; P01 remains open for role selection, full MFA/recovery states and account/identity permissions. Do not infer real production email or release approval.

The five real account-entry screens (sign-in, create account, verify email, forgot password, reset password) now share a new, focused visual experience. Desktop combines a form-first clean surface and a dramatic, readable living-care-thread editorial panel. On mobile, the actual form precedes the visual story, and important text remains live rather than baked into an image. Public marketing chrome and unreachable social-OAuth affordances are removed from these account-entry routes. Accessible actual password visibility, optional authenticator, consent checkbox, account/recovery links and real submit controls remain. The trust copy no longer implies unverified encryption or regulatory compliance.

## Functional browser evidence

The test failed on the pre-redesign marketing overlay. After implementation and actual user-like keyboard interaction, the independent local Playwright journey passed:
- New synthetic account via the real registration screen; keyboard terms consent and verified local-only activation message from the existing mail sink (no external email).
- Actual activation link, password confirmation mismatch error, corrected password and account activation.
- Invalid password rejected; correct password signed in to protected workspace, real mobile menu and sign-out.
- Actual forgot-password request, local-only reset email, new password saved and sign-in with the changed password succeeded; signed out again.
- Mobile form is accessible before decorative content, no dormant OAuth controls, one main landmark; real private caregiver browser regression passed after the change.

Root TypeScript, patient-web build, 76 targeted/existing UI and marketing-boundary tests and secret scan passed.

## Unslop rendered evidence

Actual sign-in route measured at 390, 768, and 1280 px. Source scan of the four changed auth presentation files had no findings after semantic token correction. Iteration fixed small links and text scale. The final rendered audit reported no horizontal scrolling at any width, no measurable text below AA, no icon-sized graphics below 3:1, all 13 focusable elements with visible focus change, no target under 24×24px, and all 28 measured text elements scaling with the reader's root text size. Desktop, mobile and grayscale renders were visually reviewed. Candidate text/action contrast measurements on the new palette were 7.34:1, 13.45:1 and 9.33:1. Inherited primitive spacing and typography still require ongoing token reconciliation; this is not a platform-wide accessibility certification or grade.

No application API contracts, identities, permission policies or external providers were changed. The next scope adds the missing real workspace context switch under guarded synthetic authority, rather than a cosmetic switcher. See the ordered priorities and view progress overlay.
