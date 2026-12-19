import "./typescript-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { validFixtureReference, localReviewScope, nextIdentityTransition } from "../../apps/api/src/local-synthetic/synthetic-identity-rules.ts";
const { requiresPatientIdentityReview } = await import("../../packages/database/src/account-onboarding-repository.ts");
const { createSyntheticIdentityReviewService } = await import("../../apps/api/src/local-synthetic/synthetic-identity-review-service.ts");

const ids = Object.fromEntries(["tenant","reviewer","reviewerPerson","patient","patientPerson","other","otherPerson"].map(x => [x,randomUUID()]));
const env = {
  NELYO_DEPLOYMENT_ENV:"local", NELYO_LOCAL_SYNTHETIC_ID_REVIEW:"1",
  NELYO_LOCAL_CARE_JOURNEY_TENANT:ids.tenant, NELYO_LOCAL_SYNTHETIC_ID_REVIEWER:ids.reviewer
};
const options = { host:"127.0.0.1", database:"nelyohealth_synthetic_review_test" };
Object.assign(process.env, env);

function context(accountId, personId, reviewer = false) {
  return {
    identity:{ accountId, personId }, sessionStatus:"active", workspace:reviewer?"organization":"personal",
    authLevel:reviewer?"elevated":"primary", activeTenantValid:reviewer, activeTenantId:reviewer?ids.tenant:null,
    persona:reviewer?{actorRole:"clinician",actorRoles:["clinician"]}:{actorRole:"patient",actorRoles:[]}
  };
}
const patient = context(ids.patient,ids.patientPerson);
const other = context(ids.other,ids.otherPerson);
const reviewer = context(ids.reviewer,ids.reviewerPerson,true);

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.function("NOW", () => "2026-12-19T21:00:00Z");
  db.function("gen_random_uuid", () => randomUUID());
  db.exec(`ATTACH DATABASE ':memory:' AS nelyo_identity;
    CREATE TABLE nelyo_identity.user_account(id TEXT PRIMARY KEY, person_id TEXT, status TEXT,
      patient_self_service INTEGER, email_activated_at TEXT, login_email TEXT,
      identity_verified_at TEXT, updated_at TEXT);
    CREATE TABLE nelyo_identity.synthetic_id_review(review_id TEXT DEFAULT(gen_random_uuid()) PRIMARY KEY,
      account_id TEXT, person_id TEXT, tenant_id TEXT, reviewer_id TEXT, state TEXT,
      version INTEGER, evidence_ref TEXT, updated_at TEXT DEFAULT(NOW()), UNIQUE(tenant_id,account_id));
    CREATE TABLE nelyo_identity.synthetic_id_review_history(review_id TEXT,version INTEGER,actor_id TEXT,state TEXT,
      PRIMARY KEY(review_id,version));`);
  const insert = db.prepare("INSERT INTO nelyo_identity.user_account VALUES(?,?,?,?,?,?,NULL,NULL)");
  insert.run(ids.patient,ids.patientPerson,"pending",1,null,"patient@example.invalid");
  insert.run(ids.other,ids.otherPerson,"active",1,"activated","another@example.invalid");
  const pool = { options, async connect() { return {
    async query(raw,args = []) {
      // Use SQLite as a dependency-free functional adapter; it does not validate PostgreSQL locking/migrations.
      const bound = [];
      const sql = raw.replace(/id::text/g, "id").replace(/FOR UPDATE\b/g,"").replace(/\$(\d+)/g,(_,n)=>{bound.push(args[Number(n)-1]);return "?";});
      const stmt = db.prepare(sql);
      if (/^\s*SELECT|RETURNING/i.test(sql)) {
        const rows = stmt.all(...bound);
        return {rows,rowCount:rows.length};
      }
      return {rows:[],rowCount:stmt.run(...bound).changes};
    }, release() {}
  }; }};
  return {db,pool,service:createSyntheticIdentityReviewService(pool)};
}

test("review is off for Render, nonlocal databases, and unsigned environments", () => {
  assert.ok(localReviewScope(env,options));
  for (const candidate of [{...env, RENDER:"true"},{...env,NELYO_DEPLOYMENT_ENV:"staging"},{...env,NELYO_LOCAL_SYNTHETIC_ID_REVIEW:"0"}])
    assert.equal(localReviewScope(candidate,options),null);
  assert.equal(localReviewScope(env,{...options,host:"10.0.0.1"}),null);
  assert.equal(localReviewScope(env,{...options,database:"regular"}),null);
});

