# P01 authenticated patient workspace foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** deliver a real, beautifully structured, role-aware authenticated web workspace with functional, flag-aware navigation and no public marketing overlay. This is the first vertical slice of P01, not full P01 completion.

**Architecture:** retain secure existing BFF and API authority. A tiny route registry identifies actual portal routes and permitted navigation entries. A server layout verifies the current session on every authenticated workspace render; a responsive client frame displays role context and actual links/sign-out. Public chrome remains on public routes.

**Tech Stack:** Next.js, React, TypeScript, Lucide, CSS semantic tokens, Vitest, Playwright, existing local Nest/PostgreSQL runtime.

**Spec:** docs/engineering/screen-completion-priorities.md; NUI-P01-04-01/02, NUI-P01-05, NUI-P01-06.

## Global constraints

- Local synthetic only; underlying API authorization is authoritative. Do not activate external integrations, payments or clinical modalities. Do not alter public routes or their existing behavior in this slice.
- No invented patient name, counts, decorative controls or idle actions. Actual links to existing enabled routes. Role and flag gating is presentation, not access authority; the API must still deny unauthorized access.
- Use new living-care-thread visual direction with semantic tokens, purposeful feedback, measured contrast, accessible mobile navigation and one main landmark.
- Preserve demo and disabled-feature guardrails; no accidental broken link on permitted paths.
- Graphify first, test-first, authenticate actual browser fixtures, commit/push and verify exact remote tree.

## Review focus

- Unauthenticated or expired session: safe sign-in redirect; no private frame/data.
- Organization context: don't show personal care links; only exact safe account navigation.
- Local flag unset, production-like environment or Render: omit dormant-feature links.
- Nested main and public newsletter/header on private workspace: eliminate without disrupting marketing.
- Mobile menu and keyboard path: correct active indication, navigation, no horizontal overflow, real sign-out and recoverable unavailable state.

## Task 1 — verified route and navigation registry

**Files:** create `apps/patient-web/src/lib/portal-navigation.ts`, `portal-navigation.test.ts`.

**Interface:** `isAuthenticatedPortalPath(path: string): boolean` recognizes exact existing private route files (and trailing slash), never marketing or preview paths. `portalNavigation(env, context): PortalNavItem[]` accepts safe server-provided workspace/persona and flag values; gives actual href, label, group, icon key. No raw account IDs passed into navigation.

- [ ] Write negative-first tests: exact route classification; normal personal route list; no flags -> no dormant links; local flags -> expected links; Render/nonlocal -> hidden; organization -> only account.
- [ ] Run `pnpm exec vitest run apps/patient-web/src/lib/portal-navigation.test.ts`; confirm missing implementation.
- [ ] Implement typed registry, no dynamic guessed paths; route existence compared against known route files.
- [ ] Run tests and typecheck.

## Task 2 — real authenticated layout and redesigned frame

**Files:** create `apps/patient-web/src/components/portal/route-presentation.tsx`, `authenticated-portal.tsx`, `portal-frame.tsx`, `portal-frame.module.css`, `apps/patient-web/app/(portal)/layout.tsx`, `apps/patient-web/app/account/layout.tsx`. Modify root `app/layout.tsx`; replace pre-existing nested main tags on the affected private page workspaces with section/div without changing their operations.

- [ ] Add authenticated browser assertions to existing caregiver portal rehearsal before frame implementation: absent marketing chrome, single main landmark, current route aria-current, real navigation, mobile menu opens and navigates, care state unchanged. Add anonymous/public assertions.
- [ ] Implement route presentation; private layouts use cookies and verified session-context client; 401 redirects to sign-in, service failure displays actionable retry. Render new tokenized workspace frame with semantic nav, skip link, verified role, actual sign-out form, accessible mobile navigation and active route; no dummy alert, search or controls. Leave content workflows intact.
- [ ] Check type/build; actual browser on fresh synthetic local database, public route check, anonymous route protection, mobile+desktop interactions. Run Unslop scoped source and visual/contrast checks; no score claimed without render.
- [ ] Commit and push first verified UI checkpoint, not full P01. Remaining P01 work includes full account recovery, role requests and identity journey redesign.
