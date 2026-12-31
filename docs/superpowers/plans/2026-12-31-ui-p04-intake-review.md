# P04 clinician intake reviewer — next adjoining screen plan

- Move the bare local reviewer page into a protected, dynamic professional workspace. Verify assigned access before showing the schedule link or queue; denied direct navigation returns a useful message and real link. Do not reveal queue details or permit decisions without actual reviewer authority.
- Present actual fictional reference, patient-reported urgency, communication and review state, with clear loading / confirmed empty / unavailable states. The already-issued emergency guidance is visually prominent; no routine-clearance control appears for it, and no clinical risk inference is added.
- Reuse the existing strict versioned BFF and backend decision policy. Require explicit confirmation for routine fixture clearance or in-person assessment; keep in queue means no write. If outcome uncertain, clear stale rows and require refresh.
- Preserve existing patient profile/intake/approval withdrawal flow and test actual correction, emergency gating, reviewer denial, resubmission, audit and booking. Responsive browser and accessibility checks. No real clinical clearance or emergency advice, no external notifications.
