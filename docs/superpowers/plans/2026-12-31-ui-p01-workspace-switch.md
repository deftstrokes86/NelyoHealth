# P01 real workspace context selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans, with red-green tests and independently verified commits.

**Goal:** give authenticated users a real, scope-checked workspace chooser, not a cosmetic role switcher.

**Architecture:** existing ActingContext resolver reads session.active_tenant_id and revalidates membership and role on every request. It has no complete context-switch mutation. Add guarded local-only workspace options and switch operation; rotate the original session atomically, preserve its expiration/authentication level, and re-resolve the new context. The web BFF replaces the HttpOnly cookie and never exposes session IDs to the browser's application state. No role or privilege is created by switching.

**Tech Stack:** NestJS authorization guard, PostgreSQL transactional command/audit, existing identity/session repositories, Next BFF and accessible React workspace selection, Vitest and browser.

**Spec:** docs/engineering/screen-completion-priorities.md, P01 role/context and account navigation requirements.

## Global constraints

- NELYO_DEPLOYMENT_ENV=local, explicit NELYO_LOCAL_WORKSPACE_SWITCH=1, no Render, loopback disposable synthetic DB. No live role activation. Existing API authorization remains authoritative; no direct arbitrary role selection or bypass.
- Only active own memberships, active organization and active assigned role scopes appear. Organization context requires current elevated authentication. Personal context requires patient self-service eligibility. Disputed/expired/revoked membership is denied. Never expose sensitive person/clinical data or raw session token.
- Rotation, prior-session revocation and safe audit commit together. Race/replay, invalid target, expired session and unauthorized membership are denied. Existing expiry is never extended. Revoking old session ensures stale tabs cannot use old authority. UI reload/refetch obtains current new session context.
- The local chooser does not pretend organization-specific screens exist; Account remains a real safe landing in this slice. Individual role selection, actual org portal navigation and approved nonlocal role policy remain open until those adjoining interfaces and backend controls are tested.

## Tasks

1. **Backend rules and persistence:** write negative-first integration tests for local flag disabled, active personal and active elevated organization membership, no-membership, suspended/expired role, primary-auth denial, session ownership, preserve expiration, atomic revoke/create, duplicate concurrent switch and safe audit. Use the existing database session/tenancy APIs and transactional-command path; add only exact fixture scope queries/helpers where absent. Do not change production login semantics.
2. **Protected API and BFF:** add protected session workspace-options and switch endpoints with strict input; BFF same-origin POST, no-store and HttpOnly cookie rotation. Get options contains only authorized user's memberships and role labels; no client-provided role or session binding. API integration and auth/outbox/tenant gates must pass.
3. **Functional accessible UI:** add an explicit gated Account > Workspaces route and navigation item only under correct local flag. Use current context plus independently verified options returned by server; show precise unavailable/step-up reason instead of idle controls. Actual switch action, pending/result/error states, return to account with new server context, old-session-denial test, go back personal.
4. **Actual acceptance:** real browser with fictional memberships and current elevated session, successful organization context, old session denied, correct scope and account role, switch back, wrong target blocked, desktop/mobile audit. Test without feature flag and without auth. Commit, push and verify remote tree. Mark only these covered view IDs, not whole P01.
