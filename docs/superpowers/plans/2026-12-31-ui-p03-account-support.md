# P03 account support — next vertical slice

- Give the patient an engaging structured help center with real closed-category request creation and an updated case timeline. Use the current BFF action schema and server-confirmed states as the source of truth. No invented ticket replies, phone/chat channels, automatic resolution, credential recovery or medical sharing.
- Distinguish loading, unavailable, confirmed empty, and active cases. Show actual case status, updated time and revision. Disable duplicate active case creation using observed case state; server stays authoritative.
- Confirm cancellation before mutation, preserve existing explicit handoff acknowledgement and separately approved identity-review requirement. A failed/uncertain request clears stale actions until actual refresh; no auto-retry.
- Use existing local-only account scope and authenticated personal patient guard, returning to Account if context unavailable. Preserve actual sign-in/recovery route.
- Existing synthetic patient/operator browser runner must reproduce old missing progress/confirmation first, then verify actual MFA, case creation, independent identity review, handoff acknowledgement and operator closure. Add a separate cancellation fixture or test case without invalidating original closure/audit assertions. No reopened state without backend support.
