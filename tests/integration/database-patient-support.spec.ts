import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext,
  type ActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createPatientSupportService } from "../../apps/api/src/local-synthetic/patient-support-service.js";
import { createSyntheticIdentityReviewService } from "../../apps/api/src/local-synthetic/synthetic-identity-review-service.js";
import { createPatientTotpSeed, sealPatientTotp } from "../../apps/api/src/patient-totp.js";
import { verifyPatientFactorForLogin } from "../../apps/api/src/patient-mfa-service.js";

const enabled = process.env.NELYO_RUN_DB_INTEGRATION === "1";
const env = [
  "HOST",
  "NELYO_DEPLOYMENT_ENV",
  "NELYO_LOCAL_OPERATOR_MFA",
  "NELYO_LOCAL_OPERATOR_MFA_KEY",
  "NELYO_LOCAL_OPERATOR_TENANT",
  "NELYO_CLINICIAN_MFA_TENANT_ID",
  "NELYO_CLINICIAN_MFA_KEY",
  "NELYO_LOCAL_CARE_JOURNEY_TENANT",
  "NELYO_LOCAL_SYNTHETIC_ID_REVIEW",
  "NELYO_LOCAL_SYNTHETIC_ID_REVIEWER",
  "NELYO_LOCAL_PATIENT_SUPPORT",
  "NELYO_LOCAL_PATIENT_MFA",
  "NELYO_PATIENT_MFA_KEY"
] as const;

