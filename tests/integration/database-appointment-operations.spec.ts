import { randomUUID, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  createOrganization,
  createPerson,
  createUserAccount,
  createMembership,
  assignRole,
  createSession,
  insertAppointment,
  insertAvailabilitySlot,
  transitionSlotStatusIf,
  loadAppointment,
  loadAvailabilitySlot
} from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext,
  type ActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createAppointmentOperationsService } from "../../apps/api/src/local-synthetic/appointment-operations-service.js";
import {
  createPgAppointmentServiceDeps,
  bookAppointment,
  cancelAppointment
} from "../../apps/api/src/appointment-service.js";
import { createPortalVisitService } from "../../apps/api/src/portal-visit-service.js";
import {
  createPgConsentServiceDeps,
  grantConsent,
  withdrawConsent
} from "../../apps/api/src/consent-service.js";

const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "");

describe.skipIf(!shouldRun)("local appointment operations, real PostgreSQL", () => {
  const pool = createDatabasePool();
  const ops = createAppointmentOperationsService(pool);
  const ports = createPgActingContextPorts(pool);
  const consent = createPgConsentServiceDeps(pool);
  const envKeys = [
    "NELYO_LOCAL_CARE_JOURNEY_TENANT",
    "NELYO_LOCAL_OPERATOR_TENANT",
    "NELYO_LOCAL_OPERATOR_MFA",
    "NELYO_LOCAL_OPERATOR_MFA_KEY",
    "NELYO_CLINICIAN_MFA_ENABLED",
    "NELYO_CLINICIAN_MFA_TENANT_ID",
    "NELYO_CLINICIAN_MFA_KEY"
  ] as const;
  const former = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  const id = () => randomUUID();
  const tag = () => ({
    requestId: id(),
    correlationId: id(),
    idempotencyKey: id(),
    operationTag: "synthetic-appointment-test"
  });
  const actor = (ctx: ActingContext) => ({
    accountRef: ctx.identity.accountId,
    personaKind: ctx.persona.kind,
    actorRole: ctx.persona.actorRole,
    tenantRef: ctx.activeTenantId
  });
  let patient: ActingContext,
    otherPatient: ActingContext,
    clinician: ActingContext,
    otherClinician: ActingContext;
  let operator: ActingContext,
    readOnly: ActingContext,
    care: string,
    opTenant: string,
    otherTenant: string;
  const secretMarker = "SYNTHETIC RESTRICTED TEXT " + randomUUID();
  const appointmentIds: string[] = [];
  const asyncClient = async <T>(f: (client: Parameters<typeof createPerson>[0]) => Promise<T>) => {
    const client = await pool.connect();
    try {
      return await f(client);
    } finally {
      client.release();
    }
  };
  async function account(
    role?: "clinician" | "platform-admin",
    tenant?: string,
    level: "primary" | "elevated" = "primary"
  ) {
    const { account, session } = await asyncClient(async (client) => {
      const person = await createPerson(client, { displayName: "Synthetic Appointment Fixture" });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: `appointment-${id()}@example.invalid`,
        status: "active"
      });
      if (role && tenant) {
        const member = await createMembership(client, {
          personId: person.id,
          organizationId: tenant,
          status: "active"
        });
        await assignRole(client, {
          membershipId: member.id,
          organizationId: tenant,
          roleCode: role
        });
      } else {
        await client.query(
          "UPDATE nelyo_identity.user_account SET email_activated_at=NOW(),identity_verified_at=NOW() WHERE id=$1",
          [account.id]
        );
      }
      const session = await createSession(client, {
        userAccountId: account.id,
        activeTenantId: tenant,
        authLevel: level,
        expiresAtIso: new Date(Date.now() + 3600000).toISOString()
      });
      return { account, session };
    });
    return resolveActingContext(ports, { accountId: account.id, sessionId: session.id });
  }
  const date = (deltaMs: number) => new Date(Date.now() + deltaMs).toISOString();
  const hour = 3600000;
  async function slot(tenant: string, assigned: ActingContext, startMs: number) {
    const slotId = id();
    await asyncClient((client) =>
      insertAvailabilitySlot(client, {
        slotId,
        organizationRef: tenant,
        clinicianRef: assigned.identity.personId,
        startAt: date(startMs),
        endAt: date(startMs + hour / 2),
        createdAt: date(0),
        updatedAt: date(0)
      })
    );
    return slotId;
  }
  async function booked(
    tenant: string,
    person: ActingContext,
    assigned: ActingContext,
    startMs: number
  ) {
    const slotId = await slot(tenant, assigned, startMs);
    const appointmentId = id();
    appointmentIds.push(appointmentId);
    await asyncClient(async (client) => {
      await transitionSlotStatusIf(client, {
        slotId,
        organizationRef: tenant,
        expected: "open",
        next: "booked",
        updatedAt: date(0)
      });
      const persisted = await loadAvailabilitySlot(client, slotId);
      await insertAppointment(client, {
        appointmentId,
        slotRef: slotId,
        patientRef: person.identity.personId,
        clinicianRef: assigned.identity.personId,
        organizationRef: tenant,
        appointmentType: "general",
        reasonForVisit: secretMarker,
        scheduledStart: persisted!.startAt,
        scheduledEnd: persisted!.endAt,
        status: "confirmed",
        createdAt: date(0),
        updatedAt: date(0)
      });
    });
    return { slotId, appointmentId };
  }
  const getA = (id: string) => asyncClient((client) => loadAppointment(client, id));
  const getSlot = (id: string) => asyncClient((client) => loadAvailabilitySlot(client, id));
  beforeAll(async () => {
    const org = () =>
      asyncClient((client) =>
        createOrganization(client, {
          legalName: "Synthetic Appointment Operations",
          displayName: "Synthetic Appointment Operations",
          organizationType: "hospital",
          status: "active"
        })
      );
    care = (await org()).id;
    opTenant = (await org()).id;
    otherTenant = (await org()).id;
    process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT = care;
    process.env.NELYO_LOCAL_OPERATOR_TENANT = opTenant;
    process.env.NELYO_LOCAL_OPERATOR_MFA = "1";
    process.env.NELYO_LOCAL_OPERATOR_MFA_KEY = randomBytes(32).toString("hex");
    process.env.NELYO_CLINICIAN_MFA_ENABLED = "1";
    process.env.NELYO_CLINICIAN_MFA_TENANT_ID = care;
    process.env.NELYO_CLINICIAN_MFA_KEY = randomBytes(32).toString("hex");
    patient = await account();
    otherPatient = await account();
    clinician = await account("clinician", care, "elevated");
    otherClinician = await account("clinician", care, "elevated");
    operator = await account("platform-admin", opTenant, "elevated");
    readOnly = await account("platform-admin", opTenant, "elevated");
    for (const capability of ["appointments.read", "appointments.manage"]) {
      await pool.query(
        "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
        [opTenant, operator.identity.accountId, capability]
      );
    }
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,'appointments.read')",
      [opTenant, readOnly.identity.accountId]
    );
    for (const person of [patient, otherPatient]) {
      await grantConsent(consent, {
        patientRef: person.identity.personId,
        organizationRef: care,
        grantedDomains: [],
        effectiveDate: date(-hour),
        actor: actor(person),
        safeContext: tag()
      });
    }
  });
  afterAll(async () => {
    for (const k of envKeys) {
      if (former[k] === undefined) delete process.env[k];
      else process.env[k] = former[k];
    }
    await pool.end();
  });

  it("uses the authoritative appointment to reschedule, free the old slot and cancel only for its patient", async () => {
    const first = await booked(care, patient, clinician, hour * 4);
    const next = await slot(care, clinician, hour * 8);
    const sibling = await slot(care, otherClinician, hour * 9);
    const foreign = await slot(otherTenant, clinician, hour * 9);
    expect(await ops.replacementSlots(otherPatient, first.appointmentId)).toBeNull();
    const available = await ops.replacementSlots(patient, first.appointmentId);
    expect(available).toEqual(expect.arrayContaining([expect.objectContaining({ slotId: next })]));
    expect(JSON.stringify(available)).not.toContain(sibling);
    expect(JSON.stringify(available)).not.toContain(foreign);
    expect(await ops.reschedule(otherPatient, first.appointmentId, { newSlotId: next })).toBeNull();
    expect(await ops.reschedule(patient, first.appointmentId, { newSlotId: foreign })).toBeNull();
    expect(await ops.reschedule(patient, first.appointmentId, { newSlotId: sibling })).toBeNull();
    expect(
      await ops.reschedule(patient, first.appointmentId, {
        newSlotId: next,
        patientRef: otherPatient.identity.personId
      })
    ).toBe("invalid");
    expect(await ops.reschedule(patient, first.appointmentId, { newSlotId: next })).toEqual({
      appointmentId: first.appointmentId,
      status: "rescheduled"
    });
    expect((await getA(first.appointmentId))?.slotRef).toBe(next);
    expect((await getSlot(first.slotId))?.status).toBe("open");
    expect((await getSlot(next))?.status).toBe("booked");
    expect(await ops.cancel(otherPatient, first.appointmentId, {})).toBeNull();
    expect(await ops.cancel(patient, first.appointmentId, {})).toEqual({
      appointmentId: first.appointmentId,
      status: "cancelled"
    });
    expect((await getSlot(next))?.status).toBe("open");
    expect(await ops.cancel(patient, first.appointmentId, {})).toBe("conflict");
    expect(JSON.stringify(await ops.patientAppointments(patient))).not.toContain(secretMarker);
    expect(JSON.stringify(await ops.patientAppointments(otherPatient))).not.toContain(
      first.appointmentId
    );
  });

  it("rejects past rescheduling, identity-restricted moves and simultaneous claims of the same slot", async () => {
    const past = await booked(care, patient, clinician, -hour * 2);
    const target = await slot(care, clinician, hour * 56);
    const first = await booked(care, patient, clinician, hour * 50);
    const second = await booked(care, otherPatient, clinician, hour * 51);
    expect(await ops.reschedule(patient, past.appointmentId, { newSlotId: target })).toBe(
      "conflict"
    );
    expect(await ops.cancel(patient, past.appointmentId, {})).toBe("conflict");
    await pool.query(
      "UPDATE nelyo_identity.user_account SET identity_verified_at=NULL WHERE id=$1",
      [patient.identity.accountId]
    );
    expect(await ops.reschedule(patient, first.appointmentId, { newSlotId: target })).toBeNull();
    await pool.query(
      "UPDATE nelyo_identity.user_account SET identity_verified_at=NOW() WHERE id=$1",
      [patient.identity.accountId]
    );
    const outcomes = await Promise.all([
      ops.reschedule(patient, first.appointmentId, { newSlotId: target }),
      ops.reschedule(otherPatient, second.appointmentId, { newSlotId: target })
    ]);
    expect(outcomes.filter((x) => x === "conflict")).toHaveLength(1);
    expect(
      outcomes.filter((x) => typeof x === "object" && x?.status === "rescheduled")
    ).toHaveLength(1);
    expect((await getSlot(target))?.status).toBe("booked");
  });

  it("only allows elevated assigned clinician no-show after elapsed unstarted slot with consent", async () => {
    const upcoming = await booked(care, patient, clinician, hour * 32);
    const past = await booked(care, patient, clinician, -hour * 4);
    expect(await ops.noShow(patient, past.appointmentId, {})).toBeNull();
    expect(
      await ops.noShow({ ...clinician, authLevel: "primary" }, past.appointmentId, {})
    ).toBeNull();
    expect(await ops.noShow(otherClinician, past.appointmentId, {})).toBeNull();
    expect(await ops.noShow(clinician, upcoming.appointmentId, {})).toBe("conflict");
    expect(
      await ops.noShow(clinician, past.appointmentId, { patientRef: patient.identity.personId })
    ).toBe("invalid");
    const denied = await booked(care, otherPatient, clinician, -hour * 5);
    await withdrawConsent(consent, {
      patientRef: otherPatient.identity.personId,
      organizationRef: care,
      revocationReason: "synthetic test",
      actor: actor(otherPatient),
      safeContext: tag()
    });
    expect(await ops.noShow(clinician, denied.appointmentId, {})).toBeNull();
    expect((await getA(denied.appointmentId))?.status).toBe("confirmed");
    const results = await Promise.all([
      ops.noShow(clinician, past.appointmentId, {}),
      ops.noShow(clinician, past.appointmentId, {})
    ]);
    expect(results.filter((x) => typeof x === "object" && x?.status === "no-show")).toHaveLength(1);
    expect(results.filter((x) => x === "conflict")).toHaveLength(1);
    expect((await getA(past.appointmentId))?.status).toBe("no-show");
    const linked = await booked(care, patient, clinician, -hour * 6);
    const visit = createPortalVisitService(pool);
    const raced = await Promise.all([
      ops.noShow(clinician, linked.appointmentId, {}),
      visit.transition(clinician, linked.appointmentId, "start", tag())
    ]);
    const final = await getA(linked.appointmentId);
    expect(["checked-in", "no-show"]).toContain(final?.status);
    const { rows } = await pool.query(
      "SELECT consultation_id FROM nelyo_consultation.consultation WHERE appointment_ref=$1",
      [linked.appointmentId]
    );
    if (final?.status === "checked-in") {
      expect(rows).toHaveLength(1);
      expect(raced[0]).toBe("conflict");
    } else {
      expect(rows).toHaveLength(0);
      expect(raced[1]).toBe("conflict");
    }
    expect(JSON.stringify(await ops.clinicianAppointments(clinician))).not.toContain(secretMarker);
  });

  it("provides redacted, capability- and tenant-scoped oversight and deduplicates an audited exception", async () => {
    const own = await booked(opTenant, patient, clinician, hour * 43);
    const notOwn = await booked(otherTenant, patient, clinician, hour * 44);
    const pilot = await booked(care, patient, clinician, hour * 45);
    const managed = (
      await asyncClient((client) =>
        createOrganization(client, {
          legalName: "Synthetic Owned Clinic",
          displayName: "Synthetic Owned Clinic",
          organizationType: "hospital",
          status: "active"
        })
      )
    ).id;
    const foreignManaged = (
      await asyncClient((client) =>
        createOrganization(client, {
          legalName: "Synthetic Foreign Clinic",
          displayName: "Synthetic Foreign Clinic",
          organizationType: "hospital",
          status: "active"
        })
      )
    ).id;
    await pool.query(
      "INSERT INTO nelyo_tenancy.synthetic_clinic_partner(organization_id,operator_tenant_id,fixture_code,state) VALUES($1,$2,$3,'active'),($4,$5,$6,'active')",
      [
        managed,
        opTenant,
        "SYN-CLINIC-OWN" + id().slice(0, 8).toUpperCase(),
        foreignManaged,
        otherTenant,
        "SYN-CLINIC-FOR" + id().slice(0, 8).toUpperCase()
      ]
    );
    const ownedManaged = await booked(managed, patient, clinician, hour * 46);
    const unownedManaged = await booked(foreignManaged, patient, clinician, hour * 47);
    const view = await ops.operatorOverview(operator);
    const visible = view?.appointments.map((row) => row.appointmentId);
    expect(visible).toEqual(
      expect.arrayContaining([own.appointmentId, pilot.appointmentId, ownedManaged.appointmentId])
    );
    expect(visible).not.toContain(notOwn.appointmentId);
    expect(visible).not.toContain(unownedManaged.appointmentId);
    expect(
      await ops.raiseException(operator, unownedManaged.appointmentId, {
        reason: "booking-handoff"
      })
    ).toBeNull();
    const managedException = await ops.raiseException(operator, ownedManaged.appointmentId, {
      reason: "booking-handoff"
    });
    expect(managedException).toMatchObject({ state: "open" });
    const pilotException = await ops.raiseException(operator, pilot.appointmentId, {
      reason: "booking-handoff"
    });
    expect(pilotException).toMatchObject({ state: "open" });
    const linked = await pool.query(
      "SELECT tenant_id,appointment_organization_ref FROM nelyo_foundation.synthetic_appointment_exception WHERE appointment_ref=$1",
      [ownedManaged.appointmentId]
    );
    expect(linked.rows).toEqual([{ tenant_id: opTenant, appointment_organization_ref: managed }]);
    expect(JSON.stringify(view)).not.toContain(secretMarker);
    expect(JSON.stringify(view)).not.toContain(patient.identity.personId);
    expect(JSON.stringify(view)).not.toContain(clinician.identity.personId);
    expect(await ops.operatorOverview(clinician)).toBeNull();
    expect(await ops.operatorOverview({ ...operator, activeTenantId: otherTenant })).toBeNull();
    expect(
      await ops.raiseException(readOnly, own.appointmentId, { reason: "booking-handoff" })
    ).toBeNull();
    expect(
      await ops.raiseException(operator, notOwn.appointmentId, { reason: "booking-handoff" })
    ).toBeNull();
    expect(
      await ops.raiseException(operator, own.appointmentId, { reason: "missed-visit-follow-up" })
    ).toBe("conflict");
    expect(
      await ops.raiseException(operator, own.appointmentId, { reason: "anything private" })
    ).toBe("invalid");
    const results = await Promise.all([
      ops.raiseException(operator, own.appointmentId, { reason: "booking-handoff" }),
      ops.raiseException(operator, own.appointmentId, { reason: "booking-handoff" })
    ]);
    expect(results[0]).toEqual(results[1]);
    expect((await getA(own.appointmentId))?.status).toBe("confirmed");
    const { rows } = await pool.query(
      "SELECT outcome,safe_details::text AS detail FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND command_name='operations.synthetic-appointment-exception.raise'",
      [own.appointmentId]
    );
    expect(rows.filter((r) => r.outcome === "committed")).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(secretMarker);
  });

  it("a suspended clinician or clinic cannot book/reopen availability; patients retain cancellation", async () => {
    const appointment = await booked(care, patient, otherClinician, hour * 65);
    const available = await slot(care, otherClinician, hour * 67);
    await pool.query(
      "UPDATE nelyo_tenancy.organization_membership SET status='suspended' WHERE organization_id=$1 AND person_id=$2",
      [care, otherClinician.identity.personId]
    );
    const portal = createPortalVisitService(pool);
    expect(await portal.book(patient, available, tag())).toMatchObject({
      status: "slot-unavailable"
    });
    expect(await ops.reschedule(patient, appointment.appointmentId, { newSlotId: available })).toBe(
      "conflict"
    );
    expect(await ops.cancel(patient, appointment.appointmentId, {})).toEqual({
      appointmentId: appointment.appointmentId,
      status: "cancelled"
    });
    expect((await getSlot(appointment.slotId))?.status).toBe("closed");
    // Clinic suspension likewise closes a cancelled booking instead of reopening availability.
    const clinicAppointment = await booked(care, patient, clinician, hour * 70);
    const other = await slot(care, clinician, hour * 71);
    await pool.query("UPDATE nelyo_tenancy.organization SET status='suspended' WHERE id=$1", [
      care
    ]);
    expect(await portal.book(patient, other, tag())).toMatchObject({ status: "slot-unavailable" });
    expect(await ops.cancel(patient, clinicAppointment.appointmentId, {})).toEqual({
      appointmentId: clinicAppointment.appointmentId,
      status: "cancelled"
    });
    expect((await getSlot(clinicAppointment.slotId))?.status).toBe("closed");
    await pool.query("UPDATE nelyo_tenancy.organization SET status='active' WHERE id=$1", [care]);
  });
  it("generic canonical commands cannot bypass a suspended managed clinic outside the pilot tenant", async () => {
    const managed = await asyncClient((client) =>
      createOrganization(client, {
        legalName: "Synthetic Managed Booking",
        displayName: "Synthetic Managed Booking",
        organizationType: "hospital",
        status: "active"
      })
    );
    await pool.query(
      "INSERT INTO nelyo_tenancy.synthetic_clinic_partner(organization_id,operator_tenant_id,fixture_code,state) VALUES($1,$2,$3,'active')",
      [managed.id, opTenant, "SYN-CLINIC-OPS" + id().slice(0, 8).toUpperCase()]
    );
    const assigned = await account("clinician", managed.id, "elevated");
    const future = await slot(managed.id, assigned, hour * 80);
    const existing = await booked(managed.id, patient, assigned, hour * 81);
    await pool.query("UPDATE nelyo_tenancy.organization SET status='suspended' WHERE id=$1", [
      managed.id
    ]);
    await pool.query(
      "UPDATE nelyo_tenancy.synthetic_clinic_partner SET state='suspended' WHERE organization_id=$1",
      [managed.id]
    );
    const deps = createPgAppointmentServiceDeps(pool);
    const access = {
      decisionRequestId: id(),
      actorId: patient.identity.accountId,
      actorRole: "patient" as const,
      actorType: "patient" as const,
      purpose: "care-delivery",
      requiresRelationship: false,
      relationshipType: "none",
      requestedConsentDomains: [],
      sessionStatus: "active" as const,
      sameTenant: true,
      emergencyStatus: "none" as const,
      activeEncounter: false,
      evaluatedAt: date(0)
    };
    expect(
      await bookAppointment(deps, {
        slotId: future,
        appointmentType: "general",
        subjectPersonRef: patient.identity.personId,
        access: { ...access, patientId: patient.identity.personId, organizationId: managed.id },
        actor: actor(patient),
        safeContext: tag()
      })
    ).toMatchObject({ status: "slot-unavailable" });
    expect(
      await cancelAppointment(deps, {
        appointmentId: existing.appointmentId,
        cancellationReasonCode: "patient-request",
        subjectPersonRef: patient.identity.personId,
        access,
        actor: actor(patient),
        safeContext: tag()
      })
    ).toMatchObject({ status: "cancelled" });
    expect((await getSlot(existing.slotId))?.status).toBe("closed");
  });
});
