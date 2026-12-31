import { afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDatabasePool,
  createPerson,
  createUserAccount,
  createSession,
  createPasswordCredential,
  listContactPoints,
  createOrganization,
  createMembership,
  assignRole
} from "../../packages/database/src/index.js";
import { hashPassword } from "../../apps/api/src/password-hashing.js";
import { createLocalContactVerificationService } from "../../apps/api/src/local-synthetic/contact-verification-service.js";
const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("synthetic own-account secondary email verification", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("verifies a professional secondary email using scoped current-password proof and a synthetic mail code", async () => {
    const temp = await mkdtemp(join(tmpdir(), "nelyo-staff-contact-"));
    try {
      const file = join(temp, "staff-mail.jsonl");
      const person = await createPerson(pool, { displayName: "Synthetic Staff" });
      const account = await createUserAccount(pool, {
        personId: person.id,
        loginEmail: randomUUID() + "@example.invalid",
        status: "active"
      });
      const org = await createOrganization(pool, {
        legalName: "Synthetic Staff Contact Org",
        displayName: "Synthetic Staff Contact Org",
        organizationType: "hospital",
        status: "active"
      });
      const membership = await createMembership(pool, {
        organizationId: org.id,
        personId: person.id,
        status: "active"
      });
      const role = await assignRole(pool, {
        organizationId: org.id,
        membershipId: membership.id,
        roleCode: "clinician"
      });
      const password = "Synthetic-" + randomUUID() + "!";
      const hashed = await hashPassword(password);
      await createPasswordCredential(pool, {
        userAccountId: account.id,
        passwordHash: hashed.hash,
        algorithm: hashed.algorithm
      });
      const session = await createSession(pool, {
        userAccountId: account.id,
        activeTenantId: org.id,
        authLevel: "elevated",
        expiresAtIso: new Date(Date.now() + 3600000).toISOString()
      });
      const scope = {
        accountId: account.id,
        sessionId: session.id,
        staff: { tenantId: org.id, role: "clinician" }
      };
      const svc = createLocalContactVerificationService(pool, {
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_ACCOUNT_SETTINGS: "1",
        NELYO_SYNTHETIC_AUTH_MAIL_FILE: file,
        NELYO_PATIENT_EMAIL_ORIGIN: "http://127.0.0.1:4273"
      });
      const email = randomUUID() + "@example.invalid";
      expect(await svc.status({ accountId: account.id, sessionId: session.id })).toBeNull();
      expect(await svc.start(scope, email, "wrong-password")).toEqual({ status: "denied" });
      expect(await svc.start(scope, email, password)).toEqual({ status: "accepted" });
      const entry = JSON.parse((await readFile(file, "utf8")).trim());
      expect(entry).toMatchObject({
        to: email,
        template: "verify-staff-secondary-contact",
        verificationCode: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)
      });
      expect(entry.actionUrl).toBeUndefined();
      expect(
        await svc.verify(
          { ...scope, staff: { tenantId: randomUUID(), role: "clinician" } },
          entry.verificationCode
        )
      ).toEqual({ status: "denied" });
      expect(await svc.verify(scope, entry.verificationCode)).toEqual({ status: "verified" });
      expect(await svc.verify(scope, entry.verificationCode)).toEqual({ status: "denied" });
      expect(await listContactPoints(pool, person.id)).toEqual([
        expect.objectContaining({ kind: "email", value: email, verified: true })
      ]);
      const saved = (
        await pool.query("SELECT login_email FROM nelyo_identity.user_account WHERE id=$1", [
          account.id
        ])
      ).rows[0];
      expect(saved.login_email).toBe(account.loginEmail);
      await pool.query("UPDATE nelyo_tenancy.role_assignment SET status='revoked' WHERE id=$1", [
        role.id
      ]);
      expect(await svc.status(scope)).toBeNull();
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
  it("binds proof to the authenticated account and expiry; does not change login or clinical identity", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "nelyo-contact-test-"));
    const password = "Fictional-" + randomUUID() + "!",
      credential = await hashPassword(password),
      file = join(tmp, "mail.jsonl");
    try {
      async function fixture() {
        const person = await createPerson(pool, { displayName: "Synthetic contact fixture" });
        const account = await createUserAccount(pool, {
          personId: person.id,
          loginEmail: randomUUID() + "@example.invalid",
          status: "active"
        });
        await pool.query(
          "UPDATE nelyo_identity.user_account SET patient_self_service=true,email_activated_at=NOW() WHERE id=$1",
          [account.id]
        );
        await createPasswordCredential(pool, {
          userAccountId: account.id,
          passwordHash: credential.hash,
          algorithm: credential.algorithm
        });
        const session = await createSession(pool, {
          userAccountId: account.id,
          expiresAtIso: new Date(Date.now() + 3600000).toISOString()
        });
        return { person, account, scope: { accountId: account.id, sessionId: session.id } };
      }
      const own = await fixture(),
        foreign = await fixture(),
        secondary = randomUUID() + "@example.invalid";
      const env = {
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_ACCOUNT_SETTINGS: "1",
        NELYO_SYNTHETIC_AUTH_MAIL_FILE: file,
        NELYO_PATIENT_EMAIL_ORIGIN: "http://127.0.0.1:4001"
      };
      const svc = createLocalContactVerificationService(pool, env);
      expect(
        await createLocalContactVerificationService(pool, {
          ...env,
          NELYO_LOCAL_ACCOUNT_SETTINGS: "0"
        }).status(own.scope)
      ).toBeNull();
      expect(await svc.start(own.scope, "not-local@example.com", password)).toEqual({
        status: "denied"
      });
      expect(await svc.start(own.scope, secondary, "wrong")).toEqual({ status: "denied" });
      expect(await svc.start(own.scope, secondary, password)).toEqual({ status: "accepted" });
      const entry = JSON.parse((await readFile(file, "utf8")).trim().split("\n").at(-1)!);
      const token = new URLSearchParams(new URL(entry.actionUrl).hash.slice(1)).get("contactToken");
      expect(entry.to).toBe(secondary);
      expect(await svc.status(own.scope)).toMatchObject({ pending: { email: secondary } });
      expect(await svc.verify(foreign.scope, token)).toEqual({ status: "denied" });
      expect(await svc.verify(own.scope, token)).toEqual({ status: "verified" });
      expect(await svc.verify(own.scope, token)).toEqual({ status: "denied" });
      expect(await listContactPoints(pool, own.person.id)).toEqual([
        expect.objectContaining({ kind: "email", value: secondary, verified: true })
      ]);
      expect(await listContactPoints(pool, foreign.person.id)).toEqual([]);
      const a = (
        await pool.query(
          "SELECT login_email,identity_verified_at FROM nelyo_identity.user_account WHERE id=$1",
          [own.account.id]
        )
      ).rows[0];
      expect(a.login_email).toBe(own.account.loginEmail);
      expect(a.identity_verified_at).toBeNull();
      await pool.query(
        "UPDATE nelyo_identity.local_contact_verification SET issued_at=NOW()-INTERVAL '3 minutes' WHERE account_id=$1",
        [own.account.id]
      );
      const another = randomUUID() + "@example.invalid";
      expect(await svc.start(own.scope, another, password)).toEqual({ status: "accepted" });
      const second = JSON.parse((await readFile(file, "utf8")).trim().split("\n").at(-1)!);
      const secondToken = new URLSearchParams(new URL(second.actionUrl).hash.slice(1)).get(
        "contactToken"
      );
      await pool.query(
        "UPDATE nelyo_identity.local_contact_verification SET issued_at=NOW()-INTERVAL '3 minutes',expires_at=NOW()-INTERVAL '1 second' WHERE account_id=$1",
        [own.account.id]
      );
      expect(await svc.verify(own.scope, secondToken)).toEqual({ status: "denied" });
      expect(await svc.status(own.scope)).toEqual({ pending: null });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
