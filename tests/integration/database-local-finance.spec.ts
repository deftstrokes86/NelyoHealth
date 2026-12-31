import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assignRole,
  createDatabasePool,
  createMembership,
  createOrganization,
  createPerson,
  createSession,
  createUserAccount
} from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext,
  type ActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import {
  createLocalFinanceService,
  localFinanceScope,
  parseFinanceCommand,
  type FinanceSnapshot
} from "../../apps/api/src/local-synthetic/local-finance-service.js";

const shouldRun = process.env.NELYO_RUN_DB_INTEGRATION === "1";
describe("finance command validation", () => {
  it("accepts only fixed typed fixture commands; rejects payload smuggling and decimal/unsafe amounts", () => {
    const good = {
      action: "quote",
      appointmentId: randomUUID(),
      amountMinor: 1000,
      idempotencyKey: randomUUID()
    };
    expect(parseFinanceCommand(good)?.action).toBe("quote");
    expect(
      parseFinanceCommand({
        action: "record-dispute",
        paymentId: randomUUID(),
        orderId: randomUUID(),
        eventId: randomUUID(),
        expectedVersion: 1,
        amountMinor: 1000,
        reason: "processor-dispute",
        idempotencyKey: randomUUID()
      })
    ).toMatchObject({ action: "record-dispute", reason: "processor-dispute" });
    for (const value of [
      null,
      {},
      [],
      { ...good, amountMinor: 1.2 },
      { ...good, amountMinor: 0 },
      { ...good, amountMinor: Number.MAX_SAFE_INTEGER },
      { ...good, bankAccount: "forbidden" },
      { ...good, appointmentId: "not-an-id" },
      { ...good, currency: "USD" },
      { ...good, idempotencyKey: "invalid" }
    ]) {
      expect(parseFinanceCommand(value)).toBeNull();
    }
    expect(
      parseFinanceCommand({
        action: "payment-transition",
        paymentId: randomUUID(),
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        toStatus: "paid"
      })
    ).toBeNull();
  });
});

