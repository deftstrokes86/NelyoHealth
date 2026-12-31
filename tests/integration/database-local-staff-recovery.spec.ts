import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import type { AddressInfo } from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  assignRole,
  createDatabasePool,
  createMembership,
  createOrganization,
  createPasswordCredential,
  createPerson,
  createSession,
  createUserAccount,
  getSessionById
} from "../../packages/database/src/index.js";
import { createClinicianMfaService } from "../../apps/api/src/clinician-mfa-service.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/src/clinician-totp.js";
import { hashPassword } from "../../apps/api/src/password-hashing.js";

const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("local synthetic staff recovery", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("issues scoped one-use codes with password and fresh factor, revokes sessions on redemption", async () => {
    const org = await createOrganization(pool, {
      legalName: randomUUID(),
      displayName: "Recovery fixture",
      organizationType: "hospital",
      status: "active"
    });
    const person = await createPerson(pool, { displayName: "Recovery fixture" });
    const email = randomUUID() + "@example.invalid";
    const account = await createUserAccount(pool, {
      personId: person.id,
      loginEmail: email,
      status: "active"
    });
    const password = "Fixture-only-" + randomUUID();
    const hashed = await hashPassword(password);
    await createPasswordCredential(pool, {
      userAccountId: account.id,
      passwordHash: hashed.hash,
      algorithm: hashed.algorithm
    });
    const membership = await createMembership(pool, {
      organizationId: org.id,
      personId: person.id,
      status: "active"
    });
    await assignRole(pool, {
      organizationId: org.id,
      membershipId: membership.id,
      roleCode: "clinician"
    });
    const key = randomBytes(32),
      seed = randomBytes(20);
    await pool.query(
      "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
      [account.id, org.id, sealClinicianTotp(seed, key, account.id, org.id)]
    );
    const session = await createSession(pool, {
      userAccountId: account.id,
      activeTenantId: org.id,
      authLevel: "elevated",
      expiresAtIso: new Date(Date.now() + 3600000).toISOString()
    });
    const env = {
      NELYO_LOCAL_STAFF_RECOVERY: "1",
      NELYO_CLINICIAN_MFA_ENABLED: "1",
      NELYO_CLINICIAN_MFA_TENANT_ID: org.id,
      NELYO_CLINICIAN_MFA_KEY: key.toString("hex")
    };
    const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      const svc = createClinicianMfaService(pool);
      const scope = { accountId: account.id, sessionId: session.id };
      const app = await createNestApiApp();
      try {
        await app.init();
        const server = app.getHttpServer();
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
        const path = base + "/api/session/local-account-settings/staff-recovery";
        const denied = await fetch(path);
        expect(denied.status).toBe(401);
        const status = await fetch(path, { headers: { "x-nelyo-session": session.id } });
        expect(status.status).toBe(200);
        expect(status.headers.get("cache-control")).toContain("no-store");
        expect((await status.json()).data).toEqual({
          canIssue: true,
          canReplace: false,
          pending: false
        });
        const forged = await fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-nelyo-session": session.id },
          body: JSON.stringify({
            action: "issue",
            password,
            code: "123456",
            accountId: randomUUID()
          })
        });
        expect(forged.status).toBe(400);
      } finally {
        await app.close();
      }

      const code = totpAtStep(seed, Math.floor(Date.now() / 30000));
      expect(await svc.recoveryCodes(scope, "wrong", code)).toBeNull();
      expect(
        await svc.recoveryCodes({ ...scope, sessionId: randomUUID() }, password, code)
      ).toBeNull();
      const issued = await svc.recoveryCodes(scope, password, code);
      expect(issued?.recoveryCodes).toHaveLength(8);
      expect(await svc.recoveryCodes(scope, password, code)).toBeNull();
      const raw = issued!.recoveryCodes[0]!;
      const rows = await pool.query(
        "SELECT digest FROM nelyo_identity.staff_recovery_code WHERE user_account_id=$1",
        [account.id]
      );
      expect(rows.rows).toHaveLength(8);
      expect(JSON.stringify(rows.rows)).not.toContain(raw);
      const cancelled = await svc.start(email, password);
      expect(cancelled).not.toBeNull();
      await svc.cancel(cancelled!);
      expect(await svc.complete(cancelled!, raw)).toBeNull();
      const first = await svc.start(email, password),
        second = await svc.start(email, password);
      expect(first && second).toBeTruthy();
      const redeemed = await Promise.all([svc.complete(first!, raw), svc.complete(second!, raw)]);
      expect(redeemed.filter(Boolean)).toHaveLength(1);
      expect((await getSessionById(pool, session.id))?.status).toBe("revoked");
      const restored = redeemed.find(Boolean)!;
      expect((await getSessionById(pool, restored))?.activeTenantId).toBe(org.id);
      const recoveredScope = { accountId: account.id, sessionId: restored };
      expect(await svc.recoverStart(scope, password)).toBeNull();
      const pending = await svc.recoverStart(recoveredScope, password);
      expect(pending?.secret).toMatch(/^[A-Z2-7]{32}$/);
      const decode = (secret: string) => {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        const bits = [...secret]
          .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
          .join("");
        return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
      };
      const firstSeed = decode(pending!.secret);
      expect(await svc.recoverCancel(recoveredScope, password)).toEqual({ cancelled: true });
      expect(
        await svc.recoverConfirm(
          recoveredScope,
          password,
          totpAtStep(firstSeed, Math.floor(Date.now() / 30000))
        )
      ).toBeNull();
      const newPending = await svc.recoverStart(recoveredScope, password);
      const newSeed = decode(newPending!.secret);
      const nowStep = Math.floor(Date.now() / 30000);
      const correct = totpAtStep(newSeed, nowStep);
      const incorrect = String((Number(correct) + 1) % 1000000).padStart(6, "0");
      expect(await svc.recoverConfirm(recoveredScope, password, incorrect)).toBeNull();
      expect(await svc.recoverConfirm(recoveredScope, password, correct)).toEqual({
        signInRequired: true
      });
      expect((await getSessionById(pool, restored))?.status).toBe("revoked");
      expect(await svc.recoverStart(recoveredScope, password)).toBeNull();
      const afterReplace = await svc.start(email, password);
      expect(afterReplace).not.toBeNull();
      expect(await svc.complete(afterReplace!, issued!.recoveryCodes[1]!)).toBeNull();
      expect(await svc.complete(afterReplace!, totpAtStep(seed, nowStep + 1))).toBeNull();
      expect(await svc.complete(afterReplace!, totpAtStep(newSeed, nowStep + 1))).not.toBeNull();
    } finally {
      for (const [k, v] of Object.entries(old))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  }, 30000);
});
