import { describe, expect, it } from "vitest";
import { ObservabilityService } from "./observability.service.js";
describe("concurrent synthetic probe isolation", () => {
  it("keeps traces, logs and metric totals request-scoped", async () => {
    const service = new ObservabilityService();
    const input = (id: string, failUntilAttempt: number) => ({
      syntheticTaskId: id,
      requestId: id,
      correlationId: id,
      idempotencyKey: id,
      failUntilAttempt,
      maxAttempts: 3
    });
    const [a, b] = await Promise.all([
      service.runCorrelationProbe(input("synthetic-a", 1)),
      service.runCorrelationProbe(input("synthetic-b", 3))
    ]);
    expect(a.metrics).toMatchObject({
      api_request_total: 1,
      worker_job_attempt_total: 2,
      worker_job_success_total: 1
    });
    expect(b.metrics).toMatchObject({
      api_request_total: 1,
      worker_job_attempt_total: 3,
      worker_job_dead_letter_total: 1
    });
    expect(JSON.stringify(a)).not.toContain("synthetic-b");
    expect(JSON.stringify(b)).not.toContain("synthetic-a");
    expect(a.traceId).not.toBe(b.traceId);
  });
});
