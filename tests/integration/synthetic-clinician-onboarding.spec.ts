import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assignRole,
  createDatabasePool,
  createMembership,
  createOrganization,
  createPasswordCredential,
  createPerson,
  createSession,
  createUserAccount,
  getSessionById,
  listMembershipsForPerson,
  listRoleAssignmentsForMembership,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext,
  type ActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import {
  createClinicianMfaService,
  createLocalOperatorMfaService
} from "../../apps/api/src/clinician-mfa-service.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/src/clinician-totp.js";
import { createClinicianOnboardingService } from "../../apps/api/src/local-synthetic/clinician-onboarding-service.js";
import { hashPassword } from "../../apps/api/src/password-hashing.js";

const config = localDatabaseConfigFromEnv();
const shouldRun =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  config.host === "127.0.0.1" &&
  !config.ssl &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(config.database) &&
  !process.env.RENDER;
describe.skipIf(!shouldRun)(
  "synthetic clinician onboarding with real tenant role and MFA access",
  () => {
    const pool = createDatabasePool(config);
    const run = randomUUID();
    const envNames = [
      "NELYO_LOCAL_OPERATOR_MFA",
      "NELYO_LOCAL_OPERATOR_MFA_KEY",
      "NELYO_LOCAL_OPERATOR_TENANT",
      "NELYO_CLINICIAN_MFA_ENABLED",
      "NELYO_CLINICIAN_MFA_KEY",
      "NELYO_CLINICIAN_MFA_TENANT_ID",
      "NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING",
      "NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT"
    ] as const;
    const oldEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
    const orgIds: string[] = [];
    const personIds: string[] = [];
    const accountIds: string[] = [];
    const appIds: string[] = [];
    let target: string, operatorOrg: string, foreignOrg: string;
    const ports = createPgActingContextPorts(pool);
    const operatorKey = randomBytes(32),
      clinicianKey = randomBytes(32);
    const password = "Fixture-only-" + randomUUID() + "!";
    const expires = () => new Date(Date.now() + 60 * 60_000).toISOString();
    type Fixture = { id: string; personId: string; email: string; seed: Buffer; sessionId: string };
    let operator: Fixture,
      onlyRead: Fixture,
      noGrant: Fixture,
      outsider: Fixture,
      applicant: Fixture,
      otherApplicant: Fixture,
      unverified: Fixture;
    let opCtx: ActingContext, applicantCtx: ActingContext;
    beforeAll(async () => {
      const db = await pool.connect();
      try {
        const organization = async (name: string) => {
          const org = await createOrganization(db, {
            legalName: run + " " + name,
            displayName: "Synthetic " + name,
            status: "active",
            organizationType: "hospital"
          });
          orgIds.push(org.id);
          return org.id;
        };
        target = await organization("Target Clinical");
        operatorOrg = await organization("Operator");
        foreignOrg = await organization("Foreign Clinical");
        const hashed = await hashPassword(password);
        async function fixture(
          name: string,
          tenant: string | null,
          role: string | null,
          grants: string[],
          verified = true
        ): Promise<Fixture> {
          const person = await createPerson(db, { displayName: "Synthetic " + run + " " + name });
          personIds.push(person.id);
          const email = run + "-" + name + "@example.invalid";
          const account = await createUserAccount(db, {
            personId: person.id,
            loginEmail: email,
            status: "active"
          });
          accountIds.push(account.id);
          await createPasswordCredential(db, {
            userAccountId: account.id,
            passwordHash: hashed.hash,
            algorithm: hashed.algorithm
          });
          await db.query(
            "UPDATE nelyo_identity.user_account SET patient_self_service=true,email_activated_at=NOW(),identity_verified_at=CASE WHEN $2 THEN NOW() ELSE NULL END WHERE id=$1",
            [account.id, verified]
          );
          if (tenant && role) {
            const membership = await createMembership(db, {
              organizationId: tenant,
              personId: person.id,
              status: "active"
            });
            await assignRole(db, {
              organizationId: tenant,
              membershipId: membership.id,
              roleCode: role,
              status: "active"
            });
            for (const grant of grants)
              await db.query(
                "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
                [tenant, account.id, grant]
              );
          }
          const seed = randomBytes(20);
          if (tenant === operatorOrg)
            await db.query(
              "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
              [account.id, tenant, sealClinicianTotp(seed, operatorKey, account.id, tenant)]
            );
          const session = await createSession(db, {
            userAccountId: account.id,
            activeTenantId: tenant ?? undefined,
            authLevel: "elevated",
            expiresAtIso: expires()
          });
          return { id: account.id, personId: person.id, email, seed, sessionId: session.id };
        }
        operator = await fixture("operator", operatorOrg, "platform-admin", [
          "clinicians.read",
          "clinicians.manage"
        ]);
        onlyRead = await fixture("readonly", operatorOrg, "platform-admin", ["clinicians.read"]);
        noGrant = await fixture("nogrant", operatorOrg, "platform-admin", []);
        outsider = await fixture("outsider", foreignOrg, "platform-admin", [
          "clinicians.read",
          "clinicians.manage"
        ]);
        applicant = await fixture("applicant", null, null, []);
        otherApplicant = await fixture("otherapplicant", null, null, []);
        unverified = await fixture("unverified", null, null, [], false);
      } finally {
        db.release();
      }
      Object.assign(process.env, {
        NELYO_LOCAL_OPERATOR_MFA: "1",
        NELYO_LOCAL_OPERATOR_MFA_KEY: operatorKey.toString("hex"),
        NELYO_LOCAL_OPERATOR_TENANT: operatorOrg,
        NELYO_CLINICIAN_MFA_ENABLED: "1",
        NELYO_CLINICIAN_MFA_KEY: clinicianKey.toString("hex"),
        NELYO_CLINICIAN_MFA_TENANT_ID: target,
        NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING: "1",
        NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT: target
      });
      // Real administrator password + tenant-bound authenticator, not a forged actor object.
      const opAuth = createLocalOperatorMfaService(pool);
      const token = await opAuth.start(operator.email, password);
      expect(token).not.toBeNull();
      const sessionId = await opAuth.complete(
        token!,
        totpAtStep(operator.seed, Math.floor(Date.now() / 30_000))
      );
      expect(sessionId).not.toBeNull();
      opCtx = await resolveActingContext(ports, { accountId: operator.id, sessionId: sessionId! });
      applicantCtx = await resolveActingContext(ports, {
        accountId: applicant.id,
        sessionId: applicant.sessionId
      });
    }, 20_000);
    afterAll(async () => {
      try {
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_clinician_application_history WHERE application_id IN (SELECT id FROM nelyo_foundation.synthetic_clinician_application WHERE tenant_id=ANY($1::uuid[]))",
          [orgIds]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_clinician_application WHERE tenant_id=ANY($1::uuid[])",
          [orgIds]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=ANY($1::uuid[])",
          [orgIds]
        );
        await pool.query(
          "DELETE FROM nelyo_appointment.availability_slot WHERE organization_ref=ANY($1::uuid[])",
          [orgIds]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.audit_event WHERE actor_account_ref=ANY($1::text[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.authentication_event WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.clinician_mfa_challenge WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.clinician_totp WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.session WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.password_credential WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_tenancy.role_assignment WHERE organization_id=ANY($1::uuid[])",
          [orgIds]
        );
        await pool.query(
          "DELETE FROM nelyo_tenancy.organization_membership WHERE organization_id=ANY($1::uuid[])",
          [orgIds]
        );
        await pool.query("DELETE FROM nelyo_identity.user_account WHERE id=ANY($1::uuid[])", [
          accountIds
        ]);
        await pool.query("DELETE FROM nelyo_identity.person WHERE id=ANY($1::uuid[])", [personIds]);
        await pool.query("DELETE FROM nelyo_tenancy.organization WHERE id=ANY($1::uuid[])", [
          orgIds
        ]);
      } finally {
        for (const name of envNames) {
          if (oldEnv[name] === undefined) delete process.env[name];
          else process.env[name] = oldEnv[name];
        }
        await pool.end();
      }
    });

    it("fails closed outside the explicit local scope", async () => {
      const old = process.env.NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT;
      try {
        process.env.NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT = foreignOrg;
        expect(await createClinicianOnboardingService(pool).queue(opCtx)).toBeNull();
        expect(await createClinicianOnboardingService(pool).applicant(applicantCtx)).toBeNull();
      } finally {
        process.env.NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT = old;
      }
    });

    it("enforces applicant identity, operator permissions, concurrency, actual MFA access and scoped suspension", async () => {
      const db = await pool.connect();
      try {
        const service = createClinicianOnboardingService(pool);
        const clinicianAuth = createClinicianMfaService(pool);
        const context = (f: Fixture) =>
          resolveActingContext(ports, { accountId: f.id, sessionId: f.sessionId });
        const input = {
          version: 0,
          credentialRef: "SYN-LIC-AB123456",
          specialty: "general-practice"
        };
        expect(await service.applicant(applicantCtx)).toEqual({
          state: "not-submitted",
          version: 0
        });
        expect(await service.submit(await context(unverified), input)).toBeNull();
        expect(await service.submit({ ...applicantCtx, authLevel: "primary" }, input)).toBeNull();
        expect(await service.submit(applicantCtx, { ...input, tenantId: foreignOrg })).toBe(
          "invalid"
        );
        expect(
          await service.submit(applicantCtx, { ...input, credentialRef: "real-credential-example" })
        ).toBe("invalid");
        expect(await service.submit(opCtx, input)).toBeNull();
        const first = await service.submit(applicantCtx, input);
        if (!first || typeof first === "string") throw new Error("submission missing");
        appIds.push(first.id);
        expect(first.state).toBe("submitted");
        expect(first.version).toBe(1);
        expect(await service.submit(applicantCtx, input)).toBe("conflict");
        expect(await service.applicant(await context(otherApplicant))).toEqual({
          state: "not-submitted",
          version: 0
        });
        expect(await clinicianAuth.start(applicant.email, password)).toBeNull();
        const foreign = await pool.query<{ id: string }>(
          "INSERT INTO nelyo_foundation.synthetic_clinician_application(tenant_id,account_id,person_id,credential_ref,specialty,state,version) VALUES($1,$2,$3,'SYN-LIC-FOREIGN1','general-practice','submitted',1) RETURNING id",
          [foreignOrg, otherApplicant.id, otherApplicant.personId]
        );
        appIds.push(foreign.rows[0].id);
        const approve = { version: 1, action: "approve", reason: "fixture-verified" };
        expect(await service.queue(await context(noGrant))).toBeNull();
        expect(await service.queue(await context(outsider))).toBeNull();
        expect(await service.queue(applicantCtx)).toBeNull();
        expect(await service.change(await context(onlyRead), first.id, approve)).toBeNull();
        expect(await service.change(opCtx, foreign.rows[0].id, approve)).toBeNull();
        expect((await service.queue(await context(onlyRead)))?.map((x) => x.id)).toEqual([
          first.id
        ]);
        expect(await service.change(opCtx, first.id, { ...approve, reason: "forged-note" })).toBe(
          "invalid"
        );
        expect(await service.change(opCtx, first.id, approve)).toBe("conflict"); // no clinician authenticator
        let memberships = await listMembershipsForPerson(db, applicant.personId);
        expect(memberships).toHaveLength(0);
        const feedback = await service.change(opCtx, first.id, {
          version: 1,
          action: "request-information",
          reason: "fixture-correction-needed"
        });
        expect(feedback).toMatchObject({ state: "needs-information", version: 2 });
        const corrected = await service.submit(applicantCtx, {
          version: 2,
          credentialRef: "SYN-LIC-XY654321",
          specialty: "family-medicine"
        });
        expect(corrected).toMatchObject({
          state: "submitted",
          version: 3,
          specialty: "family-medicine"
        });
        await pool.query(
          "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
          [
            applicant.id,
            target,
            sealClinicianTotp(applicant.seed, clinicianKey, applicant.id, target)
          ]
        );
        expect(await clinicianAuth.start(applicant.email, password)).toBeNull(); // factor alone is not a grant
        const racing = await Promise.all([
          service.change(opCtx, first.id, { ...approve, version: 3 }),
          service.change(opCtx, first.id, { ...approve, version: 3 })
        ]);
        expect(racing.filter((x) => x === "conflict")).toHaveLength(1);
        expect(racing.find((x) => typeof x === "object")).toMatchObject({
          state: "approved",
          version: 4
        });
        memberships = await listMembershipsForPerson(db, applicant.personId);
        expect(memberships.map((m) => [m.organizationId, m.status])).toEqual([[target, "active"]]);
        expect(
          (await listRoleAssignmentsForMembership(db, memberships[0].id)).map((r) => [
            r.roleCode,
            r.status
          ])
        ).toEqual([["clinician", "active"]]);
        const challenge = await clinicianAuth.start(applicant.email, password);
        expect(challenge).not.toBeNull();
        const tenantSessionId = await clinicianAuth.complete(
          challenge!,
          totpAtStep(applicant.seed, Math.floor(Date.now() / 30_000))
        );
        expect(tenantSessionId).not.toBeNull();
        const clinicianCtx = await resolveActingContext(ports, {
          accountId: applicant.id,
          sessionId: tenantSessionId!
        });
        expect(clinicianCtx).toMatchObject({
          activeTenantId: target,
          authLevel: "elevated",
          persona: { actorRole: "clinician" }
        });
        expect(await service.queue(clinicianCtx)).toBeNull();
        const pending = await clinicianAuth.start(applicant.email, password);
        expect(pending).not.toBeNull();
        // Suspension affects only this clinician's target clinic and never cancels existing bookings.
        const ownOpen = randomUUID(),
          ownBooked = randomUUID(),
          otherOpen = randomUUID();
        for (const [id, org, status] of [
          [ownOpen, target, "open"],
          [ownBooked, target, "booked"],
          [otherOpen, foreignOrg, "open"]
        ]) {
          await pool.query(
            "INSERT INTO nelyo_appointment.availability_slot(slot_id,clinician_ref,organization_ref,start_at,end_at,status) VALUES($1,$2,$3,NOW()+INTERVAL '1 day',NOW()+INTERVAL '1 day 30 minutes',$4)",
            [id, applicant.personId, org, status]
          );
        }
        const suspended = await service.change(opCtx, first.id, {
          version: 4,
          action: "suspend",
          reason: "fixture-compliance-suspension"
        });
        expect(suspended).toMatchObject({ state: "suspended", version: 5 });
        expect((await getSessionById(db, tenantSessionId!))?.status).toBe("revoked");
        expect((await getSessionById(db, applicant.sessionId))?.status).toBe("active");
        expect(await clinicianAuth.start(applicant.email, password)).toBeNull();
        expect(
          await clinicianAuth.complete(
            pending!,
            totpAtStep(applicant.seed, Math.floor(Date.now() / 30_000) + 1)
          )
        ).toBeNull();
        expect((await listMembershipsForPerson(db, applicant.personId))[0].status).toBe(
          "suspended"
        );
        expect((await listRoleAssignmentsForMembership(db, memberships[0].id))[0].status).toBe(
          "suspended"
        );
        const slots = await pool.query<{ slot_id: string; status: string }>(
          "SELECT slot_id,status FROM nelyo_appointment.availability_slot WHERE slot_id=ANY($1::uuid[])",
          [[ownOpen, ownBooked, otherOpen]]
        );
        expect(Object.fromEntries(slots.rows.map((x) => [x.slot_id, x.status]))).toEqual({
          [ownOpen]: "closed",
          [ownBooked]: "booked",
          [otherOpen]: "open"
        });
        const reinstated = await service.change(opCtx, first.id, {
          version: 5,
          action: "reinstate",
          reason: "fixture-compliance-cleared"
        });
        expect(reinstated).toMatchObject({ state: "approved", version: 6 });
        expect((await getSessionById(db, tenantSessionId!))?.status).toBe("revoked");
        expect(
          (
            await pool.query(
              "SELECT status FROM nelyo_appointment.availability_slot WHERE slot_id=$1",
              [ownOpen]
            )
          ).rows[0].status
        ).toBe("closed");
        expect(await clinicianAuth.start(applicant.email, password)).not.toBeNull();
        // Role transition history and mandatory transactional audit reflect all accepted mutations.
        const history = await pool.query(
          "SELECT version,action,actor_account_id,state FROM nelyo_foundation.synthetic_clinician_application_history WHERE application_id=$1 ORDER BY version",
          [first.id]
        );
        expect(history.rows.map((x) => [x.version, x.action, x.actor_account_id])).toEqual([
          [1, "submit", applicant.id],
          [2, "request-information", operator.id],
          [3, "submit", applicant.id],
          [4, "approve", operator.id],
          [5, "suspend", operator.id],
          [6, "reinstate", operator.id]
        ]);
        const audit = await pool.query(
          "SELECT safe_details FROM nelyo_foundation.audit_event WHERE command_name LIKE 'operations.synthetic-clinician-onboarding.%' AND actor_account_ref=ANY($1::text[]) AND outcome='committed'",
          [[applicant.id, operator.id]]
        );
        expect(audit.rows).toHaveLength(6);
        expect(JSON.stringify(audit.rows)).not.toContain("SYN-LIC-");
        // A mixed-role member loses every clinician alias but retains unrelated roles.
        await assignRole(db, {
          organizationId: target,
          membershipId: memberships[0].id,
          roleCode: "organization-admin",
          status: "active"
        });
        await assignRole(db, {
          organizationId: target,
          membershipId: memberships[0].id,
          roleCode: "doctor",
          status: "active"
        });
        expect(
          await service.change(opCtx, first.id, {
            version: 6,
            action: "suspend",
            reason: "fixture-compliance-suspension"
          })
        ).toMatchObject({ state: "suspended", version: 7 });
        expect((await listMembershipsForPerson(db, applicant.personId))[0].status).toBe("active");
        expect(
          Object.fromEntries(
            (await listRoleAssignmentsForMembership(db, memberships[0].id)).map((r) => [
              r.roleCode,
              r.status
            ])
          )
        ).toEqual({ clinician: "suspended", "organization-admin": "active", doctor: "suspended" });
        expect(await clinicianAuth.start(applicant.email, password)).toBeNull();
        expect(
          await service.change(opCtx, first.id, {
            version: 7,
            action: "reinstate",
            reason: "fixture-compliance-cleared"
          })
        ).toMatchObject({ state: "approved", version: 8 });
        expect(
          Object.fromEntries(
            (await listRoleAssignmentsForMembership(db, memberships[0].id)).map((r) => [
              r.roleCode,
              r.status
            ])
          )
        ).toEqual({ clinician: "active", "organization-admin": "active", doctor: "suspended" });
        expect(
          await service.change(opCtx, first.id, {
            version: 8,
            action: "expire",
            reason: "fixture-credential-expired"
          })
        ).toMatchObject({ state: "suspended", version: 9, credentialExpiredAt: expect.any(Date) });
        expect(
          await service.change(opCtx, first.id, {
            version: 8,
            action: "reinstate",
            reason: "fixture-compliance-cleared"
          })
        ).toBe("conflict");
        expect(
          await service.change(opCtx, first.id, {
            version: 9,
            action: "reinstate",
            reason: "fixture-compliance-cleared"
          })
        ).toMatchObject({ state: "approved", version: 10, credentialExpiredAt: null });

        // A freshly revoked explicit grant also invalidates an already-resolved request context.
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=$1 AND account_id=$2 AND capability='clinicians.manage'",
          [operatorOrg, operator.id]
        );
        expect(
          await service.change(opCtx, first.id, {
            version: 8,
            action: "suspend",
            reason: "fixture-compliance-suspension"
          })
        ).toBeNull();
      } finally {
        db.release();
      }
    }, 30_000);
  }
);
