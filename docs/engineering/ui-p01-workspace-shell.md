# UI/UX P01 — verified authenticated workspace foundation (slice 1)

**Status: local vertical slice, not complete P01.** New workflow-first visual direction; preserve all existing secure API/BFF behavior. Public marketing pages retain existing behavior pending their own redesign.

A role-aware private workspace replaces public marketing chrome on the 13 existing authenticated routes. It verifies the real session/context server-side, shows only existing, configured personal navigation entries, presents safe account-only navigation for organizational context, uses actual route links and a real sign-out form, redirects missing/invalid sessions and supplies a real refresh action for unavailable session context. Navigation is presentation, not a substitute for API permission checks. One main landmark is provided for the private workspace; nested private landmarks and duplicate sign-out controls were removed.

## Design critique and evidence

The candidate new workspace uses the living-care-thread palette, a consistent tokenized spacing/type scheme, a single semantic accent, active navigation feedback, one icon set, clear context and 44px navigation targets, and a responsive menu without unused actions. This is the new shell, **not a final redesign of the existing clinical content inside it**. Unslop source scan initially identified two off-scale spacing values; these were corrected and the rescan of the four shell files found no source patterns. Candidate palette contrasts measured 7.34:1, 13.45:1 and 8.17:1. Desktop and mobile screenshots of the actual local rendered caregiver workspace were visually reviewed. The first browser pass exposed a too-small emergency link; the target was enlarged and the browser retest passed all visible navigation targets at 44px or larger. This is not a full product accessibility or Unslop render score.

## Verification

- Negative-first route test failed before the registry existed; two focused navigation tests passed. Real browser negative test failed before the new navigation existed; corrected full browser rehearsal passed.
- Patient-web type-check and exact final build passed. Authenticated local browser link crawler verified HTTP 200 for every visible workspace link in the tested configuration; the disabled diagnostics route was absent from navigation. The private workspace had one main landmark and no marketing header, public homepage retained its header, unauthenticated pharmacy route redirected to sign in, mobile menu navigated to account and back, and actual sign-out returned to sign-in.
- Caregiver data scope, consent and relationship revocation, no-store, mobile fit and WAT remained valid. Actual browser regression also passed diagnostics, clinical records, family funding, and referrals across desktop/tablet/mobile roles. The five journeys use disposable PostgreSQL and fictional records only.
- Existing session/API authority and workflow persistence remain unchanged. Real external connections, clinical policy and operational release stay off. The next P01 slice covers functional account entry and recovery, including removing the unconfigured OAuth controls and an improved mobile-first form. A pre-existing public hospital redirect points to a nonexistent route; it is a distinct tracked public-route correction to be tested and resolved, not hidden.

See the workflow-first priorities and per-view progress overlay. P01 is not closed until every adjoining account and role state is validated.
