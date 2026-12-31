import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import { createPrivacyRehearsalService } from "../../apps/api/src/local-synthetic/privacy-rehearsal-service.js";
import type { Reviewer } from "../../apps/api/src/local-synthetic/privacy-review.js";
const cfg = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  cfg.host === "127.0.0.1" &&
  !cfg.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)("dormant privacy review rehearsal", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("keeps legal hold and independent review without actual erasure or disclosure", async () => {
    const id = randomUUID(),
      tenant = randomUUID(),
      subject = randomUUID(),
      requester = randomUUID(),
      case2 = randomUUID();
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_privacy_case(case_id,tenant_ref,subject_ref,requester_ref,kind,legal_hold) VALUES($1,$2,$3,$4,'erase',true),($5,$2,$3,$4,'access',false)",
      [id, tenant, subject, requester, case2]
    );
    const identity: Reviewer = {
      actor: randomUUID(),
      tenant,
      subject,
      role: "identity-reviewer",
      active: true
    };
    const privacy: Reviewer = { ...identity, actor: randomUUID(), role: "privacy-reviewer" };
    const env = {
      ...process.env,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_PRIVACY_REHEARSAL: "1"
    };
    const svc = createPrivacyRehearsalService(pool, env),
      off = createPrivacyRehearsalService(pool, { ...env, NELYO_LOCAL_PRIVACY_REHEARSAL: "0" });
    const verify = {
      action: "verify-identity",
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      evidenceRef: randomUUID()
    };
    expect(await off.execute(id, identity, verify)).toBeNull();
    expect(await svc.execute(id, { ...identity, tenant: randomUUID() }, verify)).toBeNull();
    expect(await svc.execute(id, { ...identity, actor: requester }, verify)).toMatchObject({
      status: "denied"
    });
    const race = await Promise.all([
      svc.execute(id, identity, verify),
      svc.execute(id, identity, verify)
    ]);
    expect(race.map((x) => x?.status).sort()).toEqual(["applied", "replay"]);
    const review = { action: "review", expectedVersion: 2, idempotencyKey: randomUUID() };
    expect(await svc.execute(id, { ...privacy, actor: identity.actor }, review)).toMatchObject({
      status: "denied"
    });
    expect(
      await svc.execute(id, privacy, { ...review, idempotencyKey: randomUUID() })
    ).toMatchObject({
      status: "applied",
      case: { state: "blocked-hold" },
      mayErase: false,
      mayExport: false,
      mayAlterClinicalHistory: false
    });
    expect(
      await svc.execute(id, privacy, {
        action: "erase",
        expectedVersion: 3,
        idempotencyKey: randomUUID()
      })
    ).toBeNull();
    expect(
      await svc.execute(case2, identity, { ...verify, idempotencyKey: randomUUID() })
    ).toMatchObject({ status: "applied" });
    expect(
      await svc.execute(case2, privacy, { ...review, idempotencyKey: randomUUID() })
    ).toMatchObject({
      status: "applied",
      case: { state: "ready-for-controlled-review" },
      mayDisclose: false,
      mayExport: false
    });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_privacy_history WHERE case_id=$1",
          [id]
        )
      ).rows[0]?.count
    ).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [id]
        )
      ).rows[0]?.count
    ).toBe(2);
    await expect(
      pool.query(
        "UPDATE nelyo_foundation.synthetic_privacy_history SET state='ready-for-controlled-review' WHERE case_id=$1",
        [id]
      )
    ).rejects.toThrow("append-only");
  });
});
