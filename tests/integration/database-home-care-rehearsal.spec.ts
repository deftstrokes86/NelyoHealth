import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import { createHomeCareRehearsalService } from "../../apps/api/src/local-synthetic/home-care-rehearsal-service.js";
import type { Authority } from "../../apps/api/src/local-synthetic/home-care-rules.js";
const config = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  config.host === "127.0.0.1" &&
  !config.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(config.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)("dormant synthetic home-care rehearsal", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("persists versioned fixture commands, denies stale and foreign attempts, preserves audit/history and keeps incident open", async () => {
    const visit = randomUUID(),
      tenant = randomUUID(),
      patient = randomUUID(),
      worker = randomUUID(),
      coordinator = randomUUID();
    const env = {
      ...process.env,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_HOME_CARE_REHEARSAL: "1"
    };
    const svc = createHomeCareRehearsalService(pool, env);
    const off = createHomeCareRehearsalService(pool, {
      ...env,
      NELYO_LOCAL_HOME_CARE_REHEARSAL: "0"
    });
    const actor: Authority = {
      actor: coordinator,
      tenant,
      patient,
      role: "coordinator",
      active: true,
      consentCurrent: true,
      credentialCurrent: true,
      scopeApproved: true
    };
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_home_visit(visit_id,tenant_ref,patient_ref) VALUES($1,$2,$3)",
      [visit, tenant, patient]
    );
    const schedule = { action: "schedule", expectedVersion: 1, idempotencyKey: randomUUID() };
    expect(await off.execute(visit, actor, schedule)).toBeNull();
    expect(await svc.execute(visit, { ...actor, tenant: randomUUID() }, schedule)).toBeNull();
    const race = await Promise.all([
      svc.execute(visit, actor, schedule),
      svc.execute(visit, actor, schedule)
    ]);
    expect(race.map((x) => x?.status).sort()).toEqual(["applied", "replay"]);
    expect(await svc.execute(visit, { ...actor, consentCurrent: false }, schedule)).toMatchObject({
      status: "denied"
    });
    expect(
      await svc.execute(visit, actor, {
        action: "request-assignment",
        expectedVersion: 1,
        idempotencyKey: randomUUID()
      })
    ).toMatchObject({ status: "conflict" });
    const run = (action: string, expectedVersion: number, extra = {}, a: Authority = actor) =>
      svc.execute(visit, a, { action, expectedVersion, idempotencyKey: randomUUID(), ...extra });
    expect(await run("request-assignment", 2)).toMatchObject({ status: "applied" });
    expect(
      await run("assign", 3, {
        workerRef: worker,
        workerTenant: tenant,
        workerCredentialVerified: true
      })
    ).toMatchObject({ status: "applied" });
    expect(
      await run(
        "en-route",
        4,
        {},
        { ...actor, actor: worker, role: "worker", credentialCurrent: false }
      )
    ).toMatchObject({ status: "denied" });
    expect(
      await run(
        "incident",
        4,
        {},
        {
          ...actor,
          actor: worker,
          role: "worker",
          consentCurrent: false,
          scopeApproved: false,
          credentialCurrent: false
        }
      )
    ).toMatchObject({ status: "applied", visit: { state: "incident-open", version: 5 } });
    expect(await run("cancel", 5)).toMatchObject({ status: "denied" });
    expect(
      (
        await pool.query(
          "SELECT state,version FROM nelyo_foundation.synthetic_home_visit WHERE visit_id=$1",
          [visit]
        )
      ).rows[0]
    ).toMatchObject({ state: "incident-open", version: 5 });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_home_visit_history WHERE visit_id=$1",
          [visit]
        )
      ).rows[0]?.count
    ).toBe(4);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [visit]
        )
      ).rows[0]?.count
    ).toBe(4);
    await expect(
      pool.query(
        "UPDATE nelyo_foundation.synthetic_home_visit_history SET action='close' WHERE visit_id=$1",
        [visit]
      )
    ).rejects.toThrow("append-only");
  });
});
