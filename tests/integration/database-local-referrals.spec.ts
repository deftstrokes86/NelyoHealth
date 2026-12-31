import { randomUUID } from "node:crypto";
import { afterAll, describe, it, expect } from "vitest";
import { createDatabasePool } from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createLocalReferralService } from "../../apps/api/src/local-synthetic/referral-service.js";

describe.skipIf(process.env.NELYO_RUN_DB_INTEGRATION !== "1")(
  "local referrals and acute follow-up",
  () => {
    const pool = createDatabasePool();
    afterAll(() => pool.end(), 30000);
    it("guards recipient consent and clinician roles, preserves versioned history, and records emergency closure separately", async () => {
      const id = () => randomUUID();
      const care = id(),
        receiving = id(),
        foreign = id(),
        facility = id(),
        reviewer = id();
      const db = await pool.connect();
      const ports = createPgActingContextPorts(pool);
      const env = {
        NODE_ENV: "test" as const,
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_REFERRALS: "1",
        NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
        NELYO_LOCAL_CARE_JOURNEY_TENANT: care,
        NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer
      };
      const svc = createLocalReferralService(pool, env);
      async function org(tenant: string) {
        await db.query(
          "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Clinic','SYN-Clinic','hospital')",
          [tenant]
        );
      }
      async function account(
        tenant: string | null,
        accountId = id(),
        role = "clinician",
        scopedFacility: string | null = null
      ) {
        const person = id(),
          sessionId = id(),
          membership = id(),
          assignment = id(),
          profile = id();
        await db.query(
          "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Person')",
          [person]
        );
        await db.query(
          "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,$4,NOW())",
          [accountId, person, accountId + "@example.invalid", tenant === null]
        );
        if (tenant) {
          await db.query(
            "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
            [membership, tenant, person]
          );
          await db.query(
            "INSERT INTO nelyo_tenancy.role_assignment(id,organization_id,membership_id,role_code,facility_id) VALUES($1,$2,$3,$4,$5)",
            [assignment, tenant, membership, role, scopedFacility]
          );
          if (role === "clinician")
            await db.query(
              `INSERT INTO nelyo_foundation.synthetic_clinician_application(tenant_id,account_id,person_id,credential_ref,specialty,state,version,membership_id,role_assignment_id)
        VALUES($1,$2,$3,'SYN-LIC-FIXTURE1','general-practice','approved',1,$4,$5)`,
              [tenant, accountId, person, membership, assignment]
            );
        } else
          await db.query(
            "INSERT INTO nelyo_patient.patient_profile(patient_id,person_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
            [profile, person, care]
          );
        await db.query(
          "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
          [sessionId, accountId, tenant, tenant ? "elevated" : "primary"]
        );
        return {
          ctx: await resolveActingContext(ports, { accountId, sessionId }),
          person,
          accountId,
          profile,
          assignment
        };
      }
      try {
        await org(care);
        await org(receiving);
        await org(foreign);
        await db.query(
          "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Specialist')",
          [facility, receiving]
        );
        const owner = await account(care, reviewer),
          receiver = await account(receiving, id(), "clinician", facility),
          p = await account(null),
          other = await account(null),
          wrong = await account(foreign),
          nonClinical = await account(care, id(), "organization-admin");
        await db.query(
          "INSERT INTO nelyo_foundation.synthetic_referral_directory(facility_id,receiver_tenant_id,source_tenant_id,receiver_account_id,display_name,capability,enabled) VALUES($1,$2,$3,$4,'SYN-Specialist','specialist-fixture',TRUE)",
          [facility, receiving, care, receiver.accountId]
        );
        const appt = id(),
          consult = id();
        await db.query(
          `INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status)
      VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','telemedicine','checked-in')`,
          [appt, p.person, owner.person, care]
        );
        await db.query(
          `INSERT INTO nelyo_consultation.consultation(consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status) VALUES($1,$2,$3,$4,$5,'telemedicine','in-progress')`,
          [consult, appt, p.person, owner.person, care]
        );
        await db.query(
          "INSERT INTO nelyo_consultation.portal_visit(appointment_ref,consultation_ref) VALUES($1,$2)",
          [appt, consult]
        );
        expect(await svc.directory(owner.ctx!)).toEqual([
          { id: facility, name: "SYN-Specialist", capability: "specialist-fixture" }
        ]);
        expect(await svc.directory(wrong.ctx!)).toBeNull();
        const issue = {
          facilityId: facility,
          priority: "emergency",
          reason: "in-person-review-fixture",
          approved: true
        };
        expect(await svc.issue(nonClinical.ctx!, appt, issue)).toBeNull();
        expect(await svc.issue(owner.ctx!, appt, { ...issue, patientPerson: other.person })).toBe(
          "invalid"
        );
        const created = await svc.issue(owner.ctx!, appt, issue);
        expect(created).toMatchObject({ state: "issued", version: 1, shareAuthorized: false });
        if (!created || typeof created === "string") throw new Error("Missing issued referral");
        expect(await svc.issue(owner.ctx!, appt, issue)).toBe("conflict");
        expect(await svc.list(receiver.ctx!)).toEqual([]);
        expect(
          await svc.transition(receiver.ctx!, created.id, { action: "accept", version: 1 })
        ).toBeNull();
        expect(
          await svc.transition(other.ctx!, created.id, { action: "consent", version: 1 })
        ).toBeNull();
        expect(
          await svc.transition(p.ctx!, created.id, { action: "consent", version: 1 })
        ).toMatchObject({ state: "sent", version: 2 });
        expect((await svc.list(receiver.ctx!))?.[0]).toMatchObject({
          state: "sent",
          role: "receiver"
        });
        expect(
          await svc.transition(receiver.ctx!, created.id, { action: "accept", version: 1 })
        ).toBe("conflict");
        await db.query("UPDATE nelyo_tenancy.role_assignment SET status='suspended' WHERE id=$1", [
          receiver.assignment
        ]);
        expect(
          await svc.transition(receiver.ctx!, created.id, { action: "accept", version: 2 })
        ).toBeNull();
        await db.query("UPDATE nelyo_tenancy.role_assignment SET status='active' WHERE id=$1", [
          receiver.assignment
        ]);
        for (const [action, version, state] of [
          ["accept", 2, "accepted"],
          ["schedule", 3, "scheduled"],
          ["attend", 4, "attended"],
          ["return-outcome", 5, "outcome-returned"]
        ] as const)
          expect(
            await svc.transition(receiver.ctx!, created.id, { action, version })
          ).toMatchObject({ state });
        expect(await svc.transition(owner.ctx!, created.id, { action: "close", version: 6 })).toBe(
          "conflict"
        );
        const acute = await svc.acuteQueue(owner.ctx!);
        expect(acute?.cases).toHaveLength(1);
        const caseId = acute!.cases[0]!.id;
        expect(
          await svc.advanceAcute(wrong.ctx!, caseId, { action: "close", version: 1 })
        ).toBeNull();
        expect(await svc.advanceAcute(owner.ctx!, caseId, { action: "close", version: 1 })).toBe(
          "conflict"
        );
        expect(
          await svc.advanceAcute(owner.ctx!, caseId, { action: "contact-failed", version: 1 })
        ).toMatchObject({ state: "contact-failed" });
        expect(await svc.advanceAcute(owner.ctx!, caseId, { action: "close", version: 2 })).toBe(
          "conflict"
        );
        for (const [action, version, state] of [
          ["contact-confirmed", 2, "contact-confirmed"],
          ["outcome-confirmed", 3, "outcome-confirmed"],
          ["close", 4, "closed"]
        ] as const)
          expect(await svc.advanceAcute(owner.ctx!, caseId, { action, version })).toMatchObject({
            state
          });
        expect(
          await svc.transition(owner.ctx!, created.id, { action: "close", version: 6 })
        ).toMatchObject({ state: "closed", version: 7 });
        expect(
          await db.query(
            "SELECT version FROM nelyo_foundation.synthetic_referral_history WHERE referral_id=$1 ORDER BY version",
            [created.id]
          )
        ).toMatchObject({ rowCount: 7 });
        expect(
          await db.query(
            "SELECT version FROM nelyo_foundation.synthetic_acute_escalation_history WHERE escalation_id=$1 ORDER BY version",
            [caseId]
          )
        ).toMatchObject({ rowCount: 5 });
        expect(
          await svc.transition(p.ctx!, created.id, { action: "withdraw-sharing", version: 7 })
        ).toMatchObject({ state: "closed", shareAuthorized: false, version: 8 });
        expect((await svc.list(receiver.ctx!))?.some((x) => x.id === created.id)).toBe(false);
        // A second, routine referral can be withdrawn even after sharing: the receiving view must disappear.
        const routine = await svc.issue(owner.ctx!, appt, { ...issue, priority: "routine" });
        if (!routine || typeof routine === "string") throw new Error("Missing routine referral");
        expect(
          await svc.transition(p.ctx!, routine.id, { action: "consent", version: 1 })
        ).toMatchObject({ state: "sent" });
        expect(
          await svc.transition(p.ctx!, routine.id, { action: "cancel", version: 2 })
        ).toMatchObject({ state: "cancelled", shareAuthorized: false });
        expect(
          await svc.transition(receiver.ctx!, routine.id, { action: "accept", version: 2 })
        ).toBeNull();
        const intake = id();
        await db.query(
          `INSERT INTO nelyo_patient.synthetic_intake(intake_id,tenant_id,account_id,person_id,profile_id,reviewer_id,fixture_ref,reason,urgency,communication,state,share_authorized,version)
      VALUES($1,$2,$3,$4,$5,$6,'SYN-INTAKE-ABCDEFGH','general-concern','emergency-or-unsure','unsure','emergency-guidance',true,1)`,
          [intake, care, p.accountId, p.person, p.profile, owner.accountId]
        );
        expect((await svc.acuteQueue(owner.ctx!))?.pending).toMatchObject([
          { id: intake, urgency: "emergency-or-unsure" }
        ]);
        const opened = await svc.openIntakeEscalation(owner.ctx!, intake, { version: 1 });
        expect(opened).toMatchObject({ state: "open", severity: "emergency-or-unsure" });
        expect(await svc.openIntakeEscalation(owner.ctx!, intake, { version: 1 })).toBe("conflict");
        const disabled = createLocalReferralService(pool, { ...env, NELYO_LOCAL_REFERRALS: "0" });
        expect(await disabled.list(p.ctx!)).toBeNull();
        expect(await disabled.acuteQueue(owner.ctx!)).toBeNull();
        const previousEnv = Object.fromEntries(
          Object.keys(env).map((key) => [key, process.env[key]])
        );
        Object.assign(process.env, env);
        const { createNestApiApp } = await import("../../apps/api/src/nest/bootstrap.js");
        const app = await createNestApiApp();
        try {
          await app.init();
          const server = app.getHttpServer();
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const origin = "http://127.0.0.1:" + server.address().port + "/api/local-referrals";
          const get = (path: string, session?: string) =>
            fetch(origin + path, { headers: session ? { "x-nelyo-session": session } : {} });
          expect((await get("/patient")).status).toBe(401);
          expect((await get("/patient", owner.ctx!.sessionId)).status).toBe(404);
          expect((await get("", p.ctx!.sessionId)).status).toBe(401);
          const patientList = await get("/patient", p.ctx!.sessionId);
          expect(patientList.status).toBe(200);
          expect(patientList.headers.get("cache-control")).toBe("no-store");
          expect((await patientList.json()).data).toHaveLength(2);
          expect((await (await get("/patient", other.ctx!.sessionId)).json()).data).toEqual([]);
          const receiverList = await get("", receiver.ctx!.sessionId);
          expect(receiverList.status).toBe(200);
          expect((await receiverList.json()).data).toEqual([]);
          expect((await get("/acute", wrong.ctx!.sessionId)).status).toBe(404);
          expect((await get("/acute", owner.ctx!.sessionId)).status).toBe(200);
        } finally {
          await app.close();
          for (const [key, value] of Object.entries(previousEnv))
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
      } finally {
        db.release();
      }
    }, 60000);
  }
);
