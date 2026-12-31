# NelyoHealth — workflow-first UI/UX completion priorities

**Goal:** build an exceptional, coherent, interactive product with fully functional, synchronized user journeys. This is a new design programme; old visuals are not binding. The old 200-screen file is a useful historical reconciliation reference, not a target, cap, source of truth or mandate to duplicate routes. The active scope derives from actual product tasks, 30 personas and additional programme/integration actors, the 30 technical workstreams, the workflow state machines, journeys, exception catalogue and observed application. A missing backend must be implemented/tested before its control is enabled; a dormant workflow is not a complete user-facing feature.

## Independent requirement inventory

- 24 ordered work packages; 149 role-aware screen families; 797 explicitly named view/action/state requirements. These are not a prescribed count of pages or a claim of completed screens. Shared components and equivalent views are reused where the user task and authority truly match. Every ID must resolve to a real UI outcome, not an idle control.
- Coverage validation: all 30 source personas, all 30 technical workstreams, all 25 documented state machines, all 20 journey IDs and all 54 documented exception IDs appear in the priority map. The new NGO/government, integration, AI-review, privacy, reliability and governance surfaces are included explicitly, not limited to the old design inventory.
- [Workflow-derived view backlog](./screen-workflow-backlog.csv) includes a unique ID, role, task, design pattern, linked workflows/journeys/exceptions and an initial not-yet-audited status for each view. Existing screens must be traced and demonstrated before marking any row complete. This is expanded during per-feature discovery if a necessary view/state is found; no arbitrary cap.
- [Legacy 200-ID audit](./local-stage-30-screen-coverage-inventory.csv) is an auxiliary cross-check only. Nine new route files and five expanded existing route files were built during the technical run; 75 current page files include public pages. The older 67-definition patient preview catalog is unchanged and cannot be counted as operational UI.

## New design direction: the living care thread

Three concepts considered: (1) **Living care thread** — continuity across intake, visit, prescription, test, funding and follow-up; (2) Calm concierge — reassuring airy guidance; (3) Clinical command — precise operational worklists. Choose the care thread as the unifying concept, combine calm concierge on patient surfaces and clinical command on operator surfaces. A single design system, three modes, one coherent identity. No old aesthetic is presumed superior.

- **Public / persuade:** editorial typography, confident whitespace, meaningful motion, warm service imagery (verified or clearly illustrative), interactive care-path explorer and clear conversion actions. No invented reviews, outcomes or real partner claims. High visual ambition with strong usability.
- **Patient/family / experience:** a distinctive interactive care-thread timeline with visible progress, one next appropriate action, easy review of historical outcomes and durable recovery. User-controlled, useful detail expansion, thoughtful progress transitions and reassuring confirmations. Mobile-first and low-bandwidth friendly; no distracting clinical animations.
- **Professional/operator / operate:** distinct role-aware navigation, accessible queues, filters, split list/detail, calendars, structured forms, tabular numbers and purposeful progressive disclosure. High-end visual discipline, not generic repetitive dashboard cards. Safety, scope and time-critical actions win over decoration.
- **Candidate visual system:** warm neutral canvas #F7F8F4, ink #142D39, action teal #0C6156 and muted ink #344F59; explicit danger/warning/success semantic roles must be separately measured. Unslop contrast check passed ink/canvas 13.45:1, action/white 7.34:1, muted/canvas 8.17:1. Candidate choices must be refined after rendered comparison; use semantic tokens, consistent type/spacing, real responsive scale, one icon family and restrained elevation, not literal component colors.
- **Signature interaction:** the care thread connects the next authorized action to its previous event and real outcome. Micro-motion conveys state and focus, not decoration; respect reduced motion, avoid loops in clinical work, never hide an action behind animation. Web plus supported native app patterns must remain coherent.

## Unslop + Superpowers engineering standard

