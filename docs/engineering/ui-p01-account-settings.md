# P01 personal account settings
- Real, scoped, local synthetic account read and write. Email activation is not clinical identity verification. Contact methods show actual verification state; changing contact identity remains a separate guarded workflow.
- Presentation-only display name, communication-language preference, larger text and reduced motion persist with optimistic version checks and audit. None modifies patient legal identity, care permissions or notification consent.
- Database tests: feature off, unactivated account, cross-account and cross-session denial, stale write conflict, expiry, unchanged legal name, actual preferences and own contact read. 0086 migration applied, rolled back and reapplied.
- API and web builds passed; authorization/outbox/patient-web and registry gates passed. Focused UI Unslop scan clear.
- Full real synthetic browser: account activation, sign-in, settings save/discard, reload persistence, preferred name in workspace, actual font-size/motion changes, anonymous API denial, malformed and cross-origin write rejection, 390/768/1440 responsive Axe checks, prior password recovery and expiry/outage flows. No production accounts or messages.
- Remaining P01 scope: verified contact-change, own-account recovery and other configured persona settings/entry flows. Do not count this slice as entire priority completion.
