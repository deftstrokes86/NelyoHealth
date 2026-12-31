import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabasePool, listPatientPortalVisits } from "../../packages/database/src/index.js";
import {
  createPgMessagingServiceDeps,
  readMessageThread,
  postMessage,
  type MessageAccessContext
} from "../../apps/api/src/messaging-service.js";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";

describe.skipIf(process.env.NELYO_RUN_DB_INTEGRATION !== "1")(
  "Stage 8 synthetic clinical release and messaging HTTP journey",
  () => {
    const pool = createDatabasePool();
    afterAll(() => pool.end(), 30000);
    it("preserves signed history, exact-visit permissions, consent epochs and synthetic messages", async () => {
      const id = () => randomUUID();
      const tenant = id(),
        foreign = id(),
        reviewer = id();
      const db = await pool.connect();
      const env = {
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
        NELYO_LOCAL_CARE_JOURNEY_TENANT: tenant,
        NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer,
        NELYO_LOCAL_CLINICAL_RECORDS: "1"
      };
      const previous = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
      async function account(org: string | null, role = "clinician") {
        const person = id(),
          account = id(),
          session = id(),
          membership = id(),
          assignment = id();
        await db.query(
          "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Person')",
          [person]
        );
        await db.query(
          "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,$4,NOW())",
          [account, person, account + "@example.invalid", org === null]
        );
        if (org) {
          await db.query(
            "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
            [membership, org, person]
          );
          await db.query(
            "INSERT INTO nelyo_tenancy.role_assignment(id,organization_id,membership_id,role_code) VALUES($1,$2,$3,$4)",
            [assignment, org, membership, role]
          );
          if (role === "clinician")
            await db.query(
              "INSERT INTO nelyo_foundation.synthetic_clinician_application(tenant_id,account_id,person_id,credential_ref,specialty,state,version,membership_id,role_assignment_id) VALUES($1,$2,$3,'SYN-LIC-FIXTURE1','general-practice','approved',1,$4,$5)",
              [org, account, person, membership, assignment]
            );
        } else {
          await db.query(
            "INSERT INTO nelyo_patient.patient_profile(patient_id,person_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
            [id(), person, tenant]
          );
        }
        await db.query(
          "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
          [session, account, org, org ? "elevated" : "primary"]
        );
        return { person, account, session, assignment };
      }
      try {
        for (const org of [tenant, foreign])
          await db.query(
            "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Clinic','SYN-Clinic','hospital')",
            [org]
          );
        const p = await account(null),
          other = await account(null),
          clinician = await account(tenant),
          wrong = await account(tenant),
          stranger = await account(foreign),
          admin = await account(tenant, "organization-admin");
        const consentId = id();
        await db.query(
          "INSERT INTO nelyo_consent.consent_record(consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
          [consentId, p.person, tenant]
        );
        await db.query(
          "INSERT INTO nelyo_consent.consent_version(consent_id,version,status,granted_domains,effective_date,created_at,created_by_actor_ref) VALUES($1,1,'granted','{}',NOW()-INTERVAL '1 day',NOW(),$2)",
          [consentId, p.account]
        );
        const visit = id(),
          consultation = id(),
          secondVisit = id(),
          secondConsultation = id();
        for (const [appointment, consult] of [
          [visit, consultation],
          [secondVisit, secondConsultation]
        ]) {
          await db.query(
            "INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status) VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','telemedicine','completed')",
            [appointment, p.person, clinician.person, tenant]
          );
          await db.query(
            "INSERT INTO nelyo_consultation.consultation(consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status,clinical_notes) VALUES($1,$2,$3,$4,$5,'telemedicine','completed','PRIVATE-NOTE-SENTINEL')",
            [consult, appointment, p.person, clinician.person, tenant]
          );
          await db.query(
            "INSERT INTO nelyo_consultation.portal_visit(appointment_ref,consultation_ref) VALUES($1,$2)",
            [appointment, consult]
          );
          await db.query(
            "INSERT INTO nelyo_consultation.portal_visit_release(consultation_ref,signed_by_account_ref,signed_at,patient_summary,next_steps) VALUES($1,$2,NOW(),'SYN-ORIGINAL SUMMARY','SYN-ORIGINAL NEXT STEPS')",
            [consult, clinician.account]
          );
        }
        const record = id(),
          document = id();
        await db.query(
          "INSERT INTO nelyo_medical_record.medical_record(record_id,patient_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
          [record, p.person, tenant]
        );
        await db.query(
          "INSERT INTO nelyo_medical_record.medical_record_entry(entry_id,record_id,entry_type,author_ref,clinical_content,status,recorded_at) VALUES($1,$2,'note',$3,'PRIVATE-RECORD-SENTINEL','active',NOW())",
          [id(), record, clinician.account]
        );
        await db.query(
          "INSERT INTO nelyo_document.document(document_id,patient_ref,organization_ref,uploaded_by_ref,document_type,title,storage_key,content_type,status,uploaded_at) VALUES($1,$2,$3,$4,'clinical-note','PRIVATE-TITLE-SENTINEL','PRIVATE-STORAGE-KEY-SENTINEL','text/plain','active',NOW())",
          [document, p.person, tenant, clinician.account]
        );
        const testCode = "SYN-LAB-STAGE8-" + id().slice(0, 8).toUpperCase(),
          lab = id(),
          foreignLab = id(),
          facility = id(),
          referral = id();
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_lab_catalog(code,display_name,self_request_allowed,enabled) VALUES($1,'SYN-TEST',TRUE,TRUE)",
          [testCode]
        );
        for (const [request, person] of [
          [lab, p.person],
          [foreignLab, other.person]
        ]) {
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_diagnostic_request(request_id,patient_person_id,care_tenant_id,test_code,state,version) VALUES($1,$2,$3,$4,'released',2)",
            [request, person, tenant, testCode]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_result_release(request_id,request_version,result_value,author_account_id,reviewer_account_id,released_by) VALUES($1,2,$2,$3,$4,$5)",
            [
              request,
              request === lab ? "SYN-MY-RESULT" : "SYN-OTHER-RESULT",
              clinician.account,
              wrong.account,
              p.account
            ]
          );
        }
        await db.query(
          "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Referrer')",
          [facility, foreign]
        );
        await db.query(
          "INSERT INTO nelyo_foundation.synthetic_referral_directory(facility_id,receiver_tenant_id,source_tenant_id,receiver_account_id,display_name,capability,enabled) VALUES($1,$2,$3,$4,'SYN-Specialist','specialist-fixture',TRUE)",
          [facility, foreign, tenant, stranger.account]
        );
        await db.query(
          "INSERT INTO nelyo_foundation.synthetic_referral(id,source_tenant_id,appointment_id,consultation_id,patient_person_id,owner_account_id,facility_id,receiver_account_id,receiver_tenant_id,priority,reason,facility_name,capability,state,share_authorized) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'routine','follow-up-fixture','SYN-Specialist','specialist-fixture','issued',FALSE)",
          [
            referral,
            tenant,
            visit,
            consultation,
            p.person,
            clinician.account,
            facility,
            stranger.account,
            foreign
          ]
        );
        Object.assign(process.env, env);
        const app = await createNestApiApp();
        try {
          await app.init();
          const server = app.getHttpServer();
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const origin =
            "http://127.0.0.1:" + server.address().port + "/api/local-clinical-records";
          const req = (path: string, session?: string, body?: unknown) =>
            fetch(origin + path, {
              method: body === undefined ? "GET" : "POST",
              headers: {
                "content-type": "application/json",
                ...(session ? { "x-nelyo-session": session } : {})
              },
              ...(body === undefined ? {} : { body: JSON.stringify(body) })
            });
          async function ok(path: string, session: string, body?: unknown) {
            const r = await req(path, session, body);
            const result = await r.json();
            expect(r.status, JSON.stringify(result)).toBe(200);
            expect(r.headers.get("cache-control")).toBe("no-store");
            return result.data;
          }
          expect((await req("/patient")).status).toBe(401);
          const first = await ok("/patient", p.session);
          expect(first.visits).toHaveLength(2);
          expect(first.visits.find((x: { id: string }) => x.id === visit)).toMatchObject({
            shareVersion: 0,
            sharing: false,
            releases: [{ version: 1, summary: "SYN-ORIGINAL SUMMARY" }]
          });
          expect(first.recordEntries).toHaveLength(1);
          expect(first.documents).toHaveLength(1);
          expect(first.diagnostics).toEqual([
            expect.objectContaining({ id: lab, result: "SYN-MY-RESULT", releasedVersion: 2 })
          ]);
          expect(first.referrals).toEqual([
            expect.objectContaining({ id: referral, state: "issued", priority: "routine" })
          ]);
          expect(JSON.stringify(first)).not.toContain("SYN-OTHER-RESULT");
          expect(JSON.stringify(first)).not.toContain(stranger.account);

          expect(JSON.stringify(first)).not.toContain("PRIVATE-");
          expect((await ok("/patient", other.session)).visits).toEqual([]);
          expect(await ok("/clinician", clinician.session)).toEqual([]);
          expect(
            (await req("/patient/" + visit, other.session, { action: "grant", version: 0 })).status
          ).toBe(404);
          expect(
            (
              await req("/clinician/" + visit, admin.session, {
                action: "amend",
                version: 1,
                scopeVersion: 0,
                summary: "SYN-CORRECTED",
                nextSteps: "SYN-NEXT",
                reason: "SYN-CORRECTION",
                approved: true
              })
            ).status
          ).toBe(404);
          expect(
            await ok("/patient/" + visit, p.session, { action: "grant", version: 0 })
          ).toMatchObject({ shareVersion: 1, sharing: true });
          expect(
            (await req("/patient/" + visit, p.session, { action: "grant", version: 0 })).status
          ).toBe(409);
          expect(
            (await ok("/clinician", clinician.session)).map((r: { id: string }) => r.id)
          ).toEqual([visit]);
          expect(await ok("/clinician", wrong.session)).toEqual([]);
          expect((await req("/clinician", stranger.session)).status).toBe(404);
          const messageId = id();
          const message = {
            action: "message",
            scopeVersion: 1,
            id: messageId,
            code: "question-fixture"
          };
          expect(await ok("/patient/" + visit, p.session, message)).toMatchObject({
            messageId,
            status: "recorded"
          });
          expect(await ok("/patient/" + visit, p.session, message)).toMatchObject({
            messageId,
            status: "recorded"
          });
          expect(
            (await req("/patient/" + visit, p.session, { ...message, code: "follow-up-fixture" }))
              .status
          ).toBe(409);
          expect(
            (await req("/patient/" + secondVisit, p.session, { ...message, id: id() })).status
          ).toBe(404);
          expect(
            await ok("/clinician/" + visit, clinician.session, {
              action: "message",
              scopeVersion: 1,
              id: id(),
              code: "acknowledged-fixture"
            })
          ).toMatchObject({ status: "recorded" });
          expect(
            (
              await req("/clinician/" + visit, wrong.session, {
                action: "message",
                scopeVersion: 1,
                id: id(),
                code: "acknowledged-fixture"
              })
            ).status
          ).toBe(404);
          const amendment = {
            action: "amend",
            scopeVersion: 1,
            version: 1,
            summary: "SYN-CORRECTED SUMMARY",
            nextSteps: "SYN-CORRECTED NEXT STEPS",
            reason: "SYN-CORRECTION",
            approved: true
          };
          expect(await ok("/clinician/" + visit, clinician.session, amendment)).toMatchObject({
            releaseVersion: 2
          });
          expect((await req("/clinician/" + visit, clinician.session, amendment)).status).toBe(409);
          expect(
            (
              await req("/clinician/" + visit, clinician.session, {
                ...amendment,
                version: 2,
                summary: "real text forbidden"
              })
            ).status
          ).toBe(400);
          const latest = (await ok("/patient", p.session)).visits.find(
            (r: { id: string }) => r.id === visit
          );
          expect(latest.releases.map((r: { summary: string }) => r.summary)).toEqual([
            "SYN-ORIGINAL SUMMARY",
            "SYN-CORRECTED SUMMARY"
          ]);
          expect(latest.messages).toHaveLength(2);
          const appointmentRecords = await listPatientPortalVisits(db, {
            personRef: p.person,
            organizationRef: tenant
          });
          expect(appointmentRecords.find((r) => r.appointmentId === visit)).toMatchObject({
            patientSummary: "SYN-CORRECTED SUMMARY",
            nextSteps: "SYN-CORRECTED NEXT STEPS"
          });
          const thread = (
            await db.query<{ thread_ref: string }>(
              "SELECT thread_ref FROM nelyo_consultation.synthetic_visit_message_thread WHERE consultation_ref=$1",
              [consultation]
            )
          ).rows[0]!.thread_ref;
          const messageAccess: MessageAccessContext = {
            decisionRequestId: id(),
            actorId: p.account,
            actorRole: "patient",
            actorType: "patient",
            patientId: p.person,
            organizationId: tenant,
            purpose: "care-coordination",
            requiresRelationship: false,
            relationshipType: "none",
            requestedConsentDomains: [],
            sessionStatus: "active",
            sameTenant: true,
            emergencyStatus: "none",
            activeEncounter: false,
            evaluatedAt: new Date().toISOString()
          };
          const legacyMessaging = createPgMessagingServiceDeps(pool);
          expect(
            (await readMessageThread(legacyMessaging, { threadId: thread, access: messageAccess }))
              .status
          ).toBe("not-found");
          const k = id();
          expect(
            (
              await postMessage(legacyMessaging, {
                threadId: thread,
                access: messageAccess,
                body: "private fixture",
                actor: {
                  accountRef: p.account,
                  personaKind: "personal",
                  actorRole: "patient",
                  tenantRef: null
                },
                safeContext: {
                  requestId: k,
                  correlationId: k,
                  idempotencyKey: k,
                  operationTag: "stage8.generic-bypass-check"
                }
              })
            ).status
          ).toBe("not-found");
          const messageEvents = (
            await db.query(
              "SELECT payload_json::text FROM nelyo_foundation.transactional_outbox WHERE aggregate_id IN ($1,$2)",
              [thread, consultation]
            )
          ).rows;
          expect(messageEvents.length).toBeGreaterThanOrEqual(3);
          expect(JSON.stringify(messageEvents)).not.toMatch(
            /ORIGINAL SUMMARY|CORRECTED SUMMARY|question-fixture|acknowledged-fixture|PRIVATE-/
          );

          expect(latest.messages.every((m: { status: string }) => m.status === "recorded")).toBe(
            true
          );
          expect(
            await db
              .query(
                "UPDATE nelyo_consultation.portal_visit_release SET patient_summary='overwrite' WHERE consultation_ref=$1",
                [consultation]
              )
              .catch((e) => e.message)
          ).toMatch(/immutable/i);
          expect(
            await db
              .query(
                "UPDATE nelyo_consultation.synthetic_visit_release_amendment SET patient_summary='overwrite' WHERE consultation_ref=$1",
                [consultation]
              )
              .catch((e) => e.message)
          ).toMatch(/immutable/i);
          await db.query(
            "UPDATE nelyo_consent.consent_version SET status='revoked',revoked_at=NOW() WHERE consent_id=$1 AND version=1",
            [consentId]
          );
          expect(await ok("/clinician", clinician.session)).toEqual([]);
          expect(
            (await req("/clinician/" + visit, clinician.session, { ...amendment, version: 2 }))
              .status
          ).toBe(404);
          expect(
            (await ok("/patient", p.session)).visits.find((r: { id: string }) => r.id === visit)
          ).toMatchObject({ sharing: false, releases: latest.releases, messages: latest.messages });
          await db.query(
            "INSERT INTO nelyo_consent.consent_version(consent_id,version,status,granted_domains,effective_date,created_at,created_by_actor_ref) VALUES($1,2,'granted','{}',NOW()-INTERVAL '1 second',NOW(),$2)",
            [consentId, p.account]
          );
          await db.query(
            "UPDATE nelyo_consent.consent_record SET current_version=2 WHERE consent_id=$1",
            [consentId]
          );
          expect(await ok("/clinician", clinician.session)).toEqual([]);
          expect(
            await ok("/patient/" + visit, p.session, { action: "grant", version: 1 })
          ).toMatchObject({ shareVersion: 2, sharing: true });
          expect(
            await ok("/patient/" + visit, p.session, { action: "withdraw", version: 2 })
          ).toMatchObject({ shareVersion: 3, sharing: false });
          expect(await ok("/clinician", clinician.session)).toEqual([]);
          expect(
            (await req("/patient/" + visit, p.session, { ...message, id: id(), scopeVersion: 3 }))
              .status
          ).toBe(404);
          expect(
            await ok("/patient/" + visit, p.session, { action: "grant", version: 3 })
          ).toMatchObject({ shareVersion: 4, sharing: true });
          await db.query("UPDATE nelyo_tenancy.role_assignment SET status='revoked' WHERE id=$1", [
            clinician.assignment
          ]);
          expect((await req("/clinician", clinician.session)).status).not.toBe(200);
          const audit = (
            await db.query(
              "SELECT safe_details::text FROM nelyo_foundation.audit_event WHERE action LIKE 'local-clinical-record.%'"
            )
          ).rows;
          expect(JSON.stringify(audit)).not.toMatch(
            /ORIGINAL SUMMARY|CORRECTED SUMMARY|PRIVATE-|question-fixture/
          );
        } finally {
          await app.close();
        }
      } finally {
        db.release();
        for (const [k, v] of Object.entries(previous))
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
      }
    }, 60000);
  }
);
