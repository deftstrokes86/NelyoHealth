# P04 appointment journey — next implementation plan

- Replace plain appointment cards with an actual appointment workspace: decision-first booking, active booking and history grouped from real returned states, explicit empty/unavailable/restricted states, and a real refresh link. Do not show provider clinical data before its authorization or invent booking prices, modalities or availability.
- Make available times accessible radio cards with an immediately updated selection summary (date, time WAT, actual service), one real submit action, no premature submission before hydration, clear no-available state, and server-confirmed receipt. Preserve strict endpoint idempotency and stale/conflict checks.
- Keep existing consent, identity and intake gates authoritative and point to working destinations; no all-purpose bypass or disabled dead control.
- Use existing appointment change API for rescheduling and cancellation, with confirmation and truthful errors on stale/denied operations. Scope changes to actual backend-permitted states.
- Negative-first browser assertions then full desktop/tablet/mobile care and actual appointment operations scenarios. Use Graphify and Unslop; push verified slices separately. P04 remains partial until service eligibility, location, all checkout/expiry, no-show and staff availability workflows are verified.
