import { randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
  assignRole,
  createDatabasePool,
  createMembership,
  createOrganization,
  createPasswordCredential,
  createPerson,
  createUserAccount,
  localDatabaseConfigFromEnv,
  registerDevice
} from "../../packages/database/lib/index.js";
import {
  createPgAppointmentServiceDeps,
  openAvailabilitySlot
} from "../../apps/api/lib/appointment-service.js";
import { createPgConsentServiceDeps, grantConsent } from "../../apps/api/lib/consent-service.js";
import { sealClinicianTotp } from "../../apps/api/lib/clinician-totp.js";
import { hashPassword } from "../../apps/api/lib/password-hashing.js";

const pg = localDatabaseConfigFromEnv();
const fixtureFile = process.env.NELYO_LOCAL_CARE_FIXTURE_FILE;
const local =
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  pg.host === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pg.database);
const render =
  process.env.NELYO_DEPLOYMENT_ENV === "staging" &&
  process.env.RENDER === "true" &&
  !process.env.RENDER_EXTERNAL_HOSTNAME &&
  !process.env.RENDER_EXTERNAL_URL &&
  process.env.NELYO_RENDER_SYNTHETIC_SEED === "1" &&
  process.env.NELYO_RENDER_SEED_CONFIRM === "nelyohealth_synthetic_render_review" &&
  process.env.NELYO_RENDER_REVIEW_APPROVED === "0" &&
  /^dpg-[a-z0-9-]+$/.test(pg.host) &&
  pg.database === "nelyohealth_synthetic_render_review";
if (
  (!local && !render) ||
  pg.ssl ||
  !fixtureFile ||
  !isAbsolute(fixtureFile) ||
  (render && process.env.NELYO_CLINICIAN_MFA_ENABLED !== "1")
) {
  throw new Error(
    "Use an explicitly approved synthetic database and a private absolute fixture file path."
  );
}

const context = (operationTag) => ({
  requestId: randomUUID(),
  correlationId: randomUUID(),
  idempotencyKey: randomUUID(),
  operationTag
});

const pool = createDatabasePool(pg);
const runId = randomUUID();
const password = `Demo-only-${randomUUID()}!`;
const credential = await hashPassword(password);
const nativeRehearsal = local && process.env.NELYO_TEST_NATIVE_REHEARSAL === "1";
const lanes = ["desktop", "tablet", "mobile", ...(nativeRehearsal ? ["native"] : [])];
const isLocalReviewFixture = () =>
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
  !process.env.RENDER;
const mfa = process.env.NELYO_CLINICIAN_MFA_ENABLED === "1";
const mfaKeyHex = process.env.NELYO_CLINICIAN_MFA_KEY ?? "";
if (mfa && !/^[0-9a-f]{64}$/i.test(mfaKeyHex)) {
  throw new Error("Supply an ephemeral synthetic MFA key to seed authenticator fixtures.");
}
const mfaKey = mfa ? Buffer.from(mfaKeyHex, "hex") : null;
const totpSeeds = {};

