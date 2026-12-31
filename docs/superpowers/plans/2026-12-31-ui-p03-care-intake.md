# P03/P04 care profile and intake vertical slice

**Goal:** replace the visually primitive but functional synthetic care-intake page with a structured, interactive onboarding and review journey; preserve exact current patient profile, consent, intake and clinician review authority.

**Architecture:** existing `/api/care-intake` BFF and `PatientIntakeController` already expose read, profile save, submit, and withdraw. No duplicate profile or clinical triage engine. Use the existing authorization/identity-review gate, explicit synthetic labels, state-driven steps and status. Link Account to the actual profile section only when enabled.

- Responsive care-thread step rail reflecting real profile/intake presence and review state; no invented progress or active services. Shared semantic palette, readable forms, 44px actions, meaningful loading, refresh, error/conflict and pending review.
- Preserve the exact existing fields and server validation (fictional preferred name/language, profile consent, fictional reference/reason/urgency/communication, consultation share/version). Emergency and urgent warning remains explicit and reachable before submission. Separate profile consent from intake consent; withdrawal is actual mutation with version, no fake approvals.
- Reuse exact existing actual patient-intake browser test; add mobile/desktop layout, emergency link, profile-to-intake status, real save, submission, reviewer decision and withdrawal/replay checks. Graphify located service and controller; Unslop and Superpowers guide visual refinement, test before claiming success.
- Do not pretend contact details, accessibility preferences, full clinical onboarding or consent centre are finished. Those remain separate requirements in P03 and P01 with actual backend work and verification.
