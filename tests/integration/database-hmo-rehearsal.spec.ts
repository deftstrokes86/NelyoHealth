import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import { createHmoRehearsalService } from "../../apps/api/src/local-synthetic/hmo-rehearsal-service.js";
import type { CoverageActor } from "../../apps/api/src/local-synthetic/coverage-rules.js";
const cfg = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  cfg.host === "127.0.0.1" &&
  !cfg.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)("dormant HMO coverage rehearsal", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("preserves independent eligibility, authorization, claim and remittance facts without money or access", async () => {
    const tenant = randomUUID(),
      payer = randomUUID(),
      patient = randomUUID(),
      caseId = randomUUID(),
      second = randomUUID(),
      service = randomUUID();
    for (const id of [caseId, second])
      await pool.query(
        "INSERT INTO nelyo_foundation.synthetic_hmo_case(case_id,tenant_ref,payer_ref,patient_ref,service_ref) VALUES($1,$2,$3,$4,$5)",
        [id, tenant, payer, patient, id === caseId ? service : randomUUID()]
      );
    const reviewer: CoverageActor = {
      actor: randomUUID(),
      tenant,
      payer,
      patient,
      role: "payer-reviewer",
      active: true
    };
    const provider: CoverageActor = { ...reviewer, actor: randomUUID(), role: "provider" };
    const finance: CoverageActor = { ...reviewer, actor: randomUUID(), role: "finance" };
    const env = { ...process.env, NELYO_DEPLOYMENT_ENV: "local", NELYO_LOCAL_HMO_REHEARSAL: "1" };
    const svc = createHmoRehearsalService(pool, env),
      off = createHmoRehearsalService(pool, { ...env, NELYO_LOCAL_HMO_REHEARSAL: "0" });
    const asOf = new Date().toISOString(),
      validUntil = new Date(Date.now() + 3600000).toISOString();
    const start = {
      action: "verify-eligibility",
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      validUntil
    };
    expect(await off.execute(caseId, reviewer, start, asOf)).toBeNull();
    expect(await svc.execute(caseId, { ...reviewer, payer: randomUUID() }, start, asOf)).toBeNull();
    const race = await Promise.all([
      svc.execute(caseId, reviewer, start, asOf),
      svc.execute(caseId, reviewer, start, asOf)
    ]);
    expect(race.map((x) => x?.status).sort()).toEqual(["applied", "replay"]);
    const run = (
      id: string,
      actor: CoverageActor,
      action: string,
      expectedVersion: number,
      extra = {}
    ) =>
      svc.execute(
        id,
        actor,
        { action, expectedVersion, idempotencyKey: randomUUID(), ...extra },
        asOf
      );
    async function settleToReview(id: string) {
      expect(await run(id, provider, "request-authorization", 2)).toMatchObject({
        status: "applied",
        clinicalAccess: false,
        fundingSecured: false,
        livePayment: false
      });
      expect(
        await run(id, { ...reviewer, actor: provider.actor }, "approve-authorization", 3)
      ).toMatchObject({ status: "denied" });
      expect(await run(id, reviewer, "approve-authorization", 3)).toMatchObject({
        status: "applied",
        clinicalAccess: false
      });
      expect(
        await run(id, provider, "submit-claim", 4, {
          amountMinor: 1000,
          completedServiceFixture: true
        })
      ).toMatchObject({ status: "applied" });
      expect(await run(id, reviewer, "adjudicate", 5, { approvedAmountMinor: 800 })).toMatchObject({
        status: "applied",
        fundingSecured: false
      });
    }
    await settleToReview(caseId);
    const remittanceRef = "SYN-" + randomUUID().toUpperCase();
    expect(
      await run(caseId, finance, "record-remittance", 6, { amountMinor: 799, remittanceRef })
    ).toMatchObject({ status: "denied" });
    expect(
      await run(caseId, finance, "record-remittance", 6, { amountMinor: 800, remittanceRef })
    ).toMatchObject({
      status: "applied",
      clinicalAccess: false,
      fundingSecured: false,
      livePayment: false
    });
    expect(await run(second, reviewer, "verify-eligibility", 1, { validUntil })).toMatchObject({
      status: "applied"
    });
    await settleToReview(second);
    expect(
      await run(second, finance, "record-remittance", 6, { amountMinor: 800, remittanceRef })
    ).toMatchObject({ status: "conflict" });
    expect(
      (
        await pool.query(
          "SELECT claim,version FROM nelyo_foundation.synthetic_hmo_case WHERE case_id=$1",
          [second]
        )
      ).rows[0]
    ).toMatchObject({ claim: "adjudicated-approved", version: 6 });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_hmo_history WHERE case_id=$1",
          [caseId]
        )
      ).rows[0]?.count
    ).toBe(6);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [caseId]
        )
      ).rows[0]?.count
    ).toBe(6);
    await expect(
      pool.query(
        "UPDATE nelyo_foundation.synthetic_hmo_history SET action='deny-claim' WHERE case_id=$1",
        [caseId]
      )
    ).rejects.toThrow("append-only");
  });
});
