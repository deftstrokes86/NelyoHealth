# Stage 13 — guardian, minor and clinical-proxy safety checkpoint

This is a bounded synthetic/no-new-authority checkpoint, not legal guardianship, real paediatric onboarding or approval of clinical proxy powers.

The existing relationship decision path now denies identity, subject, organization and type mismatches, malformed effective/expiry clocks, exact expiry, incompatible inactive states and a recorded unresolved/rejected guardian or proxy review. Negative-first tests reproduced otherwise allowed decisions for these cases before the correction.

The existing in-memory draft relationship reviewer uses conservative fixture controls: guardian/proxy approval requires non-self-attested evidence, a supporting reference and a reviewer distinct from both actor and patient. Manual review pauses authority, and ordinary review cannot silently reactivate a terminal revoked/expired relationship. This draft workflow is not connected to a new live guardian/proxy grant. It does not adjudicate legal authority, age or incapacity.

Evidence: 20 focused rule/workflow/capacity tests passed; full unit suite 317, seven contracts, 35 PostgreSQL/Nest integration tests across six files (relationship, consent, cross-patient HTTP, care-circle, patient identity and family funding). API TypeScript and authorization, outbox, tenant and secret gates passed. 53 migrations were applied to the disposable local test DB.

Remaining: clinically and legally approved guardian evidence, independent verifier identity, consent/assent, disputed/restricted guardian, multiple-guardian conflict, age-of-majority transition and clinical proxy scopes require authorized policy and persisted end-to-end review. No hardcoded majority age, new minor account, authority grant, identity duplication, patient data or real clinical activity was enabled.
