import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createDatabaseClient } from "../../packages/database/src/index.js";
import { randomBytes } from "node:crypto";
import { totpAtStep } from "../../apps/api/src/clinician-totp.js";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";

const shouldRun = process.env.NELYO_RUN_DB_INTEGRATION === "1";

type NestApiApp = Awaited<ReturnType<typeof createNestApiApp>>;

async function startApp(app: NestApiApp): Promise<number> {
  await app.init();
  const server = app.getHttpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return (server.address() as AddressInfo).port;
}

describe.skipIf(!shouldRun)("auth HTTP endpoints (POST /api/auth/sessions, /registrations)", () => {
  const client = createDatabaseClient();
  const run = `authhttp-${Date.now()}`;
  let app: NestApiApp | undefined;
  let port = 0;
  let mailDir: string;
  let mailFile: string;
  const mailKeys = [
    "NELYO_DEPLOYMENT_ENV",
    "NELYO_PATIENT_EMAIL_ORIGIN",
    "NELYO_SYNTHETIC_AUTH_MAIL_FILE"
  ] as const;
  const originalMailEnv = Object.fromEntries(mailKeys.map((key) => [key, process.env[key]]));

  beforeAll(async () => {
    await client.connect();
    mailDir = await mkdtemp(join(tmpdir(), "nelyo-auth-email-"));
    mailFile = join(mailDir, "messages.jsonl");
    process.env.NELYO_DEPLOYMENT_ENV = "local";
    process.env.NELYO_PATIENT_EMAIL_ORIGIN = "http://127.0.0.1:4273";
    process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE = mailFile;
    app = await createNestApiApp();
    port = await startApp(app);
  });

  afterAll(async () => {
    if (app) await app.close();
    await client.query(
      `DELETE FROM nelyo_foundation.transactional_outbox WHERE event_type = 'AccountRegistered'
       AND payload_json->>'accountRef' IN (
         SELECT id::text FROM nelyo_identity.user_account WHERE LOWER(login_email) LIKE $1
       )`,
      [`${run}%`]
    );
    await client.query(
      `DELETE FROM nelyo_foundation.audit_event
       WHERE aggregate_id IN (
         SELECT id::text FROM nelyo_identity.user_account WHERE LOWER(login_email) LIKE $1
       )`,
      [`${run}%`]
    );
    await client.query(
      `DELETE FROM nelyo_identity.password_credential pc USING nelyo_identity.user_account ua
       WHERE pc.user_account_id = ua.id AND LOWER(ua.login_email) LIKE $1`,
      [`${run}%`]
    );
    await client.query(
      `DELETE FROM nelyo_identity.session s USING nelyo_identity.user_account ua
       WHERE s.user_account_id = ua.id AND LOWER(ua.login_email) LIKE $1`,
      [`${run}%`]
    );
    await client.query(
      `DELETE FROM nelyo_identity.authentication_event ae USING nelyo_identity.user_account ua
       WHERE ae.user_account_id = ua.id AND LOWER(ua.login_email) LIKE $1`,
      [`${run}%`]
    );
    await client.query(`DELETE FROM nelyo_identity.user_account WHERE LOWER(login_email) LIKE $1`, [
      `${run}%`
    ]);
    await client.query(`DELETE FROM nelyo_identity.contact_point WHERE LOWER(value) LIKE $1`, [
      `${run}%`
    ]);
    await client.query(`DELETE FROM nelyo_identity.person WHERE display_name LIKE $1`, [`${run}%`]);
    await client.end();
    for (const key of mailKeys) {
      if (originalMailEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalMailEnv[key];
    }
    if (mailDir) await rm(mailDir, { recursive: true, force: true });
  });

  async function register(body: Record<string, unknown>): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/api/auth/registrations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  }

  async function signIn(body: Record<string, unknown>): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/api/auth/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  }

  it("registers a new account and returns the generic accepted response", async () => {
    const email = `${run}-fresh@example.test`;
    const res = await register({
      fullName: "Amina Okafor",
      email,
      password: "correct horse battery staple"
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data).toEqual({ accepted: true });

    const account = await client.query(
      `SELECT id, status FROM nelyo_identity.user_account WHERE login_email = $1`,
      [email]
    );
    expect(account.rows[0]?.status).toBe("pending");

    // Retrofit (M3.3): registration now runs as a transactional command, so a
    // command audit intent was written atomically, keyed on the new account id.
    const audit = await client.query(
      `SELECT command_name, action, outcome, actor_account_ref, source
       FROM nelyo_foundation.audit_event WHERE aggregate_id = $1
         AND command_name = 'identity.registrations.create'`,
      [account.rows[0].id]
    );
    expect(audit.rows[0]).toMatchObject({
      command_name: "identity.registrations.create",
      action: "register",
      outcome: "committed",
      actor_account_ref: "public:registration",
      source: "command"
    });
  });

  it("handles two simultaneous sign-ups for the same email without a second account or link", async () => {
    const email = `${run}-concurrent@example.test`;
    const fullName = `${run} concurrent`;
    const responses = await Promise.all([
      register({ fullName, email }),
      register({ fullName, email: email.toUpperCase() })
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const records = await client.query(
      `SELECT (SELECT COUNT(*)::int FROM nelyo_identity.user_account WHERE LOWER(login_email) = LOWER($1)) AS accounts,
              (SELECT COUNT(*)::int FROM nelyo_identity.person WHERE display_name = $2) AS people`,
      [email, fullName]
    );
    expect(records.rows).toEqual([{ accounts: 1, people: 1 }]);
    const messages = (await readFile(mailFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.to.toLowerCase() === email && entry.template === "activate");
    expect(messages).toHaveLength(1);
  });

  it("reports email onboarding as temporarily unavailable when no delivery is configured", async () => {
    const currentOrigin = process.env.NELYO_PATIENT_EMAIL_ORIGIN;
    delete process.env.NELYO_PATIENT_EMAIL_ORIGIN;
    let unavailableApp: NestApiApp | undefined;
    try {
      unavailableApp = await createNestApiApp();
      const offlinePort = await startApp(unavailableApp);
      const email = `${run}-delivery-offline@example.test`;
      for (const route of ["registrations", "activation-requests", "password-reset-requests"]) {
        const response = await fetch(`http://127.0.0.1:${offlinePort}/api/auth/${route}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, fullName: `${run} offline` })
        });
        expect(response.status).toBe(503);
      }
      const result = await client.query(
        "SELECT id FROM nelyo_identity.user_account WHERE login_email=$1",
        [email]
      );
      expect(result.rows).toEqual([]);
    } finally {
      if (currentOrigin !== undefined) process.env.NELYO_PATIENT_EMAIL_ORIGIN = currentOrigin;
      await unavailableApp?.close();
    }
  });

  it("rejects a weak password with a specific, safe validation error", async () => {
    const res = await register({
      fullName: "Amina Okafor",
      email: `${run}-weak@example.test`,
      password: "short"
    });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.errors[0].message).toBe("weak-password");
  });

  it("returns the identical accepted response for a duplicate email (no enumeration) and does not duplicate the person", async () => {
    const email = `${run}-dupe@example.test`;
    const first = await register({
      fullName: "Amina Okafor",
      email,
      password: "correct horse battery staple"
    });
    const second = await register({
      fullName: "Someone Else",
      email,
      password: "another password 123"
    });
    expect(first.status).toBe(second.status);
    // Compare only the payload — requestId/correlationId are per-request
    // UUIDs and legitimately differ between the two calls.
    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(firstBody.data).toEqual(secondBody.data);
    expect(firstBody.errors).toEqual(secondBody.errors);

    const accounts = await client.query(
      `SELECT COUNT(*)::int AS count FROM nelyo_identity.user_account WHERE login_email = $1`,
      [email]
    );
    expect(accounts.rows[0].count).toBe(1);
  });

  it("denies sign-in for a pending (unverified) account with the generic reason", async () => {
    const email = `${run}-pending@example.test`;
    await register({ fullName: "Pending Person", email, password: "correct horse battery staple" });
    const res = await signIn({ email, password: "correct horse battery staple" });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.errors[0].message).toBe("credentials-invalid");
  });

  it("signs in an activated account and resolves a personal-workspace redirect", async () => {
    const email = `${run}-active@example.test`;
    await register({ fullName: "Active Person", email, password: "correct horse battery staple" });
    await client.query(
      `UPDATE nelyo_identity.user_account SET status = 'active' WHERE login_email = $1`,
      [email]
    );

    const res = await signIn({ email, password: "correct horse battery staple" });
    expect(res.status).toBe(201);
    const body = await res.json();
    // Personal-workspace sign-in lands on the patient dashboard (M7.1 shell).
    expect(body.data).toMatchObject({ requiresChallenge: false, redirectPath: "/dashboard" });
    expect(typeof body.data.sessionId).toBe("string");

    const session = await client.query(
      `SELECT status, auth_level FROM nelyo_identity.session WHERE id = $1`,
      [body.data.sessionId]
    );
    expect(session.rows[0]).toMatchObject({ status: "active", auth_level: "primary" });
  });

  it("denies an activated account with the wrong password (no signal leaked)", async () => {
    const email = `${run}-wrongpw@example.test`;
    await register({ fullName: "Wrong Password", email, password: "correct horse battery staple" });
    await client.query(
      `UPDATE nelyo_identity.user_account SET status = 'active' WHERE login_email = $1`,
      [email]
    );
    const res = await signIn({ email, password: "totally different password" });
    expect(res.status).toBe(401);
  });

  it("denies an unknown email identically to a known-but-wrong-password account", async () => {
    const unknown = await signIn({
      email: `${run}-neverexisted@example.test`,
      password: "whatever12345"
    });
    expect(unknown.status).toBe(401);
    const unknownBody = await unknown.json();

    const email = `${run}-known@example.test`;
    await register({ fullName: "Known Person", email, password: "correct horse battery staple" });
    await client.query(
      `UPDATE nelyo_identity.user_account SET status = 'active' WHERE login_email = $1`,
      [email]
    );
    const known = await signIn({ email, password: "wrong password entirely" });
    expect(known.status).toBe(401);
    const knownBody = await known.json();

    expect(unknownBody.errors[0].message).toBe(knownBody.errors[0].message);
  });
  it("revokes just the authenticated session when signing out", async () => {
    const email = `${run}-logout@example.test`;
    const password = "synthetic session test password";
    await register({ fullName: `${run} sign-out`, email, password });
    await client.query(
      "UPDATE nelyo_identity.user_account SET status = 'active' WHERE login_email = $1",
      [email]
    );
    const first = await signIn({ email, password });
    const second = await signIn({ email, password });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstId = (await first.json()).data.sessionId;
    const secondId = (await second.json()).data.sessionId;
    const path = `http://127.0.0.1:${port}/api/auth/sessions/current`;
    expect((await fetch(path, { method: "DELETE" })).status).toBe(401);
    const revoked = await fetch(path, {
      method: "DELETE",
      headers: { "x-nelyo-session": firstId, "content-type": "application/json" },
      body: JSON.stringify({ sessionId: secondId })
    });
    expect(revoked.status).toBe(204);
    const read = (id: string) =>
      fetch(`http://127.0.0.1:${port}/api/session/context`, { headers: { "x-nelyo-session": id } });
    expect((await read(firstId)).ok).toBe(false);
    expect((await read(secondId)).status).toBe(200);
    const audit = await client.query(
      `SELECT outcome, safe_details FROM nelyo_foundation.audit_event
       WHERE command_name = 'identity.sessions.sign-out' AND aggregate_id =
         (SELECT id::text FROM nelyo_identity.user_account WHERE login_email=$1)`,
      [email]
    );
    expect(audit.rows[0]?.outcome).toBe("committed");
    expect(JSON.stringify(audit.rows)).not.toContain(firstId);
  });
  it("activates a patient and keeps booking restricted until a trusted identity review", async () => {
    const email = `${run}-activate@example.test`;
    const password = "activation sets a synthetic password";
    const request = (path: string, body: unknown, session?: string) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(session ? { "x-nelyo-session": session } : {})
        },
        body: JSON.stringify(body)
      });
    const getToken = async (template: string) => {
      const entries = (await readFile(mailFile, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const message = entries.findLast(
        (entry) => entry.to === email && entry.template === template
      );
      expect(message).toBeTruthy();
      return new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get("token");
    };
    const registerResponse = await register({ fullName: `${run} activation`, email });
    expect(registerResponse.status).toBe(201);
    expect((await signIn({ email, password })).status).toBe(401);
    const token = await getToken("activate");
    expect((await request("/api/auth/password-resets", { token, password })).status).toBe(422);
    const activate = () => request("/api/auth/activate", { token, password });
    const activations = await Promise.all([activate(), activate()]);
    expect(activations.map((r) => r.status).sort()).toEqual([200, 422]);
    const signInAfterActivation = await signIn({ email, password });
    expect(signInAfterActivation.status).toBe(201);
    const account = await client.query(
      "SELECT id, person_id, identity_verified_at FROM nelyo_identity.user_account WHERE login_email=$1",
      [email]
    );
    expect(account.rows[0].identity_verified_at).toBeNull();
    const session = (await signInAfterActivation.json()).data.sessionId;
    const secondSignIn = await signIn({ email, password });
    expect(secondSignIn.status).toBe(201);
    const secondSession = (await secondSignIn.json()).data.sessionId;
    expect(secondSession).not.toBe(session);
    expect(
      (
        await request(
          "/api/appointments",
          { slotId: "00000000-0000-4000-8000-000000000001", appointmentType: "general" },
          session
        )
      ).status
    ).toBe(403);
    const resetRoute = "/api/auth/password-reset-requests";
    const unknown = await request(resetRoute, { email: `${run}-missing@example.test` });
    const reset = await request(resetRoute, { email });
    expect(unknown.status).toBe(202);
    expect(reset.status).toBe(202);
    expect(await unknown.json()).toEqual(await reset.json());
    const expiredReset = await getToken("password-reset");
    await client.query(
      `UPDATE nelyo_identity.account_email_challenge
        SET issued_at=NOW()-INTERVAL '31 minutes', expires_at=NOW()-INTERVAL '1 minute'
        WHERE email=$1 AND purpose='password-reset'`,
      [email]
    );
    expect(
      (await request("/api/auth/password-resets", { token: expiredReset, password })).status
    ).toBe(422);
    expect((await request(resetRoute, { email })).status).toBe(202);
    const resetToken = await getToken("password-reset");
    expect(resetToken).not.toBe(expiredReset);
    const newPassword = "replacement synthetic password";
    expect(
      (await request("/api/auth/password-resets", { token: resetToken, password: newPassword }))
        .status
    ).toBe(200);
    expect(
      (await request("/api/auth/password-resets", { token: resetToken, password })).status
    ).toBe(422);
    expect((await signIn({ email, password })).status).toBe(401);
    expect((await signIn({ email, password: newPassword })).status).toBe(201);
    const afterReset = await client.query(
      "SELECT id, person_id, identity_verified_at FROM nelyo_identity.user_account WHERE login_email=$1",
      [email]
    );
    expect(afterReset.rows).toEqual(account.rows);
    for (const oldSession of [session, secondSession]) {
      const previous = await fetch(`http://127.0.0.1:${port}/api/session/context`, {
        headers: { "x-nelyo-session": oldSession }
      });
      expect(previous.ok).toBe(false);
    }
  });

  it("enforces enrolled patient MFA at the direct API, including revocation and concurrent replay", async () => {
    const previousFlag = process.env.NELYO_LOCAL_PATIENT_MFA;
    const previousKey = process.env.NELYO_PATIENT_MFA_KEY;
    process.env.NELYO_LOCAL_PATIENT_MFA = "1";
    process.env.NELYO_PATIENT_MFA_KEY = randomBytes(32).toString("hex");
    const email = `${run}-mfa@example.test`;
    const password = "synthetic patient authenticator password";
    const request = (path: string, body: unknown, session?: string) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(session ? { "x-nelyo-session": session } : {})
        },
        body: JSON.stringify(body)
      });
    const manage = (body: unknown, session?: string) =>
      request("/api/auth/patient-mfa/manage", body, session);
    const active = (id: string) =>
      fetch(`http://127.0.0.1:${port}/api/session/context`, { headers: { "x-nelyo-session": id } });
    try {
      expect((await register({ fullName: `${run} MFA`, email })).status).toBe(201);
      const message = (await readFile(mailFile, "utf8"))
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s))
        .findLast((m) => m.to === email && m.template === "activate");
      const token = new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get("token");
      expect((await request("/api/auth/activate", { token, password })).status).toBe(200);
      const first = await signIn({ email, password });
      const second = await signIn({ email, password });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      const id = (await first.json()).data.sessionId,
        other = (await second.json()).data.sessionId;
      expect((await manage({ action: "start", password })).status).toBe(401);
      expect(
        (await manage({ action: "start", password, accountId: "someone-else" }, id)).status
      ).toBe(401);
      // A cancellation may only delete the pending enrollment owned by this session.
      expect((await manage({ action: "start", password }, id)).status).toBe(200);
      expect((await manage({ action: "cancel" }, other)).status).toBe(401);
      expect((await manage({ action: "cancel", accountId: "foreign" }, id)).status).toBe(401);
      const cancellation = await manage({ action: "cancel" }, id);
      expect(cancellation.status).toBe(200);
      expect((await cancellation.json()).data).toEqual({ cancelled: true });
      const pending = await client.query(
        "SELECT session_id FROM nelyo_identity.patient_totp_enrollment WHERE session_id=$1",
        [id]
      );
      expect(pending.rowCount).toBe(0);
      expect((await manage({ action: "confirm", password, code: "000000" }, id)).status).toBe(401);
      const setup = await manage({ action: "start", password }, id);
      expect(setup.status).toBe(200);
      expect(setup.headers.get("cache-control")).toBe("no-store");
      const secret = (await setup.json()).data.secret as string;
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      let accumulator = 0,
        bits = 0;
      const decoded: number[] = [];
      for (const c of secret) {
        accumulator = (accumulator << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
        bits += 5;
        if (bits >= 8) {
          bits -= 8;
          decoded.push((accumulator >> bits) & 255);
          accumulator &= (1 << bits) - 1;
        }
      }
      const seed = Buffer.from(decoded);
      const step = Math.floor(Date.now() / 30000);
      expect(
        (await manage({ action: "confirm", password, code: totpAtStep(seed, step - 1) }, other))
          .status
      ).toBe(401);
      expect(
        (await manage({ action: "confirm", password, code: totpAtStep(seed, step - 1) }, id)).status
      ).toBe(200);
      expect((await active(id)).ok).toBe(false);
      expect((await active(other)).ok).toBe(false);
      expect((await signIn({ email, password })).status).toBe(401);
      const results = await Promise.all([
        signIn({ email, password, patientTotpCode: totpAtStep(seed, step) }),
        signIn({ email, password, patientTotpCode: totpAtStep(seed, step) })
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 401]);
      const elevated = (await results.find((r) => r.status === 201)!.json()).data.sessionId;
      const stored = await client.query(
        "SELECT auth_level FROM nelyo_identity.session WHERE id=$1",
        [elevated]
      );
      expect(stored.rows[0].auth_level).toBe("elevated");
      delete process.env.NELYO_LOCAL_PATIENT_MFA;
      expect((await signIn({ email, password })).status).toBe(401);
      process.env.NELYO_LOCAL_PATIENT_MFA = "1";
      expect(
        (await manage({ action: "disable", password, code: totpAtStep(seed, step + 1) }, elevated))
          .status
      ).toBe(200);
      expect((await active(elevated)).ok).toBe(false);
      expect((await signIn({ email, password })).status).toBe(201);
      const audit = await client.query(
        `SELECT reason_code FROM nelyo_identity.authentication_event WHERE user_account_id=(SELECT id FROM nelyo_identity.user_account WHERE login_email=$1) AND method='mfa'`,
        [email]
      );
      expect(audit.rows.map((r) => r.reason_code)).toContain(
        "patient-mfa-enrolled-sessions-revoked"
      );
      expect(audit.rows.map((r) => r.reason_code)).toContain(
        "patient-mfa-revoked-sessions-revoked"
      );
      const commandAudit = await client.query(
        "SELECT command_name,action,outcome,safe_details FROM nelyo_foundation.audit_event WHERE actor_account_ref=(SELECT id::text FROM nelyo_identity.user_account WHERE login_email=$1) AND (command_name LIKE 'identity.patient-mfa.%' OR command_name='identity.session.password-login')",
        [email]
      );
      expect(commandAudit.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            command_name: "identity.patient-mfa.start",
            outcome: "committed",
            safe_details: {}
          }),
          expect.objectContaining({
            command_name: "identity.patient-mfa.confirm",
            outcome: "committed",
            safe_details: {}
          }),
          expect.objectContaining({
            command_name: "identity.patient-mfa.disable",
            outcome: "committed",
            safe_details: {}
          }),
          expect.objectContaining({
            command_name: "identity.session.password-login",
            outcome: "committed",
            safe_details: {}
          })
        ])
      );
      expect(JSON.stringify(commandAudit.rows)).not.toContain(secret);
      expect(JSON.stringify(commandAudit.rows)).not.toContain(password);
    } finally {
      if (previousFlag === undefined) delete process.env.NELYO_LOCAL_PATIENT_MFA;
      else process.env.NELYO_LOCAL_PATIENT_MFA = previousFlag;
      if (previousKey === undefined) delete process.env.NELYO_PATIENT_MFA_KEY;
      else process.env.NELYO_PATIENT_MFA_KEY = previousKey;
    }
  }, 30_000);

  it("keeps an enrolled factor after password recovery and bounds incorrect code attempts", async () => {
    const savedFlag = process.env.NELYO_LOCAL_PATIENT_MFA,
      savedKey = process.env.NELYO_PATIENT_MFA_KEY;
    process.env.NELYO_LOCAL_PATIENT_MFA = "1";
    process.env.NELYO_PATIENT_MFA_KEY = randomBytes(32).toString("hex");
    const email = `${run}-mfa-recovery@example.test`;
    const password = "synthetic recovery original password",
      replacement = "synthetic recovery replacement password";
    const request = (path: string, body: unknown, session?: string) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(session ? { "x-nelyo-session": session } : {})
        },
        body: JSON.stringify(body)
      });
    const readToken = async (template: string) => {
      const entry = (await readFile(mailFile, "utf8"))
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s))
        .findLast((m) => m.to === email && m.template === template);
      return new URLSearchParams(new URL(entry.actionUrl).hash.slice(1)).get("token");
    };
    try {
      expect((await register({ fullName: `${run} MFA recovery`, email })).status).toBe(201);
      expect(
        (await request("/api/auth/activate", { token: await readToken("activate"), password }))
          .status
      ).toBe(200);
      const response = await signIn({ email, password });
      expect(response.status).toBe(201);
      const id = (await response.json()).data.sessionId;
      const manage = (body: unknown) => request("/api/auth/patient-mfa/manage", body, id);
      const setup = await manage({ action: "start", password });
      expect(setup.status).toBe(200);
      const secret = (await setup.json()).data.secret as string;
      let accumulator = 0,
        bits = 0;
      const decoded: number[] = [];
      for (const c of secret) {
        accumulator = (accumulator << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
        bits += 5;
        if (bits >= 8) {
          bits -= 8;
          decoded.push((accumulator >> bits) & 255);
          accumulator &= (1 << bits) - 1;
        }
      }
      const seed = Buffer.from(decoded);
      const step = Math.floor(Date.now() / 30000);
      expect(
        (await manage({ action: "confirm", password, code: totpAtStep(seed, step - 1) })).status
      ).toBe(200);
      expect((await request("/api/auth/password-reset-requests", { email })).status).toBe(202);
      expect(
        (
          await request("/api/auth/password-resets", {
            token: await readToken("password-reset"),
            password: replacement
          })
        ).status
      ).toBe(200);
      expect((await signIn({ email, password })).status).toBe(401);
      expect((await signIn({ email, password: replacement })).status).toBe(401);
      const signed = await signIn({
        email,
        password: replacement,
        patientTotpCode: totpAtStep(seed, step)
      });
      expect(signed.status).toBe(201);
      const wrong = Array.from({ length: 10 }, (_, i) => String(i).repeat(6)).find(
        (c) => ![step - 1, step, step + 1, step + 2].some((n) => totpAtStep(seed, n) === c)
      )!;
      for (let i = 0; i < 5; i++)
        expect(
          (await signIn({ email, password: replacement, patientTotpCode: wrong })).status
        ).toBe(401);
      expect(
        (
          await signIn({
            email,
            password: replacement,
            patientTotpCode: totpAtStep(seed, step + 1)
          })
        ).status
      ).toBe(401);
    } finally {
      if (savedFlag === undefined) delete process.env.NELYO_LOCAL_PATIENT_MFA;
      else process.env.NELYO_LOCAL_PATIENT_MFA = savedFlag;
      if (savedKey === undefined) delete process.env.NELYO_PATIENT_MFA_KEY;
      else process.env.NELYO_PATIENT_MFA_KEY = savedKey;
    }
  }, 30_000);

  it("rejects expired links and never stores the raw activation token", async () => {
    const email = `${run}-expired@example.test`;
    await register({ fullName: `${run} expiry`, email });
    const entries = (await readFile(mailFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const message = entries.find((entry) => entry.to === email && entry.template === "activate");
    const token = new URLSearchParams(new URL(message.actionUrl).hash.slice(1)).get("token");
    const challenge = await client.query(
      "UPDATE nelyo_identity.account_email_challenge SET expires_at=NOW()-INTERVAL '1 second' WHERE email=$1 RETURNING digest",
      [email]
    );
    expect(challenge.rows[0].digest).toHaveLength(64);
    expect(challenge.rows[0].digest).not.toBe(token);
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: "synthetic expiry test password" })
    });
    expect(response.status).toBe(422);
  });
});
