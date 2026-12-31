# P01 account-form hydration safety

The wider care regression revealed that a patient sign-in form could submit before the client-side event handler mounted on tablet/mobile. The observed browser navigation was `/sign-in?`, not the expected authenticated dashboard. No actual account or sensitive records were involved.

- Account registration, sign-in and activation/recovery forms now render disabled fieldsets until the client is ready, with explicit POST method/action and readable preparation state. No-JavaScript submission cannot send named credentials via a default GET. An explicit noscript message handles the unsupported interactive case.
- The shared hook safely reports false on server/initial hydration and true after client readiness. Controlled inputs cannot be entered before their handlers mount; existing real validation and authenticated API paths remain.
- Negative browser regression reproduced the race; server render unit test and real no-JavaScript checks passed (disabled fieldset and input/button, POST). Actual synthetic account registration, activation, invalid/valid sign-in, sign-out, recovery, changed-password login, authenticator cancellation/enrollment/confirmation and disable passed again. Root TypeScript and built application passed.
- Broader three-width care portal regression is tracked independently; no real care, data or notifications enabled.
