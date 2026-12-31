import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createDatabasePool,
  createPerson,
  createUserAccount,
  createSession,
  addContactPoint
} from "../../packages/database/src/index.js";
import { createLocalAccountSettingsService } from "../../apps/api/src/local-synthetic/account-settings-service.js";

const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("synthetic own-account settings", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("reads only own verified contact, persists presentation preferences and rejects foreign, stale and expired actions", async () => {
    async function fixture() {
      const person = await createPerson(pool, { displayName: "Synthetic Account" });
      const email = randomUUID() + "@example.invalid";
      const account = await createUserAccount(pool, {
        personId: person.id,
        loginEmail: email,
        status: "active"
      });
      await pool.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=true,email_activated_at=NOW() WHERE id=$1",
        [account.id]
      );
      await addContactPoint(pool, {
        personId: person.id,
        kind: "email",
        value: email,
        verified: true
      });
      const session = await createSession(pool, {
        userAccountId: account.id,
        expiresAtIso: new Date(Date.now() + 3600000).toISOString()
      });
      return {
        account,
        person,
        email,
        session,
        scope: { accountId: account.id, sessionId: session.id }
      };
    }
    const own = await fixture(),
      foreign = await fixture();
    const env = { NELYO_DEPLOYMENT_ENV: "local", NELYO_LOCAL_ACCOUNT_SETTINGS: "1" };
    const svc = createLocalAccountSettingsService(pool, env);
    expect(
      await createLocalAccountSettingsService(pool, {
        ...env,
        NELYO_LOCAL_ACCOUNT_SETTINGS: "0"
      }).read(own.scope)
    ).toBeNull();
    const initial = await svc.read(own.scope);
    expect(initial).toMatchObject({
      identityName: "Synthetic Account",
      loginEmail: own.email,
      preferences: {
        version: 0,
        displayName: "",
        language: "English",
        largeText: false,
        reducedMotion: false
      }
    });
    expect(initial?.contacts).toEqual([{ kind: "email", value: own.email, verified: true }]);
    expect(JSON.stringify(initial)).not.toContain(foreign.email);
    const request = {
      version: 0,
      displayName: "Care name",
      language: "Igbo",
      largeText: true,
      reducedMotion: true
    } as const;
    expect(await svc.read({ accountId: own.account.id, sessionId: foreign.session.id })).toBeNull();
    expect(
      await svc.save({ accountId: foreign.account.id, sessionId: own.session.id }, request)
    ).toEqual({ status: "denied" });
    expect(await svc.save(own.scope, request)).toEqual({ status: "saved" });
    expect((await svc.read(own.scope))?.preferences).toEqual({ ...request, version: 1 });
    expect((await svc.read(foreign.scope))?.preferences.version).toBe(0);
    expect(await svc.save(own.scope, request)).toEqual({ status: "conflict" });
    expect((await svc.read(own.scope))?.identityName).toBe("Synthetic Account");
    await pool.query(
      "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
      [own.session.id]
    );
    expect(await svc.read(own.scope)).toBeNull();
    expect(await svc.save(own.scope, { ...request, version: 1 })).toEqual({ status: "denied" });
  });
});
