import { hashPassword } from "../../apps/api/src/password-hashing.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/src/clinician-totp.js";
import { createDiagnosticManagementService } from "../../apps/api/src/local-synthetic/diagnostic-management-service.js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createPasswordCredential, createDatabasePool } from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createLocalDiagnosticsService } from "../../apps/api/src/local-synthetic/diagnostics-service.js";

describe.skipIf(process.env.NELYO_RUN_DB_INTEGRATION !== "1")(
  "local diagnostic database journey",
  () => {
    const pool = createDatabasePool();
    afterAll(() => pool.end());
    it("finds only eligible 4 km fictional offers, prevents cross-account use and double booking, verifies and releases independent specimen results", async () => {
      const db = await pool.connect();
      const care = randomUUID(),
        lab = randomUUID(),
        outside = randomUUID(),
        reviewer = randomUUID(),
        code = "SYN-LAB-" + randomUUID().slice(0, 8).toUpperCase(),
        restricted = code + "-R";
      const env = {
        NODE_ENV: "test" as const,
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
        NELYO_LOCAL_CARE_JOURNEY_TENANT: care,
        NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer,
        NELYO_LOCAL_DIAGNOSTICS: "1"
      };
      const svc = createLocalDiagnosticsService(pool, env),
        disabled = createLocalDiagnosticsService(pool, { ...env, NELYO_LOCAL_DIAGNOSTICS: "0" });
      const ports = createPgActingContextPorts(pool);
      async function org(id: string, type: string) {
        await db.query(
          "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Org','SYN-Org',$2)",
          [id, type]
        );
      }
      async function account(tenant?: string, role = "lab-technician") {
        const person = randomUUID(),
          accountId = randomUUID(),
          sessionId = randomUUID();
        await db.query(
          "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Person')",
          [person]
        );
        await db.query(
          "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,$4,NOW())",
          [accountId, person, accountId + "@example.invalid", !tenant]
        );
        if (tenant) {
          const m = randomUUID();
          await db.query(
            "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
            [m, tenant, person]
          );
          await db.query(
            "INSERT INTO nelyo_tenancy.role_assignment(organization_id,membership_id,role_code) VALUES($1,$2,$3)",
            [tenant, m, role]
          );
        }
        await db.query(
          "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
          [sessionId, accountId, tenant ?? null, tenant ? "elevated" : "primary"]
        );
        return {
          accountId,
          person,
          ctx: await resolveActingContext(ports, { accountId, sessionId })
        };
      }
      async function branch(orgId: string, lon: number, verified: boolean) {
        const id = randomUUID();
        await db.query(
          "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Branch')",
          [id, orgId]
        );
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_lab_branch(branch_id,lab_org_id,care_tenant_id,provider_display_name,position,verified) VALUES($1,$2,$3,'SYN-Lab',ST_SetSRID(ST_MakePoint($4,0),4326)::geography,$5)",
          [id, orgId, care, lon, verified]
        );
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_lab_slot(branch_id,test_code,starts_at,price_minor,enabled) VALUES($1,$2,NOW()+INTERVAL '1 day',150000,true)",
          [id, code]
        );
        return id;
      }
      try {
        await org(care, "hospital");
        await org(lab, "laboratory");
        await org(outside, "laboratory");
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_lab_catalog(code,display_name,self_request_allowed,enabled) VALUES($1,'SYN-Eligible',true,true),($2,'SYN-Restricted',false,true)",
          [code, restricted]
        );
        const p = await account(),
          other = await account(),
          tech = await account(lab),
          review = await account(lab),
          outsider = await account(outside);
        const near = await branch(lab, 0.01, true);
        await branch(lab, 0.1, true);
        await branch(lab, 0.005, false);
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_lab_staff(branch_id,account_id,qualified_reviewer,verified) VALUES($1,$2,true,true),($1,$3,true,true)",
          [near, tech.accountId, review.accountId]
        );
        expect(await disabled.patientStatus(p.ctx)).toBeNull();
        expect(await svc.request(p.ctx, { testCode: restricted })).toBe("invalid");
        const a = await svc.request(p.ctx, { testCode: code }),
          b = await svc.request(other.ctx, { testCode: code });
        if (!a || typeof a === "string" || !b || typeof b === "string")
          throw new Error("Fixture creation failed");
        expect(
          await svc.discover(other.ctx, {
            requestId: a.requestId,
            latitude: 0,
            longitude: 0,
            locationAuthorized: true
          })
        ).toBeNull();
        expect(
          await svc.discover(p.ctx, {
            requestId: a.requestId,
            latitude: 0,
            longitude: 0,
            locationAuthorized: false
          })
        ).toBe("invalid");
        const results = await svc.discover(p.ctx, {
          requestId: a.requestId,
          latitude: 0,
          longitude: 0,
          locationAuthorized: true
        });
        const results2 = await svc.discover(other.ctx, {
          requestId: b.requestId,
          latitude: 0,
          longitude: 0,
          locationAuthorized: true
        });
        if (!results || typeof results === "string" || !results2 || typeof results2 === "string")
          throw new Error("Search failed");
        expect(results.offers).toHaveLength(1);
        expect(Object.keys(results.offers[0]!).sort()).toEqual([
          "appointmentTime",
          "currency",
          "priceMinor",
          "providerDisplayName",
          "token"
        ]);
        const token = results.offers[0]!.token;
        expect(
          await svc.patientCommand(other.ctx, {
            requestId: b.requestId,
            version: 1,
            action: "select",
            token
          })
        ).toBe("conflict");
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: a.requestId,
            version: 1,
            action: "select",
            token
          })
        ).toMatchObject({ state: "selected", version: 2 });
        expect(
          await svc.patientCommand(other.ctx, {
            requestId: b.requestId,
            version: 1,
            action: "select",
            token: results2.offers[0]!.token
          })
        ).toBe("conflict");
        expect(await svc.request(p.ctx, { testCode: code })).toEqual({
          requestId: a.requestId,
          version: 2
        });
        expect(await svc.staffStatus(outsider.ctx)).toBeNull();
        expect(await svc.staffStatus(tech.ctx)).toMatchObject({ requests: [] });
        const booked = await svc.patientCommand(p.ctx, {
          requestId: a.requestId,
          version: 2,
          action: "fixture-pay"
        });
        if (!booked || typeof booked === "string") throw new Error("Booking failed");
        expect(booked).toMatchObject({
          state: "booked",
          version: 3,
          providerDisplayName: "SYN-Lab"
        });
        const step = (
          ctx: typeof p.ctx,
          action: string,
          v: number,
          extra: Record<string, unknown> = {}
        ) =>
          svc.staffCommand(ctx, {
            requestId: a.requestId,
            branchId: near,
            version: v,
            action,
            specimenRef: booked.specimenRef,
            ...extra
          });
        expect(await step(tech.ctx, "collect", 3, { specimenRef: randomUUID() })).toBe("conflict");
        expect(
          await step(tech.ctx, "collect", 3, { specimenRef: booked.specimenRef })
        ).toMatchObject({ state: "collected", version: 4 });
        expect(await step(tech.ctx, "result", 3, { result: "SYN-RESULT-1" })).toBe("conflict");
        expect(
          await step(tech.ctx, "result", 4, {
            result: "SYN-WRONG-SPECIMEN",
            specimenRef: randomUUID()
          })
        ).toBe("conflict");
        expect(await step(tech.ctx, "result", 4, { result: "SYN-RESULT-1" })).toMatchObject({
          state: "review",
          version: 5
        });
        expect(await svc.patientStatus(p.ctx)).toMatchObject({ requests: [{ state: "review" }] });
        expect(JSON.stringify(await svc.patientStatus(p.ctx))).not.toContain("SYN-RESULT-1");
        expect(await step(tech.ctx, "review", 5)).toBe("conflict");
        expect(await step(review.ctx, "release", 5)).toBe("conflict");
        expect(await step(review.ctx, "review", 5)).toMatchObject({
          state: "verified",
          version: 6
        });
        expect(await step(review.ctx, "release", 6)).toMatchObject({
          state: "released",
          version: 7
        });
        expect(await svc.patientStatus(p.ctx)).toMatchObject({
          requests: [{ state: "released", result: "SYN-RESULT-1" }]
        });
        expect(JSON.stringify(await svc.patientStatus(other.ctx))).not.toContain("SYN-RESULT-1");
        expect(await step(review.ctx, "release", 6)).toBe("conflict");
        expect(await step(review.ctx, "correct", 7)).toMatchObject({
          state: "collected",
          version: 8
        });
        expect(await svc.patientStatus(p.ctx)).toMatchObject({
          requests: [{ state: "collected", result: "SYN-RESULT-1", correctionPending: true }]
        });
        expect(await step(tech.ctx, "result", 8, { result: "SYN-RESULT-2" })).toMatchObject({
          state: "review",
          version: 9
        });
        expect(await step(review.ctx, "review", 9)).toMatchObject({
          state: "verified",
          version: 10
        });
        expect(await step(review.ctx, "release", 10)).toMatchObject({
          state: "released",
          version: 11
        });
        expect(await svc.patientStatus(p.ctx)).toMatchObject({
          requests: [{ result: "SYN-RESULT-2", resultVersion: 11 }]
        });
        const releaseHistory = await db.query(
          "SELECT result_value FROM nelyo_marketplace.synthetic_lab_result_release WHERE request_id=$1 ORDER BY request_version",
          [a.requestId]
        );
        expect(releaseHistory.rows.map((x) => x.result_value)).toEqual([
          "SYN-RESULT-1",
          "SYN-RESULT-2"
        ]);
        await expect(
          db.query(
            "UPDATE nelyo_marketplace.synthetic_lab_result_release SET result_value='SYN-ALTERED' WHERE request_id=$1",
            [a.requestId]
          )
        ).rejects.toThrow(/immutable/);
        const careClinician = await account(care, "clinician"),
          labAdmin = await account(lab, "organization-admin");
        const management = createDiagnosticManagementService(pool, {
          ...env,
          NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: careClinician.accountId
        });
        expect(await management.dashboard(p.ctx)).toBeNull();
        const extraBranch = randomUUID();
        await db.query(
          "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Second')",
          [extraBranch, lab]
        );
        expect(
          await management.command(labAdmin.ctx, {
            action: "branch-request",
            branchId: extraBranch,
            displayName: "SYN-Local Lab",
            latitude: 0,
            longitude: 0.02
          })
        ).toEqual({ saved: true });
        expect(
          await management.command(labAdmin.ctx, {
            action: "branch-review",
            branchId: extraBranch,
            verified: true
          })
        ).toBeNull();
        expect(
          await management.command(careClinician.ctx, {
            action: "branch-review",
            branchId: extraBranch,
            verified: true
          })
        ).toEqual({ saved: true });
        expect(
          await management.command(labAdmin.ctx, {
            action: "staff-request",
            branchId: extraBranch,
            accountId: tech.accountId
          })
        ).toEqual({ saved: true });
        expect(
          await management.command(careClinician.ctx, {
            action: "staff-review",
            branchId: extraBranch,
            accountId: tech.accountId,
            verified: true,
            qualifiedReviewer: false
          })
        ).toEqual({ saved: true });
        expect(
          await management.command(labAdmin.ctx, {
            action: "slot",
            branchId: extraBranch,
            testCode: restricted,
            startsAt: new Date(Date.now() + 3600000).toISOString(),
            priceMinor: 100000,
            enabled: true
          })
        ).toEqual({ saved: true });
        await db.query(
          "INSERT INTO nelyo_patient.patient_profile(patient_id,person_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
          [randomUUID(), p.person, care]
        );
        const appointmentId = randomUUID(),
          consultationId = randomUUID();
        await db.query(
          "INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status) VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','consultation','checked-in')",
          [appointmentId, p.person, careClinician.person, care]
        );
        await db.query(
          "INSERT INTO nelyo_consultation.consultation(consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status) VALUES($1,$2,$3,$4,$5,'telemedicine','in-progress')",
          [consultationId, appointmentId, p.person, careClinician.person, care]
        );
        await db.query(
          "INSERT INTO nelyo_consultation.portal_visit(appointment_ref,consultation_ref) VALUES($1,$2)",
          [appointmentId, consultationId]
        );
        expect(
          await svc.issue(tech.ctx, { appointmentId, testCode: restricted, approved: true })
        ).toBeNull();
        const issued = await svc.issue(careClinician.ctx, {
          appointmentId,
          testCode: restricted,
          approved: true
        });
        if (!issued || typeof issued === "string") throw new Error("Clinical order not issued");
        expect(
          await svc.issue(careClinician.ctx, {
            appointmentId,
            testCode: restricted,
            approved: true
          })
        ).toEqual(issued);
        expect(await svc.clinicianStatus(careClinician.ctx)).toMatchObject({
          requests: [
            { requestId: issued.requestId, consultationRef: consultationId, state: "requested" }
          ]
        });
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: issued.requestId,
            version: 1,
            action: "share",
            share: true
          })
        ).toMatchObject({ shareWithClinician: true, version: 2 });
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: issued.requestId,
            version: 2,
            action: "share",
            share: false
          })
        ).toMatchObject({ shareWithClinician: false, version: 3 });
        await db.query(
          "UPDATE nelyo_consultation.consultation SET status='completed' WHERE consultation_id=$1",
          [consultationId]
        );
        expect(
          await svc.issue(careClinician.ctx, {
            appointmentId,
            testCode: restricted,
            approved: true
          })
        ).toBeNull();
        expect(
          await management.command(labAdmin.ctx, {
            action: "staff-request",
            branchId: extraBranch,
            accountId: review.accountId
          })
        ).toEqual({ saved: true });
        expect(
          await management.command(careClinician.ctx, {
            action: "staff-review",
            branchId: extraBranch,
            accountId: review.accountId,
            verified: true,
            qualifiedReviewer: true
          })
        ).toEqual({ saved: true });
        const clinicalOffers = await svc.discover(p.ctx, {
          requestId: issued.requestId,
          latitude: 0,
          longitude: 0,
          locationAuthorized: true
        });
        if (
          !clinicalOffers ||
          typeof clinicalOffers === "string" ||
          clinicalOffers.offers.length !== 1
        )
          throw new Error("Clinical fixture offer absent");
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: issued.requestId,
            version: 3,
            action: "select",
            token: clinicalOffers.offers[0]!.token
          })
        ).toMatchObject({ state: "selected", version: 4 });
        const clinicalBooked = await svc.patientCommand(p.ctx, {
          requestId: issued.requestId,
          version: 4,
          action: "fixture-pay"
        });
        if (!clinicalBooked || typeof clinicalBooked === "string")
          throw new Error("Clinical booking failed");
        const clinicalStep = (
          ctx: typeof p.ctx,
          action: string,
          v: number,
          extra: Record<string, unknown> = {}
        ) =>
          svc.staffCommand(ctx, {
            requestId: issued.requestId,
            branchId: extraBranch,
            version: v,
            action,
            specimenRef: clinicalBooked.specimenRef,
            ...extra
          });
        expect(
          await clinicalStep(tech.ctx, "collect", 5, { specimenRef: clinicalBooked.specimenRef })
        ).toMatchObject({ state: "collected", version: 6 });
        expect(
          await clinicalStep(tech.ctx, "result", 6, { result: "SYN-CLINICAL-RESULT" })
        ).toMatchObject({ state: "review", version: 7 });
        expect(await clinicalStep(review.ctx, "review", 7)).toMatchObject({
          state: "verified",
          version: 8
        });
        expect(await clinicalStep(review.ctx, "release", 8)).toMatchObject({
          state: "released",
          version: 9
        });
        expect(JSON.stringify(await svc.clinicianStatus(careClinician.ctx))).not.toContain(
          "SYN-CLINICAL-RESULT"
        );
        expect(JSON.stringify(await svc.patientStatus(p.ctx))).toContain("SYN-CLINICAL-RESULT");
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: issued.requestId,
            version: 9,
            action: "share",
            share: true
          })
        ).toMatchObject({ shareWithClinician: true, version: 10 });
        expect(await svc.clinicianStatus(careClinician.ctx)).toMatchObject({
          requests: [
            {
              requestId: issued.requestId,
              consultationRef: consultationId,
              result: "SYN-CLINICAL-RESULT"
            }
          ]
        });
        expect(
          await svc.patientCommand(p.ctx, {
            requestId: issued.requestId,
            version: 10,
            action: "share",
            share: false
          })
        ).toMatchObject({ shareWithClinician: false, version: 11 });
        expect(JSON.stringify(await svc.clinicianStatus(careClinician.ctx))).not.toContain(
          "SYN-CLINICAL-RESULT"
        );
        const mfaKey = randomBytes(32),
          seed = randomBytes(20),
          password = randomUUID() + "!Aa";
        const hash = await hashPassword(password);
        await createPasswordCredential(db, {
          userAccountId: tech.accountId,
          passwordHash: hash.hash,
          algorithm: hash.algorithm
        });
        await db.query(
          "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
          [tech.accountId, lab, sealClinicianTotp(seed, mfaKey, tech.accountId, lab)]
        );
        const liveEnv = {
          ...env,
          NELYO_LOCAL_LABORATORY_TENANT: lab,
          NELYO_LOCAL_LABORATORY_MFA_KEY: mfaKey.toString("hex"),
          NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: careClinician.accountId
        };
        const oldEnv = Object.fromEntries(Object.keys(liveEnv).map((k) => [k, process.env[k]]));
        Object.assign(process.env, liveEnv);
        const { createNestApiApp } = await import("../../apps/api/src/nest/bootstrap.js");
        const app = await createNestApiApp();
        try {
          await app.init();
          const server = app.getHttpServer();
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const origin = "http://127.0.0.1:" + server.address().port;
          const get = (path: string, session?: string) =>
            fetch(origin + path, { headers: session ? { "x-nelyo-session": session } : {} });
          expect((await get("/api/local-diagnostics/patient")).status).toBe(401);
          expect((await get("/api/local-diagnostics/patient", tech.ctx!.sessionId)).status).toBe(
            404
          );
          const response = await get("/api/local-diagnostics/patient", p.ctx!.sessionId);
          expect(response.status).toBe(200);
          expect(response.headers.get("cache-control")).toBe("no-store");
          const post = (path: string, body: unknown) =>
            fetch(origin + path, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body)
            });
          const challenge = await post("/api/auth/laboratory-mfa/staff/start", {
            email: tech.accountId + "@example.invalid",
            password
          });
          expect(challenge.status).toBe(201);
          const challengeToken = (await challenge.json()).data.challengeToken;
          const otp = totpAtStep(seed, Math.floor(Date.now() / 30000));
          const complete = await post("/api/auth/laboratory-mfa/staff/complete", {
            challengeToken,
            code: otp
          });
          expect(complete.status).toBe(201);
          const session = (await complete.json()).data.sessionId;
          const staffResponse = await get("/api/local-diagnostics/staff", session);
          expect(staffResponse.status).toBe(200);
          expect(staffResponse.headers.get("cache-control")).toBe("no-store");
          expect(
            (await post("/api/auth/laboratory-mfa/staff/complete", { challengeToken, code: otp }))
              .status
          ).toBe(401);
          expect((await get("/api/local-diagnostics/management", session)).status).toBe(404);
        } finally {
          await app.close();
          for (const [key, value] of Object.entries(oldEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
          }
        }
        // Critical fixture review is retained, but cannot release/notify or overwrite prior signed results.
        expect(await step(review.ctx, "correct", 11)).toMatchObject({
          state: "collected",
          version: 12
        });
        expect(await step(tech.ctx, "result", 12, { result: "SYN-CRITICAL-REVIEW" })).toMatchObject(
          { state: "review", version: 13 }
        );
        expect(await step(review.ctx, "review", 13)).toMatchObject({
          state: "verified",
          version: 14
        });
        expect(await step(review.ctx, "release", 14)).toBe("conflict");
        expect(JSON.stringify(await svc.patientStatus(p.ctx))).not.toContain("SYN-CRITICAL-REVIEW");
        expect(
          (
            await db.query(
              "SELECT state,request_version FROM nelyo_marketplace.synthetic_lab_critical_review WHERE request_id=$1",
              [a.requestId]
            )
          ).rows
        ).toEqual([{ state: "review-required", request_version: 14 }]);
        expect(
          (
            await db.query(
              "SELECT count(*)::int AS count FROM nelyo_marketplace.synthetic_lab_result_release WHERE request_id=$1",
              [a.requestId]
            )
          ).rows[0]?.count
        ).toBe(2);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_lab_staff SET verified=false WHERE branch_id=$1 AND account_id=$2",
          [near, review.accountId]
        );
        expect(await svc.staffStatus(review.ctx)).toMatchObject({
          branches: [{ branchId: extraBranch }]
        });
        const events = await db.query(
          "SELECT version FROM nelyo_marketplace.synthetic_lab_event WHERE request_id=$1 ORDER BY version",
          [a.requestId]
        );
        expect(events.rows.map((x) => x.version)).toEqual([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14
        ]);
      } finally {
        db.release();
      }
    }, 120000);
  }
);
