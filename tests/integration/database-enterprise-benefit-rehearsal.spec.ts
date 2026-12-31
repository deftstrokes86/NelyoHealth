import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import { createEnterpriseBenefitRehearsal } from "../../apps/api/src/local-synthetic/enterprise-benefit-rehearsal.js";
const cfg = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  cfg.host === "127.0.0.1" &&
  !cfg.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)("dormant enterprise benefit rehearsal", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("serializes benefit caps, scope, idempotency and privacy-safe aggregate reporting", async () => {
    const plan = randomUUID(),
      tenant = randomUUID(),
      member1 = randomUUID(),
      member2 = randomUUID(),
      service1 = randomUUID(),
      service2 = randomUUID(),
      key1 = randomUUID(),
      key2 = randomUUID();
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_benefit_plan(plan_id,tenant_ref,budget_minor,member_cap_minor) VALUES($1,$2,1000,600)",
      [plan, tenant]
    );
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_benefit_member(plan_id,member_id,participation_approved) VALUES($1,$2,true),($1,$3,true)",
      [plan, member1, member2]
    );
    const actor = { actor: randomUUID(), tenant, active: true, role: "benefit-admin" as const },
      finance = { ...actor, actor: randomUUID(), role: "finance-reviewer" as const };
    const env = {
      ...process.env,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_ENTERPRISE_BENEFIT_REHEARSAL: "1"
    };
    const svc = createEnterpriseBenefitRehearsal(pool, env),
      off = createEnterpriseBenefitRehearsal(pool, {
        ...env,
        NELYO_LOCAL_ENTERPRISE_BENEFIT_REHEARSAL: "0"
      });
    expect(await off.reserve(actor, plan, member1, service1, 600, key1)).toBeNull();
    expect(await svc.reserve(finance, plan, member1, service1, 600, key1)).toBeNull();
    expect(
      await svc.reserve({ ...actor, tenant: randomUUID() }, plan, member1, service1, 600, key1)
    ).toBeNull();
    const race = await Promise.all([
      svc.reserve(actor, plan, member1, service1, 600, key1),
      svc.reserve(actor, plan, member2, service2, 600, key2)
    ]);
    expect(race.map((x) => x?.status).sort()).toEqual(["denied", "reserved"]);
    const winner = race.find((x) => x?.status === "reserved")!.allocation!;
    expect(
      await svc.reserve(actor, plan, winner.memberId, winner.serviceRef, 600, winner.key)
    ).toMatchObject({
      status: "replay",
      fundingSecured: false,
      clinicalAccess: false,
      livePayment: false
    });
    expect(
      await svc.reserve(actor, plan, winner.memberId, winner.serviceRef, 599, winner.key)
    ).toMatchObject({ status: "conflict" });
    const summary = await svc.summary(finance, plan);
    expect(summary).toMatchObject({
      budgetMinor: 1000,
      allocatedMinor: 600,
      remainingMinor: 400,
      reservedCount: 1,
      fundingSecured: false,
      livePayment: false
    });
    expect(JSON.stringify(summary)).not.toContain(winner.memberId);
    await pool.query(
      "UPDATE nelyo_foundation.synthetic_benefit_member SET participation_approved=false WHERE plan_id=$1 AND member_id=$2",
      [plan, winner.memberId]
    );
    expect(
      await svc.reserve(actor, plan, winner.memberId, winner.serviceRef, 600, winner.key)
    ).toMatchObject({ status: "denied" });
    expect(await svc.release(actor, plan, winner.memberId, winner.serviceRef)).toMatchObject({
      status: "released",
      fundingSecured: false
    });
    expect(await svc.release(actor, plan, winner.memberId, winner.serviceRef)).toMatchObject({
      status: "replay"
    });
    expect(await svc.summary(finance, plan)).toMatchObject({
      allocatedMinor: 0,
      remainingMinor: 1000
    });
    await expect(
      pool.query(
        "UPDATE nelyo_foundation.synthetic_benefit_allocation SET amount_minor=1 WHERE plan_id=$1",
        [plan]
      )
    ).rejects.toThrow("immutable");
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [plan]
        )
      ).rows[0]?.count
    ).toBe(2);
  });
});
