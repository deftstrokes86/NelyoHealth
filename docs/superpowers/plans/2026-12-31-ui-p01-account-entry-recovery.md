# P01 account-entry and recovery experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement one tested vertical slice at a time. Track every step with checkboxes.

**Goal:** a visually elevated, focused, interactive sign-in, registration, email verification and recovery experience, without disabled social-login buttons, tall image-first mobile flows, or fake actions.

**Architecture:** keep the existing Next BFF session, registration, activation and recovery API contracts and secure HttpOnly cookies. Create a dedicated auth-entry presentation mode and a reusable tokenized auth layout; the real form is first in DOM and on mobile. Use readable live text, a quiet care-thread illustration and actionable trust/help links. Never imply a provider is connected if no OAuth integration exists.

**Tech Stack:** Next.js, React, CSS modules/semantic design tokens, existing zod/auth BFFs, Vitest, real browser with isolated PostgreSQL and optional local-only mail sink.

**Spec:** docs/engineering/screen-completion-priorities.md, P01 screen families NUI-P01-01, 02, 03, 05 and 06.

## Global constraints

- Use existing real auth endpoints; do not send real emails, expose token/session IDs, invent trust claims, change security permissions, or connect unsupported OAuth.
- Preserve response states, CSRF, session expiry, generic credential/privacy messages, token fragment removal, activation and password reset.
- Form-first mobile, single primary action, keyboard/focus, accessible labels, status announcements, responsive no overflow; no dead-end controls.
- Unslop critique/render before/after. Graphify and Superpowers test-first. Commit and verify GitHub after independent acceptance.

## Tasks

### 1. Real sign-in interface and route-aware auth presentation
- [ ] Add browser test: sign-in page has a visible form before visual panel on mobile, no unconfigured social-login controls, no marketing newsletter or nested main, working forgot-password and create-account links; real invalid credential alert and successful login with an isolated synthetic account.
- [ ] Confirm the baseline fails the form/navigation requirements. Inspect `app/sign-in/page.tsx`, `src/components/auth/AuthLayout.tsx`, `AuthCard.tsx`, `src/components/portal/route-presentation.tsx`.
- [ ] Implement new auth route classification and tokenized focused shell. Remove unsupported OAuth buttons (not backend security). Present actual authenticator entry as a functional optional disclosure where appropriate, preserving the real code input and API binding. Preserve existing form validation and connection failure behavior.
- [ ] Build and test public/private/auth route boundaries, successful/failed login and sign-out in a browser. Audit desktop/tablet/mobile and long labels. Commit/push.

### 2. Registration and activation
- [ ] Add tests for actual form validation, disclosed local mail unavailability or controlled loopback sink acknowledgement, activation request and recovery links. Confirm no account-enumeration signal and no unconfigured actions.
- [ ] Reuse auth layout in `app/create-account/page.tsx` and `app/verify-email/page.tsx`; keep actual backend routes, clear completion state and real resend link. Never send anything externally.
- [ ] Use synthetic auth registration/activation BFF and mail-sink test where configured; validate response, token lifecycle and sign-in follow-through. If mail sink is unavailable, report incomplete rather than simulate an email. Commit/push.

### 3. Recovery and account controls
- [ ] Add tests for forgot-password, invalid/expired reset link, mismatch, permitted reset, account MFA and session recovery. See `AccountEmailForm.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`, real account BFF endpoints.
- [ ] Reuse auth layout and accessible useful guidance; preserve fragment-token handling/no browser storage, no fake successful email delivery. Verify logout/revocation and return paths. Commit/push.

### 4. Close remaining P01 traceability
- [ ] Audit role context switching/requests against actual API authorization; build only genuine role workflows with correct identity and safe handling of unavailable roles; verify settings and session states. Reconcile every P01 backlog ID with an exact route or approved consolidated view and test evidence. Mark unfinished role/authority workflows open; do not claim P01 completion until the actual evidence is present.
