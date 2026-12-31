# P04/P14 clinic availability — next vertical slice

- Rework the actual clinic availability section into a scoped scheduling board. Present open/booked/closed slot states with truthful counts and a real client-side status filter. Show dates in WAT as the existing backend does; no invented patient or clinician details.
- Reuse current approved active clinician options and versioned clinic open-slot/close-slot commands. Preview chosen WAT times and actual duration; do not invent a hold or edit action. Confirm closure, allow keep-open without mutation; booked/closed slots never show close controls. Preserve backend overlap, cross-clinic scope, and staff/clinic suspension.
- Real existing clinic-management browser test must reproduce old missing board, then verify independently reviewed clinic/clinician, opening and closing, exact UTC conversion, role restrictions, conflict/no duplicates and suspend behavior. Add actual status filter and keep-open/confirm acceptance; use scoped responsive checks and Unslop.
- Keep P04/P14 partial for missing hold/edit, availability recurrence and full facility workforce workflow; no actual appointments or care activated.
