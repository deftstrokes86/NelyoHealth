import assert from "node:assert/strict";
import { test } from "vitest";
import { randomUUID } from "node:crypto";
import {
  assessFixtureAssistance,
  reviewFixtureDraft,
  type AssistanceAuthority
} from "./ai-governance.js";
const authority: AssistanceAuthority = {
  actor: randomUUID(),
  tenant: randomUUID(),
  subject: randomUUID(),
  role: "patient",
  active: true,
  scopeVerified: true,
  consentCurrent: true,
  profile: "assistive"
};
const env = {
  NODE_ENV: "test" as const,
  NELYO_DEPLOYMENT_ENV: "local",
  NELYO_LOCAL_AI_GOVERNANCE_REHEARSAL: "1"
};
const request = {
  task: "navigation-help",
  tenantRef: authority.tenant,
  subjectRef: authority.subject,
  sourceRef: randomUUID(),
  purpose: "administrative-support",
  dataClass: "nonclinical-fixture"
};
test("only fixed administrative fixture requests are allowed; no output or action authority", () => {
  const result = assessFixtureAssistance(request, authority, env);
  assert.equal(result.status, "fixture-permitted");
  assert.equal(result.mayInvokeExternalModel, false);
  assert.equal(result.mayExecute, false);
  assert.equal(result.mayWriteClinicalRecord, false);
  for (const task of [
    "diagnose",
    "prescribe",
    "order-test",
    "interpret-result",
    "triage-emergency",
    "select-treatment",
    "clinical-summary",
    "send-message",
    "take-payment"
  ])
    assert.equal(assessFixtureAssistance({ ...request, task }, authority, env).status, "denied");
  assert.equal(
    assessFixtureAssistance({ ...request, clinicalText: "private" }, authority, env).status,
    "denied"
  );
  assert.equal(
    assessFixtureAssistance(request, { ...authority, consentCurrent: false }, env).status,
    "denied"
  );
  assert.equal(
    assessFixtureAssistance(request, { ...authority, profile: "off" }, env).status,
    "denied"
  );
  assert.equal(
    assessFixtureAssistance(request, authority, { ...env, NELYO_DEPLOYMENT_ENV: "production" })
      .status,
    "denied"
  );
});
test("administrative draft review is independent, exact-scope and never execution", () => {
  const creator = { ...authority, role: "operator" as const };
  const decision = assessFixtureAssistance(
    { ...request, task: "administrative-summary-draft" },
    creator,
    env
  );
  assert.equal(decision.status, "review-required");
  const draft = {
    draftId: randomUUID(),
    authorRef: creator.actor,
    tenantRef: creator.tenant,
    subjectRef: creator.subject,
    task: "administrative-summary-draft" as const
  };
  assert.equal(
    reviewFixtureDraft(draft, { ...creator, role: "operator-reviewer" }, env).status,
    "denied"
  );
  const independent = { ...creator, actor: randomUUID(), role: "operator-reviewer" as const };
  assert.equal(reviewFixtureDraft(draft, independent, env).status, "reviewed-fixture");
  assert.equal(reviewFixtureDraft(draft, independent, env).mayExecute, false);
});
