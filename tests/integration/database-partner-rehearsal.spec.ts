import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import { createPartnerRehearsalService } from "../../apps/api/src/local-synthetic/partner-rehearsal-service.js";
import {
  fixtureSignature,
  type PartnerEnvelope
} from "../../apps/api/src/local-synthetic/partner-envelope.js";
const cfg = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  cfg.host === "127.0.0.1" &&
  !cfg.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)("dormant fixture partner transport", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("authenticates minimal exact scoped fixture events, preserves replay and rejects sequence regressions", async () => {
    const scope = { partnerId: randomUUID(), tenantId: randomUUID(), resourceRef: randomUUID() },
      key = randomBytes(32),
      now = new Date().toISOString();
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_partner_stream(partner_id,tenant_id,resource_ref,approved_fixture) VALUES($1,$2,$3,true)",
      [scope.partnerId, scope.tenantId, scope.resourceRef]
    );
    const env = {
      ...process.env,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_PARTNER_REHEARSAL: "1"
    };
    const svc = createPartnerRehearsalService(pool, env),
      off = createPartnerRehearsalService(pool, { ...env, NELYO_LOCAL_PARTNER_REHEARSAL: "0" });
    const first: PartnerEnvelope = {
      version: 1,
      eventId: randomUUID(),
      ...scope,
      sequence: 1,
      issuedAt: now,
      state: "acknowledged-fixture"
    };
    const sign = (event: PartnerEnvelope) => fixtureSignature(event, key);
    expect(await off.receive(first, sign(first), key, scope, now)).toBeNull();
    expect(await svc.receive(first, "00".repeat(32), key, scope, now)).toBeNull();
    expect(
      await svc.receive({ ...first, clinicalNote: "forbidden" }, sign(first), key, scope, now)
    ).toBeNull();
    const skipped: PartnerEnvelope = {
      ...first,
      eventId: randomUUID(),
      sequence: 2,
      state: "completed-fixture"
    };
    expect(await svc.receive(skipped, sign(skipped), key, scope, now)).toMatchObject({
      status: "conflict"
    });
    const race = await Promise.all([
      svc.receive(first, sign(first), key, scope, now),
      svc.receive(first, sign(first), key, scope, now)
    ]);
    expect(race.map((x) => x?.status).sort()).toEqual(["accepted", "replay"]);
    expect(
      await svc.receive({ ...first, sequence: 2 }, sign({ ...first, sequence: 2 }), key, scope, now)
    ).toMatchObject({ status: "conflict" });
    expect(await svc.receive(skipped, sign(skipped), key, scope, now)).toMatchObject({
      status: "accepted",
      sequence: 2
    });
    const late: PartnerEnvelope = { ...first, eventId: randomUUID(), sequence: 3 };
    expect(await svc.receive(late, sign(late), key, scope, now)).toMatchObject({
      status: "conflict"
    });
    const foreign = { ...first, tenantId: randomUUID() };
    expect(await svc.receive(foreign, sign(foreign), key, scope, now)).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_partner_receipt WHERE partner_id=$1",
          [scope.partnerId]
        )
      ).rows[0]?.count
    ).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [scope.resourceRef]
        )
      ).rows[0]?.count
    ).toBe(2);
    await expect(
      pool.query(
        "UPDATE nelyo_foundation.synthetic_partner_receipt SET sequence=99 WHERE event_id=$1",
        [first.eventId]
      )
    ).rejects.toThrow("append-only");
  });
});
