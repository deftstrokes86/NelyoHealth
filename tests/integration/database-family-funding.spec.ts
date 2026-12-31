import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  createDatabaseClient,
  createPerson,
  createUserAccount,
  createSession,
  createOrganization
} from "../../packages/database/src/index.js";
import { createNestApiApp } from "../../apps/api/src/nest/bootstrap.js";

const shouldRun = process.env.NELYO_RUN_DB_INTEGRATION === "1";
describe.skipIf(!shouldRun)(
  "family funding synthetic adult authority through authenticated HTTP",
  () => {
    const db = createDatabaseClient();
    let app: Awaited<ReturnType<typeof createNestApiApp>> | undefined, port: number, tenant: string;
    type Actor = { account: string; person: string; session: string };
    let sponsor: Actor, beneficiary: Actor, other: Actor, minor: Actor, unverified: Actor;
    const keys = [
      "NELYO_LOCAL_FAMILY_FUNDING",
      "NELYO_DEPLOYMENT_ENV",
      "NELYO_LOCAL_SYNTHETIC_ID_REVIEW",
      "NELYO_LOCAL_CARE_JOURNEY_TENANT",
      "NELYO_LOCAL_SYNTHETIC_ID_REVIEWER",
      "HOST",
      "RENDER"
    ] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    async function actor(dob: string | undefined = "1990-01-01", verified = true): Promise<Actor> {
      const person = await createPerson(db, {
        displayName: "SYN-Funding Person",
        dateOfBirthIso: dob
      });
      const account = await createUserAccount(db, {
        personId: person.id,
        loginEmail: `funding-${randomUUID()}@example.invalid`,
        status: "active"
      });
      await db.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=true,email_activated_at=NOW(),identity_verified_at=CASE WHEN $2 THEN NOW() ELSE NULL END WHERE id=$1",
        [account.id, verified]
      );
      const session = await createSession(db, {
        userAccountId: account.id,
        expiresAtIso: new Date(Date.now() + 3_600_000).toISOString()
      });
      return { account: account.id, person: person.id, session: session.id };
    }
    async function quote(patient: Actor, amount: number, org = tenant) {
      const appointment = randomUUID(),
        payment = randomUUID();
      await db.query(
        `INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status,reason_for_visit)
      VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','video','confirmed','SYN-PRIVATE-MEDICAL-DETAIL')`,
        [appointment, patient.person, randomUUID(), org]
      );
      await db.query(
        "INSERT INTO nelyo_foundation.synthetic_finance_payment(payment_id,tenant_id,order_id,amount_minor,state) VALUES($1,$2,$3,$4,'quoted')",
        [payment, org, appointment, amount]
      );
      return { appointment, payment };
    }
    async function call(
      who: Actor | null,
      path = "/api/local-family-funding",
      command?: Record<string, unknown>
    ) {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: command ? "POST" : "GET",
        headers: {
          ...(who ? { authorization: `Bearer ${who.session}` } : {}),
          "content-type": "application/json"
        },
        ...(command ? { body: JSON.stringify(command) } : {})
      });
      return { status: r.status, body: await r.json(), cache: r.headers.get("cache-control") };
    }
    const command = (who: Actor, body: Record<string, unknown>) =>
      call(who, "/api/local-family-funding/commands", { idempotencyKey: randomUUID(), ...body });
    async function success(who: Actor, body: Record<string, unknown>) {
      const result = await command(who, body);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.data as { reference: string; state: string };
    }
    const create = (who: Actor, kind = "family", budgetMinor = 10000, autoApproveUpToMinor = 0) =>
      success(who, { action: "create", kind, budgetMinor, autoApproveUpToMinor, periodDays: 30 });
    const invite = async (planId: string, member: Actor) => {
      const r = await success(sponsor, {
        action: "invite",
        planId,
        beneficiaryAccountId: member.account
      });
      return r.reference;
    };
    const accept = (member: Actor, memberId: string) =>
      success(member, { action: "respond", memberId, accept: true, fundingOnlyConsent: true });
    beforeAll(async () => {
      await db.connect();
      tenant = (
        await createOrganization(db, {
          legalName: "SYN-Funding Care",
          displayName: "SYN-Funding Care"
        })
      ).id;
      process.env.NELYO_LOCAL_FAMILY_FUNDING = "1";
      process.env.NELYO_DEPLOYMENT_ENV = "local";
      process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW = "1";
      process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT = tenant;
      process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEWER = randomUUID();
      process.env.HOST = "127.0.0.1";
      delete process.env.RENDER;
      [sponsor, beneficiary, other, minor, unverified] = await Promise.all([
        actor(),
        actor(),
        actor(),
        actor(new Date().toISOString().slice(0, 10)),
        actor("1990-01-01", false)
      ]);
      app = await createNestApiApp();
      await app.listen(0, "127.0.0.1");
      port = (app.getHttpServer().address() as AddressInfo).port;
    }, 120000);
    afterAll(async () => {
      await app?.close();
      await db.end();
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    });
    it("fails closed without current synthetic adult authentication and sends no-store", async () => {
      expect((await call(null)).status).toBe(401);
      expect((await call(minor)).status).toBe(404);
      expect((await call(unverified)).status).toBe(404);
      expect((await call(sponsor)).cache).toBe("no-store");
      process.env.NELYO_LOCAL_FAMILY_FUNDING = "0";
      expect((await call(sponsor)).status).toBe(404);
      process.env.NELYO_LOCAL_FAMILY_FUNDING = "1";
    });
    it("requires the invited adult's explicit acceptance, exact own quote and separate care-circle authority", async () => {
      const plan = (await create(sponsor)).reference;
      expect(
        (
          await command(sponsor, {
            action: "invite",
            planId: plan,
            beneficiaryAccountId: minor.account
          })
        ).status
      ).toBe(404);
      expect(
        (
          await command(other, {
            action: "invite",
            planId: plan,
            beneficiaryAccountId: beneficiary.account
          })
        ).status
      ).toBe(404);
      const member = await invite(plan, beneficiary);
      expect(
        (
          await command(sponsor, {
            action: "invite",
            planId: plan,
            beneficiaryAccountId: beneficiary.account
          })
        ).status
      ).toBe(409);
      const q = await quote(beneficiary, 5000),
        qOther = await quote(other, 5000);
      expect(
        (await command(beneficiary, { action: "request", memberId: member, paymentId: q.payment }))
          .status
      ).toBe(409);
      expect(
        (
          await command(sponsor, {
            action: "respond",
            memberId: member,
            accept: true,
            fundingOnlyConsent: true
          })
        ).status
      ).toBe(404);
      expect(
        (
          await command(beneficiary, {
            action: "respond",
            memberId: member,
            accept: true,
            fundingOnlyConsent: false
          })
        ).status
      ).toBe(400);
      await accept(beneficiary, member);
      expect(
        (
          await command(beneficiary, {
            action: "request",
            memberId: member,
            paymentId: qOther.payment
          })
        ).status
      ).toBe(404);
      const foreign = (
        await createOrganization(db, { legalName: "SYN-Other", displayName: "SYN-Other" })
      ).id;
      const qForeign = await quote(beneficiary, 5000, foreign);
      expect(
        (
          await command(beneficiary, {
            action: "request",
            memberId: member,
            paymentId: qForeign.payment
          })
        ).status
      ).toBe(404);
      expect(
        (
          await command(beneficiary, {
            action: "request",
            memberId: member,
            paymentId: q.payment,
            amountMinor: 1
          })
        ).status
      ).toBe(400);
      const alloc = await success(beneficiary, {
        action: "request",
        memberId: member,
        paymentId: q.payment
      });
      expect(alloc.state).toBe("pending-review");
      expect(
        (await command(other, { action: "decide", requestId: alloc.reference, approve: true }))
          .status
      ).toBe(404);
      expect(
        (
          await command(beneficiary, {
            action: "decide",
            requestId: alloc.reference,
            approve: true
          })
        ).status
      ).toBe(404);
      expect(
        (await success(sponsor, { action: "decide", requestId: alloc.reference, approve: true }))
          .state
      ).toBe("approved-fixture");
      const sponsorView = (await call(sponsor)).body.data;
      const sponsorPlan = sponsorView.plans.find((p: { id: string }) => p.id === plan);
      expect(sponsorPlan.availableMinor).toBe(5000);
      expect(sponsorView.quotes).not.toContainEqual(expect.objectContaining({ id: q.payment }));
      expect(JSON.stringify(sponsorView)).not.toMatch(
        /SYN-PRIVATE-MEDICAL-DETAIL|clinicalNotes|diagnosis|providerLocation/
      );
      expect(JSON.stringify(sponsorView)).not.toContain(q.appointment);
      expect(JSON.stringify(sponsorView)).not.toContain(q.payment);
      expect((await call(other)).body.data.plans).not.toContainEqual(
        expect.objectContaining({ id: plan })
      );
      expect((await call(sponsor, `/api/patients/${beneficiary.person}/care-circle`)).status).toBe(
        404
      );
      const persisted = await db.query(
        "SELECT state FROM nelyo_foundation.synthetic_finance_payment WHERE payment_id=$1",
        [q.payment]
      );
      expect(persisted.rows[0].state).toBe("quoted");
      // Revocation cannot delete clinical history or settle any quote; it immediately ends the reservation.
      expect((await success(beneficiary, { action: "revoke", memberId: member })).state).toBe(
        "revoked"
      );
      expect(
        (await command(beneficiary, { action: "request", memberId: member, paymentId: q.payment }))
          .status
      ).toBe(409);
      const after = (await call(sponsor)).body.data.plans.find(
        (p: { id: string }) => p.id === plan
      );
      expect(after.requests[0].status).toBe("withdrawn");
      expect(after.availableMinor).toBe(10000);
      expect((await call(sponsor, `/api/patients/${beneficiary.person}/care-circle`)).status).toBe(
        404
      );
    }, 30000);
    it("reserves within one budget under concurrency; retries and competing plans cannot duplicate a quote", async () => {
      const key = randomUUID(),
        payload = {
          action: "create",
          kind: "diaspora",
          budgetMinor: 100,
          autoApproveUpToMinor: 100,
          periodDays: 365,
          idempotencyKey: key
        };
      const a = await command(sponsor, payload),
        b = await command(sponsor, payload);
      expect(a.status).toBe(200);
      expect(b.body.data).toEqual(a.body.data);
      expect((await command(sponsor, { ...payload, budgetMinor: 200 })).status).toBe(409);
      const plan = a.body.data.reference,
        member = await invite(plan, beneficiary),
        member2 = await invite(plan, other);
      await accept(beneficiary, member);
      await accept(other, member2);
      const q1 = await quote(beneficiary, 60),
        q2 = await quote(other, 60);
      const attempts = await Promise.all([
        command(beneficiary, { action: "request", memberId: member, paymentId: q1.payment }),
        command(other, { action: "request", memberId: member2, paymentId: q2.payment })
      ]);
      expect(attempts.map((x) => x.status).sort()).toEqual([200, 409]);
      const winner = attempts[0].status === 200 ? beneficiary : other,
        winQuote = attempts[0].status === 200 ? q1 : q2;
      const result = attempts.find((x) => x.status === 200)!.body.data;
      expect(result.state).toBe("approved-fixture");
      const secondPlan = (await create(sponsor)).reference,
        secondMember = await invite(secondPlan, winner);
      await accept(winner, secondMember);
      expect(
        (
          await command(winner, {
            action: "request",
            memberId: secondMember,
            paymentId: winQuote.payment
          })
        ).status
      ).toBe(409);
      expect(
        (await success(sponsor, { action: "withdraw", requestId: result.reference })).state
      ).toBe("withdrawn");
      expect(
        (
          await success(winner, {
            action: "request",
            memberId: secondMember,
            paymentId: winQuote.payment
          })
        ).state
      ).toBe("pending-review");
      await success(sponsor, { action: "close", planId: secondPlan });
      expect(
        (await call(winner)).body.data.plans.find((p: { id: string }) => p.id === secondPlan)
          .requests[0].status
      ).toBe("withdrawn");
      expect(
        (
          await command(winner, {
            action: "request",
            memberId: secondMember,
            paymentId: winQuote.payment
          })
        ).status
      ).toBe(409);
    }, 30000);
    it("records declined invitations and requires fresh consent on re-entry", async () => {
      const plan = (await create(sponsor)).reference;
      const member = await invite(plan, beneficiary);
      expect(
        (
          await success(beneficiary, {
            action: "respond",
            memberId: member,
            accept: false,
            fundingOnlyConsent: false
          })
        ).state
      ).toBe("declined");
      const q = await quote(beneficiary, 1000);
      expect(
        (await command(beneficiary, { action: "request", memberId: member, paymentId: q.payment }))
          .status
      ).toBe(409);
      const reinvite = await invite(plan, beneficiary);
      expect(reinvite).not.toBe(member);
      expect(
        (
          await command(beneficiary, {
            action: "request",
            memberId: reinvite,
            paymentId: q.payment
          })
        ).status
      ).toBe(409);
      await accept(beneficiary, reinvite);
      const request = await success(beneficiary, {
        action: "request",
        memberId: reinvite,
        paymentId: q.payment
      });
      const audit = await db.query(
        "SELECT command_name,outcome,safe_details FROM nelyo_foundation.audit_event WHERE actor_account_ref=$1 AND command_name LIKE 'family-funding.synthetic.%'",
        [beneficiary.account]
      );
      expect(
        audit.rows.some(
          (row) =>
            row.command_name === "family-funding.synthetic.respond" && row.outcome === "committed"
        )
      ).toBe(true);
      expect(JSON.stringify(audit.rows)).not.toMatch(
        /SYN-PRIVATE-MEDICAL-DETAIL|diagnosis|providerLocation/
      );
      expect(
        (await success(beneficiary, { action: "withdraw", requestId: request.reference })).state
      ).toBe("withdrawn");
    }, 30000);
    it("cannot approve an expired plan, cancelled quote or revoked session", async () => {
      const plan = (await create(sponsor)).reference,
        member = await invite(plan, beneficiary);
      await accept(beneficiary, member);
      const q = await quote(beneficiary, 600);
      const r = await success(beneficiary, {
        action: "request",
        memberId: member,
        paymentId: q.payment
      });
      await db.query(
        "UPDATE nelyo_appointment.appointment SET status='cancelled' WHERE appointment_id=$1",
        [q.appointment]
      );
      expect(
        (await command(sponsor, { action: "decide", requestId: r.reference, approve: true })).status
      ).toBe(409);
      // Time fixture: both dates move backward, preserving the DB validity interval.
      await db.query(
        "UPDATE nelyo_foundation.synthetic_family_plan SET created_at=NOW()-INTERVAL '31 days',expires_at=NOW()-INTERVAL '1 day' WHERE plan_id=$1",
        [plan]
      );
      expect(
        (await command(sponsor, { action: "decide", requestId: r.reference, approve: true })).status
      ).toBe(409);
      const latest = await quote(beneficiary, 600);
      expect(
        (
          await command(beneficiary, {
            action: "request",
            memberId: member,
            paymentId: latest.payment
          })
        ).status
      ).toBe(409);
      await db.query(
        "UPDATE nelyo_identity.session SET status='revoked',revoked_at=NOW() WHERE id=$1",
        [other.session]
      );
      expect((await call(other)).status).toBe(403); // the existing PEP rejects revoked sessions
    }, 30000);
  }
);