describe.skipIf(!enabled)("persistent synthetic patient support", () => {
  const old = Object.fromEntries(env.map((key) => [key, process.env[key]]));
  const operatorTenant = randomUUID(),
    reviewTenant = randomUUID(),
    foreignTenant = randomUUID();
  const tenantIds = [operatorTenant, reviewTenant, foreignTenant];
  const patientKey = randomBytes(32);
  const accountIds: string[] = [],
    personIds: string[] = [];
  let pool: ReturnType<typeof createDatabasePool>;
  let service: ReturnType<typeof createPatientSupportService>;
  let patient: ActingContext, primaryPatient: ActingContext, otherPatient: ActingContext;
  let operator: ActingContext, readOnly: ActingContext, unauthorized: ActingContext;
  let foreignOperator: ActingContext, reviewer: ActingContext;
  let factorBox: string;
  const consentId = randomUUID();

  async function account(
    name: string,
    role?: "platform-admin" | "clinician",
    tenant?: string,
    elevated = true
  ) {
    const personId = randomUUID(),
      accountId = randomUUID(),
      sessionId = randomUUID();
    accountIds.push(accountId);
    personIds.push(personId);
    await pool.query("INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,$2)", [
      personId,
      "Synthetic Support " + name
    ]);
    await pool.query(
      `INSERT INTO nelyo_identity.user_account(id,person_id,login_email,status,patient_self_service,email_activated_at)
       VALUES($1,$2,$3,'active',$4,CASE WHEN $4 THEN NOW() ELSE NULL END)`,
      [accountId, personId, `support-${accountId}@example.invalid`, !role]
    );
    if (role) {
      const member = (
        await pool.query<{ id: string }>(
          "INSERT INTO nelyo_tenancy.organization_membership(organization_id,person_id,status) VALUES($1,$2,'active') RETURNING id",
          [tenant, personId]
        )
      ).rows[0]!.id;
      await pool.query(
        "INSERT INTO nelyo_tenancy.role_assignment(organization_id,membership_id,role_code,status) VALUES($1,$2,$3,'active')",
        [tenant, member, role]
      );
    }
    await pool.query(
      "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
      [sessionId, accountId, tenant ?? null, elevated ? "elevated" : "primary"]
    );
    return resolveActingContext(createPgActingContextPorts(pool), { accountId, sessionId });
  }
  async function grant(ctx: ActingContext, cap: string) {
    await pool.query(
      "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
      [ctx.activeTenantId, ctx.identity.accountId, cap]
    );
  }
  beforeAll(async () => {
    const config = localDatabaseConfigFromEnv();
    if (
      config.host !== "127.0.0.1" ||
      config.ssl ||
      !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(config.database) ||
      process.env.RENDER
    ) {
      throw new Error("Disposable local synthetic database required for support tests");
    }
    pool = createDatabasePool(config);
    for (const id of tenantIds) {
      await pool.query(
        "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'Synthetic Support Fixture','Synthetic Support Fixture','hospital')",
        [id]
      );
    }
    patient = await account("Patient");
    otherPatient = await account("Other patient");
    reviewer = await account("Reviewer", "clinician", reviewTenant);
    operator = await account("Operator", "platform-admin", operatorTenant);
    readOnly = await account("Read-only operator", "platform-admin", operatorTenant);
    unauthorized = await account("Unauthorized operator", "platform-admin", operatorTenant);
    foreignOperator = await account("Foreign operator", "platform-admin", foreignTenant);
    const primary = randomUUID();
    await pool.query(
      "INSERT INTO nelyo_identity.session(id,user_account_id,auth_level,expires_at) VALUES($1,$2,'primary',NOW()+INTERVAL '1 hour')",
      [primary, patient.identity.accountId]
    );
    primaryPatient = await resolveActingContext(createPgActingContextPorts(pool), {
      accountId: patient.identity.accountId,
      sessionId: primary
    });
    await grant(operator, "patients.read");
    await grant(operator, "patients.manage");
    await grant(readOnly, "patients.read");
    await grant(foreignOperator, "patients.manage");
    await grant(foreignOperator, "patients.read");
    process.env.HOST = "127.0.0.1";
    process.env.NELYO_DEPLOYMENT_ENV = "local";
    process.env.NELYO_LOCAL_OPERATOR_MFA = "1";
    process.env.NELYO_LOCAL_OPERATOR_TENANT = operatorTenant;
    process.env.NELYO_LOCAL_OPERATOR_MFA_KEY = randomBytes(32).toString("hex");
    process.env.NELYO_CLINICIAN_MFA_TENANT_ID = reviewTenant;
    process.env.NELYO_CLINICIAN_MFA_KEY = randomBytes(32).toString("hex");
    process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT = reviewTenant;
    process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW = "1";
    process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEWER = reviewer.identity.accountId;
    process.env.NELYO_LOCAL_PATIENT_SUPPORT = "1";
    process.env.NELYO_LOCAL_PATIENT_MFA = "1";
    process.env.NELYO_PATIENT_MFA_KEY = patientKey.toString("hex");
    const seed = createPatientTotpSeed();
    factorBox = sealPatientTotp(seed, patientKey, patient.identity.accountId);
    await pool.query(
      "INSERT INTO nelyo_identity.patient_totp(user_account_id,secret_box,last_accepted_step) VALUES($1,$2,0)",
      [patient.identity.accountId, factorBox]
    );
    await pool.query(
      "INSERT INTO nelyo_consent.consent_record(consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
      [consentId, patient.identity.personId, reviewTenant]
    );
    await pool.query(
      "INSERT INTO nelyo_consent.consent_version(consent_id,version,status,granted_domains,effective_date,created_at,created_by_actor_ref) VALUES($1,1,'granted',ARRAY['telemedicine'],NOW(),NOW(),$2)",
      [consentId, patient.identity.accountId]
    );
    service = createPatientSupportService(pool);
  });
  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM nelyo_consent.consent_record WHERE consent_id=$1", [consentId]);
      await pool.query(
        "DELETE FROM nelyo_foundation.audit_event WHERE aggregate_id IN (SELECT id::text FROM nelyo_foundation.synthetic_patient_support_case WHERE operator_tenant_id=$1) OR actor_account_ref=ANY($2::text[])",
        [operatorTenant, accountIds]
      );
      await pool.query(
        "DELETE FROM nelyo_foundation.synthetic_patient_support_history WHERE case_id IN (SELECT id FROM nelyo_foundation.synthetic_patient_support_case WHERE operator_tenant_id=ANY($1))",
        [tenantIds]
      );
      await pool.query(
        "DELETE FROM nelyo_foundation.synthetic_patient_support_case WHERE operator_tenant_id=ANY($1)",
        [tenantIds]
      );
      await pool.query(
        "DELETE FROM nelyo_identity.synthetic_id_review_history WHERE review_id IN (SELECT review_id FROM nelyo_identity.synthetic_id_review WHERE tenant_id=$1)",
        [reviewTenant]
      );
      await pool.query("DELETE FROM nelyo_identity.synthetic_id_review WHERE tenant_id=$1", [
        reviewTenant
      ]);
      await pool.query(
        "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=ANY($1)",
        [tenantIds]
      );
      await pool.query("DELETE FROM nelyo_tenancy.role_assignment WHERE organization_id=ANY($1)", [
        tenantIds
      ]);
      await pool.query(
        "DELETE FROM nelyo_tenancy.organization_membership WHERE organization_id=ANY($1)",
        [tenantIds]
      );
      await pool.query(
        "DELETE FROM nelyo_identity.authentication_event WHERE user_account_id=ANY($1)",
        [accountIds]
      );
      await pool.query("DELETE FROM nelyo_identity.patient_totp WHERE user_account_id=ANY($1)", [
        accountIds
      ]);
      await pool.query("DELETE FROM nelyo_identity.session WHERE user_account_id=ANY($1)", [
        accountIds
      ]);
      await pool.query("DELETE FROM nelyo_identity.user_account WHERE id=ANY($1)", [accountIds]);
      await pool.query("DELETE FROM nelyo_identity.person WHERE id=ANY($1)", [personIds]);
      await pool.query("DELETE FROM nelyo_tenancy.organization WHERE id=ANY($1)", [tenantIds]);
      await pool.end();
    }
    for (const key of env) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  function caseId(result: unknown) {
    expect(result).toMatchObject({ state: "open", version: 1 });
    return (result as { id: string }).id;
  }

  it("is disabled when local feature opt-in is absent", async () => {
    delete process.env.NELYO_LOCAL_PATIENT_SUPPORT;
    const off = createPatientSupportService(pool);
    expect(await off.patientCases(patient)).toBeNull();
    expect(await off.operatorCases(operator)).toBeNull();
    expect(await off.request(patient, { kind: "account-help" })).toBeNull();
    process.env.NELYO_LOCAL_PATIENT_SUPPORT = "1";
  });
  it("patient intake is own-account and no duplicate/unknown/body-leak case is permitted", async () => {
    expect(await service.request(otherPatient, { kind: "lost-authenticator" })).toBe("conflict");
    expect(
      await service.request(patient, {
        kind: "account-help",
        accountId: otherPatient.identity.accountId
      })
    ).toBe("invalid");
    expect(await service.request(operator, { kind: "account-help" })).toBeNull();
    const results = await Promise.all([
      service.request(patient, { kind: "account-help" }),
      service.request(patient, { kind: "account-help" })
    ]);
    expect(results.filter((x) => x === "conflict")).toHaveLength(1);
    const id = caseId(results.find((x) => x !== "conflict"));
    expect(await service.patientCases(otherPatient)).toEqual([]);
    expect(
      await service.change(otherPatient, id, { action: "cancel", version: 1 }, "patient")
    ).toBeNull();
    expect(await service.operatorCases(unauthorized)).toBeNull();
    expect(await service.operatorCases(foreignOperator)).toBeNull();
    expect(
      await service.change(readOnly, id, { action: "triage", version: 1 }, "operator")
    ).toBeNull();
    expect(
      await service.change(foreignOperator, id, { action: "triage", version: 1 }, "operator")
    ).toBeNull();
    const view = await service.operatorCases(readOnly);
    expect(view?.find((row) => row.id === id)).toMatchObject({
      kind: "account-help",
      state: "open",
      recoveryResetAvailable: false
    });
    expect(Object.keys(view![0]!).sort()).toEqual(
      [
        "id",
        "kind",
        "patientAcknowledged",
        "recoveryResetAvailable",
        "state",
        "updatedAt",
        "version"
      ].sort()
    );
  });
  it("routes a fixed complaint fixture without accepting complaint content or authorizing clinical access", async () => {
    expect(
      await service.request(patient, { kind: "service-complaint", clinicalNote: "forbidden" })
    ).toBe("invalid");
    const id = caseId(await service.request(patient, { kind: "service-complaint" }));
    expect(await service.request(patient, { kind: "service-complaint" })).toBe("conflict");
    expect(
      await service.change(otherPatient, id, { action: "acknowledge", version: 1 }, "patient")
    ).toBeNull();
    expect(await service.change(operator, id, { action: "close", version: 1 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(operator, id, { action: "triage", version: 1 }, "operator")
    ).toMatchObject({ state: "triaged" });
    expect(
      await service.change(operator, id, { action: "route", version: 2 }, "operator")
    ).toMatchObject({ state: "awaiting-patient" });
    expect(
      await service.change(patient, id, { action: "acknowledge", version: 3 }, "patient")
    ).toMatchObject({ state: "handoff-ready", recoveryResetAvailable: false });
    expect(
      await service.change(operator, id, { action: "close", version: 4 }, "operator")
    ).toMatchObject({ state: "closed", recoveryResetAvailable: false });
  });
  it("operator roles and version conflicts are enforced; cancelling or acknowledging is only by the subject", async () => {
    const id = caseId(await service.request(otherPatient, { kind: "identity-review-help" }));
    expect(
      await service.change(operator, id, { action: "triage", version: 1 }, "operator")
    ).toMatchObject({ state: "triaged", version: 2 });
    expect(await service.change(operator, id, { action: "triage", version: 1 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(operator, id, { action: "route", version: 2 }, "operator")
    ).toMatchObject({ state: "awaiting-patient", version: 3 });
    expect(await service.change(operator, id, { action: "close", version: 3 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(operator, id, { action: "acknowledge", version: 3 }, "operator")
    ).toBe("invalid");
    expect(
      await service.change(patient, id, { action: "acknowledge", version: 3 }, "patient")
    ).toBeNull();
    expect(
      await service.change(otherPatient, id, { action: "cancel", version: 3 }, "patient")
    ).toMatchObject({ state: "cancelled", version: 4 });
    expect(await service.change(operator, id, { action: "close", version: 4 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(otherPatient, id, { action: "acknowledge", version: 4 }, "patient")
    ).toBe("conflict");
  });
  it("MFA recovery handoff requires separate existing reviewer approval and elevated patient acknowledgment, never resets factor or sessions", async () => {
    const id = caseId(await service.request(patient, { kind: "lost-authenticator" }));
    expect(await service.change(operator, id, { action: "route", version: 1 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(operator, id, { action: "triage", version: 1 }, "operator")
    ).toMatchObject({ state: "triaged", version: 2 });
    expect(await service.change(operator, id, { action: "route", version: 2 }, "operator")).toBe(
      "conflict"
    );
    const identity = createSyntheticIdentityReviewService(pool);
    expect(await identity.submit(patient, "SYN-ID-SUPP0001", 0)).toMatchObject({
      state: "submitted"
    });
    const queued = await identity.queue(reviewer);
    expect(queued).toHaveLength(1);
    const review = queued![0]!;
    expect(await identity.decide(operator, review.reviewId, review.version, "approved")).toBeNull();
    expect(
      await identity.decide(reviewer, review.reviewId, review.version, "approved")
    ).toMatchObject({ state: "approved" });
    const before = (
      await pool.query(
        "SELECT secret_box,revoked_at,last_accepted_step FROM nelyo_identity.patient_totp WHERE user_account_id=$1",
        [patient.identity.accountId]
      )
    ).rows[0];
    const sessionBefore = (
      await pool.query(
        "SELECT id,status,auth_level FROM nelyo_identity.session WHERE user_account_id=$1 ORDER BY id",
        [patient.identity.accountId]
      )
    ).rows;
    const consentBefore = (
      await pool.query(
        "SELECT c.*,v.* FROM nelyo_consent.consent_record c JOIN nelyo_consent.consent_version v ON v.consent_id=c.consent_id WHERE c.patient_ref=$1",
        [patient.identity.personId]
      )
    ).rows;
    expect(
      await service.change(operator, id, { action: "route", version: 2 }, "operator")
    ).toMatchObject({ state: "awaiting-patient", version: 3, patientAcknowledged: false });
    expect(
      await service.change(primaryPatient, id, { action: "acknowledge", version: 3 }, "patient")
    ).toBe("conflict");
    expect(await service.change(operator, id, { action: "close", version: 3 }, "operator")).toBe(
      "conflict"
    );
    expect(
      await service.change(patient, id, { action: "acknowledge", version: 3 }, "patient")
    ).toMatchObject({
      state: "handoff-ready",
      patientAcknowledged: true,
      recoveryResetAvailable: false
    });
    expect(
      await service.change(operator, id, { action: "close", version: 4 }, "operator")
    ).toMatchObject({ state: "closed", version: 5, recoveryResetAvailable: false });
    expect(
      (
        await pool.query(
          "SELECT secret_box,revoked_at,last_accepted_step FROM nelyo_identity.patient_totp WHERE user_account_id=$1",
          [patient.identity.accountId]
        )
      ).rows[0]
    ).toEqual(before);
    expect(before.secret_box).toBe(factorBox);
    expect(
      (
        await pool.query(
          "SELECT id,status,auth_level FROM nelyo_identity.session WHERE user_account_id=$1 ORDER BY id",
          [patient.identity.accountId]
        )
      ).rows
    ).toEqual(sessionBefore);
    expect(
      (
        await pool.query(
          "SELECT c.*,v.* FROM nelyo_consent.consent_record c JOIN nelyo_consent.consent_version v ON v.consent_id=c.consent_id WHERE c.patient_ref=$1",
          [patient.identity.personId]
        )
      ).rows
    ).toEqual(consentBefore);
    const events = (
      await pool.query(
        "SELECT action,to_state,actor_account_id FROM nelyo_foundation.synthetic_patient_support_history WHERE case_id=$1 ORDER BY version",
        [id]
      )
    ).rows;
    expect(events.map((x) => [x.action, x.to_state, x.actor_account_id])).toEqual([
      ["request", "open", patient.identity.accountId],
      ["triage", "triaged", operator.identity.accountId],
      ["route", "awaiting-patient", operator.identity.accountId],
      ["acknowledge", "handoff-ready", patient.identity.accountId],
      ["close", "closed", operator.identity.accountId]
    ]);
    expect(
      (
        await pool.query(
          "SELECT COUNT(*) AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed'",
          [id]
        )
      ).rows[0].count
    ).toBe("5");
    const transaction = await pool.connect();
    try {
      await transaction.query("BEGIN");
      expect(await verifyPatientFactorForLogin(transaction, patient.identity.accountId)).toBe(
        "denied"
      );
      await transaction.query("ROLLBACK");
    } finally {
      transaction.release();
    }
  });
  it("the registered HTTP controller enforces authentication, scope and strict patient/operator inputs", async () => {
    const { createNestApiApp } = await import("../../apps/api/src/nest/bootstrap.js");
    const app = await createNestApiApp();
    try {
      await app.init();
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const port = server.address().port;
      const request = (path: string, ctx?: ActingContext, body?: unknown) =>
        fetch(`http://127.0.0.1:${port}/api/local-patient-support${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(ctx ? { "x-nelyo-session": ctx.sessionId } : {}),
            ...(body !== undefined ? { "content-type": "application/json" } : {})
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        });
      expect((await request("/patient")).status).toBe(401);
      expect((await request("/operator", patient)).status).toBe(403);
      const privateQueue = await request("/operator", unauthorized);
      expect(privateQueue.status).toBe(404);
      expect(
        (
          await request("/patient", otherPatient, {
            kind: "account-help",
            password: "not-accepted"
          })
        ).status
      ).toBe(400);
      const created = await request("/patient", patient, { kind: "identity-review-help" });
      expect(created.status).toBe(200);
      const id = (await created.json()).data.id;
      const denied = await request("/patient/" + id, otherPatient, {
        action: "cancel",
        version: 1
      });
      expect(denied.status).toBe(404);
      expect(
        (await request("/operator/" + id, readOnly, { action: "triage", version: 1 })).status
      ).toBe(404);
      expect(
        (await request("/operator/" + id, operator, { action: "triage", version: 1 })).status
      ).toBe(200);
      expect(
        (await request("/operator/" + id, operator, { action: "route", version: 2 })).status
      ).toBe(200);
      expect(
        (await request("/patient/" + id, patient, { action: "acknowledge", version: 3 })).status
      ).toBe(200);
      const closed = await request("/operator/" + id, operator, { action: "close", version: 4 });
      expect(closed.status).toBe(200);
      const result = (await closed.json()).data;
      expect(result).toMatchObject({ state: "closed", recoveryResetAvailable: false });
      const visible = await request("/operator", readOnly);
      expect(visible.status).toBe(200);
      expect(visible.headers.get("cache-control")).toBe("no-store");
      expect(Object.keys((await visible.json()).data[0]).sort()).toEqual(
        [
          "id",
          "kind",
          "patientAcknowledged",
          "recoveryResetAvailable",
          "state",
          "updatedAt",
          "version"
        ].sort()
      );
    } finally {
      await app.close();
    }
  });
  it("re-checks current capability and session after an ActingContext was derived", async () => {
    await pool.query(
      "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=$1 AND account_id=$2 AND capability='patients.read'",
      [operatorTenant, readOnly.identity.accountId]
    );
    expect(await service.operatorCases(readOnly)).toBeNull();
    const id = caseId(await service.request(otherPatient, { kind: "account-help" }));
    await pool.query("UPDATE nelyo_identity.session SET status='revoked' WHERE id=$1", [
      operator.sessionId
    ]);
    expect(
      await service.change(operator, id, { action: "triage", version: 1 }, "operator")
    ).toBeNull();
    await pool.query("UPDATE nelyo_identity.session SET status='revoked' WHERE id=$1", [
      otherPatient.sessionId
    ]);
    expect(await service.patientCases(otherPatient)).toBeNull();
    expect(
      await service.change(otherPatient, id, { action: "cancel", version: 1 }, "patient")
    ).toBeNull();
  });
});