try {
  const client = await pool.connect();
  let organization;
  let accounts;
  try {
    await client.query("BEGIN");
    if (render) {
      await client.query("SELECT pg_advisory_xact_lock(3210926)");
      const existing = await client.query("SELECT 1 FROM nelyo_identity.user_account LIMIT 1");
      if (existing.rowCount !== 0)
        throw new Error("Hosted reviewer seeding requires an empty database.");
    }

    organization = await createOrganization(client, {
      legalName: "Synthetic Portal Clinic",
      displayName: "Synthetic Portal Clinic",
      organizationType: "hospital",
      status: "active"
    });
    accounts = {};
    for (const name of [
      "clinician",
      "other-clinician",
      ...(mfa
        ? [
            "mfa-test-clinician",
            "clinician-tablet",
            "clinician-mobile",
            ...(nativeRehearsal ? ["clinician-native"] : [])
          ]
        : []),
      "other-patient",
      "pending-review",
      ...lanes
    ]) {
      const isClinician = name.includes("clinician");
      const email = `care-${name}-${runId}@example.invalid`;
      const person = await createPerson(client, { displayName: `Synthetic ${name}` });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: email,
        status: "active"
      });
      await createPasswordCredential(client, {
        userAccountId: account.id,
        passwordHash: credential.hash,
        algorithm: credential.algorithm
      });
      let trustedDeviceId;
      if (isClinician) {
        const membership = await createMembership(client, {
          organizationId: organization.id,
          personId: person.id,
          status: "active"
        });
        await assignRole(client, {
          organizationId: organization.id,
          membershipId: membership.id,
          roleCode: "clinician"
        });
        const device = await registerDevice(client, {
          userAccountId: account.id,
          displayName: "Synthetic clinician test device",
          trusted: true
        });
        trustedDeviceId = device.id;
        if (mfaKey) {
          const seed = randomBytes(20);
          await client.query(
            `INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box)
             VALUES ($1,$2,$3)`,
            [
              account.id,
              organization.id,
              sealClinicianTotp(seed, mfaKey, account.id, organization.id)
            ]
          );
          totpSeeds[name] = seed.toString("hex");
          seed.fill(0);
        }
      } else {
        // A fixture models approved review, not a real review or a self-approval path.
        await client.query(
          `UPDATE nelyo_identity.user_account
             SET patient_self_service = TRUE, email_activated_at = NOW(),
                 identity_verified_at = CASE WHEN $2 THEN NOW() ELSE NULL END
           WHERE id = $1`,
          [account.id, name !== "pending-review"]
        );
      }
      accounts[name] = { email, personId: person.id, accountId: account.id, trustedDeviceId };
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const consent = createPgConsentServiceDeps(pool);
  for (const lane of lanes) {
    const { personId, accountId } = accounts[lane];
    const decision = await grantConsent(consent, {
      patientRef: personId,
      organizationRef: organization.id,
      grantedDomains: [],
      effectiveDate: new Date().toISOString(),
      actor: {
        accountRef: accountId,
        actorRole: "patient",
        personaKind: "personal",
        tenantRef: null
      },
      safeContext: context("care-portal.seed-consent")
    });
    if (decision.status !== "granted") throw new Error("Synthetic consent could not be granted.");
  }

  const slots = {};
  for (const [index, lane] of lanes.entries()) {
    const now = new Date();
    const startsAt = new Date(now);
    startsAt.setUTCDate(startsAt.getUTCDate() + index + 1);
    startsAt.setUTCHours(10, 0, 0, 0);
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
    const assigned = mfa && lane !== "desktop" ? accounts[`clinician-${lane}`] : accounts.clinician;
    const slot = await openAvailabilitySlot(createPgAppointmentServiceDeps(pool), {
      clinicianRef: assigned.personId,
      organizationRef: organization.id,
      startAt: startsAt.toISOString(),
      endAt: endsAt.toISOString(),
      access: {
        decisionRequestId: randomUUID(),
        actorId: organization.id,
        actorRole: "organization-admin",
        actorType: "admin",
        purpose: "tenant-administration",
        sameTenant: true,
        sessionStatus: "active",
        evaluatedAt: now.toISOString()
      },
      actor: {
        actorRole: "organization-admin",
        accountRef: organization.id,
        personaKind: "staff",
        tenantRef: organization.id
      },
      safeContext: context("care-portal.seed-slot")
    });
    if (slot.status !== "opened") throw new Error("Synthetic slot could not be opened.");
    slots[lane] = { id: slot.slotId, startsAt: startsAt.toISOString() };
  }

  // Private fixture metadata. Stdout is only the UUID required by the API flag.
  await writeFile(
    fixtureFile,
    JSON.stringify({
      organizationId: organization.id,
      ...(isLocalReviewFixture() ? { reviewerAccountId: accounts.clinician.accountId } : {}),
      emails: Object.fromEntries(
        Object.entries(accounts).map(([name, account]) => [name, account.email])
      ),
      devices: Object.fromEntries(
        Object.entries(accounts)
          .filter(([, account]) => account.trustedDeviceId)
          .map(([name, account]) => [name, account.trustedDeviceId])
      ),
      password,
      totpSeeds,
      slots
    }),
    { flag: "wx", mode: 0o600 }
  );
  console.log(organization.id);
} finally {
  await pool.end();
}
