// The very same compiled Expo adapter, exercised against the actual local API.
// This verifies the networking and session contract, not a physical phone.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createNativeCareClient,
  nativeRehearsalOrigin
} from "../../apps/mobile/lib/src/native-care-client.js";
import { totpAtStep } from "../../apps/api/lib/clinician-totp.js";
const base = nativeRehearsalOrigin(process.env.NELYO_API_BASE_URL);
if (
  !base ||
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  !process.env.NELYO_LOCAL_CARE_FIXTURE_FILE ||
  process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW !== "1"
)
  throw new Error("Local synthetic care fixture required");
assert.equal(nativeRehearsalOrigin("https://example.com"), null);
assert.equal(nativeRehearsalOrigin("http://192.168.1.1:4000"), null);
const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE, "utf8"));
assert.ok(fixture.emails.native.endsWith("@example.invalid"));
const native = createNativeCareClient(base);
await assert.rejects(() => native.signIn("not-a-fixture@example.com", fixture.password), {
  code: "synthetic-email-required"
});
await assert.rejects(() => native.appointments(), { code: "sign-in-required" });
await native.signIn(fixture.emails.native, fixture.password);
assert.equal((await native.identity()).state, "approved");
assert.ok((await native.slots()).some((slot) => slot.slotId === fixture.slots.native.id));
assert.equal((await native.setConsent("withdraw")).granted, false);
assert.equal((await native.setConsent("grant")).granted, true);
const booked = await native.book(fixture.slots.native.id);
assert.equal(booked.status, "booked");
await assert.rejects(() => native.book(fixture.slots.native.id), { status: 409 });
const visits = await native.appointments();
assert.equal(visits.find((a) => a.appointmentId === booked.appointmentId).status, "confirmed");
const other = createNativeCareClient(base);
await other.signIn(fixture.emails["other-patient"], fixture.password);
assert.ok(!(await other.appointments()).some((a) => a.appointmentId === booked.appointmentId));
await other.signOut();
async function api(path, body, session) {
  return fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(session ? { "x-nelyo-session": session } : {})
    },
    body: JSON.stringify(body)
  });
}
const clinician = await api("/api/auth/clinician-mfa/start", {
  email: fixture.emails["clinician-native"],
  password: fixture.password
});
assert.equal(clinician.status, 201);
const auth = await api("/api/auth/clinician-mfa/complete", {
  challengeToken: (await clinician.json()).data.challengeToken,
  code: totpAtStep(
    Buffer.from(fixture.totpSeeds["clinician-native"], "hex"),
    Math.floor(Date.now() / 30000)
  )
});
assert.equal(auth.status, 201);
const session = (await auth.json()).data.sessionId;
assert.equal(
  (
    await api(
      "/api/care-journey/clinician/appointments/" + booked.appointmentId + "/start",
      {},
      session
    )
  ).status,
  200
);
assert.equal(
  (
    await api(
      "/api/care-journey/clinician/appointments/" + booked.appointmentId + "/complete",
      {
        privateNote: "PRIVATE_SYNTHETIC_MARKER",
        patientSummary: "Native synthetic summary",
        nextSteps: "Native synthetic follow-up",
        approvedForPatient: true
      },
      session
    )
  ).status,
  200
);
const released = (await native.appointments()).find(
  (a) => a.appointmentId === booked.appointmentId
);
assert.equal(released.visitStatus, "released");
assert.equal(released.patientSummary, "Native synthetic summary");
assert.ok(!JSON.stringify(released).includes("PRIVATE_SYNTHETIC_MARKER"));
await native.signOut();
assert.equal(native.isSignedIn(), false);
await assert.rejects(() => native.appointments(), { code: "sign-in-required" });
console.log(
  "Native adapter API rehearsal passed: identity, consent, booking, duplicate denial, separate patient isolation, signed follow-up, sign-out. No physical device or live video verified."
);
