import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import {
  createDatabasePool,
  createSession,
  getSessionById,
  createPerson,
  createUserAccount,
  createOrganization,
  createMembership,
  assignRole
} from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createLocalWorkspaceSwitchService } from "../../apps/api/src/local-synthetic/workspace-switch-service.js";
const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("local real workspace context rotation", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("lists only active own memberships, requires elevated auth, rotates atomically and returns to personal without adding authority", async () => {
    const fixture = await pool.connect();
    try {
      const person = await createPerson(fixture, { displayName: "Synthetic Workspace Applicant" });
      const account = await createUserAccount(fixture, {
        personId: person.id,
        loginEmail: randomUUID() + "@example.invalid",
        status: "active"
      });
      await pool.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1",
        [account.id]
      );
      const possible = await createOrganization(fixture, {
        legalName: "Synthetic Active Organization",
        displayName: "Synthetic Active Organization",
        organizationType: "hospital",
        status: "active"
      });
      const foreign = await createOrganization(fixture, {
        legalName: "Synthetic Foreign Organization",
        displayName: "Synthetic Foreign Organization",
        organizationType: "hospital",
        status: "active"
      });
      const suspended = await createOrganization(fixture, {
        legalName: "Synthetic Suspended Organization",
        displayName: "Synthetic Suspended Organization",
        organizationType: "hospital",
        status: "suspended"
      });
      const active = await createMembership(fixture, {
        organizationId: possible.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(fixture, {
        organizationId: possible.id,
        membershipId: active.id,
        roleCode: "organization-admin"
      });
      const stopped = await createMembership(fixture, {
        organizationId: suspended.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(fixture, {
        organizationId: suspended.id,
        membershipId: stopped.id,
        roleCode: "organization-admin"
      });
      const expires = new Date(Date.now() + 3600_000).toISOString();
      const primary = await createSession(fixture, {
        userAccountId: account.id,
        expiresAtIso: expires,
        authLevel: "primary"
      });
      const elevated = await createSession(fixture, {
        userAccountId: account.id,
        expiresAtIso: expires,
        authLevel: "elevated"
      });
      const env = {
        ...process.env,
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_WORKSPACE_SWITCH: "1"
      };
      const svc = createLocalWorkspaceSwitchService(pool, env);
      const off = createLocalWorkspaceSwitchService(pool, {
        ...env,
        NELYO_LOCAL_WORKSPACE_SWITCH: "0"
      });
      const a = (id: string) => ({
        accountId: account.id,
        sessionId: id,
        actorRole: "patient",
        workspace: "personal",
        activeTenantId: null
      });
      const command = (targetTenantId: string | null) => ({
        targetTenantId,
        idempotencyKey: randomUUID()
      });
      expect(await off.options(a(primary.id))).toBeNull();
      const options = await svc.options(a(primary.id));
      expect(options?.options.map((o) => o.tenantRef)).toEqual([null, possible.id]);
      expect(options?.options.find((o) => o.tenantRef === possible.id)).toMatchObject({
        available: false,
        reason: "step-up-required"
      });
      expect(await svc.switchWorkspace(a(primary.id), command(possible.id))).toMatchObject({
        status: "denied"
      });
      expect(await svc.switchWorkspace(a(elevated.id), command(foreign.id))).toMatchObject({
        status: "denied"
      });
      expect(await svc.switchWorkspace(a(elevated.id), command(suspended.id))).toMatchObject({
        status: "denied"
      });
      expect(await svc.options({ ...a(elevated.id), accountId: foreign.id })).toBeNull();
      const changes = await Promise.all([
        svc.switchWorkspace(a(elevated.id), command(possible.id)),
        svc.switchWorkspace(a(elevated.id), command(possible.id))
      ]);
      expect(changes.map((x) => x?.status).sort()).toEqual(["denied", "switched"]);
      const result = changes.find((x) => x?.status === "switched");
      if (!result || result.status !== "switched") throw Error("missing switched session");
      expect(await getSessionById(fixture, elevated.id)).toMatchObject({ status: "revoked" });
      const next = await getSessionById(fixture, result.sessionId);
      expect(next).toMatchObject({
        userAccountId: account.id,
        activeTenantId: possible.id,
        authLevel: "elevated",
        expiresAtIso: expires,
        status: "active"
      });
      const context = await resolveActingContext(createPgActingContextPorts(pool), {
        accountId: account.id,
        sessionId: result.sessionId
      });
      expect(context).toMatchObject({
        workspace: "organization",
        activeTenantId: possible.id,
        persona: { actorRole: "organization-admin" }
      });
      const back = await svc.switchWorkspace(
        {
          accountId: account.id,
          sessionId: result.sessionId,
          actorRole: context.persona.actorRole,
          workspace: context.workspace,
          activeTenantId: context.activeTenantId
        },
        command(null)
      );
      expect(back?.status).toBe("switched");
      if (!back || back.status !== "switched") throw Error("missing personal return");
      expect(await getSessionById(fixture, result.sessionId)).toMatchObject({ status: "revoked" });
      const personal = await resolveActingContext(createPgActingContextPorts(pool), {
        accountId: account.id,
        sessionId: back.sessionId
      });
      expect(personal).toMatchObject({
        workspace: "personal",
        activeTenantId: null,
        persona: { actorRole: "patient" }
      });
      const audit = await pool.query(
        "SELECT safe_details FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND command_name='identity.synthetic-workspace.switch' AND outcome='committed'",
        [account.id]
      );
      expect(audit.rows).toHaveLength(2);
      expect(JSON.stringify(audit.rows)).not.toContain(result.sessionId);
      expect(JSON.stringify(audit.rows)).not.toContain(back.sessionId);
    } finally {
      fixture.release();
    }
  });

  it("exposes protected local HTTP options and exact context rotation with old credential denial", async () => {
    const client = await pool.connect();
    const old = process.env.NELYO_LOCAL_WORKSPACE_SWITCH;
    let app: Awaited<ReturnType<typeof createNestApiApp>> | undefined;
    try {
      process.env.NELYO_LOCAL_WORKSPACE_SWITCH = "1";
      const person = await createPerson(client, { displayName: "Synthetic HTTP Workspace" });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: randomUUID() + "@example.invalid",
        status: "active"
      });
      await client.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1",
        [account.id]
      );
      const org = await createOrganization(client, {
        legalName: "Synthetic HTTP Organization",
        displayName: "Synthetic HTTP Organization",
        organizationType: "hospital",
        status: "active"
      });
      const membership = await createMembership(client, {
        organizationId: org.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(client, {
        organizationId: org.id,
        membershipId: membership.id,
        roleCode: "organization-admin"
      });
      const session = await createSession(client, {
        userAccountId: account.id,
        expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
        authLevel: "elevated"
      });
      app = await createNestApiApp();
      await app.init();
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const call = (path: string, id?: string, body?: unknown) =>
        fetch(origin + path, {
          method: body === undefined ? "GET" : "POST",
          headers: { "content-type": "application/json", ...(id ? { "x-nelyo-session": id } : {}) },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
      expect((await call("/api/session/workspace-options")).status).toBe(401);
      const options = await call("/api/session/workspace-options", session.id);
      expect(options.status).toBe(200);
      expect(options.headers.get("cache-control")).toContain("no-store");
      expect(
        (await options.json()).data.options.some(
          (o: { tenantRef: string }) => o.tenantRef === org.id
        )
      ).toBe(true);
      expect(
        (
          await call("/api/session/workspace-switch", session.id, {
            targetTenantId: randomUUID(),
            idempotencyKey: randomUUID()
          })
        ).status
      ).toBe(403);
      expect(
        (
          await call("/api/session/workspace-switch", session.id, {
            targetTenantId: "invalid",
            idempotencyKey: randomUUID()
          })
        ).status
      ).toBe(400);
      const switched = await call("/api/session/workspace-switch", session.id, {
        targetTenantId: org.id,
        idempotencyKey: randomUUID()
      });
      expect(switched.status).toBe(200);
      const body = await switched.json();
      expect(body.data.status).toBe("switched");
      expect((await call("/api/session/context", session.id)).status).toBe(403);
      const ctx = await call("/api/session/context", body.data.sessionId);
      expect(ctx.status).toBe(200);
      expect((await ctx.json()).data).toMatchObject({
        workspace: "organization",
        activeTenantId: org.id
      });
    } finally {
      if (app) await app.close();
      client.release();
      if (old === undefined) delete process.env.NELYO_LOCAL_WORKSPACE_SWITCH;
      else process.env.NELYO_LOCAL_WORKSPACE_SWITCH = old;
    }
  });
});
