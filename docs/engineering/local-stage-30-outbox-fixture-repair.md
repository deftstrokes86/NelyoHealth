# Stage 30 — cross-suite outbox fixture isolation repair

The initial full synthetic regression executed 239 integration tests: 237 passed and two failed. Session revocation expected its new event in the global first 50 pending records; unified audit dispatched that same limited global batch and expected its own event to have been delivered. Earlier workflow fixtures left an older backlog. The actual dispatcher correctly selects a bounded FIFO batch.

A deterministic reproduction with 133 pending synthetic events failed both tests again; the assertions were incorrectly coupled to the shared queue. The correction is test-only: an exact fixture aggregate scope selects real PostgreSQL pending records, and the production dispatcher still uses its existing global FIFO selection and real bookkeeping. The expanded unified audit regression inserts 60 older pending events, asserts the global first 50 exclude its new event, then proves only its event is dispatched, command/event audit links remain complete, and all 60 old rows remain pending.

The focused rerun passed all five tests; 70 pre-existing reproduction backlog rows remained pending before and after. No production authorization, dispatcher, payments or customer data were changed. The full final integration rerun remains a separate acceptance gate.
