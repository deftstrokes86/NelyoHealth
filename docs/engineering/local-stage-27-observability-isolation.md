# Stage 27 — concurrent synthetic telemetry isolation

The synthetic API-to-worker probe previously stored telemetry in a singleton recorder. Concurrent requests could reset or contaminate each other's logs, spans and totals. The negative test reproduced five attempts in a request that performed only two. Each probe now owns an independent recorder; no cross-request state is shared.

The concurrent isolation and existing authenticated-runtime-independent HTTP correlation tests passed, including retry and dead-letter paths with separate trace IDs, logs and counters. This is a narrow regression-tested operational improvement, not a capacity benchmark or production SLO. Real privacy-safe production metrics, alerting, capacity/load budgets, availability targets and accountable operational review remain required.
