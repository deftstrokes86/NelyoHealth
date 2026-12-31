# P03 consent centre — bounded vertical slice plan

Goal: give the person one understandable place to review what care permissions are currently available, and show exactly where each separately authorized permission is managed. No new consent rule, no single blanket consent, no claim of production activation.

- Private account route /account/consents, visible only for an authenticated personal patient with at least one actually configured local care permission capability, otherwise return to Account; no link where feature is off. Use authoritative current session context.
- Reuse actual consultation consent GET/POST component and service (including identity approval gate). Extend its state and accessible layout for explicit grant and withdrawal confirmation, no write on dismissal, feedback only from successful response, preserve existing appointments embedding and server protection. Never infer grant from signup, booking, payer or other role. Existing visit-start denial and eventual access should be retested.
- Intake sharing: show actual current shareAuthorized status from existing care-intake status endpoint if permitted locally; a safe fallback is unavailable, not not-granted. Link to the real structured-intake action and review/withdrawal. No duplicate intake mutation.
- Per-visit record sharing: use the existing care-history route and its actual scope and history controls, not a global toggle. Caregiver permission separate and linked only when enabled. No implied sharing grant; describe where to verify.
- Test new route availability negatively before implementation. Full browser scenario validates direct route, consent initial state, grant, cancel withdrawal, real withdrawal denial, regrant and successful visit, plus responsive/keyboard and scoped accessibility. Explicitly distinguish actual receipts/history only where backend provides them.
- Record status as partial until all domains/history, refusal and denied-access pathways are verified.
