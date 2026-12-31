import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import {
  createDatabasePool,
  createPerson,
  createUserAccount,
  createOrganization,
  createFacility,
  createMembership,
  assignRole,
  createSession,
  updateMembershipStatus
} from "../../packages/database/src/index.js";
import { createLocalOrganizationOverviewService } from "../../apps/api/src/local-synthetic/organization-overview-service.js";
const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("synthetic authorized organization home", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("returns only current valid elevated tenant and the caller's verified facility scope", async () => {
    const c = await pool.connect();
    try {
      const org = await createOrganization(c, {
        legalName: "Synthetic scope organization",
        displayName: "Synthetic scope organization",
        organizationType: "hospital",
        status: "active"
      });
      const foreign = await createOrganization(c, {
        legalName: "Foreign scope organization",
        displayName: "Foreign scope organization",
        organizationType: "hospital",
        status: "active"
      });
      const first = await createFacility(c, {
        organizationId: org.id,
        displayName: "Synthetic first site",
        status: "active"
      });
      const second = await createFacility(c, {
        organizationId: org.id,
        displayName: "Synthetic second site",
        status: "active"
      });
      await createFacility(c, {
        organizationId: org.id,
        displayName: "Synthetic suspended site",
        status: "suspended"
      });
      await createFacility(c, {
        organizationId: foreign.id,
        displayName: "Foreign site",
        status: "active"
      });
      async function member(role: string, facilityId?: string, tenant = org.id) {
        const p = await createPerson(c, { displayName: "Synthetic Org review" });
        const a = await createUserAccount(c, {
          personId: p.id,
          loginEmail: randomUUID() + "@example.invalid",
          status: "active"
        });
        const m = await createMembership(c, {
          organizationId: tenant,
          personId: p.id,
          status: "active"
        });
        await assignRole(c, {
          organizationId: tenant,
          membershipId: m.id,
          roleCode: role,
          facilityId
        });
        return { a, m };
      }
      const admin = await member("organization-admin"),
        staff = await member("clinician", first.id),
        outside = await member("organization-admin", undefined, foreign.id);
      const expiry = new Date(Date.now() + 3600000).toISOString();
      const current = await createSession(c, {
        userAccountId: admin.a.id,
        activeTenantId: org.id,
        authLevel: "elevated",
        expiresAtIso: expiry
      });
      const limited = await createSession(c, {
        userAccountId: staff.a.id,
        activeTenantId: org.id,
        authLevel: "elevated",
        expiresAtIso: expiry
      });
      const wrong = await createSession(c, {
        userAccountId: outside.a.id,
        activeTenantId: org.id,
        authLevel: "elevated",
        expiresAtIso: expiry
      });
      const primary = await createSession(c, {
        userAccountId: admin.a.id,
        activeTenantId: org.id,
        expiresAtIso: expiry
      });
      const personal = await createSession(c, {
        userAccountId: admin.a.id,
        authLevel: "elevated",
        expiresAtIso: expiry
      });
      const env = { NELYO_DEPLOYMENT_ENV: "local", NELYO_LOCAL_ORGANIZATION_OVERVIEW: "1" };
      const svc = createLocalOrganizationOverviewService(pool, env);
      const read = (accountId: string, sessionId: string) => svc.overview({ accountId, sessionId });
      expect(
        await createLocalOrganizationOverviewService(pool, {
          ...env,
          NELYO_LOCAL_ORGANIZATION_OVERVIEW: "0"
        }).overview({ accountId: admin.a.id, sessionId: current.id })
      ).toBeNull();
      const full = await read(admin.a.id, current.id);
      expect(full?.organizationLabel).toBe(org.displayName);
      expect(full?.roles).toEqual(["organization-admin"]);
      expect(full?.facilities.map((x) => x.label).sort()).toEqual(
        [first.displayName, second.displayName].sort()
      );
      const narrow = await read(staff.a.id, limited.id);
      expect(narrow?.facilities.map((x) => x.label)).toEqual([first.displayName]);
      for (const id of [org.id, foreign.id, first.id, second.id, current.id])
        expect(JSON.stringify(full)).not.toContain(id);
      expect(await read(outside.a.id, wrong.id)).toBeNull();
      expect(await read(admin.a.id, primary.id)).toBeNull();
      expect(await read(admin.a.id, personal.id)).toBeNull();
      expect(await read(staff.a.id, current.id)).toBeNull();
      await updateMembershipStatus(c, staff.m.id, "suspended");
      expect(await read(staff.a.id, limited.id)).toBeNull();
    } finally {
      c.release();
    }
  });
  it("protects the actual overview route and denies it immediately after membership revocation", async () => {
    const c = await pool.connect();
    let app: Awaited<ReturnType<typeof createNestApiApp>> | undefined;
    const previous = process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW;
    try {
      process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW = "1";
      const org = await createOrganization(c, {
        legalName: "Synthetic HTTP org",
        displayName: "Synthetic HTTP org",
        organizationType: "hospital",
        status: "active"
      });
      const person = await createPerson(c, { displayName: "Synthetic HTTP membership" });
      const account = await createUserAccount(c, {
        personId: person.id,
        loginEmail: randomUUID() + "@example.invalid",
        status: "active"
      });
      const membership = await createMembership(c, {
        organizationId: org.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(c, {
        organizationId: org.id,
        membershipId: membership.id,
        roleCode: "organization-admin"
      });
      const session = await createSession(c, {
        userAccountId: account.id,
        activeTenantId: org.id,
        authLevel: "elevated",
        expiresAtIso: new Date(Date.now() + 3600000).toISOString()
      });
      app = await createNestApiApp();
      await app.init();
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const url =
        "http://127.0.0.1:" +
        (server.address() as AddressInfo).port +
        "/api/session/organization-overview";
      expect((await fetch(url)).status).toBe(401);
      const read = () => fetch(url, { headers: { "x-nelyo-session": session.id } });
      const result = await read();
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toContain("no-store");
      const data = await result.json();
      expect(data.data.organizationLabel).toBe(org.displayName);
      expect(data.data.facilities).toEqual([]);
      expect(JSON.stringify(data)).not.toContain(session.id);
      await updateMembershipStatus(c, membership.id, "suspended");
      expect((await read()).ok).toBe(false);
    } finally {
      await app?.close();
      c.release();
      if (previous === undefined) delete process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW;
      else process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW = previous;
    }
  });
});
