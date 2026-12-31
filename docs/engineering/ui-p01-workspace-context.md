# P01 workspace context: local verified vertical slice

## Delivered
- Authenticated Account > Workspaces route, visible only behind the synthetic-local flag. Responsive chooser reads own active eligible memberships and clearly labels current, unavailable and verification-required states.
- Real protected switch mutation rotates/revokes the old session in one audited transaction, preserving expiry and authentication level. Organization switch requires elevated authentication; no new role is granted. The BFF uses same-origin POST, no-store responses, replaces the HttpOnly cookie and returns status only.
- Old sessions are denied (403 by the established revoked-session policy), unauthorized/malformed requests are rejected. The web UI reloads account context rather than keeping stale role claims.
- Corrected generated OpenAPI drift against actual registered routes, including existing pharmacy authenticator endpoints and local operator-exception detail. No extra runtime capabilities enabled.

## Verification
- Negative-first service, real HTTP route and nav tests; 2 database/API integration tests and 4 nav tests passed.
- Actual synthetic browser: desktop organization switch, mobile 390px return to personal; server resolves correct context after each, rotated cookie HttpOnly, old session denied, no horizontal overflow, functional touch target ≥44px. Separate authenticated BFF request confirmed no session ID in body, no-store and cross-origin rejection. No live patient records.
- Exact web build, root TypeScript, contract tests (7), OpenAPI snapshot drift test and all existing enforcement gates passed. Unslop scoped source scan: 0 findings.
- Browser harness initial observer raced navigation and was corrected without changing application behavior. Browser interactions and independent BFF checks passed together.

## Remaining
- P01 is still open: role requests/status, selecting distinct role scopes within one organization, dedicated organization-specific portal destinations, real-device/authenticator recovery, profile and device/session management. No production flag is activated. Real pilot and deployment approvals remain separate. This slice adds one actual web route, not 797 screens.