test("reject real-format ID strings, stale versions and invalid transitions", () => {
  assert.equal(validFixtureReference("12345678901"),false);
  assert.equal(validFixtureReference("SYN-ID-CASE0001\n"),false);
  assert.equal(nextIdentityTransition(null,0,"approved"),null);
  assert.equal(nextIdentityTransition({state:"approved",version:3},3,"submit"),null);
  assert.equal(nextIdentityTransition({state:"submitted",version:1},2,"approved"),null);
});

test("one account crosses review on its original Person; another stays unchanged", async () => {
  const {db,pool,service}=fixture();
  assert.equal(await service.status(patient),null);
  assert.equal(await service.submit(patient,"SYN-ID-CASE0001",0),null);
  db.prepare("UPDATE nelyo_identity.user_account SET status='active',email_activated_at=NOW() WHERE id=?").run(ids.patient);
  assert.deepEqual(await service.status(patient),{state:"not-submitted",version:0});
  const gate = () => db.prepare("SELECT identity_verified_at FROM nelyo_identity.user_account WHERE id=?").get(ids.patient).identity_verified_at;
  assert.equal(gate(),null);
  assert.equal(Boolean(await requiresPatientIdentityReview(await pool.connect(), ids.patient)),true);
  assert.equal(await service.submit(patient,"not-a-test-reference",0),"invalid");
  assert.deepEqual(await service.submit(patient,"SYN-ID-CASE0001",0),{state:"submitted",version:1});
  assert.equal(await service.submit(patient,"SYN-ID-CASE0002",0),"conflict");
  assert.equal(gate(),null);
  const [row] = await service.queue(reviewer);
  assert.deepEqual(Object.keys(row).sort(),["evidenceRef","reviewId","version"]);
  for (const denied of [other,{...reviewer,authLevel:"primary"},{...reviewer,activeTenantId:randomUUID()},
    {...reviewer,identity:{...reviewer.identity,accountId:randomUUID()}},{...reviewer,sessionStatus:"revoked"}]) {
    assert.equal(await service.queue(denied),null);
    assert.equal(await service.decide(denied,row.reviewId,1,"approved"),null);
  }
  assert.deepEqual(await service.decide(reviewer,row.reviewId,1,"needs-information"),{state:"needs-information",version:2});
  assert.equal(await service.decide(reviewer,row.reviewId,1,"approved"),"conflict");
  assert.equal(gate(),null);
  assert.deepEqual(await service.submit(patient,"SYN-ID-CASE0002",2),{state:"submitted",version:3});
  assert.deepEqual(await service.decide(reviewer,row.reviewId,3,"approved"),{state:"approved",version:4});
  assert.equal(await service.decide(reviewer,row.reviewId,3,"approved"),"conflict");
  assert.ok(gate());
  assert.equal(Boolean(await requiresPatientIdentityReview(await pool.connect(), ids.patient)),false);
  assert.equal(Boolean(await requiresPatientIdentityReview(await pool.connect(), ids.other)),true);
  assert.deepEqual(await service.status(patient),{state:"approved",version:4});
  assert.deepEqual(await service.status(other),{state:"not-submitted",version:0});
  assert.equal(db.prepare("SELECT person_id FROM nelyo_identity.user_account WHERE id=?").get(ids.patient).person_id, ids.patientPerson);
  assert.equal(db.prepare("SELECT evidence_ref FROM nelyo_identity.synthetic_id_review").get().evidence_ref,null);
  assert.deepEqual(db.prepare("SELECT state FROM nelyo_identity.synthetic_id_review_history ORDER BY version").all().map(x=>x.state),["submitted","needs-information","submitted","approved"]);
  db.close();
});

test("failed history append rolls back the booking approval and version", async () => {
  const {db,service}=fixture();
  db.prepare("UPDATE nelyo_identity.user_account SET status='active',email_activated_at=NOW() WHERE id=?").run(ids.patient);
  await service.submit(patient,"SYN-ID-CASE0001",0);
  const [row]=await service.queue(reviewer);
  db.exec("CREATE TRIGGER nelyo_identity.reject_history BEFORE INSERT ON synthetic_id_review_history WHEN NEW.version=2 BEGIN SELECT RAISE(ABORT,'test history failure'); END;");
  await assert.rejects(service.decide(reviewer,row.reviewId,1,"approved"),/test history failure/);
  assert.deepEqual(await service.status(patient),{state:"submitted",version:1});
  assert.equal(db.prepare("SELECT identity_verified_at FROM nelyo_identity.user_account WHERE id=?").get(ids.patient).identity_verified_at,null);
  db.close();
});
