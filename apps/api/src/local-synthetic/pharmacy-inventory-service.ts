import { createInventoryOperations } from "./pharmacy-inventory-operations.js";
import {
  availableBatchesSql,
  batchMovement,
  allocateBatches,
  validAllocatedBatches,
  settleBatches
} from "@nelyohealth/database";
import { lotCode, futureDate } from "./pharmacy-batch-rules.js";
import type { Pool, PoolClient } from "pg";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import {
  claimPrescriptionFill,
  insertPrescriptionDispense,
  createDomainEventEnvelope,
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { isPatient, localReviewScope, localUuid } from "./synthetic-identity-rules.js";

const radiusMeters = 4000;
const skuPattern = /^SYN-MED-[A-Z0-9-]{2,40}$/;
const fixtureDescription = /^SYN-[A-Za-z0-9 -]{1,60}$/;
const integer = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
export function validDiscoveryPoint(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}
type Quote = {
  token: string;
  providerDisplayName: string;
  unitPriceMinor: number;
  quantity: number;
  totalPriceMinor: number;
  currency: "NGN";
  expiresAt: Date;
  pickupAvailable: boolean;
  deliveryAvailable: boolean;
};
type Result<T> = T | null | "invalid" | "conflict";
type InventoryInput = {
  branchId: string;
  sku: string;
  strength: string;
  dosageForm: string;
  onHand: number;
  unitPriceMinor: number;
  version: number;
  openingBatch?: string;
  openingExpiry?: string;
};
type OfferRow = {
  inventory_id: string;
  version: number;
  unit_price_minor: number;
  provider_display_name: string;
  pickup_enabled: boolean;
  delivery_enabled: boolean;
};

/** No production routes, payments, patient coordinates persisted, or partner calls.
 * Clinical prescription remains authoritative; only bounded synthetic SKUs qualify. */
export function createLocalPharmacyInventoryService(pool: Pool, env = process.env) {
  const scope = env.NELYO_LOCAL_PHARMACY === "1" ? localReviewScope(env, pool.options) : null;
  const commandDeps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function tx<T>(
    actor: ActingContext,
    action: string,
    work: (
      db: PoolClient,
      emit: (payload: Record<string, unknown>, aggregateId: string) => Promise<void>
    ) => Promise<T>
  ): Promise<T> {
    const request = randomUUID();
    const { result } = await runTransactionalCommand({
      ...commandDeps,
      command: {
        name: "local-pharmacy." + action,
        action,
        aggregateId: request,
        actor: {
          accountRef: actor.identity.accountId,
          personaKind: actor.workspace === "personal" ? "personal" : "staff",
          actorRole: actor.persona.actorRole,
          tenantRef: actor.activeTenantId
        },
        safeContext: {
          requestId: request,
          correlationId: request,
          idempotencyKey: request,
          operationTag: "local-pharmacy." + action
        }
      },
      work: async (command) => {
        if (scope)
          await command.client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
            "synthetic-pharmacy:" + scope.tenant
          ]);
        const result = await work(command.client, async (payload, aggregateId) =>
          command.enqueueDomainEvent(
            createDomainEventEnvelope({
              eventType: "PrescriptionDispensed",
              aggregateId,
              safeContext: {
                requestId: request,
                correlationId: request,
                idempotencyKey: request,
                operationTag: "local-pharmacy.dispense"
              },
              payload
            })
          )
        );
        return {
          result,
          audit: {
            outcome:
              result === null
                ? "denied"
                : result === "invalid" || result === "conflict"
                  ? "noop"
                  : "committed"
          }
        };
      }
    });
    return result;
  }
  async function patient(db: PoolClient, ctx: ActingContext) {
    if (!scope || !isPatient(ctx)) return false;
    const result = await db.query(
      `SELECT a.id FROM nelyo_identity.user_account a JOIN nelyo_identity.session s ON s.user_account_id=a.id
       WHERE a.id=$1 AND a.person_id=$2 AND a.status='active' AND a.patient_self_service AND a.identity_verified_at IS NOT NULL AND a.login_email LIKE '%@example.invalid'
       AND s.id=$3 AND s.status='active' AND s.expires_at>NOW() FOR SHARE OF a,s`,
      [ctx.identity.accountId, ctx.identity.personId, ctx.sessionId]
    );
    return result.rowCount === 1;
  }
  async function branchAccess(
    db: PoolClient,
    ctx: ActingContext,
    branchId: string,
    role: "pharmacist" | "pharmacy-operations"
  ) {
    if (
      !scope ||
      ctx.sessionStatus !== "active" ||
      ctx.authLevel !== "elevated" ||
      ctx.workspace !== "organization" ||
      !ctx.activeTenantValid ||
      !ctx.persona.actorRoles.includes(role)
    )
      return false;
    const result = await db.query(
      `SELECT b.branch_id FROM nelyo_marketplace.synthetic_pharmacy_branch b
       JOIN nelyo_tenancy.organization o ON o.id=b.pharmacy_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id
       JOIN nelyo_tenancy.organization_membership m ON m.organization_id=o.id
       JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id AND (r.facility_id IS NULL OR r.facility_id=b.branch_id)
       JOIN nelyo_identity.user_account a ON a.person_id=m.person_id JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential credential ON credential.account_id=a.id AND credential.pharmacy_org_id=o.id AND credential.status='verified-fixture' AND credential.staff_kind=$6 JOIN nelyo_identity.session s ON s.user_account_id=a.id
       WHERE b.branch_id=$1 AND b.care_tenant_id=$2 AND b.pharmacy_org_id=$3 AND b.verified AND o.status='active' AND f.status='active'
       AND m.status='active' AND r.status='active' AND r.role_code=$6 AND ($6='pharmacist' OR r.facility_id=b.branch_id) AND a.id=$4 AND a.status='active' AND a.login_email LIKE '%@example.invalid'
       AND s.id=$5 AND s.active_tenant_id=o.id AND s.status='active' AND s.auth_level='elevated' AND s.expires_at>NOW() FOR SHARE OF b,o,f,m,r,a,s,credential`,
      [branchId, scope.tenant, ctx.activeTenantId, ctx.identity.accountId, ctx.sessionId, role]
    );
    return (result.rowCount ?? 0) > 0;
  }
  const pharmacist = (db: PoolClient, ctx: ActingContext, branchId: string) =>
    branchAccess(db, ctx, branchId, "pharmacist");
  const operations = (db: PoolClient, ctx: ActingContext, branchId: string) =>
    branchAccess(db, ctx, branchId, "pharmacy-operations");
  const staff = async (db: PoolClient, ctx: ActingContext, branchId: string) =>
    (await pharmacist(db, ctx, branchId)) || (await operations(db, ctx, branchId));
  async function prescription(db: PoolClient, ctx: ActingContext, id: string) {
    return (
      await db.query<{ medication_code: string; quantity: string }>(
        `SELECT medication_code,quantity FROM nelyo_prescription.prescription
       WHERE prescription_id=$1 AND patient_ref=$2 AND organization_ref=$3 AND status='active'
       AND refills_remaining>0 AND controlled_schedule IS NULL AND code_system='SYN-CATALOG' AND (expires_at IS NULL OR expires_at>NOW()) FOR UPDATE`,
        [id, ctx.identity.personId, scope!.tenant]
      )
    ).rows[0];
  }
  async function releaseHold(
    db: PoolClient,
    id: string,
    action: "released" | "expired",
    account: string | null
  ) {
    const row = (
      await db.query<{ inventory_id: string; quantity: number; version: number }>(
        "UPDATE nelyo_marketplace.synthetic_stock_hold SET state=$2,version=version+1 WHERE hold_id=$1 AND state='reserved' AND NOT EXISTS (SELECT 1 FROM nelyo_marketplace.synthetic_pharmacy_order o WHERE o.hold_id=$1 AND o.payment_fixture_at IS NOT NULL) RETURNING inventory_id,quantity,version",
        [id, action]
      )
    ).rows[0];
    if (!row) return false;
    await settleBatches(db, id, row.quantity, account, false);
    const stock = await db.query(
      "UPDATE nelyo_marketplace.synthetic_inventory SET reserved=reserved-$2 WHERE inventory_id=$1 AND reserved >= $2",
      [row.inventory_id, row.quantity]
    );
    if (stock.rowCount !== 1) throw new Error("Synthetic inventory invariant");
    await db.query(
      "INSERT INTO nelyo_marketplace.synthetic_stock_event(hold_id,inventory_id,actor_account_id,action,version) VALUES($1,$2,$3,$4,$5)",
      [id, row.inventory_id, account, action, row.version]
    );
    await db.query(
      `WITH changed AS (UPDATE nelyo_marketplace.synthetic_pharmacy_order SET state='cancelled',version=version+1,updated_at=NOW()
      WHERE hold_id=$1 AND state IN ('submitted','clarification','accepted') RETURNING order_id,version,state)
      INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id)
      SELECT c.order_id,c.version,c.state,COALESCE($2,h.patient_account_id) FROM changed c JOIN nelyo_marketplace.synthetic_stock_hold h ON h.hold_id=$1`,
      [id, account]
    );
    return true;
  }
  async function expireHolds(db: PoolClient) {
    const rows = (
      await db.query<{ hold_id: string }>(
        `SELECT h.hold_id FROM nelyo_marketplace.synthetic_stock_hold h
      JOIN nelyo_marketplace.synthetic_pharmacy_quote q ON q.token=h.quote_token WHERE q.care_tenant_id=$1 AND h.state='reserved' AND h.expires_at<=NOW() AND NOT EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_pharmacy_order o WHERE o.hold_id=h.hold_id AND o.payment_fixture_at IS NOT NULL) ORDER BY h.hold_id FOR UPDATE OF h`,
        [scope!.tenant]
      )
    ).rows;
    for (const row of rows) await releaseHold(db, row.hold_id, "expired", null);
  }
  return {
    ...createInventoryOperations({ pool, scope, staff, pharmacist, expireHolds }),
    async patientStatus(ctx: ActingContext) {
      if (!scope) return null;
      return tx(ctx, "patient-status", async (db) => {
        if (!(await patient(db, ctx))) return null;
        await expireHolds(db);
        const prescriptions = (
          await db.query(
            `SELECT prescription_id AS "id",medication_name AS "name",quantity
          FROM nelyo_prescription.prescription WHERE patient_ref=$1 AND organization_ref=$2 AND status='active'
          AND refills_remaining>0 AND controlled_schedule IS NULL AND code_system='SYN-CATALOG'
          AND (expires_at IS NULL OR expires_at>NOW()) ORDER BY prescribed_at DESC LIMIT 30`,
            [ctx.identity.personId, scope.tenant]
          )
        ).rows;
        const holds = (
          await db.query(
            `SELECT h.hold_id AS "id",h.prescription_id AS "prescriptionId",h.state,h.method,h.expires_at AS "expiresAt",b.provider_display_name AS "providerDisplayName",q.quantity::double precision*q.unit_price_minor AS "totalPriceMinor", o.order_id AS "orderId", o.state AS "orderState", o.version AS "orderVersion", o.delivery_candidate AS "deliveryCandidate",(h.state='reserved' AND (NOT EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_hold_batch hb WHERE hb.hold_id=h.hold_id) OR EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_hold_batch hb JOIN nelyo_marketplace.synthetic_inventory_batch lot ON lot.batch_id=hb.batch_id WHERE hb.hold_id=h.hold_id AND (lot.quarantined OR lot.expires_on<=CURRENT_DATE)))) AS "batchBlocked" 
          FROM nelyo_marketplace.synthetic_stock_hold h JOIN nelyo_marketplace.synthetic_pharmacy_quote q ON q.token=h.quote_token
          JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id JOIN nelyo_marketplace.synthetic_pharmacy_branch b ON b.branch_id=i.branch_id LEFT JOIN nelyo_marketplace.synthetic_pharmacy_order o ON o.hold_id=h.hold_id
          WHERE h.patient_account_id=$1 AND q.care_tenant_id=$2 ORDER BY h.expires_at DESC LIMIT 30`,
            [ctx.identity.accountId, scope.tenant]
          )
        ).rows;
        return { prescriptions, holds };
      });
    },
    async pharmacyInventory(ctx: ActingContext, branchId: string) {
      if (!scope || !localUuid.test(branchId)) return null;
      return tx(ctx, "inventory-read", async (db) => {
        if (!(await staff(db, ctx, branchId))) return null;
        await expireHolds(db);
        return (
          await db.query(
            `SELECT sku,strength,dosage_form AS "dosageForm",on_hand AS "onHand",reserved,unit_price_minor AS "unitPriceMinor",version,stock_updated_at AS "stockUpdatedAt"
           FROM nelyo_marketplace.synthetic_inventory WHERE branch_id=$1 ORDER BY sku LIMIT 200`,
            [branchId]
          )
        ).rows;
      });
    },
    async pharmacistBranches(ctx: ActingContext) {
      if (!scope || ctx.workspace !== "organization") return null;
      return tx(ctx, "branches", async (db) => {
        const rows = (
          await db.query<{
            branch_id: string;
            provider_display_name: string;
            branch_label: string;
          }>(
            "SELECT b.branch_id,b.provider_display_name,f.display_name AS branch_label FROM nelyo_marketplace.synthetic_pharmacy_branch b JOIN nelyo_tenancy.facility f ON f.id=b.branch_id WHERE b.care_tenant_id=$1 AND b.pharmacy_org_id=$2",
            [scope.tenant, ctx.activeTenantId]
          )
        ).rows;
        const allowed = [];
        for (const row of rows)
          if (await staff(db, ctx, row.branch_id))
            allowed.push({
              branchId: row.branch_id,
              name: row.provider_display_name,
              branchLabel: row.branch_label
            });
        return allowed.length ? allowed : null;
      });
    },
    async orderQueue(ctx: ActingContext, branchId: string) {
      if (!scope || !localUuid.test(branchId)) return null;
      return tx(ctx, "order-queue", async (db) => {
        const clinical = await pharmacist(db, ctx, branchId);
        if (!clinical && !(await operations(db, ctx, branchId))) return null;
        await expireHolds(db);
        return (
          await db.query(
            `SELECT o.order_id AS id,o.state,o.version,h.quantity,h.method,CASE WHEN $2 OR o.dispense_authorized_by IS NOT NULL OR o.state IN ('dispensed','handed-off','received','delivery-failed') THEN i.sku ELSE NULL END AS sku,o.delivery_candidate AS "deliveryCandidate",CASE WHEN $2 AND o.state IN ('submitted','clarification','accepted','fixture-paid','dispensed') THEN rx.dosage_instructions ELSE NULL END AS "instructions",CASE WHEN $2 THEN rx.status ELSE NULL END AS "prescriptionStatus",CASE WHEN $2 THEN rx.prescribed_at ELSE NULL END AS "prescribedAt",CASE WHEN $2 THEN rx.expires_at ELSE NULL END AS "prescriptionExpiresAt",(o.dispense_authorized_by IS NOT NULL AND o.dispense_authorized_at>=NOW()-INTERVAL '15 minutes') AS "fulfilmentAuthorized",(h.state='reserved' AND (NOT EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_hold_batch hb WHERE hb.hold_id=h.hold_id) OR EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_hold_batch hb JOIN nelyo_marketplace.synthetic_inventory_batch lot ON lot.batch_id=hb.batch_id WHERE hb.hold_id=h.hold_id AND (lot.quarantined OR lot.expires_on<=CURRENT_DATE)))) AS "batchBlocked" 
          FROM nelyo_marketplace.synthetic_pharmacy_order o JOIN nelyo_marketplace.synthetic_stock_hold h ON h.hold_id=o.hold_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id JOIN nelyo_prescription.prescription rx ON rx.prescription_id=h.prescription_id
          WHERE i.branch_id=$1 ORDER BY o.updated_at DESC LIMIT 100`,
            [branchId, clinical]
          )
        ).rows;
      });
    },
    async patientOrder(
      ctx: ActingContext,
      holdId: string,
      action: string,
      version: number,
      candidate?: string
    ) {
      if (!scope || !localUuid.test(holdId)) return null;
      return tx(ctx, "patient-order-" + action, async (db) => {
        if (!(await patient(db, ctx))) return null;
        await expireHolds(db);
        const h = (
          await db.query<{
            hold_id: string;
            prescription_id: string;
            method: string;
            state: string;
            order_id: string | null;
            order_state: string | null;
            version: number | null;
          }>(
            `SELECT h.hold_id,h.prescription_id,h.method,h.state,o.order_id,o.state AS order_state,o.version FROM nelyo_marketplace.synthetic_stock_hold h LEFT JOIN nelyo_marketplace.synthetic_pharmacy_order o ON o.hold_id=h.hold_id WHERE h.hold_id=$1 AND h.patient_account_id=$2 FOR UPDATE OF h`,
            [holdId, ctx.identity.accountId]
          )
        ).rows[0];
        if (!h) return null;
        if (action === "share" || action === "fixture-pay") {
          const holdQty = (
            await db.query<{ quantity: number }>(
              "SELECT quantity FROM nelyo_marketplace.synthetic_stock_hold WHERE hold_id=$1",
              [holdId]
            )
          ).rows[0]?.quantity;
          if (!holdQty || !(await validAllocatedBatches(db, holdId, holdQty))) return "conflict";

          const active = await db.query(
            `SELECT b.branch_id FROM nelyo_marketplace.synthetic_stock_hold h JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id JOIN nelyo_marketplace.synthetic_pharmacy_branch b ON b.branch_id=i.branch_id JOIN nelyo_tenancy.organization o ON o.id=b.pharmacy_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id
          WHERE h.hold_id=$1 AND b.care_tenant_id=$2 AND b.verified AND o.status='active' AND f.status='active' AND CASE WHEN h.method='pickup' THEN b.pickup_enabled ELSE b.delivery_enabled END AND EXISTS(SELECT 1 FROM nelyo_tenancy.organization_membership pm JOIN nelyo_tenancy.role_assignment pr ON pr.membership_id=pm.id AND pr.organization_id=pm.organization_id JOIN nelyo_identity.user_account pa ON pa.person_id=pm.person_id JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential pc ON pc.account_id=pa.id AND pc.pharmacy_org_id=pm.organization_id WHERE pm.organization_id=b.pharmacy_org_id AND pm.status='active' AND pr.status='active' AND pr.role_code='pharmacist' AND (pr.facility_id IS NULL OR pr.facility_id=b.branch_id) AND pa.status='active' AND pc.status='verified-fixture' AND pc.staff_kind='pharmacist') FOR SHARE OF b,o,f`,
            [holdId, scope.tenant]
          );
          if (active.rowCount !== 1) return "conflict";
        }
        if (action === "share") {
          if (
            h.state !== "reserved" ||
            h.order_id ||
            version !== 0 ||
            !(await prescription(db, ctx, h.prescription_id))
          )
            return "conflict";
          if (h.method === "delivery" && !["uber", "bolt", "indrive"].includes(candidate ?? ""))
            return "invalid";
          if (h.method === "pickup" && candidate) return "invalid";
          const row = (
            await db.query<{ order_id: string }>(
              "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order(hold_id,state,delivery_candidate) VALUES($1,'submitted',$2) RETURNING order_id",
              [holdId, candidate ?? null]
            )
          ).rows[0]!;
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) VALUES($1,1,'submitted',$2)",
            [row.order_id, ctx.identity.accountId]
          );
          return { state: "submitted" };
        }
        if (!h.order_id || h.version !== version) return "conflict";
        if (
          action === "recover-proof" &&
          ["fixture-paid", "dispensed"].includes(h.order_state ?? "")
        ) {
          const code = randomBytes(16).toString("hex");
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET version=version+1,pickup_digest=$2,pickup_failures=0,updated_at=NOW() WHERE order_id=$1",
            [h.order_id, createHash("sha256").update(code).digest("hex")]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) VALUES($1,$2,$3,$4)",
            [h.order_id, version + 1, h.order_state, ctx.identity.accountId]
          );
          return { state: h.order_state, pickupCode: code };
        }
        if (
          action === "fixture-pay" &&
          h.order_state === "accepted" &&
          h.state === "reserved" &&
          (await prescription(db, ctx, h.prescription_id))
        ) {
          const code = randomBytes(16).toString("hex");
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET state='fixture-paid',version=version+1,payment_fixture_at=NOW(),pickup_digest=$2,updated_at=NOW() WHERE order_id=$1",
            [h.order_id, createHash("sha256").update(code).digest("hex")]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) VALUES($1,$2,'fixture-paid',$3)",
            [h.order_id, version + 1, ctx.identity.accountId]
          );
          return { state: "fixture-paid", pickupCode: code };
        }
        if (action === "receive" && h.order_state === "handed-off") {
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET state='received',version=version+1,updated_at=NOW() WHERE order_id=$1",
            [h.order_id]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) VALUES($1,$2,'received',$3)",
            [h.order_id, version + 1, ctx.identity.accountId]
          );
          return { state: "received" };
        }
        return "conflict";
      });
    },
    async pharmacyOrder(
      ctx: ActingContext,
      branchId: string,
      orderId: string,
      action: string,
      version: number,
      code?: string
    ) {
      if (!scope || !localUuid.test(branchId) || !localUuid.test(orderId)) return null;
      return tx(ctx, "pharmacist-order-" + action, async (db, emit) => {
        const clinical = await pharmacist(db, ctx, branchId);
        if (!clinical && !(await operations(db, ctx, branchId))) return null;
        if (!clinical && !["dispense", "handoff", "delivery-failed"].includes(action)) return null;
        await expireHolds(db);
        const o = (
          await db.query<{
            state: string;
            version: number;
            hold_id: string;
            prescription_id: string;
            inventory_id: string;
            quantity: number;
            hold_state: string;
            method: string;
            pickup_digest: string | null;
            pickup_failures: number;
            patient_ref: string;
            dispense_authorized_by: string | null;
            dispense_authorized_at: Date | null;
          }>(
            `SELECT o.state,o.version,o.pickup_digest,o.pickup_failures,o.dispense_authorized_by,o.dispense_authorized_at,h.hold_id,h.prescription_id,h.inventory_id,h.quantity,h.state AS hold_state,h.method,rx.patient_ref
         FROM nelyo_marketplace.synthetic_pharmacy_order o JOIN nelyo_marketplace.synthetic_stock_hold h ON h.hold_id=o.hold_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id JOIN nelyo_prescription.prescription rx ON rx.prescription_id=h.prescription_id
         WHERE o.order_id=$1 AND i.branch_id=$2 AND rx.organization_ref=$3 FOR UPDATE OF o,h,rx`,
            [orderId, branchId, scope.tenant]
          )
        ).rows[0];
        if (!o) return null;
        if (o.version !== version) return "conflict";
        if (["accept", "dispense", "authorize-fulfilment"].includes(action)) {
          const valid = await db.query(
            "SELECT prescription_id FROM nelyo_prescription.prescription WHERE prescription_id=$1 AND status='active' AND refills_remaining>0 AND code_system='SYN-CATALOG' AND controlled_schedule IS NULL AND (expires_at IS NULL OR expires_at>NOW())",
            [o.prescription_id]
          );
          if (valid.rowCount !== 1) return "conflict";
          if (!(await validAllocatedBatches(db, o.hold_id, o.quantity))) return "conflict";
        }
        let next: string | null = null;
        if (
          action === "authorize-fulfilment" &&
          clinical &&
          o.state === "fixture-paid" &&
          o.hold_state === "reserved"
        ) {
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET dispense_authorized_by=$2,dispense_authorized_at=NOW() WHERE order_id=$1",
            [orderId, ctx.identity.accountId]
          );
          next = "fixture-paid";
        }

        if (
          o.state === "submitted" &&
          o.hold_state === "reserved" &&
          ["accept", "clarify", "reject"].includes(action)
        ) {
          next =
            action === "accept" ? "accepted" : action === "clarify" ? "clarification" : "rejected";
        } else if (action === "reject" && o.state === "clarification") {
          next = "rejected";
        } else if (
          action === "dispense" &&
          o.state === "fixture-paid" &&
          o.hold_state === "reserved"
        ) {
          const rx = (
            await db.query(
              "SELECT prescription_id FROM nelyo_prescription.prescription WHERE prescription_id=$1 AND status='active' AND refills_remaining>0 AND code_system='SYN-CATALOG' AND controlled_schedule IS NULL AND (expires_at IS NULL OR expires_at>NOW())",
              [o.prescription_id]
            )
          ).rows[0];
          if (!rx) return "conflict";
          if (!clinical) {
            if (
              !o.dispense_authorized_by ||
              !o.dispense_authorized_at ||
              Date.now() - o.dispense_authorized_at.getTime() > 900000
            )
              return "conflict";
            const approval = await db.query(
              `SELECT a.id FROM nelyo_identity.user_account a JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential c ON c.account_id=a.id JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=c.pharmacy_org_id JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
            WHERE a.id=$1 AND c.pharmacy_org_id=$2 AND c.staff_kind='pharmacist' AND c.status='verified-fixture' AND a.status='active' AND m.status='active' AND r.status='active' AND r.role_code='pharmacist' AND (r.facility_id IS NULL OR r.facility_id=$3) FOR SHARE OF a,c,m,r`,
              [o.dispense_authorized_by, ctx.activeTenantId, branchId]
            );
            if (!approval.rowCount) return "conflict";
          } else
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET dispense_authorized_by=$2,dispense_authorized_at=NOW() WHERE order_id=$1",
              [orderId, ctx.identity.accountId]
            );
          const now = new Date().toISOString();
          const claimed = await claimPrescriptionFill(db, {
            prescriptionId: o.prescription_id,
            organizationRef: scope.tenant,
            updatedAt: now
          });
          if (!claimed) return "conflict";
          await settleBatches(db, o.hold_id, o.quantity, ctx.identity.accountId, true);
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET fulfilled_by=$2 WHERE order_id=$1",
            [orderId, ctx.identity.accountId]
          );

          const dispenseId = randomUUID();
          await insertPrescriptionDispense(db, {
            dispenseId,
            prescriptionRef: o.prescription_id,
            dispensedByRef: clinical ? ctx.identity.accountId : o.dispense_authorized_by!,
            quantityDispensed: String(o.quantity),
            dispensedAt: now,
            createdAt: now
          });
          const stock = await db.query(
            "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=on_hand-$2,reserved=reserved-$2 WHERE inventory_id=$1 AND reserved>=$2 AND on_hand>=$2",
            [o.inventory_id, o.quantity]
          );
          if (stock.rowCount !== 1) throw new Error("Synthetic dispense stock invariant");
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_stock_hold SET state='consumed',version=version+1 WHERE hold_id=$1",
            [o.hold_id]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_stock_event(hold_id,inventory_id,actor_account_id,action,version) SELECT h.hold_id,h.inventory_id,$2,'dispensed',h.version FROM nelyo_marketplace.synthetic_stock_hold h WHERE h.hold_id=$1",
            [o.hold_id, ctx.identity.accountId]
          );
          await emit(
            {
              prescriptionRef: o.prescription_id,
              patientRef: o.patient_ref,
              dispenseRef: dispenseId,
              dispensedByRef: clinical ? ctx.identity.accountId : o.dispense_authorized_by!,
              refillsRemaining: claimed.refillsRemaining,
              status: claimed.status
            },
            o.prescription_id
          );
          next = "dispensed";
        } else if (action === "handoff" && o.state === "dispensed" && o.pickup_failures < 5) {
          if (
            !code ||
            !/^[a-f0-9]{32}$/.test(code) ||
            createHash("sha256").update(code).digest("hex") !== o.pickup_digest
          ) {
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET pickup_failures=pickup_failures+1 WHERE order_id=$1",
              [orderId]
            );
            return "conflict";
          }
          next = "handed-off";
        } else if (
          action === "delivery-failed" &&
          o.state === "handed-off" &&
          o.method === "delivery"
        ) {
          next = "delivery-failed";
        }
        if (!next) return "conflict";
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET state=$2,version=version+1,updated_at=NOW(),assigned_pharmacist_id=CASE WHEN $4 THEN $3 ELSE assigned_pharmacist_id END,handed_off_by=CASE WHEN $2='handed-off' THEN $3 ELSE handed_off_by END,pickup_digest=CASE WHEN $2='handed-off' THEN NULL ELSE pickup_digest END WHERE order_id=$1",
          [orderId, next, ctx.identity.accountId, clinical]
        );
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) VALUES($1,$2,$3,$4)",
          [orderId, version + 1, next, ctx.identity.accountId]
        );
        if (next === "rejected")
          await releaseHold(db, o.hold_id, "released", ctx.identity.accountId);
        return { state: next };
      });
    },
    async saveInventory(
      ctx: ActingContext,
      input: InventoryInput
    ): Promise<Result<{ version: number }>> {
      if (!scope || !localUuid.test(input.branchId)) return null;
      return tx(ctx, "inventory-save", async (db) => {
        if (!(await staff(db, ctx, input.branchId))) return null;
        await expireHolds(db);
        if (
          !skuPattern.test(input.sku) ||
          !fixtureDescription.test(input.strength) ||
          !fixtureDescription.test(input.dosageForm) ||
          !integer(input.onHand, 0, 1000000) ||
          !integer(input.unitPriceMinor, 1, 100000000) ||
          !integer(input.version, 0, 2147483646)
        )
          return "invalid";
        if (
          input.version === 0 &&
          input.onHand > 0 &&
          (!lotCode(input.openingBatch) || !futureDate(input.openingExpiry))
        )
          return "invalid";
        const row = (
          await db.query<{ inventory_id: string; version: number }>(
            input.version === 0
              ? `INSERT INTO nelyo_marketplace.synthetic_inventory(branch_id,sku,strength,dosage_form,on_hand,unit_price_minor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(branch_id,sku) DO NOTHING RETURNING inventory_id,version`
              : `UPDATE nelyo_marketplace.synthetic_inventory SET unit_price_minor=$6,version=version+1 WHERE branch_id=$1 AND sku=$2 AND strength=$3 AND dosage_form=$4 AND version=$7 AND on_hand=$5 RETURNING inventory_id,version`,
            [
              input.branchId,
              input.sku,
              input.strength,
              input.dosageForm,
              input.onHand,
              input.unitPriceMinor,
              ...(input.version === 0 ? [] : [input.version])
            ]
          )
        ).rows[0];
        if (!row) return "conflict";
        if (input.version === 0 && input.onHand > 0) {
          const lot = (
            await db.query<{ batch_id: string }>(
              "INSERT INTO nelyo_marketplace.synthetic_inventory_batch(inventory_id,batch_code,expires_on,on_hand) VALUES($1,$2,$3,$4) RETURNING batch_id",
              [row.inventory_id, input.openingBatch, input.openingExpiry, input.onHand]
            )
          ).rows[0]!;
          await batchMovement(db, lot.batch_id, ctx.identity.accountId, "opening", input.onHand);
        }

        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_stock_event(inventory_id,actor_account_id,action,version) VALUES($1,$2,$3,$4)",
          [
            row.inventory_id,
            ctx.identity.accountId,
            input.version === 0 ? "inventory-created" : "inventory-updated",
            row.version
          ]
        );
        return { version: row.version };
      });
    },
    async discover(
      ctx: ActingContext,
      rxId: string,
      lat: number,
      lng: number,
      locationAuthorized: boolean
    ): Promise<Result<Quote[]>> {
      if (!scope || !localUuid.test(rxId)) return null;
      return tx(ctx, "discover", async (db) => {
        if (!(await patient(db, ctx))) return null;
        await expireHolds(db);
        if (locationAuthorized !== true || !validDiscoveryPoint(lat, lng)) return "invalid";
        const rx = await prescription(db, ctx, rxId);
        if (
          !rx ||
          !skuPattern.test(rx.medication_code) ||
          !/^[1-9][0-9]{0,3}$/.test(rx.quantity) ||
          !integer(Number(rx.quantity), 1, 1000)
        )
          return null;
        const qty = Number(rx.quantity);
        const rows = (
          await db.query<OfferRow>(
            `SELECT i.inventory_id,i.version,i.unit_price_minor,b.provider_display_name,b.pickup_enabled,b.delivery_enabled
           FROM nelyo_marketplace.synthetic_inventory i JOIN nelyo_marketplace.synthetic_pharmacy_branch b ON b.branch_id=i.branch_id
           JOIN nelyo_tenancy.organization o ON o.id=b.pharmacy_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id
           WHERE b.care_tenant_id=$1 AND b.verified AND o.status='active' AND f.status='active' AND (b.pickup_enabled OR b.delivery_enabled) AND EXISTS(SELECT 1 FROM nelyo_tenancy.organization_membership pm JOIN nelyo_tenancy.role_assignment pr ON pr.membership_id=pm.id AND pr.organization_id=pm.organization_id JOIN nelyo_identity.user_account pa ON pa.person_id=pm.person_id JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential pc ON pc.account_id=pa.id AND pc.pharmacy_org_id=pm.organization_id WHERE pm.organization_id=b.pharmacy_org_id AND pm.status='active' AND pr.status='active' AND pr.role_code='pharmacist' AND (pr.facility_id IS NULL OR pr.facility_id=b.branch_id) AND pa.status='active' AND pc.status='verified-fixture' AND pc.staff_kind='pharmacist')
           AND i.sku=$2 AND ${availableBatchesSql} >= $3 AND i.stock_updated_at>=NOW()-INTERVAL '15 minutes'
           AND ST_DWithin(b.position,ST_SetSRID(ST_MakePoint($4,$5),4326)::geography,$6)
           ORDER BY i.unit_price_minor,b.provider_display_name,i.inventory_id LIMIT 20`,
            [scope.tenant, rx.medication_code, qty, lng, lat, radiusMeters]
          )
        ).rows;
        // Old tokens do not accumulate or remain selectable after a new explicit search.
        await db.query(
          "DELETE FROM nelyo_marketplace.synthetic_pharmacy_quote WHERE patient_account_id=$1 AND prescription_id=$2 AND selected_at IS NULL",
          [ctx.identity.accountId, rxId]
        );
        const offers: Quote[] = [];
        for (const row of rows) {
          const q = (
            await db.query<{ token: string; expires_at: Date }>(
              `INSERT INTO nelyo_marketplace.synthetic_pharmacy_quote(patient_account_id,prescription_id,care_tenant_id,inventory_id,quantity,unit_price_minor,inventory_version,expires_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,NOW()+INTERVAL '5 minutes') RETURNING token,expires_at`,
              [
                ctx.identity.accountId,
                rxId,
                scope.tenant,
                row.inventory_id,
                qty,
                row.unit_price_minor,
                row.version
              ]
            )
          ).rows[0]!;
          offers.push({
            token: q.token,
            providerDisplayName: row.provider_display_name,
            quantity: qty,
            unitPriceMinor: row.unit_price_minor,
            totalPriceMinor: qty * row.unit_price_minor,
            currency: "NGN",
            expiresAt: q.expires_at,
            pickupAvailable: row.pickup_enabled,
            deliveryAvailable: row.delivery_enabled
          });
        }
        return offers;
      });
    },
    async reserve(
      ctx: ActingContext,
      token: string,
      method: "pickup" | "delivery"
    ): Promise<Result<{ holdId: string; state: "reserved"; expiresAt: Date }>> {
      if (!scope || !localUuid.test(token)) return null;
      return tx(ctx, "reserve", async (db) => {
        if (!(await patient(db, ctx))) return null;
        await expireHolds(db);
        if (method !== "pickup" && method !== "delivery") return "invalid";
        const q = (
          await db.query<{
            prescription_id: string;
            inventory_id: string;
            quantity: number;
            unit_price_minor: number;
            inventory_version: number;
          }>(
            `SELECT prescription_id,inventory_id,quantity,unit_price_minor,inventory_version FROM nelyo_marketplace.synthetic_pharmacy_quote WHERE token=$1 AND patient_account_id=$2 AND care_tenant_id=$3 AND selected_at IS NULL AND expires_at>NOW()`,
            [token, ctx.identity.accountId, scope.tenant]
          )
        ).rows[0];
        if (!q) return null;
        const rx = await prescription(db, ctx, q.prescription_id);
        if (!rx || Number(rx.quantity) !== q.quantity) return null;
        const active = (
          await db.query<{ hold_id: string; expired: boolean }>(
            `SELECT hold_id,expires_at<=NOW() AS expired FROM nelyo_marketplace.synthetic_stock_hold WHERE prescription_id=$1 AND state='reserved' FOR UPDATE`,
            [q.prescription_id]
          )
        ).rows[0];
        if (active && !active.expired) return "conflict";
        if (active && !(await releaseHold(db, active.hold_id, "expired", null))) return "conflict";
        const selected = await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_quote SET selected_at=NOW() WHERE token=$1 AND selected_at IS NULL AND expires_at>NOW()",
          [token]
        );
        if (selected.rowCount !== 1) return "conflict";
        const updated = await db.query(
          `UPDATE nelyo_marketplace.synthetic_inventory i SET reserved=i.reserved+$2 WHERE i.inventory_id=$1 AND ${availableBatchesSql} >= $2 AND i.version=$3 AND i.unit_price_minor=$4 AND i.sku=$5 AND i.stock_updated_at>=NOW()-INTERVAL '15 minutes'
          AND EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_pharmacy_branch b JOIN nelyo_tenancy.organization o ON o.id=b.pharmacy_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id WHERE b.branch_id=i.branch_id AND b.care_tenant_id=$6 AND b.verified AND o.status='active' AND f.status='active' AND CASE WHEN $7='pickup' THEN b.pickup_enabled ELSE b.delivery_enabled END AND EXISTS(SELECT 1 FROM nelyo_tenancy.organization_membership pm JOIN nelyo_tenancy.role_assignment pr ON pr.membership_id=pm.id AND pr.organization_id=pm.organization_id JOIN nelyo_identity.user_account pa ON pa.person_id=pm.person_id JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential pc ON pc.account_id=pa.id AND pc.pharmacy_org_id=pm.organization_id WHERE pm.organization_id=b.pharmacy_org_id AND pm.status='active' AND pr.status='active' AND pr.role_code='pharmacist' AND (pr.facility_id IS NULL OR pr.facility_id=b.branch_id) AND pa.status='active' AND pc.status='verified-fixture' AND pc.staff_kind='pharmacist'))`,
          [
            q.inventory_id,
            q.quantity,
            q.inventory_version,
            q.unit_price_minor,
            rx.medication_code,
            scope.tenant,
            method
          ]
        );
        if (updated.rowCount !== 1) {
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_pharmacy_quote SET selected_at=NULL WHERE token=$1",
            [token]
          );
          return "conflict";
        }
        const h = (
          await db.query<{ hold_id: string; expires_at: Date }>(
            `INSERT INTO nelyo_marketplace.synthetic_stock_hold(quote_token,prescription_id,inventory_id,patient_account_id,quantity,method,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,'reserved',NOW()+INTERVAL '10 minutes') RETURNING hold_id,expires_at`,
            [token, q.prescription_id, q.inventory_id, ctx.identity.accountId, q.quantity, method]
          )
        ).rows[0]!;
        await allocateBatches(db, q.inventory_id, h.hold_id, q.quantity, ctx.identity.accountId);
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_stock_event(hold_id,inventory_id,actor_account_id,action,version) VALUES($1,$2,$3,'reserved',1)",
          [h.hold_id, q.inventory_id, ctx.identity.accountId]
        );
        return { holdId: h.hold_id, state: "reserved", expiresAt: h.expires_at };
      });
    },
    async release(ctx: ActingContext, id: string): Promise<Result<{ state: "released" }>> {
      if (!scope || !localUuid.test(id)) return null;
      return tx(ctx, "release", async (db) => {
        if (!(await patient(db, ctx))) return null;
        const hold = (
          await db.query(
            "SELECT hold_id FROM nelyo_marketplace.synthetic_stock_hold WHERE hold_id=$1 AND patient_account_id=$2 AND state='reserved' FOR UPDATE",
            [id, ctx.identity.accountId]
          )
        ).rows[0];
        if (!hold) return null;
        await expireHolds(db);
        return (await releaseHold(db, id, "released", ctx.identity.accountId))
          ? { state: "released" }
          : "conflict";
      });
    }
  };
}
