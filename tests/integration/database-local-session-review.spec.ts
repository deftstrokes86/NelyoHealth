import { afterAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";
import {
  createDatabasePool,
  createPerson,
  createUserAccount,
  createSession,
  registerDevice,
  getSessionById,
  getDeviceById
} from "../../packages/database/src/index.js";
import { createLocalSessionReviewService } from "../../apps/api/src/local-synthetic/session-review-service.js";
const enabled =
  process.env.NELYO_RUN_DB_INTEGRATION === "1" &&
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_POSTGRES_HOST === "127.0.0.1" &&
  /^nelyohealth_synthetic_[a-z0-9_]+$/.test(process.env.NELYO_LOCAL_POSTGRES_DB ?? "") &&
  !process.env.RENDER;
describe.skipIf(!enabled)("synthetic self-service session and device review", () => {
  const pool = createDatabasePool();
  afterAll(() => pool.end());
  it("uses opaque references, protects elevated actions and safely removes only another owned session or linked trusted device", async () => {
    const c = await pool.connect();
    try {
      async function account() {
        const p = await createPerson(c, { displayName: "Synthetic Session review" });
        const a = await createUserAccount(c, {
          personId: p.id,
          loginEmail: randomUUID() + "@example.invalid",
          status: "active"
        });
        await c.query(
          "UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1",
          [a.id]
        );
        return a;
      }
      const a = await account(),
        foreign = await account();
      const device = await registerDevice(c, {
        userAccountId: a.id,
        displayName: "Synthetic test device",
        trusted: true
      });
      const otherDevice = await registerDevice(c, {
        userAccountId: foreign.id,
        displayName: "Foreign synthetic device",
        trusted: true
      });
      const expiry = new Date(Date.now() + 3600000).toISOString();
      const current = await createSession(c, {
        userAccountId: a.id,
        expiresAtIso: expiry,
        authLevel: "elevated"
      });
      const primary = await createSession(c, { userAccountId: a.id, expiresAtIso: expiry });
      const other = await createSession(c, {
        userAccountId: a.id,
        expiresAtIso: expiry,
        trustedDeviceId: device.id
      });
      const expired = await createSession(c, {
        userAccountId: a.id,
        expiresAtIso: new Date(Date.now() - 1000).toISOString()
      });
      const outside = await createSession(c, {
        userAccountId: foreign.id,
        expiresAtIso: expiry,
        trustedDeviceId: otherDevice.id,
        authLevel: "elevated"
      });
      const env = {
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_SESSION_REVIEW: "1",
        NELYO_SESSION_REVIEW_KEY: randomBytes(32).toString("hex")
      };
      const scope = { accountId: a.id, sessionId: current.id };
      const svc = createLocalSessionReviewService(pool, env);
      expect(
        await createLocalSessionReviewService(pool, {
          ...env,
          NELYO_LOCAL_SESSION_REVIEW: "0"
        }).list(scope)
      ).toBeNull();
      const review = await svc.list(scope);
      expect(review?.sessions).toHaveLength(3);
      expect(review?.devices).toHaveLength(1);
      const serialized = JSON.stringify(review);
      for (const id of [
        current.id,
        primary.id,
        other.id,
        expired.id,
        outside.id,
        device.id,
        otherDevice.id
      ])
        expect(serialized).not.toContain(id);
      const currentRef = review!.sessions.find((x) => x.current)!.ref;
      const otherRef = review!.sessions.find((x) => x.deviceLabel === "Synthetic test device")!.ref;
      const outsideRef = (await svc.list({ accountId: foreign.id, sessionId: outside.id }))!
        .sessions[0].ref;
      const revoke = (id: string) => ({
        kind: "session" as const,
        ref: id,
        idempotencyKey: randomUUID()
      });
      expect((await svc.remove(scope, revoke(currentRef)))?.status).toBe("denied");
      expect((await svc.remove(scope, revoke(outsideRef)))?.status).toBe("denied");
      expect(
        (await svc.remove({ accountId: a.id, sessionId: primary.id }, revoke(otherRef)))?.status
      ).toBe("denied");
      expect((await svc.remove(scope, revoke(otherRef)))?.status).toBe("removed");
      expect((await getSessionById(c, other.id))?.status).toBe("revoked");
      expect((await getSessionById(c, current.id))?.status).toBe("active");
      const linked = await createSession(c, {
        userAccountId: a.id,
        expiresAtIso: expiry,
        trustedDeviceId: device.id
      });
      const deviceRef = (await svc.list(scope))!.devices[0].ref;
      expect(
        (await svc.remove(scope, { kind: "device", ref: deviceRef, idempotencyKey: randomUUID() }))
          ?.status
      ).toBe("removed");
      expect((await getDeviceById(c, device.id))?.trusted).toBe(false);
      expect((await getSessionById(c, linked.id))?.status).toBe("revoked");
      expect((await getDeviceById(c, otherDevice.id))?.trusted).toBe(true);
      expect((await getSessionById(c, outside.id))?.status).toBe("active");
    } finally {
      c.release();
    }
  });
  it("enforces protected HTTP review and revocation with no-store and no credentials in payload", async () => {
    const c = await pool.connect();
    let app: Awaited<ReturnType<typeof createNestApiApp>> | undefined;
    const oldFlag = process.env.NELYO_LOCAL_SESSION_REVIEW,
      oldKey = process.env.NELYO_SESSION_REVIEW_KEY;
    try {
      process.env.NELYO_LOCAL_SESSION_REVIEW = "1";
      process.env.NELYO_SESSION_REVIEW_KEY = randomBytes(32).toString("hex");
      const person = await createPerson(c, { displayName: "Synthetic HTTP Review" });
      const account = await createUserAccount(c, {
        personId: person.id,
        loginEmail: randomUUID() + "@example.invalid",
        status: "active"
      });
      await c.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1",
        [account.id]
      );
      const expiresAtIso = new Date(Date.now() + 3600000).toISOString();
      const current = await createSession(c, {
        userAccountId: account.id,
        expiresAtIso,
        authLevel: "elevated"
      });
      const other = await createSession(c, { userAccountId: account.id, expiresAtIso });
      app = await createNestApiApp();
      await app.init();
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const call = (path: string, session?: string, body?: unknown) =>
        fetch(base + path, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            "content-type": "application/json",
            ...(session ? { "x-nelyo-session": session } : {})
          },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
      expect((await call("/api/session/review")).status).toBe(401);
      const res = await call("/api/session/review", current.id);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      const body = await res.json();
      expect(JSON.stringify(body)).not.toContain(current.id);
      expect(JSON.stringify(body)).not.toContain(other.id);
      const ref = body.data.sessions.find((s: { current: boolean }) => !s.current).ref;
      expect(
        (
          await call("/api/session/review/remove", current.id, {
            kind: "session",
            ref: "nonsense",
            idempotencyKey: randomUUID()
          })
        ).status
      ).toBe(400);
      expect(
        (
          await call("/api/session/review/remove", other.id, {
            kind: "session",
            ref,
            idempotencyKey: randomUUID()
          })
        ).status
      ).toBe(403);
      expect(
        (
          await call("/api/session/review/remove", current.id, {
            kind: "session",
            ref,
            idempotencyKey: randomUUID()
          })
        ).status
      ).toBe(200);
      expect((await call("/api/session/context", other.id)).status).toBe(403);
      expect((await call("/api/session/context", current.id)).status).toBe(200);
    } finally {
      await app?.close();
      c.release();
      if (oldFlag === undefined) delete process.env.NELYO_LOCAL_SESSION_REVIEW;
      else process.env.NELYO_LOCAL_SESSION_REVIEW = oldFlag;
      if (oldKey === undefined) delete process.env.NELYO_SESSION_REVIEW_KEY;
      else process.env.NELYO_SESSION_REVIEW_KEY = oldKey;
    }
  });
});
