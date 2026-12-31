import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import type { AddressInfo } from "node:net";
import { randomUUID, randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
describe.skipIf(!enabled)("professional password recovery", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it.each(["authenticator", "backup"] as const)(
    "requires existing verified secondary mail and %s proof, consumes proof once and revokes old credentials",
    async (mode) => {
      const org = await createOrganization(pool, {
        legalName: randomUUID(),
        displayName: "Synthetic reset",
        status: "active",
        organizationType: "hospital"
      });
      const p = await createPerson(pool, { displayName: "Synthetic staff" });
      const email = randomUUID() + "@example.invalid",
        secondary = randomUUID() + "@example.invalid",
        newAddress = randomUUID() + "@example.invalid";
      const account = await createUserAccount(pool, {
        personId: p.id,
        loginEmail: email,
        status: "active"
      });
      const password = "Before-" + randomUUID(),
        next = "After-" + randomUUID();
      const hash = await hashPassword(password);
      await createPasswordCredential(pool, {
        userAccountId: account.id,
        passwordHash: hash.hash,
        algorithm: hash.algorithm
      });
      const membership = await createMembership(pool, {
        organizationId: org.id,
        personId: p.id,
        status: "active"
      });
      const role = await assignRole(pool, {
        organizationId: org.id,
        membershipId: membership.id,
        roleCode: "clinician"
      });
      await pool.query(
        "INSERT INTO nelyo_identity.contact_point(person_id,kind,value,verified) VALUES($1,'email',$2,true),($1,'email',$3,false)",
        [p.id, secondary, newAddress]
      );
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
      const dir = await mkdtemp(join(tmpdir(), "nelyo-staff-password-"));
      const file = join(dir, "auth-mail.jsonl");
      const env = {
        NELYO_LOCAL_STAFF_RECOVERY: "1",
        NELYO_LOCAL_STAFF_PASSWORD_RECOVERY: "1",
        NELYO_CLINICIAN_MFA_ENABLED: "1",
        NELYO_CLINICIAN_MFA_TENANT_ID: org.id,
        NELYO_CLINICIAN_MFA_KEY: key.toString("hex"),
        NELYO_SYNTHETIC_AUTH_MAIL_FILE: file,
        NELYO_PATIENT_EMAIL_ORIGIN: "http://127.0.0.1:4273"
      };
      const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
      Object.assign(process.env, env);
      let app: Awaited<ReturnType<typeof createNestApiApp>> | undefined;
      try {
        const svc = createClinicianMfaService(pool);
        app = await createNestApiApp();
        await app.init();
        const server = app.getHttpServer();
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const base =
          "http://127.0.0.1:" +
          (server.address() as AddressInfo).port +
          "/api/auth/staff-password-recovery/";
        {
          const available = await fetch(base + "clinician");
          expect(available.status).toBe(200);
          expect((await available.json()).data).toEqual({ enabled: true });
          expect((await fetch(base + "pharmacyOperations")).status).toBe(404);
          expect((await fetch(base + "unrecognized")).status).toBe(404);
        }

        const post = (action: string, body: unknown) =>
          fetch(base + "clinician/" + action, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body)
          });
        const step = Math.floor(Date.now() / 30000);
        const backup =
          mode === "backup"
            ? (
                await svc.recoveryCodes(
                  { accountId: account.id, sessionId: session.id },
                  password,
                  totpAtStep(seed, step)
                )
              )?.recoveryCodes
            : undefined;
        if (mode === "backup") expect(backup).toHaveLength(8);
        const code = backup?.[0] ?? totpAtStep(seed, step);
        const messages = async () => {
          try {
            return (await readFile(file, "utf8"))
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((x) => JSON.parse(x));
          } catch {
            return [];
          }
        };
        expect(await svc.requestPasswordRecovery(email, newAddress)).toEqual({ accepted: true });
        expect(
          await svc.requestPasswordRecovery(randomUUID() + "@example.invalid", secondary)
        ).toEqual({ accepted: true });
        expect(await messages()).toHaveLength(0);
        const requested = await post("request", { email, secondary });
        expect(requested.status).toBe(200);
        expect(requested.headers.get("cache-control")).toContain("no-store");
        expect((await requested.json()).data).toEqual({ accepted: true });
        expect(await svc.requestPasswordRecovery(email, secondary)).toEqual({ accepted: true });
        const mail = await messages();
        expect(mail).toHaveLength(1);
        expect(mail[0].to).toBe(secondary);
        expect(mail[0].template).toBe("staff-password-recovery");
        const expired = mail[0].verificationCode;
        await pool.query(
          "UPDATE nelyo_identity.staff_password_recovery SET expires_at=NOW()-INTERVAL '1 second' WHERE user_account_id=$1",
          [account.id]
        );
        expect(await svc.completePasswordRecovery(email, expired, code, next)).toBe(false);
        expect(await svc.requestPasswordRecovery(email, secondary)).toEqual({ accepted: true });
        const renewed = await messages();
        expect(renewed).toHaveLength(2);
        const token = renewed[1].verificationCode;
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(
          await svc.completePasswordRecovery(
            email,
            token,
            mode === "backup"
              ? randomBytes(16).toString("hex")
              : "000000" === code
                ? "000001"
                : "000000",
            next
          )
        ).toBe(false);
        expect(
          await svc.completePasswordRecovery(
            email,
            randomBytes(32).toString("base64url"),
            code,
            next
          )
        ).toBe(false);
        const result = await Promise.all([
          post("complete", { email, token, proof: code, password: next }),
          post("complete", { email, token, proof: code, password: next })
        ]);
        expect(result.map((r) => r.status).sort()).toEqual([200, 401]);
        const accepted = result.find((r) => r.ok)!;
        expect((await accepted.json()).data).toEqual({ changed: true });
        expect((await getSessionById(pool, session.id))?.status).toBe("revoked");
        expect(await svc.start(email, password)).toBeNull();
        const challenge = await svc.start(email, next);
        expect(challenge).not.toBeNull();
        const newSession = await svc.complete(
          challenge!,
          backup?.[1] ?? totpAtStep(seed, step + 1)
        );
        expect(newSession).not.toBeNull();
        if (backup) {
          const recovered = { accountId: account.id, sessionId: newSession! };
          expect((await svc.recoveryStatus(recovered))?.canReplace).toBe(true);
          // A fictional independent administrative re-enrollment invalidates earlier proof material.
          await pool.query(
            "UPDATE nelyo_identity.clinician_totp SET secret_box=$3,enrolled_at=NOW(),last_accepted_step=-1,failures=0,window_started_at=NULL WHERE user_account_id=$1 AND tenant_id=$2",
            [account.id, org.id, sealClinicianTotp(randomBytes(20), key, account.id, org.id)]
          );
          expect((await svc.recoveryStatus(recovered))?.canReplace).toBe(false);
          expect(await svc.recoverStart(recovered, next)).toBeNull();
          const stale = await svc.start(email, next);
          expect(stale).not.toBeNull();
          expect(await svc.complete(stale!, backup[2]!)).toBeNull();
        }

        await pool.query("UPDATE nelyo_tenancy.role_assignment SET status='revoked' WHERE id=$1", [
          role.id
        ]);
        expect(await svc.requestPasswordRecovery(email, secondary)).toEqual({ accepted: true });
        expect(await messages()).toHaveLength(2);
      } finally {
        await app?.close();
        for (const [k, v] of Object.entries(old))
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        await rm(dir, { recursive: true, force: true });
      }
    },
    30000
  );
});