describe.skipIf(!shouldRun)(
  "local synthetic finance persistence with real capability and audit stores",
  () => {
    const pool = createDatabasePool();
    const service = createLocalFinanceService(pool);
    const keys = [
      "NELYO_DEPLOYMENT_ENV",
      "NELYO_LOCAL_OPERATOR_MFA",
      "NELYO_LOCAL_OPERATOR_TENANT",
      "NELYO_LOCAL_OPERATOR_MFA_KEY",
      "NELYO_LOCAL_FINANCE",
      "NELYO_LOCAL_FINANCE_TENANT",
      "NELYO_LOCAL_CARE_JOURNEY_TENANT",
      "HOST",
      "RENDER"
    ] as const;
    const envBefore = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const personIds: string[] = [],
      accountIds: string[] = [],
      orgIds: string[] = [],
      appointmentIds: string[] = [];
    let target: string,
      ops: string,
      foreign: string,
      appointment: string,
      appointment2: string,
      foreignAppointment: string;
    let manager: ActingContext,
      reviewer: ActingContext,
      reader: ActingContext,
      denied: ActingContext,
      primary: ActingContext;
    let payment: FinanceSnapshot;

    async function actor(
      grants: string[],
      level: "primary" | "elevated" = "elevated"
    ): Promise<ActingContext> {
      const client = await pool.connect();
      let account, session;
      try {
        const person = await createPerson(client, { displayName: "Synthetic Finance Operator" });
        personIds.push(person.id);
        account = await createUserAccount(client, {
          personId: person.id,
          loginEmail: `finance-${randomUUID()}@example.invalid`,
          status: "active"
        });
        accountIds.push(account.id);
        const membership = await createMembership(client, {
          organizationId: ops,
          personId: person.id,
          status: "active"
        });
        await assignRole(client, {
          organizationId: ops,
          membershipId: membership.id,
          roleCode: "platform-admin"
        });
        session = await createSession(client, {
          userAccountId: account.id,
          activeTenantId: ops,
          authLevel: level,
          expiresAtIso: new Date(Date.now() + 3_600_000).toISOString()
        });
        for (const cap of grants)
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
            [ops, account.id, cap]
          );
      } finally {
        client.release();
      }
      return resolveActingContext(createPgActingContextPorts(pool), {
        accountId: account!.id,
        sessionId: session!.id
      });
    }

    async function createFixtureAppointment(organization: string) {
      const id = randomUUID();
      appointmentIds.push(id);
      await pool.query(
        `INSERT INTO nelyo_appointment.appointment
      (appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,reason_for_visit,status)
      VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '30 minutes','consultation','SYNTHETIC PRIVATE MARKER','confirmed')`,
        [id, randomUUID(), randomUUID(), organization]
      );
      return id;
    }

    beforeAll(async () => {
      expect(pool.options.host).toBe("127.0.0.1");
      expect(pool.options.database).toMatch(/^nelyohealth_synthetic_[a-z0-9_]+$/);
      expect(pool.options.ssl).toBeFalsy();
      expect(process.env.RENDER).toBeUndefined();
      const client = await pool.connect();
      try {
        for (const name of [
          "Finance fixture clinic",
          "Finance fixture operator tenant",
          "Foreign fixture clinic"
        ]) {
          const organization = await createOrganization(client, {
            legalName: name,
            displayName: name,
            organizationType: "hospital",
            status: "active"
          });
          orgIds.push(organization.id);
        }
        [target, ops, foreign] = orgIds as [string, string, string];
      } finally {
        client.release();
      }
      process.env.NELYO_DEPLOYMENT_ENV = "local";
      process.env.HOST = "127.0.0.1";
      process.env.NELYO_LOCAL_OPERATOR_MFA = "1";
      process.env.NELYO_LOCAL_OPERATOR_TENANT = ops;
      process.env.NELYO_LOCAL_OPERATOR_MFA_KEY = randomBytes(32).toString("hex");
      process.env.NELYO_LOCAL_FINANCE = "1";
      process.env.NELYO_LOCAL_FINANCE_TENANT = target;
      process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT = target;
      manager = await actor(["finance.read", "finance.manage"]);
      reviewer = await actor(["finance.read", "finance.manage"]);
      reader = await actor(["finance.read"]);
      denied = await actor([]);
      primary = await actor(["finance.read", "finance.manage"], "primary");
      appointment = await createFixtureAppointment(target);
      appointment2 = await createFixtureAppointment(target);
      foreignAppointment = await createFixtureAppointment(foreign);
    });

    afterAll(async () => {
      if (target) {
        // Strictly scoped to this fixture's synthetic tenant/accounts/appointments.
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_finance_payout_tracking WHERE payment_id IN (SELECT payment_id FROM nelyo_foundation.synthetic_finance_payment WHERE tenant_id=$1)",
          [target]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_finance_reconciliation WHERE payment_id IN (SELECT payment_id FROM nelyo_foundation.synthetic_finance_payment WHERE tenant_id=$1)",
          [target]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_finance_refund WHERE payment_id IN (SELECT payment_id FROM nelyo_foundation.synthetic_finance_payment WHERE tenant_id=$1)",
          [target]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_finance_command WHERE tenant_id=$1",
          [target]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_finance_payment WHERE tenant_id=$1",
          [target]
        );
      }
      if (accountIds.length) {
        await pool.query(
          "DELETE FROM nelyo_foundation.audit_event WHERE actor_account_ref=ANY($1::text[]) AND command_name LIKE 'finance.synthetic.%'",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query(
          "DELETE FROM nelyo_identity.session WHERE user_account_id=ANY($1::uuid[])",
          [accountIds]
        );
        await pool.query("DELETE FROM nelyo_tenancy.role_assignment WHERE organization_id=$1", [
          ops
        ]);
        await pool.query(
          "DELETE FROM nelyo_tenancy.organization_membership WHERE organization_id=$1",
          [ops]
        );
        await pool.query("DELETE FROM nelyo_identity.user_account WHERE id=ANY($1::uuid[])", [
          accountIds
        ]);
        await pool.query("DELETE FROM nelyo_identity.person WHERE id=ANY($1::uuid[])", [personIds]);
      }
      if (appointmentIds.length)
        await pool.query(
          "DELETE FROM nelyo_appointment.appointment WHERE appointment_id=ANY($1::uuid[])",
          [appointmentIds]
        );
      if (orgIds.length)
        await pool.query("DELETE FROM nelyo_tenancy.organization WHERE id=ANY($1::uuid[])", [
          orgIds
        ]);
      await pool.end();
      for (const key of keys) {
        if (envBefore[key] === undefined) delete process.env[key];
        else process.env[key] = envBefore[key];
      }
    });

    async function execute(action: string, patch: Record<string, unknown> = {}, who = manager) {
      return service.execute(who, {
        action,
        paymentId: payment.paymentId,
        expectedVersion: payment.version,
        idempotencyKey: randomUUID(),
        ...patch
      });
    }
    function snapshot(value: unknown): FinanceSnapshot {
      expect(value).toMatchObject({ synthetic: true });
      return value as FinanceSnapshot;
    }

    it("fails closed outside the explicit fixture scope, without elevated finance capability, or across tenant", async () => {
      expect(localFinanceScope(pool)).toBe(target);
      const body = {
        action: "quote",
        appointmentId: appointment,
        amountMinor: 100000,
        idempotencyKey: randomUUID()
      };
      expect(await service.list(denied)).toBeNull();
      expect(await service.execute(denied, body)).toBeNull();
      expect(await service.execute(reader, body)).toBeNull();
      expect(await service.list(primary)).toBeNull();
      process.env.NELYO_LOCAL_FINANCE = "0";
      try {
        expect(await service.execute(manager, body)).toBeNull();
      } finally {
        process.env.NELYO_LOCAL_FINANCE = "1";
      }
      expect(
        await service.execute(manager, { ...body, appointmentId: foreignAppointment })
      ).toBeNull();
      expect(await service.list(reader)).toEqual([]);
    });

    it("persists one idempotent quote per appointment and rejects idempotency payload clashes", async () => {
      const quote = {
        action: "quote",
        appointmentId: appointment,
        amountMinor: 100000,
        idempotencyKey: randomUUID()
      };
      const [a, b] = await Promise.all([
        service.execute(manager, quote),
        service.execute(manager, quote)
      ]);
      payment = snapshot(a);
      expect(b).toEqual(a);
      expect(payment).toMatchObject({
        status: "quoted",
        amountMinor: 100000,
        currency: "NGN",
        version: 1,
        orderId: appointment,
        netMinor: 0
      });
      expect(await service.execute(manager, { ...quote, amountMinor: 200000 })).toBe("conflict");
      expect(await service.execute(reviewer, quote)).toBe("conflict");
      expect(await service.execute(manager, { ...quote, idempotencyKey: randomUUID() })).toBe(
        "conflict"
      );
      expect((await service.list(reader))?.map((p) => p.paymentId)).toEqual([payment.paymentId]);
      expect(JSON.stringify(await service.list(reader))).not.toContain("SYNTHETIC PRIVATE MARKER");
    });

    it("uses the canonical payment state machine and rejects stale/concurrent commands", async () => {
      expect(await execute("payment-transition", { toStatus: "settled" })).toBe("conflict");
      const [a, b] = await Promise.all([
        execute("payment-transition", { toStatus: "initiated" }),
        execute("payment-transition", { toStatus: "initiated" })
      ]);
      expect([a, b].filter((v) => v === "conflict")).toHaveLength(1);
      payment = snapshot(a === "conflict" ? b : a);
      expect(payment.status).toBe("initiated");
      expect(
        await execute("payment-transition", { toStatus: "authorized", expectedVersion: 1 })
      ).toBe("conflict");
      payment = snapshot(await execute("payment-transition", { toStatus: "authorized" }));
      expect(payment.authorizedAt).not.toBeNull();
      expect(payment.ledger).toMatchObject({
        capturedMinor: 0,
        refundedMinor: 0,
        netMinor: 0,
        balanced: true
      });
      const callback = {
        action: "capture-fixture",
        paymentId: payment.paymentId,
        expectedVersion: payment.version,
        orderId: appointment,
        currency: "NGN",
        amountMinor: 100000,
        eventId: randomUUID(),
        idempotencyKey: randomUUID()
      };
      expect(await execute("payment-transition", { toStatus: "settled" })).toBe("conflict");
      const planId = randomUUID(),
        memberId = randomUUID(),
        allocationId = randomUUID();
      try {
        await pool.query(
          "INSERT INTO nelyo_foundation.synthetic_family_plan(plan_id,tenant_id,sponsor_account_id,kind,budget_minor,auto_approve_up_to_minor,period_days,expires_at) VALUES($1,$2,$3,'family',100000,100000,30,NOW()+INTERVAL '30 days')",
          [planId, target, reviewer.identity.accountId]
        );
        await pool.query(
          "INSERT INTO nelyo_foundation.synthetic_family_member(member_id,plan_id,beneficiary_account_id,status,funding_only_accepted_at) VALUES($1,$2,$3,'accepted',NOW())",
          [memberId, planId, reader.identity.accountId]
        );
        await pool.query(
          "INSERT INTO nelyo_foundation.synthetic_family_allocation(allocation_id,plan_id,member_id,payment_id,amount_minor,status) VALUES($1,$2,$3,$4,100000,'approved-fixture')",
          [allocationId, planId, memberId, payment.paymentId]
        );
        expect(
          await service.execute(manager, {
            ...callback,
            eventId: randomUUID(),
            idempotencyKey: randomUUID()
          })
        ).toBe("conflict");
        expect((await service.list(reader))?.[0]?.ledger.capturedMinor).toBe(0);
      } finally {
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_family_allocation WHERE allocation_id=$1",
          [allocationId]
        );
        await pool.query(
          "DELETE FROM nelyo_foundation.synthetic_family_member WHERE member_id=$1",
          [memberId]
        );
        await pool.query("DELETE FROM nelyo_foundation.synthetic_family_plan WHERE plan_id=$1", [
          planId
        ]);
      }
      const badEvent = randomUUID();
      expect(
        await service.execute(manager, { ...callback, eventId: badEvent, amountMinor: 99999 })
      ).toBe("conflict");
      expect(
        await service.execute(manager, {
          ...callback,
          eventId: badEvent,
          idempotencyKey: randomUUID()
        })
      ).toBe("conflict");
      expect(
        await service.execute(manager, {
          ...callback,
          orderId: foreignAppointment,
          eventId: randomUUID(),
          idempotencyKey: randomUUID()
        })
      ).toBe("conflict");
      expect(
        await service.execute(manager, {
          ...callback,
          currency: "USD",
          idempotencyKey: randomUUID()
        })
      ).toBe("invalid");
      payment = snapshot(
        await service.execute(manager, { ...callback, idempotencyKey: randomUUID() })
      );
      expect(payment.ledger).toMatchObject({
        capturedMinor: 100000,
        refundedMinor: 0,
        netMinor: 100000,
        balanced: true
      });
      expect(await service.execute(manager, { ...callback, idempotencyKey: randomUUID() })).toEqual(
        payment
      );
      expect(
        await service.execute(manager, {
          ...callback,
          amountMinor: 99999,
          idempotencyKey: randomUUID()
        })
      ).toBe("conflict");
      expect(
        await service.execute(manager, {
          ...callback,
          eventId: randomUUID(),
          idempotencyKey: randomUUID()
        })
      ).toBe("conflict");
      const journal = await pool.query(
        "SELECT side,account,amount_minor FROM nelyo_foundation.synthetic_finance_ledger_entry WHERE payment_id=$1 ORDER BY side",
        [payment.paymentId]
      );
      expect(journal.rows).toEqual([
        { side: "credit", account: "provider-payable", amount_minor: "100000" },
        { side: "debit", account: "payment-clearing", amount_minor: "100000" }
      ]);
      expect(payment.settledAt).not.toBeNull();
      expect(payment.netMinor).toBe(100000);
      expect(await execute("payment-transition", { toStatus: "failed" })).toBe("conflict");
      // Deliberately remove only the isolated fixture pair, prove reconciliation blocks and restore it.
      await pool.query("DELETE FROM nelyo_foundation.synthetic_finance_journal WHERE event_id=$1", [
        callback.eventId
      ]);
      try {
        expect((await service.list(reader))?.[0]?.ledger.balanced).toBe(false);
        expect(await execute("request-refund", { amountMinor: 100 })).toBe("conflict");
        expect(await execute("reconcile", { observedMinor: 100000 })).toBe("conflict");
      } finally {
        await pool.query(
          "INSERT INTO nelyo_foundation.synthetic_finance_journal(event_id,payment_id,kind,source_ref,amount_minor) VALUES($1,$2,'capture',$2,100000)",
          [callback.eventId, payment.paymentId]
        );
      }
    });

    it("reserves refund amounts, caps aggregate exposure, and records a partial refund exactly once", async () => {
      payment = snapshot(await execute("request-refund", { amountMinor: 25000 }));
      expect(payment.reservedRefundMinor).toBe(25000);
      expect(await execute("request-refund", { amountMinor: 75001 })).toBe("conflict");
      const id = payment.refunds[0]!.refundId;
      expect(await execute("refund-transition", { refundId: id, toStatus: "completed" })).toBe(
        "conflict"
      );
      for (const toStatus of ["eligibility-review", "approved", "processing", "completed"]) {
        payment = snapshot(await execute("refund-transition", { refundId: id, toStatus }));
      }
      expect(payment).toMatchObject({
        completedRefundMinor: 25000,
        reservedRefundMinor: 25000,
        netMinor: 75000
      });
      expect(payment.refunds[0]?.completedAt).not.toBeNull();
      expect(payment.ledger).toMatchObject({
        capturedMinor: 100000,
        refundedMinor: 25000,
        netMinor: 75000,
        balanced: true
      });
      const ledger = await pool.query(
        "SELECT side,SUM(amount_minor)::text AS total FROM nelyo_foundation.synthetic_finance_ledger_entry WHERE payment_id=$1 GROUP BY side ORDER BY side",
        [payment.paymentId]
      );
      expect(ledger.rows).toEqual([
        { side: "credit", total: "125000" },
        { side: "debit", total: "125000" }
      ]);
      await expect(
        pool.query(
          "UPDATE nelyo_foundation.synthetic_finance_journal SET amount_minor=1 WHERE payment_id=$1",
          [payment.paymentId]
        )
      ).rejects.toThrow("cannot be rewritten");
      await expect(
        pool.query(
          "INSERT INTO nelyo_foundation.synthetic_finance_journal(event_id,payment_id,kind,source_ref,amount_minor) VALUES($1,$2,'refund',$3,1)",
          [randomUUID(), payment.paymentId, randomUUID()]
        )
      ).rejects.toThrow("does not match original payment");

      expect(await execute("refund-transition", { refundId: id, toStatus: "completed" })).toBe(
        "conflict"
      );
    });

    it("records discrepancy then reconciles net and only reviews a clinician payout fixture with a second operator", async () => {
      payment = snapshot(await execute("reconcile", { observedMinor: 100000 }));
      expect(payment.reconciliation).toMatchObject({
        expectedMinor: 75000,
        observedMinor: 100000,
        state: "discrepancy",
        current: true
      });
      expect(await execute("record-payout", { amountMinor: 1000 })).toBe("conflict");
      payment = snapshot(await execute("reconcile", { observedMinor: 75000 }));
      expect(payment.reconciliation).toMatchObject({
        expectedMinor: 75000,
        state: "matched",
        current: true
      });
      expect(await execute("record-payout", { amountMinor: 75001 })).toBe("conflict");
      // No payout tracking until appointment completion (test fixture only).
      expect(await execute("record-payout", { amountMinor: 1000 })).toBe("conflict");
      await pool.query(
        "UPDATE nelyo_appointment.appointment SET status='completed' WHERE appointment_id=$1",
        [appointment]
      );
      payment = snapshot(await execute("record-payout", { amountMinor: 45000 }));
      expect(payment.payoutTracking?.state).toBe("recorded-fixture");
      expect(await execute("review-payout")).toBe("conflict");
      payment = snapshot(await execute("review-payout", {}, reviewer));
      expect(payment.payoutTracking).toMatchObject({
        amountMinor: 45000,
        state: "reviewed-fixture"
      });
      expect(await execute("request-refund", { amountMinor: 1 })).toBe("conflict");
      expect(await execute("record-payout", { amountMinor: 1 })).toBe("conflict");
      expect(await execute("reconcile", { observedMinor: 75000 })).toBe("conflict");
    });

    it("writes auditable outcomes and denies revoked grants, never persisting clinical or bank details", async () => {
      const before = await pool.query(
        "SELECT command_name,outcome,actor_account_ref,safe_details FROM nelyo_foundation.audit_event WHERE actor_account_ref=ANY($1::text[]) AND command_name LIKE 'finance.synthetic.%'",
        [accountIds]
      );
      expect(
        before.rows.filter(
          (row) => row.command_name === "finance.synthetic.quote" && row.outcome === "committed"
        )
      ).toHaveLength(1);
      expect(before.rows.some((row) => row.safe_details.reasonCode === "idempotent-replay")).toBe(
        true
      );
      expect(
        before.rows.filter(
          (row) =>
            row.command_name === "finance.synthetic.capture-fixture" && row.outcome === "committed"
        )
      ).toHaveLength(1);
      expect(
        before.rows.some(
          (row) => row.safe_details.reasonCode === "fixture-event-replay" && row.outcome === "noop"
        )
      ).toBe(true);
      expect(
        before.rows.some(
          (row) =>
            row.command_name === "finance.synthetic.review-payout" &&
            row.outcome === "committed" &&
            row.actor_account_ref === reviewer.identity.accountId
        )
      ).toBe(true);
      expect(JSON.stringify(before.rows)).not.toContain("SYNTHETIC PRIVATE MARKER");
      await pool.query(
        "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=$1 AND account_id=$2 AND capability='finance.manage'",
        [ops, manager.identity.accountId]
      );
      expect(
        await service.execute(manager, {
          action: "quote",
          appointmentId: appointment2,
          amountMinor: 1000,
          idempotencyKey: randomUUID()
        })
      ).toBeNull();
      expect(await service.list(manager)).toHaveLength(1);
    });

    it("exposes the finance route through the real authenticated HTTP resource boundary", async () => {
      const { createNestApiApp } = await import("../../apps/api/src/nest/bootstrap.js");
      const app = await createNestApiApp();
      try {
        await app.init();
        const server = app.getHttpServer();
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const origin = `http://127.0.0.1:${server.address().port}`;
        const get = (actor?: ActingContext) =>
          fetch(origin + "/api/local-finance", {
            headers: actor ? { "x-nelyo-session": actor.sessionId } : {}
          });
        const post = (body: unknown, actor: ActingContext) =>
          fetch(origin + "/api/local-finance/commands", {
            method: "POST",
            headers: { "content-type": "application/json", "x-nelyo-session": actor.sessionId },
            body: JSON.stringify(body)
          });
        expect((await get()).status).toBe(401);
        expect((await get(primary)).status).toBe(401);
        expect((await get(denied)).status).toBe(404);
        const listing = await get(reader);
        expect(listing.status).toBe(200);
        expect(listing.headers.get("cache-control")).toBe("no-store");
        expect((await listing.json()).data).toHaveLength(1);
        const body = {
          action: "quote",
          appointmentId: appointment2,
          amountMinor: 40500,
          idempotencyKey: randomUUID()
        };
        expect((await post(body, reader)).status).toBe(404);
        expect((await post({ ...body, bankAccount: "do-not-accept" }, reviewer)).status).toBe(400);
        const accepted = await post(body, reviewer);
        expect(accepted.status).toBe(200);
        const acceptedData = (await accepted.json()).data;
        expect(acceptedData).toMatchObject({
          synthetic: true,
          status: "quoted",
          amountMinor: 40500,
          orderId: appointment2
        });
        const replayed = await post(body, reviewer);
        expect(replayed.status).toBe(200);
        expect((await replayed.json()).data).toEqual(acceptedData);
        expect((await post({ ...body, amountMinor: 1000 }, reviewer)).status).toBe(409);
        let latest = acceptedData;
        for (const toStatus of ["initiated", "authorized"]) {
          const response = await post(
            {
              action: "payment-transition",
              paymentId: latest.paymentId,
              expectedVersion: latest.version,
              idempotencyKey: randomUUID(),
              toStatus
            },
            reviewer
          );
          expect(response.status).toBe(200);
          latest = (await response.json()).data;
        }
        const callback = {
          action: "capture-fixture",
          paymentId: latest.paymentId,
          expectedVersion: latest.version,
          idempotencyKey: randomUUID(),
          orderId: appointment2,
          eventId: randomUUID(),
          amountMinor: 40500,
          currency: "NGN"
        };
        const capture = await post(callback, reviewer);
        expect(capture.status).toBe(200);
        expect((await capture.json()).data.ledger).toMatchObject({
          capturedMinor: 40500,
          netMinor: 40500,
          balanced: true
        });
        expect((await post({ ...callback, idempotencyKey: randomUUID() }, reviewer)).status).toBe(
          200
        );
        expect(
          (await post({ ...callback, idempotencyKey: randomUUID(), amountMinor: 40000 }, reviewer))
            .status
        ).toBe(409);
      } finally {
        await app.close();
      }
    }, 30_000);

    it("records a fixture dispute hold without posting money and blocks even a pending independently reviewed payout", async () => {
      payment = snapshot(
        (await service.list(reviewer))?.find((row) => row.orderId === appointment2)
      );
      await pool.query(
        "UPDATE nelyo_appointment.appointment SET status='completed' WHERE appointment_id=$1",
        [appointment2]
      );
      payment = snapshot(await execute("reconcile", { observedMinor: 40500 }, reviewer));
      payment = snapshot(await execute("record-payout", { amountMinor: 30000 }, reviewer));
      const existing = (
        await pool.query(
          "SELECT event_id FROM nelyo_foundation.synthetic_finance_capture_receipt WHERE payment_id=$1 AND accepted",
          [payment.paymentId]
        )
      ).rows[0];
      const command = {
        action: "record-dispute",
        paymentId: payment.paymentId,
        orderId: payment.orderId,
        eventId: randomUUID(),
        expectedVersion: payment.version,
        amountMinor: 1000,
        reason: "processor-dispute",
        idempotencyKey: randomUUID()
      };
      expect(
        await service.execute(reviewer, {
          ...command,
          eventId: existing.event_id,
          idempotencyKey: randomUUID()
        })
      ).toBe("conflict");
      const before = payment.ledger;
      payment = snapshot(await service.execute(reviewer, command));
      expect(payment.disputes).toMatchObject([
        { amountMinor: 1000, state: "review-required", reason: "processor-dispute" }
      ]);
      expect(payment.ledger).toEqual(before);
      expect(payment.reconciliation?.current).toBe(false);
      const second = await actor(["finance.read", "finance.manage"]);
      expect(await execute("review-payout", {}, second)).toBe("conflict");
      expect(
        await service.execute(reviewer, { ...command, idempotencyKey: randomUUID() })
      ).toMatchObject({ version: payment.version, disputes: payment.disputes });
      expect(
        await service.execute(reviewer, {
          ...command,
          idempotencyKey: randomUUID(),
          amountMinor: 1001
        })
      ).toBe("conflict");
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_finance_dispute WHERE payment_id=$1",
            [payment.paymentId]
          )
        ).rows[0]?.count
      ).toBe(1);
      await expect(
        pool.query(
          "UPDATE nelyo_foundation.synthetic_finance_dispute SET state='resolved' WHERE payment_id=$1",
          [payment.paymentId]
        )
      ).rejects.toThrow();
    });
  }
);