Actual Unslop source scan of 20 patient, lab and operations files found nine raw component color values (rule #3). This is a scoped source finding, not a rendered design grade. The new visual system will be tested in actual browser renders at 390/768/1280 and relevant real devices, light/dark if supported, large text, keyboard/focus, contrast, no overflow and long/empty data. Each family has an initial design decision in the backlog; each screen gets a filled Unslop spec card and before/after rendered critique of key tasks before it is accepted. Use grayscale hierarchy, one primary action, semantic color, honest data, meaningful feedback, explicit accessibility, and measured visual quality.

Use Superpowers to design/test each complete feature, break work into independently verifiable tasks, Graphify first for relevant code navigation, write failing behavior tests before implementation, use real browser checks and review, verify before claiming success. Pull current base, commit and push each tested checkpoint and verify remote tree; target protected main via normal review.

### Hard feature acceptance gates

1. Trace goal -> persona/capability -> route/view ID -> real read or command endpoint -> authoritative result. No generic stub/mock as operational UI. Shared screens are only valid when actual permissions and outcomes are equivalent.
2. Every visible link and enabled control works: route existence and correct target, valid keyboard activation, no stray 404, no no-op handler, no misleading action. Invalid/unauthorized routes must fail closed with a deliberate safe response and recoverable navigation, not accidental dead ends. Unavailable regulated/live integrations are hidden or clearly disabled with reason and matching safe UI; never simulate success as real.
3. Every adjoining view is connected, including entry/dashboard/list, details, action, validation/review, confirmation/outcome, follow-up, history and appropriate recovery. Add missing UI states whenever workflow transitions demand it; no artificial screen quota.
4. Server-authoritative cross-role synchronization: verify changes appear in the appropriate patient/provider/payer/operator portal after commit, refresh/refetch and role recheck; handle stale versions, duplicate actions, conflicts, partial failure, revocation and offline recovery. Use durable synthetic state, no invented data.
5. Read-only and modifying actions enforce tenant, patient, role, relationship, consent, exact order and credential constraints. No raw clinical/provider details beyond authorized projection, no automatic clinical recommendations, payment or external data transmission. Approval-gated capabilities explicitly remain unavailable for real operations.
6. Test authentic first-time and repeat-user tasks, real mobile/desktop/tablet, keyboard and screen-reader expectations, 200% zoom, correct focus after state change, clear error recovery, and localized time/content. Design for low connectivity and reduced motion. Maintain web and native designs where supported; unverified platform work remains open.
7. Every view row records verified route/role, backend command or query, test ID/evidence, accessibility/render review, status and exact GitHub checkpoint. Use a navigation crawler and role-specific route/action tests; route count alone never signals completeness. Full release requires reconciling every backlog ID, actual controlled pilot and separate domain/production approval.

## Ordered priorities (execution sequence)

| Priority | Journey area | Screen families | Named view/state requirements | Technical stages |
|---|---|---:|---:|---|
| P01 | Identity, authentication and role-aware foundation | 6 | 31 | 1,6,9,13,26 |
| P02 | Public discovery, conversion and trust | 6 | 30 | 1,26 |
| P03 | Patient identity, onboarding and consent centre | 6 | 31 | 1,8,13,25 |
| P04 | Care intake, appointment and scheduling | 6 | 31 | 1,4,6,8,10 |
| P05 | Live encounter and patient follow-up experience | 6 | 28 | 1,4,8,9,10 |
| P06 | Clinician and nurse/triage operations | 6 | 29 | 1,4,6,8,11,18 |
| P07 | Clinical documentation and orders | 6 | 31 | 2,3,4,8,17 |
| P08 | Patient checkout, funding and financial recovery | 5 | 26 | 5,7,19,20,22 |
| P09 | Patient prescription, pharmacy search and fulfillment | 6 | 28 | 2,7,16,22 |
| P10 | Pharmacy partner workforce, branch and inventory | 7 | 39 | 2,6,7,16,22 |
| P11 | Patient diagnostics and laboratory booking | 5 | 26 | 3,7,17 |
| P12 | Laboratory partner specimen, verification and release | 7 | 35 | 3,6,7,17,22 |
| P13 | Clinic, hospital and referral network | 6 | 31 | 4,6,11,18 |
| P14 | Practitioner, facility and organization administration | 6 | 34 | 6,9,18 |
| P15 | Guardian, minor, dependent and clinical proxy | 6 | 32 | 13,8,29 |
| P16 | Caregiver coordination, home care and logistics | 7 | 37 | 14,15 |
| P17 | Family plan and diaspora sponsorship | 7 | 38 | 5,7,13,14,22 |
| P18 | HMO coverage and claims portal | 6 | 31 | 19,22,23 |
| P19 | Employer, NGO and public-benefit programmes | 7 | 38 | 20,21,22,23 |
| P20 | Platform finance, settlement, refunds and disputes | 6 | 33 | 7,22 |
| P21 | Support, communications and clinical safety operations | 6 | 36 | 11,12,25,27 |
| P22 | Privacy, consent governance, security and audit | 7 | 37 | 9,13,25,29 |
| P23 | Partner interoperability, AI assistance, reliability and governance | 7 | 41 | 23,24,27,28,29 |
| P24 | Cross-role UX, real integration, accessibility and release acceptance | 6 | 44 | 10,12,26,30 |
| Total | Workflow-derived scope, not a route quota | 149 | 797 | 1–30 |

## Priority detail and UI decisions

End-to-end sequence and dependency rule: P01 design tokens/role-aware shell and identity gates first; P02–P08 core patient and clinician journeys, then P09–P14 adjacent pharmacy/lab/referral/provider operation; P15–P23 delegated/funding/enterprise/operations cases after their foundations and independent policies; P24 continuously enforce cross-role quality, then close with complete evidence. If an earlier feature requires a later adjoining screen or backend gap, move that dependency forward; never leave a broken link. Each numbered priority must itself deliver a working vertical slice.

### P01 — Identity, authentication and role-aware foundation
**Goal:** Access is the first journey; protect one longitudinal identity, explicit actor context and current authorization.
**Traceability:** personas 1,2,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30; technical stages 1,6,9,13,26; workflow IDs 1,23; journeys 17; exception IDs 1-4.

- **NUI-P01-01: Account registration** (Prospect). Focused one-decision stepper. Required views/actions/states: Account type and eligibility; registration and verification; duplicate identity review; verified-account handoff.
- **NUI-P01-02: Sign-in and step-up** (All account holders). One focused action with progressive MFA. Required views/actions/states: Sign-in; authenticator enrollment and challenge; session expired; trusted-device review.
- **NUI-P01-03: Account recovery** (All account holders, security operator). Recovery wizard and status timeline. Required views/actions/states: Forgot password; reset link; lost-device recovery; recovery pending or rejected; revoke sessions.
- **NUI-P01-04: Role and organization context** (Multi-role users). Persistent context bar and scoped switcher. Required views/actions/states: Choose authorized role; active organization; patient context; role request and status; revoked or unavailable role.
- **NUI-P01-05: Profile and security settings** (All account holders). Grouped settings, clear save states. Required views/actions/states: Personal profile; contact methods; language and accessibility; password; sessions and devices; notification preferences.
- **NUI-P01-06: Authorization boundary and navigation** (All users). Role-aware rail and mobile bottom navigation. Required views/actions/states: Workspace home; accessible menu; denied access; safe return; expired session; service unavailable; legitimate not-found recovery.

### P02 — Public discovery, conversion and trust
**Goal:** Make public journeys clear and beautiful without claiming unlaunched services.
**Traceability:** personas 1,2,8,10,11,12,13,16,21; technical stages 1,26; workflow IDs cross-cutting; journeys 1,7; exception IDs cross-cutting.

- **NUI-P02-01: Public homepage and care pathways** (Prospective patients and families). Editorial hero, care-thread animation, purposeful CTAs. Required views/actions/states: Home; choose patient or sponsor route; how coordinated care works; service scope.
- **NUI-P02-02: Care and provider discovery** (Prospective patients). Search and dynamic category cards. Required views/actions/states: Available services; location eligibility; provider participation and trust; safe no-results.
- **NUI-P02-03: Partner and enterprise interest** (Providers and institutions). Role-specific landing page templates. Required views/actions/states: Doctors and clinics; pharmacies; labs; employers and HMOs; government and agencies; enquiry confirmation.
- **NUI-P02-04: Pricing and funding explanation** (Prospective patients and payers). Transparent comparison and inline explanations. Required views/actions/states: Individual care pricing; family and sponsor plans; eligibility explanation; unavailable or deferred service.
- **NUI-P02-05: Trust, support and public safety** (Everyone). Quiet editorial information and clear emergency action. Required views/actions/states: Trust and privacy; accessibility; contact; FAQs; service status; emergency route; terms and consent information.
- **NUI-P02-06: Public conversion forms** (Prospective patients and partners). Short accessible progressive form. Required views/actions/states: Book consultation entry; partner enquiry; demo request; submitted acknowledgement; validation and network recovery.

### P03 — Patient identity, onboarding and consent centre
**Goal:** Unify the patient record; never infer authorization from payer relationship.
**Traceability:** personas 1,2,4,9,22,24,25; technical stages 1,8,13,25; workflow IDs 1,23; journeys 1; exception IDs 1-3,46-48.

- **NUI-P03-01: Patient onboarding** (Adult patient). Step-by-step onboarding with progress and save-resume. Required views/actions/states: Welcome and eligibility; identity details; contact; profile completion; onboarding resolution.
- **NUI-P03-02: Identity review status** (Adult patient, reviewer). Visible status timeline and precise next action. Required views/actions/states: Submit evidence; review pending; duplicate-match resolution; correction request; accepted or rejected outcome.
- **NUI-P03-03: Health profile** (Adult patient). Editable readable health profile sections. Required views/actions/states: Demographics; emergency contact; allergies; medications; history; sensitive-data notice.
- **NUI-P03-04: Consent and care access center** (Adult patient). Scope cards and explicit consent language. Required views/actions/states: Consent overview; grant or refuse; involved roles; access history; withdraw; receipt and denied state.
- **NUI-P03-05: Patient dashboard** (Adult patient). Care thread with next action and context. Required views/actions/states: Next appointment; outstanding care actions; results and medication updates; profile or consent gaps; empty first-use.
- **NUI-P03-06: Account help and support** (Adult patient). Contextual help and authenticated contact. Required views/actions/states: Help topics; linked case request; support history; resolution and reopen.

### P04 — Care intake, appointment and scheduling
**Goal:** Prioritize appropriate care access; no paid gate for an emergency.
**Traceability:** personas 2,11,14,16,22; technical stages 1,4,6,8,10; workflow IDs 5; journeys 1,10,11; exception IDs 12-14.

- **NUI-P04-01: Care intake** (Adult patient). Guided structured intake, short decisions. Required views/actions/states: Reason for visit; symptom input; required context; review and edit; non-diagnostic safety advice.
- **NUI-P04-02: Service selection and eligibility** (Patient). Decision-first service cards. Required views/actions/states: Choose service; eligibility and location; offered modalities; unavailable or emergency alternative.
- **NUI-P04-03: Provider availability** (Patient). Calendar plus accessible available slots. Required views/actions/states: Search and filters; time and service selection; no availability; protected provider data boundary.
- **NUI-P04-04: Booking and confirmation** (Patient). Sticky summary and single confirm action. Required views/actions/states: Review booking; consent; exact checkout handoff; confirmed receipt; conflict or expiry; recovery.
- **NUI-P04-05: Appointments and change requests** (Patient, clinician). Timeline/list detail with action sheet. Required views/actions/states: Upcoming and history; appointment details; cancel; reschedule; no-show; cancellation confirmation.
- **NUI-P04-06: Staff scheduling and availability** (Doctor, facility scheduler). Accessible calendar and list fallback. Required views/actions/states: Availability setup; schedule overview; slot details; conflict review; hold or cancellation; change audit.

### P05 — Live encounter and patient follow-up experience
**Goal:** Engaging does not mean gamifying clinical decisions; clear preparation and safe recovery.
**Traceability:** personas 2,11,14,26; technical stages 1,4,8,9,10; workflow IDs 6,23; journeys 1,8,9; exception IDs 15-16.

- **NUI-P05-01: Consultation preparation** (Patient). Calm checklist and readiness panel. Required views/actions/states: Appointment preparation; consent and device check; joining conditions; unsupported modality.
- **NUI-P05-02: Waiting room** (Patient). Meaningful queue state and next action. Required views/actions/states: Waiting; connection state; clinician arrival; timeout or reschedule; cancellation.
- **NUI-P05-03: Consultation workspace** (Patient, clinician). Content-first live session with accessible controls. Required views/actions/states: Join authorized encounter; supported communication; mute/end controls; reconnection; audio fallback or unavailable.
- **NUI-P05-04: Encounter wrap-up** (Clinician). Structured workflow with unsigned/signed states. Required views/actions/states: Clinical documentation draft; review and sign; follow-up action selection; signed outcome; cancellation.
- **NUI-P05-05: Patient care summary** (Patient). Plain-language approved summary and care thread. Required views/actions/states: Signed care summary; prescriptions and test/referral next steps; follow-up booking; result unavailable.
- **NUI-P05-06: Visit recovery and history** (Patient, clinician). Incident-first recovery, no lost work. Required views/actions/states: Disconnect; resume eligible visit; incomplete encounter; chronology; completed or cancelled visit.

### P06 — Clinician and nurse/triage operations
**Goal:** Role-specific operational navigation, not one omnibus dashboard.
**Traceability:** personas 11,14,16,24,26; technical stages 1,4,6,8,11,18; workflow IDs 5,6,25; journeys 1,7,10,11; exception IDs 9-16,50.

- **NUI-P06-01: Clinician home and work queue** (Doctor). Focused agenda and prioritized worklist. Required views/actions/states: Today's schedule; assigned cases; pending records and results; overdue or empty; safe next action.
- **NUI-P06-02: Nurse triage desk** (Nurse, clinical supervisor). Structured triage list, contextual urgency labels. Required views/actions/states: Incoming intake; review detail; scope-limited handoff; blocked or escalated status.
- **NUI-P06-03: Patient context and encounter detail** (Doctor, nurse by scope). Persistent patient identity strip and two-panel detail. Required views/actions/states: Assigned patient context; permitted history; consultation detail; access denied; revoked context.
- **NUI-P06-04: Professional availability and duties** (Doctor, nurse). Calendar and task list. Required views/actions/states: Work hours; assignments; leave or unavailability; schedule change; role suspension.
- **NUI-P06-05: Clinical escalation and supervision** (Clinical supervisor, nurse). Exception queue and explicit reviewer decisions. Required views/actions/states: Escalation list; detail; assign and handoff; authorized review; resolution and audit.
- **NUI-P06-06: Clinician settings and support** (Doctor, nurse). Grouped settings and concise credential state. Required views/actions/states: Profile; specialty and language; credential status; contact and security; support case.

### P07 — Clinical documentation and orders
**Goal:** Separate drafts, signed actions, fulfillment and patient visibility.
**Traceability:** personas 11,26,2; technical stages 2,3,4,8,17; workflow IDs 7,12,15,16; journeys 8,9,10; exception IDs 35-40,46-48.

- **NUI-P07-01: Clinical notes and structured records** (Doctor). Single encounter workspace with section navigation. Required views/actions/states: Create draft; review; sign; append correction; version history; patient release state.
- **NUI-P07-02: Prescription composer** (Doctor). Structured medication-selection workflow with safety checks. Required views/actions/states: Eligible item selection; instructions review; sign; cancel; pharmacy handoff; restricted-item denial.
- **NUI-P07-03: Diagnostic order composer** (Doctor). Order builder with last-step confirmation. Required views/actions/states: Eligible test selection; specimen or referral requirements; order review; send; patient booking status.
- **NUI-P07-04: Referral composer** (Doctor). Focused referral builder and receiving-team status. Required views/actions/states: Choose appropriate destination; referral rationale and consent; issue; decline; update follow-up.
- **NUI-P07-05: Result review and follow-up** (Doctor, clinical supervisor). Readable result comparison and review timeline. Required views/actions/states: Released result; independent review; corrected version; critical hold acknowledgement gate; follow-up action.
- **NUI-P07-06: Clinical record corrections** (Doctor, patient). Version comparison and status clarity. Required views/actions/states: Correction request; review and authorized append; superseded record; denied or incomplete review.

### P08 — Patient checkout, funding and financial recovery
**Goal:** Exact payment-to-order binding; provider details stay protected before authorization.
**Traceability:** personas 2,8,9,10,23; technical stages 5,7,19,20,22; workflow IDs 18,19; journeys 2,4,15; exception IDs 17-24.

- **NUI-P08-01: Price and order review** (Patient, authorized payer). Readable itemized summary, clear currency. Required views/actions/states: Service price; itemized charges; funding eligibility; funding source; final binding confirmation.
- **NUI-P08-02: Secure checkout** (Patient, sponsor). Payment state machine, hosted gateway only when approved. Required views/actions/states: Choose payment method; pending; authorized; declined; expired; cancellation; duplicate prevention.
- **NUI-P08-03: Receipt and payment history** (Patient, payer). Transaction list and exact detail. Required views/actions/states: Receipt; payment history; order-linked status; protected information release only when authorized.
- **NUI-P08-04: Refund request and recovery** (Patient, payer). Progress timeline and explicit eligibility. Required views/actions/states: Request refund; pending review; partial or full outcome; failed refund; dispute or support handoff.
- **NUI-P08-05: Payment exception and reconciliation status** (Patient, support operator). One safe next action, no misleading retry. Required views/actions/states: Pending status; duplicate response; wrong order rejection; verification; verified outcome or manual review.

### P09 — Patient prescription, pharmacy search and fulfillment
**Goal:** Preserve prescriber authority and provider privacy across order fulfillment.
**Traceability:** personas 2,12,30; technical stages 2,7,16,22; workflow IDs 7,8,9,10,11; journeys 8,12,15; exception IDs 27-31.

- **NUI-P09-01: Prescription and medication list** (Patient). Readable prescription timeline. Required views/actions/states: Active signed prescription; medication detail; status and expiry; cancelled or restricted.
- **NUI-P09-02: Pharmacy discovery and quote** (Patient). Eligible offers filter and transparent summary. Required views/actions/states: Search approved pharmacies; permitted quote view; stock verified; no offer or restricted item; exact quote selection.
- **NUI-P09-03: Reserve and choose fulfillment** (Patient). Guided order selection with transparent options. Required views/actions/states: Pickup/delivery eligibility; reserve; order review and payment; expiry; mismatch recovery.
- **NUI-P09-04: Order status and fulfillment** (Patient). Care-thread order tracking with actionable alerts. Required views/actions/states: Order confirmed; preparation; approval required; pickup/delivery handoff; partial or unavailable fulfillment.
- **NUI-P09-05: Medication substitution and clarification** (Patient, clinician). Clear choice only after authorized reviewer. Required views/actions/states: Request clarification; approved alternate; patient decision; rejected or unresolved status.
- **NUI-P09-06: Delivery or collection proof** (Patient, logistics participant). Secure one-time handoff workflow. Required views/actions/states: Authorized recipient detail; collection instructions; arrival; handover; failed or wrong-recipient recovery.

### P10 — Pharmacy partner workforce, branch and inventory
**Goal:** A distinct licensed clinical role and operational users; reconcile stock before sale.
**Traceability:** personas 12,21,24,23; technical stages 2,6,7,16,22; workflow IDs 3,4,8,9,10; journeys 12,20; exception IDs 9-11,27-29.

- **NUI-P10-01: Pharmacy onboarding and branch settings** (Pharmacy organizational admin). Guided setup and review timeline. Required views/actions/states: Organization and branch details; service capabilities; license/evidence upload; independent review; suspension or expiry.
- **NUI-P10-02: Pharmacy incoming orders** (Pharmacist, operations staff). Searchable work queue with role-specific actions. Required views/actions/states: Order queue; order detail; verify paid and scoped; accept/reject; clarification; duplicate prevention.
- **NUI-P10-03: Dispensing and order completion** (Licensed pharmacist). Guided verification, deliberate final action. Required views/actions/states: Prescription review; authorized dispense decision; partial fulfillment; batch selection; handover; audit receipt.
- **NUI-P10-04: Stock catalog and product pricing** (Pharmacy staff). Searchable catalog, inline validation. Required views/actions/states: Catalog list; product details; edit verified price; availability and branch; inactive item.
- **NUI-P10-05: Lot and stock movement** (Pharmacy staff). Inventory table with exact quantity and history. Required views/actions/states: Lot/expiry; receipt; count adjustment; inventory movement; damaged or expired stock; history.
- **NUI-P10-06: Inventory reconciliation and holds** (Pharmacy manager). Discrepancy comparison and approval queue. Required views/actions/states: Mismatch alert; variance detail; hold; reconciliation proposal; review and release; blocked quote/reserve/dispense.
- **NUI-P10-07: Branch reporting and settlement** (Pharmacy manager, finance reviewer). Aggregate ops metrics and auditable statements. Required views/actions/states: Branch overview; service/order counts; fulfillment exceptions; settlement detail; payout hold status.

### P11 — Patient diagnostics and laboratory booking
**Goal:** Accessible booking and longitudinal results, not medical interpretation by unqualified UI.
**Traceability:** personas 2,11,13; technical stages 3,7,17; workflow IDs 12,13,15; journeys 9,13; exception IDs 32-33,36.

- **NUI-P11-01: Test request and eligibility** (Patient). Clear test requirements and authorization. Required views/actions/states: Clinician order or eligible self-request; scope check; preparation; restricted referral-required state.
- **NUI-P11-02: Laboratory discovery and quote** (Patient). Local offer list and privacy-preserving comparison. Required views/actions/states: Eligible lab services; price; availability; no capability; quote detail; exact selection.
- **NUI-P11-03: Laboratory appointment and confirmation** (Patient). Calendar with explicit booking summary. Required views/actions/states: Book appointment; pickup/home collection only if allowed; payment; reschedule/cancel; no-show and recovery.
- **NUI-P11-04: Diagnostic status and result history** (Patient). Care-thread progress tracking. Required views/actions/states: Order pending; specimen status; delayed result; completed release; corrected or superseded version; result not available.
- **NUI-P11-05: Result detail and next steps** (Patient). Approved readable result with review context. Required views/actions/states: Authorized released report; clinician review status; follow-up booking; restricted/critical review hold; download only when approved.

### P12 — Laboratory partner specimen, verification and release
**Goal:** Every staff action is specimen- and role-bound; independently reviewed release.
**Traceability:** personas 13,21,24,26,23; technical stages 3,6,7,17,22; workflow IDs 3,4,12,13,14,15; journeys 9,13,20; exception IDs 9-11,34-40.

- **NUI-P12-01: Lab onboarding and service directory** (Lab organization admin, credential reviewer). Guided branch and capability setup. Required views/actions/states: Lab organization; service listing; staff credentials; independent approval; suspend/expire.
- **NUI-P12-02: Lab appointment and incoming work** (Laboratory staff). Prioritized list and appointment detail. Required views/actions/states: Incoming diagnostic order; patient-safe booking info; schedule; no-show/cancel; capability mismatch.
- **NUI-P12-03: Specimen receipt and chain of identity** (Laboratory scientist). Step-by-step identity verification. Required views/actions/states: Expected specimen; collect or receive; identity match; reject or recollect; mismatch and audit.
- **NUI-P12-04: Result drafting and verification** (Lab scientist, independent reviewer). Split detail and signed review panel. Required views/actions/states: Draft result; required reference/evidence; review request; independent verify; reject/correct; immutable history.
- **NUI-P12-05: Critical-result safety gate** (Lab reviewer, clinical supervisor). Explicit hold and approved escalation workflow. Required views/actions/states: Critical fixture hold; reviewer queue; acknowledgement and follow-up policy status; failed contact; no unauthorized release.
- **NUI-P12-06: Result release and version history** (Lab staff, clinician). Exact recipient and version comparison. Required views/actions/states: Release approved version; corrected result; superseded history; recipient consent; audit and denied release.
- **NUI-P12-07: Lab reporting and settlements** (Lab manager, finance reviewer). Scoped operational tables and exceptions. Required views/actions/states: Order and turnaround counts; delayed/rejected specimens; settlement details; payout dispute hold.

### P13 — Clinic, hospital and referral network
**Goal:** Referral lifecycle complete across origin, receiving coordinator and patient; emergency independent.
**Traceability:** personas 11,14,16,21,24,26; technical stages 4,6,11,18; workflow IDs 4,5,16,25; journeys 10,11,20; exception IDs 41-44.

- **NUI-P13-01: Clinic/facility workspace** (Facility coordinator). Role-specific worklist and schedule. Required views/actions/states: Facility dashboard; site capacity and assignments; available services; scoped schedule.
- **NUI-P13-02: Receiving referral queue** (Hospital or referral coordinator). Two-panel case queue. Required views/actions/states: Incoming referrals; detail; accepting authority; accept/decline; schedule handoff; no-show.
- **NUI-P13-03: Patient referral status** (Patient). Care-thread milestones and clear alternatives. Required views/actions/states: Referral issued; received; accepted; booked; declined or expired; follow-up.
- **NUI-P13-04: Clinical referral follow-up** (Clinician). Referral and encounter timeline. Required views/actions/states: Track referral progress; allowed response; follow-up; close or re-open with review.
- **NUI-P13-05: Emergency escalation route** (Patient, clinical team). Immediate clear action, no payment friction. Required views/actions/states: Emergency information; approved contact route; location available or unavailable; failed contact; controlled escalation state.
- **NUI-P13-06: Facility network incident/referral recovery** (Coordinator, clinical supervisor). Incident queue and owner handoff. Required views/actions/states: Facility unavailable; rejected referral; contact failure; assign; confirmed resolution; audit.

### P14 — Practitioner, facility and organization administration
**Goal:** Independent credential approval, expiry, site scope, no self-approval.
**Traceability:** personas 11,12,13,16,21,24,27; technical stages 6,9,18; workflow IDs 3,4; journeys 7,20; exception IDs 9-11.

- **NUI-P14-01: Practitioner credential submission** (Practitioner). Guided evidence checklist. Required views/actions/states: Application; specialty/registration evidence; reviewer request; status; expiry or suspension.
- **NUI-P14-02: Independent credential review** (Credential reviewer). Side-by-side evidence and decision reason. Required views/actions/states: Review queue; evidence metadata; scope and expiry; request information; approve/reject; audit.
- **NUI-P14-03: Facility/site governance** (Organization admin, reviewer). Branch/site map/list with review status. Required views/actions/states: Facility details; add site; services and credentials; independent review; suspension; review history.
- **NUI-P14-04: Staff and role management** (Organization admin, security admin). Scoped member list and explicit grant UI. Required views/actions/states: Invite staff; pending invite; membership detail; role grant/revoke; expiry; audit.
- **NUI-P14-05: Credential and authority exceptions** (Reviewer, supervisor). Priority queue and clear blocked workflow. Required views/actions/states: Expiring credential; invalid or unverifiable evidence; active-work suspension; reassignment; recovery.
- **NUI-P14-06: Provider profile and onboarding outcome** (Doctor, pharmacist, lab staff). Progress and action-oriented settings. Required views/actions/states: Profile; availability; capabilities; approval outcome; restricted status; contact support.

### P15 — Guardian, minor, dependent and clinical proxy
**Goal:** Deferred real clinical authority; model lawful scope in guarded synthetic screens only.
**Traceability:** personas 3,4,5,6,7,24,25; technical stages 13,8,29; workflow IDs 2,23; journeys 3,18; exception IDs 7-8.

- **NUI-P15-01: Relationship discovery and dependent invitation** (Guardian, adult dependent). Scope-first invitation flow. Required views/actions/states: Request relationship; identify existing patient; invite; acceptance or wrong-person recovery.
- **NUI-P15-02: Guardian verification** (Guardian, reviewer). Evidence checklist and status timeline. Required views/actions/states: Evidence submission; pending review; independent verify; reject; request information; dispute.
- **NUI-P15-03: Minor onboarding and age transition** (Guardian, minor). Age-appropriate, privacy-aware journeys. Required views/actions/states: Represented setup; consent scope; age transition; authority review; unavailable actions.
- **NUI-P15-04: Clinical proxy and adult delegation** (Clinical proxy, adult patient). Explicit authority description and expiry. Required views/actions/states: Request proxy; evidence; scope; independent decision; expiry; revoke.
- **NUI-P15-05: Dependent/guardian workspace** (Guardian, minor, dependent). Separate role/context and limited views. Required views/actions/states: Permitted appointments; approved record access; care actions; blocked or disputed authority; safe handoff.
- **NUI-P15-06: Representation and safeguarding review** (Privacy/clinical reviewer). Independent queue and controlled decision. Required views/actions/states: Case detail; disputed relationship; suspension; revocation; audit; safe resolution.

### P16 — Caregiver coordination, home care and logistics
**Goal:** Separate nonclinical caregiver logistics from licensed clinical tasks and patient privacy.
**Traceability:** personas 7,15,30,16,21,26; technical stages 14,15; workflow IDs 11,17; journeys 14; exception IDs 30-31.

- **NUI-P16-01: Caregiver invitation and consent** (Adult patient, delegated caregiver). Clear permission and duration confirmation. Required views/actions/states: Invite; accept; scope and expiry; relationship revoked; re-invite.
- **NUI-P16-02: Caregiver workspace** (Caregiver). Agenda and task timeline. Required views/actions/states: Authorized recipient list; appointment updates; permitted tasks; no current authority; revocation.
- **NUI-P16-03: Home-care agency onboarding** (Agency/worker, reviewer). Credential and service setup. Required views/actions/states: Agency profile; worker credentials; service areas; review; suspended status.
- **NUI-P16-04: Home-care request and assignment** (Patient, coordinator). Request wizard and scheduling board. Required views/actions/states: Requested visit; eligible service and time; worker assignment; accept/reject; cancel or missed visit.
- **NUI-P16-05: Visit execution and documentation** (Authorized home-care worker). Mobile first checklist and offline recovery. Required views/actions/states: Assigned visit; check-in; scope-limited tasks; outcome; exception; sync and completion.
- **NUI-P16-06: Logistics and delivery workspace** (Delivery participant). Low-bandwidth task list and proof workflow. Required views/actions/states: Assigned handoff; permitted location/recipient detail; status; delivery proof; failure or wrong-recipient alert.
- **NUI-P16-07: Visit incident and supervisor review** (Coordinator, supervisor). Exception detail and audit timeline. Required views/actions/states: Incident submission; owner; handoff; review; close or reopen; safe next steps.

### P17 — Family plan and diaspora sponsorship
**Goal:** Financial roles never acquire automatic clinical rights or duplicate patient identity.
**Traceability:** personas 8,9,10,2,23; technical stages 5,7,13,14,22; workflow IDs 18,19,23; journeys 2,4; exception IDs 5-6,23-24.

- **NUI-P17-01: Family admin and sponsor onboarding** (Family admin, diaspora sponsor). Guided setup and plan explanation. Required views/actions/states: Create plan; owner context; eligible adult invitation; approval status; plan limitations.
- **NUI-P17-02: Member invitation and consent** (Adult member, sponsor). Clear recipient approval and scope. Required views/actions/states: Invite; accept or decline; wrong recipient; consent scope; revoke; history.
- **NUI-P17-03: Family dashboard** (Family administrator). Budget and allowed activity, no clinical leakage. Required views/actions/states: Member overview; current funding; pending allocations; authorized activity; empty or revoked.
- **NUI-P17-04: Sponsor dashboard** (Diaspora sponsor). Clear funding commitments and beneficiary status. Required views/actions/states: Beneficiary list; approved funding; consent-limited care updates; emergency alert preference; revoked scope.
- **NUI-P17-05: Funding allocation and approval** (Sponsor, member, finance reviewer). Exact budget and order binding. Required views/actions/states: Allocation request; available limit; approve/decline; timeout; reserve and payment status; refund/dispute.
- **NUI-P17-06: Care-circle summary and reporting** (Authorized member or sponsor). Scope-limited time line and approved aggregate report. Required views/actions/states: Allowed updates; funding history; consent status; export only if approved; contact support.
- **NUI-P17-07: Plan settings and termination** (Plan admin, sponsor). Transparent changes and recovery. Required views/actions/states: Plan details; member management; payment method via approved gateway; cancellation; revocation; continuity.

### P18 — HMO coverage and claims portal
**Goal:** No live underwriting or payment; separate beneficiary eligibility, prior authorisation, claim and remittance.
**Traceability:** personas 17,18,2,23,21; technical stages 19,22,23; workflow IDs 21,22; journeys 6; exception IDs 26.

- **NUI-P18-01: HMO organization onboarding and user roles** (HMO admin). Guided workspace setup. Required views/actions/states: Organization profile; contract status; staff roles; independent review; suspended status.
- **NUI-P18-02: Member roster and eligibility** (HMO admin, patient). Roster import review and exact member lookup. Required views/actions/states: Members; validation errors; eligibility detail; unavailable eligibility; patient confirmation.
- **NUI-P18-03: Prior authorization worklist** (HMO claims operator, clinician by scope). Request list and evidence detail. Required views/actions/states: Request; scoped supporting evidence; pending; approve/deny fixture; expiry or appeal; audit.
- **NUI-P18-04: Claims workflow** (HMO claims operator). Claims ledger and status detail. Required views/actions/states: Draft or submitted claim; review; approval/denial; reopen; remittance reconciliation; exception.
- **NUI-P18-05: HMO reports and integration** (HMO admin, finance reviewer). Aggregate reporting and audited integration status. Required views/actions/states: Utilization; claims totals; reconciliation; integration status; access and privacy rules.
- **NUI-P18-06: Patient HMO benefit check** (Patient). Plain-language eligibility and exact covered options. Required views/actions/states: Verify member coverage; prior authorization status; unavailable or denial; self-pay alternative where appropriate.

### P19 — Employer, NGO and public-benefit programmes
**Goal:** Reuse safe eligibility patterns, not interchangeable authority; adding programme-specific duties beyond legacy screens.
**Traceability:** personas 19,20,2,21,23; technical stages 20,21,22,23; workflow IDs 21,22; journeys 5,19; exception IDs 25.

- **NUI-P19-01: Employer organization setup** (Employer benefits administrator). Organization setup wizard. Required views/actions/states: Profile and staff roles; contract and benefit terms; independent review; inactive programme.
- **NUI-P19-02: Employee enrollment and roster** (Employer administrator, employee). Validated import and enrollment status. Required views/actions/states: Roster upload; errors and duplicates; invitation; accept; suspension/offboarding; continuity.
- **NUI-P19-03: Employer benefit and utilization workspace** (Benefits admin, finance operator). Aggregate dashboard and benefit rule detail. Required views/actions/states: Benefit configuration; eligibility; budget limits; reservation; usage and invoices; aggregate-only privacy.
- **NUI-P19-04: NGO/government programme setup** (Programme admin, independent reviewer). Scope and authority-first setup. Required views/actions/states: Programme identity and scope; eligibility policy; territory and cap; independent review; activate fixture or reject.
- **NUI-P19-05: Programme beneficiary and reservation** (Programme staff, beneficiary). Eligibility check and guarded funding workflow. Required views/actions/states: Beneficiary validation; approval status; entitlement; reserve capacity; duplicate or rejected; continuity.
- **NUI-P19-06: Public-programme reporting and exceptions** (Programme reviewer, finance operator). Aggregate reporting and exception queue. Required views/actions/states: Budget and eligibility utilization; reserved/released limits; discrepancy review; expired authority; audit.
- **NUI-P19-07: Access and offboarding** (Employer/NGO/HMO actor). Clear team and beneficiary rights lifecycle. Required views/actions/states: Role revoke; roster change; membership end; ongoing patient's continuity; audit; correction.

### P20 — Platform finance, settlement, refunds and disputes
**Goal:** Exact ledger, independent review and case-bound funding; no real charges in local.
**Traceability:** personas 23,21,12,13,8,10; technical stages 7,22; workflow IDs 18,19,20; journeys 15; exception IDs 17-22.

- **NUI-P20-01: Finance dashboard and reconciliation** (Finance operator). Tabular totals with drill-down and reconciliation states. Required views/actions/states: Receivables; transaction list; exact order details; reconciliation exceptions; held amount.
- **NUI-P20-02: Ledger and payment review** (Finance operator). Double-entry view and scoped detail. Required views/actions/states: Journal entries; balance by account; payment intent; capture/reversal history; discrepancies.
- **NUI-P20-03: Refund operations** (Finance operator, reviewer). Queue plus independent action detail. Required views/actions/states: Refund requests; review; approve/reject fixture; partial/full outcomes; failed or duplicate; audit.
- **NUI-P20-04: Payout review and settlement** (Finance reviewer, provider manager). Separate preparer and reviewer workflow. Required views/actions/states: Provider settlement list; amount detail; payout proposal; independent review; hold or release fixture; reconciliation.
- **NUI-P20-05: Disputes and reversals** (Finance operator). Dispute timeline, evidence and held settlement. Required views/actions/states: Dispute open; investigation; matched evidence; hold; resolution fixture; financial ledger unchanged until authorized.
- **NUI-P20-06: Finance reporting and permissions** (Finance operator, auditor). Role-scoped reports with export gate. Required views/actions/states: Statements; balance and reconciliation report; restricted access; report history; audit and safe export conditions.

### P21 — Support, communications and clinical safety operations
**Goal:** Complete operator workflow, transparent ownership and no invisible dead ends.
**Traceability:** personas 22,26,25,27,2; technical stages 11,12,25,27; workflow IDs 24,25; journeys 16; exception IDs 45,49-52.

- **NUI-P21-01: Support request portal** (Patient/provider/payer). Contextual case submission and clear follow-up. Required views/actions/states: Create case; attach approved reference; status; messages; resolved or reopened.
- **NUI-P21-02: Support operator worklist** (Support operator). Prioritized queue with reliable claim/owner. Required views/actions/states: Unassigned queue; claim; detail; handoff; notes; resolution; reopen and audit.
- **NUI-P21-03: Complaint and dispute management** (Support operator, supervisor). Case timeline and independent escalation. Required views/actions/states: Complaint detail; owner; response; escalation; evidence review; close only when permitted.
- **NUI-P21-04: Clinical incident and safeguarding** (Clinical supervisor, compliance officer). High-priority safety workflow with restrained signal color. Required views/actions/states: Report incident; classify scope; owner and containment; handoff; review; reopen; audit.
- **NUI-P21-05: Notification center and preferences** (All relevant personas). Meaningful activity feed with filters. Required views/actions/states: Pending/sent status; user notification preference; read/unread; allowed alert detail; error recovery.
- **NUI-P21-06: Notification operations** (Support/security operator). Delivery event queue and safe retry. Required views/actions/states: Failed and uncertain delivery; inspect metadata; deliberate retry; deduplicate; dead-letter review; audit.

### P22 — Privacy, consent governance, security and audit
**Goal:** Request rights and review without real disclosure or clinical record rewriting.
**Traceability:** personas 25,27,28,29,2,24; technical stages 9,13,25,29; workflow IDs 23,2; journeys 16,17,18; exception IDs 46-48,51,54.

- **NUI-P22-01: Privacy request center** (Patient, subject). Plain-language rights workflow. Required views/actions/states: Submit access/correction/restriction/erasure request; identity check; request status; review outcome; support.
- **NUI-P22-02: Privacy operator queue and independent evidence review** (Privacy/compliance officer). Scoped request detail and reviewer separation. Required views/actions/states: Queue; exact subject; verify fixture identity; legal hold; independent review; denied or pending; immutable history.
- **NUI-P22-03: Consent and authority audit** (Privacy officer, clinical supervisor). Filterable role-scope history. Required views/actions/states: Consent version history; authority evidence; disputed or expired relationship; revocation; approved review.
- **NUI-P22-04: Security operations and session incident** (Security administrator). Event review and corrective actions. Required views/actions/states: Session risk; role grant/revoke; suspicious access; revoke sessions; restricted admin review; audit.
- **NUI-P22-05: Access denial and provider disclosure incident** (Security/compliance officer). Minimized incident timeline. Required views/actions/states: Wrong-role or cross-tenant attempt; pre-payment leak evidence; containment; review and resolution.
- **NUI-P22-06: Auditor workspace** (Auditor). Read-only filters and evidence details. Required views/actions/states: Audit event list; correlation/aggregate detail; approved report; denial and redacted evidence; no direct mutations.
- **NUI-P22-07: Platform administration** (Platform administrator). Scoped system settings, explicit permission boundaries. Required views/actions/states: Feature/policy status; admin capability review; integration settings; safe unavailable state; change audit.

### P23 — Partner interoperability, AI assistance, reliability and governance
**Goal:** Turn dormant technical controls into appropriate visible authorized status; no unmanaged external activity.
**Traceability:** personas 21,22,23,25,26,27,28,29; technical stages 23,24,27,28,29; workflow IDs cross-cutting; journeys 16; exception IDs 52-54.

- **NUI-P23-01: Partner integration workspace** (Partner operator, integration administrator). Connection-status cards and exact event detail. Required views/actions/states: Connection configuration status; scopes; event receipt list; sequence/replay; duplicate/conflict review; retry or hold.
- **NUI-P23-02: Integration error and outage recovery** (Authorized operator). Exception queue and safe recovery action. Required views/actions/states: Provider outage; timeout; failed sync; incident owner; independently reviewed reconciliation; restored status.
- **NUI-P23-03: AI assistance entry and review** (Patient/support operator, approved reviewer). Clearly labeled assistive interaction only. Required views/actions/states: Permitted administrative help; draft; scope/consent check; independent review when required; disallowed clinical/action request; no external model or autonomous execution.
- **NUI-P23-04: Operational observability** (Operations/security administrator). Signal-focused aggregate dashboard. Required views/actions/states: Queue/availability status; controlled synthetic telemetry; trend detail; failure and escalation; absence of evidence.
- **NUI-P23-05: Backup and recovery rehearsal** (Authorized infrastructure operator). Read-only evidence and audited review. Required views/actions/states: Backup status; synthetic restore rehearsal; reconciliation result; failure state; unavailable production control; recovery approval.
- **NUI-P23-06: Governance and approval registry** (Domain approver, compliance officer). Evidence metadata checklist and conditions review. Required views/actions/states: Approval inventory; scope; approver roles and dates; missing/expired evidence; stop conditions; audit and explicit no-go.
- **NUI-P23-07: Quality and release operations** (Authorized release reviewer). Evidence matrix and release gate status. Required views/actions/states: Test/coverage summary; known blockers; release review; rollback evidence; protected-branch status; approval required.

### P24 — Cross-role UX, real integration, accessibility and release acceptance
**Goal:** Close every real journey and all controls with no disconnected screen, placeholder, dead action or unaccounted state.
**Traceability:** personas 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30; technical stages 10,12,26,30; workflow IDs cross-cutting; journeys cross-cutting; exception IDs cross-cutting.

- **NUI-P24-01: Unified navigation and synchronization review** (Every role). Role-specific pathways and current-context consistency. Required views/actions/states: Every allowed entry point; deep link; browser back; role change; cross-device refresh; denied route and recover.
- **NUI-P24-02: Interaction and state acceptance** (Every role). Consistent purposeful interaction and feedback. Required views/actions/states: Loading; empty; offline/pending; success; validation error; retry/recovery; revoked/expired; unavailable; duplicate; long data and keyboard.
- **NUI-P24-03: Responsive, accessibility and language acceptance** (Every role). Web/native responsive layouts that preserve tasks. Required views/actions/states: 390/768/1280; real mobile where supported; keyboard and 200% zoom; focus and reduced motion; contrast; WAT; language and copy review.
- **NUI-P24-04: End-to-end journey and synchronization test** (Every role). Authentic synthetic test across multiple perspectives. Required views/actions/states: Patient-provider handoff; pharmacy/lab updates; payer boundaries; staff approval; refetch after changes; consent revocation; financial reconciliation; session loss.
- **NUI-P24-05: Screen and feature traceability closeout** (Release reviewer, product owner). Evidence-first checklist. Required views/actions/states: All workflow IDs; persona coverage; each button/route/API; every screen state; missing/deferred requirements; verification links; no fake complete status.
- **NUI-P24-06: Release and controlled pilot gates** (Product owner and domain approvers). Clear separation of readiness and authorization. Required views/actions/states: Local regression; protected GitHub publication; cloud CI; policy and clinical approvals; operational pilot; no production activation without authorization.

## Verification and execution checkpoints

Begin P01 by mapping the existing real routes and auth entry/role context, separating public and private shells, and establishing a new tokenized design system. Start with a narrow tested user journey, not a cosmetic shell disconnected from backend. The implementation plan for each priority must identify actual files/APIs/permissions and exact regression tests before code; audit existing surfaces for actual parity rather than replacing proven logic. Preserve every working source checkpoint on GitHub before moving on. Revisit the auxiliary historical screen inventory for missing use cases, then update the active backlog where warranted.

**Completion status:** technical acceptance is not UI completion or operational launch. All view rows start not-yet-audited; no row is automatically accepted because a route or test-only workflow exists. No real patient, clinical, financial or external integration launch is authorized by this roadmap.
