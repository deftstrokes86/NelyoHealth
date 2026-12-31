import assert from "node:assert/strict";
import { test } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import {
  fixtureSignature,
  verifyFixtureEnvelope,
  nextPartnerState,
  type PartnerEnvelope
} from "./partner-envelope.js";
const now = "2026-12-31T04:00:00.000Z",
  key = randomBytes(32);
const event: PartnerEnvelope = {
  version: 1,
  eventId: randomUUID(),
  partnerId: randomUUID(),
  tenantId: randomUUID(),
  resourceRef: randomUUID(),
  sequence: 1,
  issuedAt: now,
  state: "acknowledged-fixture"
};
const scope = {
  partnerId: event.partnerId,
  tenantId: event.tenantId,
  resourceRef: event.resourceRef
};
test("signature covers exact fields and rejects clinical payload or cross-scope data", () => {
  const signature = fixtureSignature(event, key);
  assert.deepEqual(verifyFixtureEnvelope(event, signature, key, scope, now), event);
  assert.equal(
    verifyFixtureEnvelope({ ...event, clinicalNote: "forbidden" }, signature, key, scope, now),
    null
  );
  assert.equal(verifyFixtureEnvelope({ ...event, sequence: 2 }, signature, key, scope, now), null);
  assert.equal(
    verifyFixtureEnvelope(event, signature, key, { ...scope, tenantId: randomUUID() }, now),
    null
  );
  assert.equal(verifyFixtureEnvelope(event, "00".repeat(32), key, scope, now), null);
  assert.equal(
    verifyFixtureEnvelope(event, signature, key, scope, "2026-12-31T04:06:00.000Z"),
    null
  );
});
test("requires contiguous ordered fixture acknowledgement and completion, not a clinical closure", () => {
  assert.equal(nextPartnerState(null, 0, event), "acknowledged-fixture");
  assert.equal(nextPartnerState(null, 0, { ...event, sequence: 2 }), null);
  const completed = { ...event, sequence: 2, state: "completed-fixture" } as const;
  assert.equal(nextPartnerState("acknowledged-fixture", 1, completed), "completed-fixture");
  assert.equal(nextPartnerState("completed-fixture", 2, { ...event, sequence: 3 }), null);
});
