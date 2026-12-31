import { randomUUID, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  createPerson,
  createUserAccount,
  createOrganization,
  createMembership,
  assignRole,
  createSession,
  loadAvailabilitySlot,
  getOrganizationById,
  getMembershipById
} from "../../packages/database/src/index.js";
import { createClinicManagementService } from "../../apps/api/src/local-synthetic/clinic-management-service.js";
import {
  createPgActingContextPorts,
  resolveActingContext,
  type ActingContext
} from "../../apps/api/src/acting-context-resolver.js";

const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1";

describe.skipIf(!shouldRun)("synthetic partner clinic operations", () => {
  const pool = createDatabasePool();
  const orgs: string[] = [];
  const people: string[] = [];
  const accounts: string[] = [];
  const code = randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
  const fixture = { fixtureCode: "SYN-CLINIC-" + code, facilityCode: "FAC-MAIN" };
  const envKeys = [
    "NELYO_LOCAL_CLINIC_MANAGEMENT",
    "NELYO_LOCAL_OPERATOR_MFA",
    "NELYO_LOCAL_OPERATOR_TENANT",
    "NELYO_LOCAL_OPERATOR_MFA_KEY"
  ] as const;
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  let ctx: ActingContext,
    reviewerCtx: ActingContext,
    readonlyCtx: ActingContext,
    foreignCtx: ActingContext;
  let staffAccount: string, outsiderAccount: string, foreignClinic: string, operatorTenant: string;
  let service: ReturnType<typeof createClinicManagementService>;
  let clinicId: string,
    version = 1,
    assignmentId: string,
    membershipId: string,
    clinicianPersonId: string,
    bookedSlot: string,
    otherOpen: string;
  const record = (value: unknown) => {
    expect(value && typeof value === "object").toBeTruthy();
    return value as Record<string, unknown>;
  };
  async function personAccount(label: string) {
    const client = await pool.connect();
    try {
      const p = await createPerson(client, {
        displayName: "Synthetic Clinic " + label + " " + code
      });
      people.push(p.id);
      const a = await createUserAccount(client, {
        personId: p.id,
        loginEmail: p.id + "@example.invalid",
        status: "active"
      });
      accounts.push(a.id);
      return { personId: p.id, accountId: a.id };
    } finally {
      client.release();
    }
  }
  async function org(label: string) {
    const client = await pool.connect();
    try {
      const o = await createOrganization(client, {
        legalName: "Synthetic Clinic " + label + " " + code,
        displayName: "Synthetic " + label,
        organizationType: "hospital",
        status: "active"
      });
      orgs.push(o.id);
      return o.id;
    } finally {
      client.release();
    }
  }
  async function operator(tenant: string, label: string, capabilities: string[]) {
    const person = await personAccount(label);
    const client = await pool.connect();
    try {
      const membership = await createMembership(client, {
        organizationId: tenant,
        personId: person.personId,
        status: "active"
      });
      await assignRole(client, {
        organizationId: tenant,
        membershipId: membership.id,
        roleCode: "platform-admin"
      });
      const session = await createSession(client, {
        userAccountId: person.accountId,
        expiresAtIso: new Date(Date.now() + 600000).toISOString(),
        authLevel: "elevated",
        activeTenantId: tenant
      });
      for (const c of capabilities)
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
          [tenant, person.accountId, c]
        );
      return await resolveActingContext(createPgActingContextPorts(pool), {
        accountId: person.accountId,
        sessionId: session.id
      });
    } finally {
      client.release();
    }
  }
  beforeAll(async () => {
    operatorTenant = await org("Operator");
    const foreignTenant = await org("Foreign operator");
    foreignClinic = await org("Foreign clinic");
    await pool.query(
      "INSERT INTO nelyo_tenancy.synthetic_clinic_partner(organization_id,operator_tenant_id,fixture_code,state) VALUES($1,$2,$3,'active')",
      [foreignClinic, foreignTenant, "SYN-CLINIC-" + code]
    );
    process.env.NELYO_LOCAL_CLINIC_MANAGEMENT = "1";
    process.env.NELYO_LOCAL_OPERATOR_MFA = "1";
    process.env.NELYO_LOCAL_OPERATOR_TENANT = operatorTenant;
    process.env.NELYO_LOCAL_OPERATOR_MFA_KEY = randomBytes(32).toString("hex");
    ctx = await operator(operatorTenant, "operator", ["clinics.read", "clinics.manage"]);
    reviewerCtx = await operator(operatorTenant, "reviewer", ["clinics.read", "clinics.manage"]);
    readonlyCtx = await operator(operatorTenant, "viewer", ["clinics.read"]);
    foreignCtx = await operator(foreignTenant, "foreign", ["clinics.read", "clinics.manage"]);
    staffAccount = (await personAccount("staff")).accountId;
    outsiderAccount = foreignCtx.identity.accountId;
    service = createClinicManagementService(pool);
  });
  afterAll(async () => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    await pool.query(
      "DELETE FROM nelyo_foundation.transactional_outbox WHERE operation_tag='clinic-open-slot' AND payload_json->>'organizationRef'=ANY($1::text[])",
      [orgs]
    );
    await pool.query(
      "DELETE FROM nelyo_foundation.audit_event WHERE command_name LIKE 'operations.synthetic-clinic.%' AND actor_account_ref=ANY($1::text[])",
      [accounts]
    );
    await pool.query(
      "DELETE FROM nelyo_appointment.availability_slot WHERE organization_ref=ANY($1::uuid[])",
      [orgs]
    );
    // No PHI, visits, or real fixtures touched. Remove only this test's refs.
    await pool.query(
      "DELETE FROM nelyo_tenancy.synthetic_clinic_facility_review WHERE organization_id=ANY($1::uuid[])",
      [orgs]
    );
    await pool.query(
      "DELETE FROM nelyo_tenancy.synthetic_clinic_staff WHERE organization_id=ANY($1::uuid[])",
      [orgs]
    );
    await pool.query(
      "DELETE FROM nelyo_tenancy.synthetic_clinic_partner WHERE organization_id=ANY($1::uuid[])",
      [orgs]
    );
    await pool.query(
      "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE account_id=ANY($1::uuid[])",
      [accounts]
    );
    await pool.query(
      "DELETE FROM nelyo_tenancy.role_assignment WHERE organization_id=ANY($1::uuid[])",
      [orgs]
    );
    await pool.query(
      "DELETE FROM nelyo_tenancy.organization_membership WHERE organization_id=ANY($1::uuid[])",
      [orgs]
    );
    await pool.query("DELETE FROM nelyo_tenancy.facility WHERE organization_id=ANY($1::uuid[])", [
      orgs
    ]);
    await pool.query("DELETE FROM nelyo_identity.session WHERE user_account_id=ANY($1::uuid[])", [
      accounts
    ]);
    await pool.query("DELETE FROM nelyo_identity.user_account WHERE id=ANY($1::uuid[])", [
      accounts
    ]);
    await pool.query("DELETE FROM nelyo_identity.person WHERE id=ANY($1::uuid[])", [people]);
    await pool.query("DELETE FROM nelyo_tenancy.organization WHERE id=ANY($1::uuid[])", [orgs]);
    await pool.end();
  });

  it("requires local feature, elevated scoped operator and granular capability", async () => {
    expect(await service.list(foreignCtx)).toBeNull();
    expect(await service.create(readonlyCtx, fixture)).toBeNull();
    expect(await service.create({ ...ctx, authLevel: "primary" }, fixture)).toBeNull();
    expect(
      await service.create(
        { ...ctx, persona: { ...ctx.persona, actorRoles: ["clinician"] } },
        fixture
      )
    ).toBeNull();
    expect(await service.detail(ctx, foreignClinic)).toBeNull();
    expect(await service.change(ctx, foreignClinic, { action: "suspend", version: 1 })).toBeNull();
    expect(await service.create(ctx, { ...fixture, organizationId: foreignClinic })).toBe(
      "invalid"
    );
    process.env.NELYO_LOCAL_CLINIC_MANAGEMENT = "0";
    expect(await createClinicManagementService(pool).list(ctx)).toBeNull();
    process.env.NELYO_LOCAL_CLINIC_MANAGEMENT = "1";
  });
  it("registers a pending inactive core organization + facility only once concurrently", async () => {
    const results = await Promise.all([service.create(ctx, fixture), service.create(ctx, fixture)]);
    expect(results.filter((r) => r === "conflict")).toHaveLength(1);
    const created = record(results.find((r) => r !== "conflict"));
    clinicId = String(created.id);
    orgs.push(clinicId);
    expect(created.state).toBe("pending");
    expect(created.version).toBe(1);
    const client = await pool.connect();
    try {
      expect((await getOrganizationById(client, clinicId))?.status).toBe("suspended");
    } finally {
      client.release();
    }
    const detail = await service.detail(readonlyCtx, clinicId);
    expect(detail?.facilities).toHaveLength(1);
    expect((await service.list(ctx))?.map((r) => r.id)).toEqual([clinicId]);
    expect(
      await service.change(ctx, clinicId, {
        action: "add-facility",
        version: 1,
        facilityCode: "FAC-SECOND"
      })
    ).toBe("conflict");
  });
  it("activates via versioned command, adds facility, prevents stale and duplicate mutations", async () => {
    expect(await service.change(ctx, clinicId, { action: "activate", version })).toBe("conflict");
    const results = await Promise.all([
      service.change(reviewerCtx, clinicId, { action: "activate", version }),
      service.change(reviewerCtx, clinicId, { action: "activate", version })
    ]);
    expect(results.filter((r) => r === "conflict")).toHaveLength(1);
    version = Number(record(results.find((r) => r !== "conflict")).version);
    expect(version).toBe(2);
    expect((await service.detail(ctx, clinicId))?.reviewedAt).toBeInstanceOf(Date);
    const added = record(
      await service.change(ctx, clinicId, {
        action: "add-facility",
        version,
        facilityCode: "FAC-SECOND"
      })
    );
    version = Number(added.version);
    expect(
      await service.change(ctx, clinicId, {
        action: "add-facility",
        version,
        facilityCode: "FAC-SECOND"
      })
    ).toBe("conflict");
    expect((await service.detail(ctx, clinicId))?.facilities).toHaveLength(2);
    const site = String(added.facilityId);
    expect((await service.detail(ctx, clinicId))?.facilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: site, status: "suspended", reviewState: "pending" })
      ])
    );
    expect(
      await service.change(ctx, clinicId, {
        action: "activate-facility",
        version,
        facilityId: site
      })
    ).toBe("conflict");
    version = Number(
      record(
        await service.change(reviewerCtx, clinicId, {
          action: "activate-facility",
          version,
          facilityId: site
        })
      ).version
    );
    expect((await service.detail(ctx, clinicId))?.facilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: site, status: "active", reviewState: "active" })
      ])
    );
    expect(
      await service.change(reviewerCtx, clinicId, {
        action: "suspend-facility",
        version: version - 1,
        facilityId: site
      })
    ).toBe("conflict");
    version = Number(
      record(
        await service.change(ctx, clinicId, {
          action: "suspend-facility",
          version,
          facilityId: site
        })
      ).version
    );
    expect((await service.detail(ctx, clinicId))?.facilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: site, status: "suspended", reviewState: "suspended" })
      ])
    );
    expect(
      await service.change(ctx, clinicId, {
        action: "activate-facility",
        version,
        facilityId: site
      })
    ).toBe("conflict");
    version = Number(
      record(
        await service.change(reviewerCtx, clinicId, {
          action: "activate-facility",
          version,
          facilityId: site
        })
      ).version
    );
  });
  it("only assigns a least-scoped admin role to a synthetic unassigned staff fixture; manages status", async () => {
    expect(
      await service.change(ctx, clinicId, {
        action: "assign-admin",
        version,
        accountId: outsiderAccount
      })
    ).toBeNull();
    expect(
      await service.change(ctx, clinicId, {
        action: "assign-admin",
        version,
        accountId: ctx.identity.accountId
      })
    ).toBeNull();
    expect(
      await service.change(ctx, clinicId, {
        action: "assign-admin",
        version,
        accountId: staffAccount,
        roleCode: "platform-admin"
      })
    ).toBe("invalid");
    const assigned = record(
      await service.change(ctx, clinicId, {
        action: "assign-admin",
        version,
        accountId: staffAccount
      })
    );
    version = Number(assigned.version);
    assignmentId = String(assigned.assignmentId);
    membershipId = String(assigned.membershipId);
    const detail = await service.detail(ctx, clinicId);
    expect(detail?.staff).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          assignmentId,
          role: "organization-admin",
          roleStatus: "active",
          managed: true
        })
      ])
    );
    const authClient = await pool.connect();
    const expiresAtIso = new Date(Date.now() + 600000).toISOString();
    const clinicSession = await createSession(authClient, {
      userAccountId: staffAccount,
      activeTenantId: clinicId,
      authLevel: "elevated",
      expiresAtIso
    });
    const personalSession = await createSession(authClient, {
      userAccountId: staffAccount,
      authLevel: "elevated",
      expiresAtIso
    });
    authClient.release();
    const suspended = record(
      await service.change(ctx, clinicId, { action: "suspend-admin", version, assignmentId })
    );
    expect(suspended.revokedSessions).toBe(1);
    expect(
      (
        await pool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [
          clinicSession.id
        ])
      ).rows[0].status
    ).toBe("revoked");
    expect(
      (
        await pool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [
          personalSession.id
        ])
      ).rows[0].status
    ).toBe("active");
    version = Number(suspended.version);
    const client = await pool.connect();
    try {
      expect((await getMembershipById(client, membershipId))?.status).toBe("suspended");
    } finally {
      client.release();
    }
    version = Number(
      record(
        await service.change(ctx, clinicId, { action: "reactivate-admin", version, assignmentId })
      ).version
    );
    expect((await service.detail(ctx, clinicId))?.staff).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assignmentId, roleStatus: "active", membershipStatus: "active" })
      ])
    );
  });
  it("requires active clinic and clinician membership; uses canonical slot and transaction/outbox", async () => {
    const clinician = await personAccount("Clinician");
    clinicianPersonId = clinician.personId;
    const client = await pool.connect();
    try {
      const membership = await createMembership(client, {
        organizationId: clinicId,
        personId: clinician.personId,
        status: "active"
      });
      await assignRole(client, {
        organizationId: clinicId,
        membershipId: membership.id,
        roleCode: "clinician"
      });
    } finally {
      client.release();
    }
    const start = Date.now() + 86400000;
    const win = (offset: number) => ({
      startAt: new Date(start + offset).toISOString(),
      endAt: new Date(start + offset + 1800000).toISOString()
    });
    const window = win(0);
    expect(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId: foreignCtx.identity.personId,
        ...window
      })
    ).toBeNull();
    const first = record(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId,
        ...window
      })
    );
    version = Number(first.version);
    bookedSlot = String(first.slotId);
    expect(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId,
        ...win(1000)
      })
    ).toBe("conflict");
    const second = record(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId,
        ...win(3600000)
      })
    );
    version = Number(second.version);
    otherOpen = String(second.slotId);
    expect(
      await service.change(ctx, clinicId, { action: "close-slot", version, slotId: randomUUID() })
    ).toBeNull();
    // Model a previously booked slot; close/suspend operations cannot cancel it.
    await pool.query(
      "UPDATE nelyo_appointment.availability_slot SET status='booked' WHERE slot_id=$1 AND organization_ref=$2",
      [bookedSlot, clinicId]
    );
    expect(
      await service.change(ctx, clinicId, { action: "close-slot", version, slotId: bookedSlot })
    ).toBe("conflict");
    const third = record(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId,
        ...win(7200000)
      })
    );
    version = Number(third.version);
    const closed = record(
      await service.change(ctx, clinicId, { action: "close-slot", version, slotId: third.slotId })
    );
    version = Number(closed.version);
    const client2 = await pool.connect();
    try {
      expect((await loadAvailabilitySlot(client2, String(third.slotId)))?.status).toBe("closed");
    } finally {
      client2.release();
    }
  });
  it("suspends the clinic atomically, closes open but not booked slots; audit records metadata only", async () => {
    const client1 = await pool.connect();
    const session = await createSession(client1, {
      userAccountId: staffAccount,
      activeTenantId: clinicId,
      expiresAtIso: new Date(Date.now() + 600000).toISOString(),
      authLevel: "elevated"
    });
    client1.release();
    const result = record(await service.change(ctx, clinicId, { action: "suspend", version }));
    expect(result.revokedSessions).toBe(1);
    expect(
      (await pool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [session.id]))
        .rows[0].status
    ).toBe("revoked");
    version = Number(result.version);
    expect(result.state).toBe("suspended");
    expect(result.closedSlots).toBe(1);
    const client = await pool.connect();
    try {
      expect((await getOrganizationById(client, clinicId))?.status).toBe("suspended");
      expect((await loadAvailabilitySlot(client, bookedSlot))?.status).toBe("booked");
      expect((await loadAvailabilitySlot(client, otherOpen))?.status).toBe("closed");
    } finally {
      client.release();
    }
    const audit = (
      await pool.query(
        "SELECT actor_account_ref,tenant_ref,command_name,outcome,safe_details FROM nelyo_foundation.audit_event WHERE command_name LIKE 'operations.synthetic-clinic.%' AND tenant_ref=$1 AND actor_account_ref=ANY($2::text[])",
        [operatorTenant, [ctx.identity.accountId, reviewerCtx.identity.accountId]]
      )
    ).rows;
    expect(audit.filter((r) => r.outcome === "committed")).toHaveLength(14);
    expect(
      audit.filter(
        (r) =>
          r.outcome === "committed" &&
          r.command_name === "operations.synthetic-clinic.activate-facility"
      )
    ).toHaveLength(2);
    expect(
      audit.filter(
        (r) =>
          r.outcome === "committed" &&
          r.command_name === "operations.synthetic-clinic.suspend-facility"
      )
    ).toHaveLength(1);
    expect(
      audit.some(
        (r) =>
          r.command_name === "operations.synthetic-clinic.suspend" &&
          r.safe_details.closedSlots === 1
      )
    ).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("@example.invalid");
    const outbox = await pool.query(
      "SELECT event_type,payload_json FROM nelyo_foundation.transactional_outbox WHERE event_type='AppointmentSlotOpened' AND payload_json->>'organizationRef'=$1",
      [clinicId]
    );
    expect(outbox.rows).toHaveLength(3);
    expect(outbox.rows.every((row) => row.payload_json.organizationRef === clinicId)).toBe(true);
    expect(
      await service.change(ctx, clinicId, {
        action: "open-slot",
        version,
        clinicianPersonId,
        startAt: new Date(Date.now() + 86400000 * 2).toISOString(),
        endAt: new Date(Date.now() + 86400000 * 2 + 1800000).toISOString()
      })
    ).toBe("conflict");
    await pool.query(
      "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE account_id=$1 AND capability='clinics.manage'",
      [ctx.identity.accountId]
    );
    expect(await service.change(ctx, clinicId, { action: "activate", version })).toBeNull();
    expect((await service.detail(ctx, clinicId))?.state).toBe("suspended");
  });
  it("enforces authenticated controller HTTP semantics for clinic operations", async () => {
    // Earlier service tests revoked manage; reinstate only this test fixture grant.
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,'clinics.manage')",
      [operatorTenant, ctx.identity.accountId]
    );
    const app = await createNestApiApp();
    try {
      await app.init();
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const port = (server.address() as AddressInfo).port;
      const url = "http://127.0.0.1:" + port + "/api/local-clinic-management";
      async function request(path: string, actor?: string, body?: unknown) {
        return fetch(url + path, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(actor ? { "x-nelyo-session": actor } : {}),
            ...(body === undefined ? {} : { "content-type": "application/json" })
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
      }
      const primaryClient = await pool.connect();
      const primary = await createSession(primaryClient, {
        userAccountId: ctx.identity.accountId,
        activeTenantId: operatorTenant,
        authLevel: "primary",
        expiresAtIso: new Date(Date.now() + 600000).toISOString()
      });
      primaryClient.release();
      expect((await request("")).status).toBe(401);
      expect((await request("", primary.id)).status).toBe(401);
      expect((await request("", foreignCtx.sessionId)).status).toBe(404);
      const list = await request("", readonlyCtx.sessionId);
      expect(list.status).toBe(200);
      expect(list.headers.get("cache-control")).toBe("no-store");
      const listData = await list.json();
      expect(listData.data.map((row: { id: string }) => row.id)).toEqual([clinicId]);
      const foreign = await request("/" + foreignClinic, ctx.sessionId);
      const nonexistent = await request("/" + randomUUID(), ctx.sessionId);
      expect(foreign.status).toBe(404);
      expect(nonexistent.status).toBe(404);
      const httpFixture = {
        fixtureCode: "SYN-CLINIC-HTTP" + code.slice(0, 8),
        facilityCode: "FAC-HTTP"
      };
      expect((await request("", readonlyCtx.sessionId, httpFixture)).status).toBe(404);
      expect(
        (await request("", ctx.sessionId, { ...httpFixture, role: "platform-admin" })).status
      ).toBe(400);
      const create = await request("", ctx.sessionId, httpFixture);
      expect(create.status).toBe(201);
      const created = (await create.json()).data;
      orgs.push(created.id);
      expect(created).toMatchObject({ state: "pending", version: 1 });
      expect(
        (await request("/" + created.id, ctx.sessionId, { action: "activate", version: 1 })).status
      ).toBe(409);
      const activate = await request("/" + created.id, reviewerCtx.sessionId, {
        action: "activate",
        version: 1
      });
      expect(activate.status).toBe(200);
      expect((await activate.json()).data.state).toBe("active");
      expect(
        (await request("/" + created.id, ctx.sessionId, { action: "activate", version: 1 })).status
      ).toBe(409);
      const detail = await request("/" + created.id, readonlyCtx.sessionId);
      expect(detail.status).toBe(200);
      expect((await detail.json()).data).toMatchObject({
        state: "active",
        version: 2,
        facilities: [expect.objectContaining({ displayName: "Synthetic FAC-HTTP" })]
      });
      expect(
        (await request("/" + foreignClinic, ctx.sessionId, { action: "suspend", version: 1 }))
          .status
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
});
