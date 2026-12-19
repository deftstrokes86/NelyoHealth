import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewEnvironment } from "./start-review.mjs";

const sha = "a".repeat(40);
const source = {
  RENDER: "true",
  RENDER_GIT_COMMIT: sha,
  NELYO_RENDER_CANDIDATE_SHA: sha,
  NELYO_RENDER_DATABASE_URL:
    "postgresql://example:fixture@dpg-fictitious-a:5432/nelyohealth_synthetic_render_review",
  NELYO_RENDER_KEY_VALUE_URL: "redis://red-fictitious:6379",
  NELYO_RENDER_API_HOSTPORT: "nelyo-review-api:10000",
  NELYO_PROVIDER_WEB_ORIGIN: "https://clinician-review.example.invalid",
  NELYO_RENDER_REVIEW_APPROVED: "1",
  NELYO_CLINICIAN_MFA_TENANT_ID: "b91187ab-e385-4ae9-8f00-f16798aae2f0",
  NELYO_CLINICIAN_MFA_KEY: "2".repeat(64)
};
test("starts the review API using only named synthetic internal data services", () => {
  const result = reviewEnvironment({ ...source, NELYO_AUTH_MAIL_BEARER: "ignored" }, "api");
  assert.equal(result.NELYO_LOCAL_POSTGRES_DB, "nelyohealth_synthetic_render_review");
  assert.equal(result.NELYO_CLINICIAN_MFA_ENABLED, "1");
  assert.equal(result.NELYO_AUTH_MAIL_BEARER, undefined);
});
test("refuses a public service, a different SHA, a different database or no review approval", () => {
  for (const overrides of [
    { RENDER_EXTERNAL_HOSTNAME: "public.onrender.com" },
    { RENDER_GIT_COMMIT: "b".repeat(40) },
    { NELYO_RENDER_DATABASE_URL: "postgresql://example:fixture@dpg-fictitious-a/production" },
    {
      NELYO_RENDER_DATABASE_URL:
        "postgresql://example:fixture@dpg-fictitious-a.frankfurt-postgres.render.com/nelyohealth_synthetic_render_review"
    },
    { NELYO_RENDER_REVIEW_APPROVED: "" }
  ])
    assert.throws(() => reviewEnvironment({ ...source, ...overrides }, "api"));
});
test("only an explicit synthetic migration confirmation unlocks the migration command", () => {
  assert.throws(() => reviewEnvironment(source, "migrate"));
  assert.equal(
    reviewEnvironment(
      { ...source, NELYO_RENDER_MIGRATION_CONFIRM: "nelyohealth_synthetic_render_review" },
      "migrate"
    ).NODE_ENV,
    "development"
  );
});
for (const role of ["patient", "clinician"]) {
  test(`${role} uses the Blueprint-injected private API hostport`, () => {
    for (const hostport of ["nelyo-review-api-ab1c:10000", "nelyo-review-api:10000"]) {
      const env = reviewEnvironment(
        { ...source, NELYO_RENDER_API_HOSTPORT: hostport, NELYO_API_BASE_URL: "https://public.example.invalid" },
        role
      );
      assert.equal(env.NELYO_API_BASE_URL, "http://" + hostport);
    }
  });

  test(`${role} refuses invalid hostports without falling back to another API`, () => {
    for (const hostport of [
      undefined,
      "other-api-ab1c:10000",
      "nelyo-review-api-ab1c.onrender.com:10000",
      "nelyo-review-api-ab1c:10000@public.example.invalid",
      "nelyo-review-api-ab1c:10000/path",
      "nelyo-review-api-ab1c:10000\n",
      "nelyo-review-api-ab1c:99999",
      "nelyo-review-api-ab1c:443",
      "http://nelyo-review-api-ab1c:10000",
      "127.0.0.1:10000",
      "nelyo-review-api-:10000",
      "nelyo-review-api-" + "a".repeat(47) + ":10000"
    ]) {
      assert.throws(
        () => reviewEnvironment(
          { ...source, NELYO_RENDER_API_HOSTPORT: hostport, NELYO_API_BASE_URL: "https://public.example.invalid" },
          role
        ),
        /named Render private API/
      );
    }
  });
}

test("clinician still requires an exact protected HTTPS origin", () => {
  assert.throws(() =>
    reviewEnvironment({ ...source, NELYO_PROVIDER_WEB_ORIGIN: "http://localhost" }, "clinician")
  );
});
test("a parked API never enables reviewer care routes and permits an explicitly named seed step", () => {
  const parked = { ...source, NELYO_RENDER_REVIEW_APPROVED: "0" };
  const started = reviewEnvironment(parked, "api");
  assert.equal(started.NELYO_RENDER_REVIEW_PARKED, "1");
  assert.equal(started.NELYO_RENDER_INTERNAL_DATASTORES, undefined);
  assert.throws(() => reviewEnvironment(parked, "seed"));
  const req = { ...parked, NELYO_RENDER_SEED_CONFIRM: "nelyohealth_synthetic_render_review" };
  assert.equal(reviewEnvironment(req, "seed").NELYO_RENDER_SYNTHETIC_SEED, "1");
  assert.throws(() => reviewEnvironment({ ...req, NELYO_RENDER_REVIEW_APPROVED: "1" }, "seed"));
});

test("parked and active API share the same validated port even without PORT", () => {
  for (const [provided, expected] of [
    [undefined, "10000"],
    ["10443", "10443"]
  ]) {
    const launch = { ...source, PORT: provided };
    const parked = reviewEnvironment({ ...launch, NELYO_RENDER_REVIEW_APPROVED: "0" }, "api");
    const active = reviewEnvironment(launch, "api");
    assert.equal(parked.NELYO_RENDER_REVIEW_PARKED, "1");
    assert.equal(active.NELYO_RENDER_REVIEW_PARKED, undefined);
    assert.equal(parked.PORT, expected);
    assert.equal(active.PORT, expected);
  }
});
test("rejects unusable ports before launching the app", () => {
  for (const PORT of ["", "80", "65536", "12ab"]) {
    assert.throws(() => reviewEnvironment({ ...source, PORT }, "api"), /application port/);
  }
});
