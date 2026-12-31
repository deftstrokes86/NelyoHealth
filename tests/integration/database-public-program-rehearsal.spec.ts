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
describe.skipIf(!shouldRun)("dormant public programme scope", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("requires exact independently reviewed program scope and separates employer from program allocation", async () => {
    const tenant = randomUUID(),
      scope = randomUUID(),
      submitter = randomUUID(),
      member = randomUUID();
    const employer = randomUUID(),
      ngo = randomUUID(),
      government = randomUUID();
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_benefit_plan(plan_id,tenant_ref,budget_minor,member_cap_minor) VALUES($1,$2,500,500)",
      [employer, tenant]
    );
    for (const [plan, kind] of [
      [ngo, "ngo"],
      [government, "government"]
    ])
      await pool.query(
        "INSERT INTO nelyo_foundation.synthetic_benefit_plan(plan_id,tenant_ref,budget_minor,member_cap_minor,sponsor_kind,scope_ref,scope_review_state,submitted_by) VALUES($1,$2,500,500,$3,$4,'pending',$5)",
        [plan, tenant, kind, scope, submitter]
      );
    for (const plan of [employer, ngo, government])
      await pool.query(
        "INSERT INTO nelyo_foundation.synthetic_benefit_member(plan_id,member_id,participation_approved) VALUES($1,$2,true)",
        [plan, member]
      );
    const manager = { actor: submitter, tenant, active: true, role: "program-admin" as const };
    const reviewer = { ...manager, actor: randomUUID(), role: "program-reviewer" as const };
    const hr = { ...manager, actor: randomUUID(), role: "benefit-admin" as const };
    const svc = createEnterpriseBenefitRehearsal(pool, {
      ...process.env,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_ENTERPRISE_BENEFIT_REHEARSAL: "1"
    });
    expect(await svc.reserve(hr, ngo, member, randomUUID(), 100, randomUUID())).toBeNull();
    expect(
      await svc.reserve(manager, employer, member, randomUUID(), 100, randomUUID())
    ).toBeNull();
    expect(await svc.reserve(manager, ngo, member, randomUUID(), 100, randomUUID())).toMatchObject({
      status: "denied"
    });
    expect(
      await svc.reviewProgramScope({ ...reviewer, actor: submitter }, ngo, scope)
    ).toMatchObject({ status: "conflict" });
    expect(await svc.reviewProgramScope(reviewer, ngo, randomUUID())).toBeNull();
    expect(await svc.reviewProgramScope(reviewer, ngo, scope)).toMatchObject({
      status: "approved-fixture",
      fundingSecured: false,
      livePayment: false
    });
    expect(await svc.reserve(manager, ngo, member, randomUUID(), 100, randomUUID())).toMatchObject({
      status: "reserved",
      clinicalAccess: false,
      fundingSecured: false
    });
    expect(
      await svc.reserve(manager, government, member, randomUUID(), 100, randomUUID())
    ).toMatchObject({ status: "denied" });
    expect(await svc.summary(hr, ngo)).toBeNull();
    const summary = await svc.summary(manager, ngo);
    expect(summary).toMatchObject({ allocatedMinor: 100, remainingMinor: 400 });
    expect(JSON.stringify(summary)).not.toContain(member);
  });
});
