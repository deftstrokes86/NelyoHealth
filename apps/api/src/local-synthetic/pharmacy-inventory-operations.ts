import type { Pool, PoolClient } from "pg";
import type { ActingContext } from "../acting-context-resolver.js";
import { localUuid } from "./synthetic-identity-rules.js";
import { futureDate, lotCode } from "./pharmacy-batch-rules.js";
import { randomUUID } from "node:crypto";
import {
  batchMovement,
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
type RoleCheck = (db: PoolClient, ctx: ActingContext, branch: string) => Promise<boolean>;
type Deps = {
  pool: Pool;
  scope: { tenant: string } | null;
  staff: RoleCheck;
  pharmacist: RoleCheck;
  expireHolds: (db: PoolClient) => Promise<void>;
};
const int = (v: unknown, min = 0, max = 1000000): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const id = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);
const name = (v: unknown): v is string =>
  typeof v === "string" && /^SYN-[A-Za-z0-9 -]{2,70}$/.test(v);
const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
type Lot = {
  batch_id: string;
  inventory_id: string;
  batch_code: string;
  expires_on: string;
  on_hand: number;
  reserved: number;
  quarantined: boolean;
  version: number;
  supplier_id: string | null;
};
export function createInventoryOperations({ pool, scope, staff, pharmacist, expireHolds }: Deps) {
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function tx<T>(ctx: ActingContext, action: string, work: (db: PoolClient) => Promise<T>) {
    const request = randomUUID();
    const { result } = await runTransactionalCommand({
      ...deps,
      command: {
        name: "local-pharmacy." + action,
        action,
        aggregateId: request,
        actor: {
          accountRef: ctx.identity.accountId,
          actorRole: ctx.persona.actorRole,
          personaKind: "staff",
          tenantRef: ctx.activeTenantId
        },
        safeContext: {
          requestId: request,
          correlationId: request,
          idempotencyKey: request,
          operationTag: "pharmacy-inventory"
        }
      },
      work: async ({ client }) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
          "synthetic-pharmacy:" + scope!.tenant
        ]);
        const value = await work(client);
        return {
          result: value,
          audit: {
            outcome:
              value === null
                ? "denied"
                : value === "conflict" || value === "invalid"
                  ? "noop"
                  : "committed"
          }
        };
      }
    });
    return result;
  }
  async function lot(db: PoolClient, branch: string, batch: string) {
    return (
      await db.query<Lot>(
        `SELECT b.batch_id,b.inventory_id,b.batch_code,b.expires_on::text,b.on_hand,b.reserved,b.quarantined,b.version,b.supplier_id
      FROM nelyo_marketplace.synthetic_inventory_batch b JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id WHERE b.batch_id=$1 AND i.branch_id=$2 FOR UPDATE OF b,i`,
        [batch, branch]
      )
    ).rows[0];
  }
  async function refreshAggregate(db: PoolClient, inventory: string) {
    const updated = await db.query(
      `UPDATE nelyo_marketplace.synthetic_inventory i SET on_hand=(SELECT COALESCE(sum(on_hand),0) FROM nelyo_marketplace.synthetic_inventory_batch WHERE inventory_id=$1),
      reserved=(SELECT COALESCE(sum(reserved),0) FROM nelyo_marketplace.synthetic_inventory_batch WHERE inventory_id=$1),version=i.version+1,stock_updated_at=NOW() WHERE i.inventory_id=$1`,
      [inventory]
    );
    if (updated.rowCount !== 1) throw new Error("Inventory aggregate missing");
  }
  async function receive(
    db: PoolClient,
    inventory: string,
    batchCode: string,
    expiry: string,
    supplier: string | null,
    qty: number,
    actor: string,
    kind: string,
    reference?: string,
    quarantine = false
  ) {
    const existing = (
      await db.query<Lot>(
        "SELECT batch_id,inventory_id,batch_code,expires_on::text,on_hand,reserved,quarantined,version,supplier_id FROM nelyo_marketplace.synthetic_inventory_batch WHERE inventory_id=$1 AND batch_code=$2 AND expires_on=$3 FOR UPDATE",
        [inventory, batchCode, expiry]
      )
    ).rows[0];
    if (
      existing &&
      (existing.supplier_id !== supplier ||
        (existing.quarantined !== quarantine && futureDate(expiry)) ||
        existing.on_hand + qty > 1000000)
    )
      return false;
    const total = (
      await db.query<{ on_hand: number }>(
        "SELECT on_hand FROM nelyo_marketplace.synthetic_inventory WHERE inventory_id=$1 FOR UPDATE",
        [inventory]
      )
    ).rows[0];
    if (!total || total.on_hand + qty > 1000000) return false;
    const batchId =
      existing?.batch_id ??
      (
        await db.query<{ batch_id: string }>(
          "INSERT INTO nelyo_marketplace.synthetic_inventory_batch(inventory_id,batch_code,expires_on,supplier_id,on_hand,quarantined) VALUES($1,$2,$3,$4,0,$5) RETURNING batch_id",
          [inventory, batchCode, expiry, supplier, quarantine]
        )
      ).rows[0]!.batch_id;
    await db.query(
      "UPDATE nelyo_marketplace.synthetic_inventory_batch SET on_hand=on_hand+$2,quarantined=quarantined OR $3,observed_at=CASE WHEN on_hand=0 OR observed_at>=NOW()-INTERVAL '15 minutes' THEN NOW() ELSE observed_at END,version=version+1 WHERE batch_id=$1",
      [batchId, qty, quarantine]
    );
    await batchMovement(db, batchId, actor, kind, qty, reference);
    await refreshAggregate(db, inventory);
    return true;
  }
  return {
    async advancedInventory(ctx: ActingContext, branch: string) {
      if (!scope || !id(branch)) return null;
      return tx(ctx, "inventory-advanced-read", async (db) => {
        if (!(await staff(db, ctx, branch))) return null;
        await expireHolds(db);
        const stock = (
          await db.query(
            `SELECT i.inventory_id AS id,i.sku,i.version,i.reorder_point AS "reorderPoint",i.on_hand AS "onHand",i.reserved,
          COALESCE((SELECT sum(b.on_hand-b.reserved) FROM nelyo_marketplace.synthetic_inventory_batch b WHERE b.inventory_id=i.inventory_id AND NOT b.quarantined AND b.expires_on>CURRENT_DATE AND b.observed_at>=NOW()-INTERVAL '15 minutes'),0)::int AS available,
          COALESCE((SELECT sum(b.on_hand-b.reserved) FROM nelyo_marketplace.synthetic_inventory_batch b WHERE b.inventory_id=i.inventory_id AND NOT b.quarantined AND b.expires_on>CURRENT_DATE AND b.observed_at<NOW()-INTERVAL '15 minutes'),0)::int AS stale,
          COALESCE((SELECT sum(b.on_hand) FROM nelyo_marketplace.synthetic_inventory_batch b WHERE b.inventory_id=i.inventory_id AND (b.quarantined OR b.expires_on<=CURRENT_DATE)),0)::int AS blocked,
          COALESCE((SELECT sum(b.on_hand) FROM nelyo_marketplace.synthetic_inventory_batch b WHERE b.inventory_id=i.inventory_id AND NOT b.quarantined AND b.expires_on>CURRENT_DATE AND b.expires_on<=CURRENT_DATE+30),0)::int AS "nearExpiry"
          FROM nelyo_marketplace.synthetic_inventory i WHERE i.branch_id=$1 ORDER BY i.sku LIMIT 200`,
            [branch]
          )
        ).rows;
        const lots = (
          await db.query(
            `SELECT b.batch_id AS id,b.inventory_id AS "inventoryId",i.sku,b.batch_code AS "batchCode",b.expires_on::text AS expiry,b.on_hand AS "onHand",b.reserved,b.quarantined,b.version,s.name AS supplier
          FROM nelyo_marketplace.synthetic_inventory_batch b JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id LEFT JOIN nelyo_marketplace.synthetic_supplier s ON s.supplier_id=b.supplier_id WHERE i.branch_id=$1 ORDER BY i.sku,b.expires_on LIMIT 1000`,
            [branch]
          )
        ).rows;
        const suppliers = (
          await db.query(
            "SELECT supplier_id AS id,name,reference_code AS reference,active FROM nelyo_marketplace.synthetic_supplier WHERE branch_id=$1 ORDER BY name LIMIT 100",
            [branch]
          )
        ).rows;
        const transfers = (
          await db.query(
            `SELECT t.transfer_id AS id,i.branch_id AS "sourceBranch",d.branch_id AS "destinationBranch",d.sku,b.batch_code AS "batchCode",t.quantity,t.state,t.version
          FROM nelyo_marketplace.synthetic_stock_transfer t JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=t.source_batch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id JOIN nelyo_marketplace.synthetic_inventory d ON d.inventory_id=t.destination_inventory_id
          WHERE i.branch_id=$1 OR d.branch_id=$1 ORDER BY t.created_at DESC LIMIT 100`,
            [branch]
          )
        ).rows;
        const targets = (
          await db.query(
            `SELECT i.inventory_id AS id,i.sku,b.provider_display_name AS branch FROM nelyo_marketplace.synthetic_pharmacy_branch src JOIN nelyo_marketplace.synthetic_pharmacy_branch b ON b.pharmacy_org_id=src.pharmacy_org_id AND b.care_tenant_id=src.care_tenant_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.branch_id=b.branch_id WHERE src.branch_id=$1 AND b.branch_id<>$1 AND b.verified AND f.status='active' ORDER BY b.provider_display_name,i.sku LIMIT 500`,
            [branch]
          )
        ).rows;
        const counts = (
          await db.query(
            `SELECT c.count_id AS id,c.batch_id AS "batchId",b.batch_code AS "batchCode",i.sku,c.expected_count AS expected,c.observed_count AS observed,c.state,c.reason,c.counted_by=$2 AS "countedByMe"
          FROM nelyo_marketplace.synthetic_stocktake c JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=c.batch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id WHERE i.branch_id=$1 ORDER BY c.created_at DESC LIMIT 100`,
            [branch, ctx.identity.accountId]
          )
        ).rows;
        const movements = (
          await db.query(
            `SELECT m.movement_id AS id,b.batch_code AS "batchCode",m.kind,m.quantity_delta AS delta,m.occurred_at AS at FROM nelyo_marketplace.synthetic_batch_movement m JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=m.batch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id WHERE i.branch_id=$1 ORDER BY m.occurred_at DESC LIMIT 100`,
            [branch]
          )
        ).rows;
        return { stock, lots, suppliers, transfers, targets, counts, movements };
      });
    },
    async advancedCommand(ctx: ActingContext, branch: string, raw: unknown) {
      if (!scope || !id(branch)) return null;
      const b = asObject(raw),
        action = b.action;
      if (
        typeof action !== "string" ||
        ![
          "supplier-add",
          "supplier-disable",
          "receive",
          "reorder",
          "quarantine",
          "transfer-send",
          "transfer-receive",
          "transfer-return",
          "count",
          "review-count",
          "reject-count",
          "bulk-reorder",
          "bulk-quarantine"
        ].includes(action)
      )
        return "invalid";
      return tx(ctx, "inventory-" + action, async (db) => {
        if (!(await staff(db, ctx, branch))) return null;
        await expireHolds(db);
        const actor = ctx.identity.accountId;
        if (action === "bulk-reorder" || action === "bulk-quarantine") {
          if (
            b.confirmed !== true ||
            !Array.isArray(b.entries) ||
            b.entries.length < 1 ||
            b.entries.length > 50 ||
            Object.keys(b).some((k) => !["action", "entries", "confirmed", "point"].includes(k))
          )
            return "invalid";
          const entries = b.entries.map(asObject);
          if (
            entries.some(
              (e) =>
                !id(e.id) ||
                !int(e.version, 1, 2147483646) ||
                Object.keys(e).some((k) => !["id", "version"].includes(k))
            ) ||
            new Set(entries.map((e) => e.id)).size !== entries.length
          )
            return "invalid";
          if (action === "bulk-reorder") {
            if (!int(b.point)) return "invalid";
            const locked = [];
            for (const entry of entries) {
              const row = (
                await db.query<{ inventory_id: string; version: number }>(
                  "SELECT inventory_id,version FROM nelyo_marketplace.synthetic_inventory WHERE inventory_id=$1 AND branch_id=$2 FOR UPDATE",
                  [entry.id, branch]
                )
              ).rows[0];
              if (!row || row.version !== entry.version) return "conflict";
              locked.push(row);
            }
            for (const row of locked)
              await db.query(
                "UPDATE nelyo_marketplace.synthetic_inventory SET reorder_point=$2,version=version+1 WHERE inventory_id=$1",
                [row.inventory_id, b.point]
              );
            return { state: "updated", count: locked.length };
          }
          const locked: Lot[] = [];
          for (const entry of entries) {
            const row = await lot(db, branch, String(entry.id));
            if (!row || row.version !== entry.version || row.quarantined) return "conflict";
            locked.push(row);
          }
          for (const row of locked) {
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_inventory_batch SET quarantined=true,version=version+1 WHERE batch_id=$1",
              [row.batch_id]
            );
            await batchMovement(db, row.batch_id, actor, "quarantine", 0);
          }
          for (const inventory of new Set(locked.map((row) => row.inventory_id)))
            await refreshAggregate(db, inventory);
          return { state: "quarantined", count: locked.length };
        }

        if (action === "supplier-add") {
          if (!name(b.name) || !lotCode(b.reference)) return "invalid";
          const r = await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_supplier(branch_id,name,reference_code) VALUES($1,$2,$3) ON CONFLICT(branch_id,reference_code) DO NOTHING",
            [branch, b.name, b.reference]
          );
          return r.rowCount ? { state: "added" } : "conflict";
        }
        if (action === "supplier-disable") {
          if (!id(b.supplierId)) return "invalid";
          const r = await db.query(
            "UPDATE nelyo_marketplace.synthetic_supplier SET active=false WHERE supplier_id=$1 AND branch_id=$2 AND active",
            [b.supplierId, branch]
          );
          return r.rowCount ? { state: "disabled" } : "conflict";
        }
        if (action === "receive" || action === "reorder") {
          if (!id(b.inventoryId) || !int(b.version, 1, 2147483646)) return "invalid";
          const i = (
            await db.query<{ version: number }>(
              "SELECT version FROM nelyo_marketplace.synthetic_inventory WHERE inventory_id=$1 AND branch_id=$2 FOR UPDATE",
              [b.inventoryId, branch]
            )
          ).rows[0];
          if (!i || i.version !== b.version) return "conflict";
          if (action === "reorder") {
            if (!int(b.point)) return "invalid";
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_inventory SET reorder_point=$2,version=version+1 WHERE inventory_id=$1",
              [b.inventoryId, b.point]
            );
            return { state: "updated" };
          }
          if (
            !lotCode(b.batchCode) ||
            !futureDate(b.expiry) ||
            !int(b.quantity, 1) ||
            !id(b.supplierId)
          )
            return "invalid";
          if (
            !(
              await db.query(
                "SELECT supplier_id FROM nelyo_marketplace.synthetic_supplier WHERE supplier_id=$1 AND branch_id=$2 AND active FOR SHARE",
                [b.supplierId, branch]
              )
            ).rowCount
          )
            return "conflict";
          return (await receive(
            db,
            b.inventoryId,
            b.batchCode,
            b.expiry,
            b.supplierId,
            b.quantity,
            actor,
            "receipt"
          ))
            ? { state: "received" }
            : "conflict";
        }
        if (action === "transfer-receive" || action === "transfer-return") {
          if (!id(b.transferId) || !int(b.version, 1)) return "invalid";
          const t = (
            await db.query<{
              state: string;
              version: number;
              quantity: number;
              source_batch_id: string;
              source_inventory: string;
              source_branch: string;
              destination_inventory_id: string;
              destination_branch: string;
              batch_code: string;
              expiry: string;
              supplier_id: string | null;
              quarantined: boolean;
              sender_account_id: string;
            }>(
              `SELECT t.state,t.version,t.quantity,t.source_batch_id,t.destination_inventory_id,t.sender_account_id,i.inventory_id AS source_inventory,i.branch_id AS source_branch,d.branch_id AS destination_branch,l.batch_code,l.expires_on::text AS expiry,l.supplier_id,l.quarantined FROM nelyo_marketplace.synthetic_stock_transfer t JOIN nelyo_marketplace.synthetic_inventory_batch l ON l.batch_id=t.source_batch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=l.inventory_id JOIN nelyo_marketplace.synthetic_inventory d ON d.inventory_id=t.destination_inventory_id WHERE t.transfer_id=$1 FOR UPDATE OF t,l,i,d`,
              [b.transferId]
            )
          ).rows[0];
          if (
            !t ||
            t.state !== "in-transit" ||
            t.version !== b.version ||
            (action === "transfer-receive"
              ? t.destination_branch !== branch
              : t.source_branch !== branch)
          )
            return "conflict";
          if (action === "transfer-receive" && t.sender_account_id === actor) return "conflict";
          const target =
            action === "transfer-receive" ? t.destination_inventory_id : t.source_inventory;
          const quarantined = t.quarantined || !futureDate(t.expiry);
          if (
            !(await receive(
              db,
              target,
              t.batch_code,
              t.expiry,
              t.supplier_id,
              t.quantity,
              actor,
              action === "transfer-receive" ? "transfer-in" : "transfer-return",
              b.transferId,
              quarantined
            ))
          )
            return "conflict";
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_stock_transfer SET state=$2,receiver_account_id=$3,version=version+1,updated_at=NOW() WHERE transfer_id=$1",
            [b.transferId, action === "transfer-receive" ? "received" : "returned", actor]
          );
          return { state: action === "transfer-receive" ? "received" : "returned" };
        }
        if (action === "review-count" || action === "reject-count") {
          if (!id(b.countId)) return "invalid";
          // Independent pharmacist review only; no self-approval of count adjustments.
          if (!(await pharmacist(db, ctx, branch))) return null;
          const count = (
            await db.query<{
              batch_id: string;
              state: string;
              batch_version: number;
              observed_count: number;
              counted_by: string;
            }>(
              "SELECT batch_id,state,batch_version,observed_count,counted_by FROM nelyo_marketplace.synthetic_stocktake WHERE count_id=$1 FOR UPDATE",
              [b.countId]
            )
          ).rows[0];
          if (!count || count.state !== "pending" || count.counted_by === actor) return "conflict";
          const l = await lot(db, branch, count.batch_id);
          if (!l) return null;
          let state = action === "reject-count" ? "rejected" : "reconciled";
          if (action === "review-count") {
            if (l.version !== count.batch_version) state = "stale";
            else if (count.observed_count < l.reserved) return "conflict";
            else {
              const aggregate = (
                await db.query<{ on_hand: number }>(
                  "SELECT on_hand FROM nelyo_marketplace.synthetic_inventory WHERE inventory_id=$1 FOR UPDATE",
                  [l.inventory_id]
                )
              ).rows[0]!;
              if (aggregate.on_hand - l.on_hand + count.observed_count > 1000000) return "conflict";
              await db.query(
                "UPDATE nelyo_marketplace.synthetic_inventory_batch SET on_hand=$2,observed_at=NOW(),version=version+1 WHERE batch_id=$1",
                [l.batch_id, count.observed_count]
              );
              await batchMovement(
                db,
                l.batch_id,
                actor,
                "stocktake",
                count.observed_count - l.on_hand,
                b.countId
              );
              await refreshAggregate(db, l.inventory_id);
            }
          }
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_stocktake SET state=$2,reviewed_by=$3,reviewed_at=NOW() WHERE count_id=$1",
            [b.countId, state, actor]
          );
          return { state };
        }
        if (!id(b.batchId) || !int(b.version, 1)) return "invalid";
        const l = await lot(db, branch, b.batchId);
        if (!l) return null;
        if (l.version !== b.version) return "conflict";
        if (action === "quarantine") {
          if (l.quarantined) return "conflict";
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_inventory_batch SET quarantined=true,version=version+1 WHERE batch_id=$1",
            [l.batch_id]
          );
          await batchMovement(db, l.batch_id, actor, "quarantine", 0);
          await refreshAggregate(db, l.inventory_id);
          return { state: "quarantined" };
        }
        if (action === "count") {
          if (
            !int(b.observed) ||
            !["routine-count", "damage", "expiry", "variance"].includes(String(b.reason))
          )
            return "invalid";
          if (
            (
              await db.query(
                "SELECT 1 FROM nelyo_marketplace.synthetic_stocktake WHERE batch_id=$1 AND state='pending'",
                [l.batch_id]
              )
            ).rowCount
          )
            return "conflict";
          const state = b.observed === l.on_hand ? "reconciled" : "pending";
          if (state === "reconciled") {
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_inventory_batch SET observed_at=NOW(),version=version+1 WHERE batch_id=$1",
              [l.batch_id]
            );
            await refreshAggregate(db, l.inventory_id);
          }

          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_stocktake(batch_id,batch_version,expected_count,observed_count,reason,state,counted_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [l.batch_id, l.version, l.on_hand, b.observed, b.reason, state, actor]
          );
          return { state };
        }
        if (action === "transfer-send") {
          if (
            !id(b.destinationInventoryId) ||
            !int(b.quantity, 1) ||
            l.quarantined ||
            !futureDate(l.expires_on) ||
            l.on_hand - l.reserved < b.quantity
          )
            return "conflict";
          const eligible = await db.query(
            `SELECT d.inventory_id FROM nelyo_marketplace.synthetic_inventory i JOIN nelyo_marketplace.synthetic_pharmacy_branch src ON src.branch_id=i.branch_id JOIN nelyo_marketplace.synthetic_inventory d ON d.sku=i.sku AND d.strength=i.strength AND d.dosage_form=i.dosage_form JOIN nelyo_marketplace.synthetic_pharmacy_branch dst ON dst.branch_id=d.branch_id JOIN nelyo_tenancy.facility f ON f.id=dst.branch_id WHERE i.inventory_id=$1 AND d.inventory_id=$2 AND dst.pharmacy_org_id=src.pharmacy_org_id AND dst.care_tenant_id=src.care_tenant_id AND dst.branch_id<>src.branch_id AND dst.verified AND f.status='active' FOR SHARE OF dst,f`,
            [l.inventory_id, b.destinationInventoryId]
          );
          if (!eligible.rowCount) return "conflict";
          const t = (
            await db.query<{ transfer_id: string }>(
              "INSERT INTO nelyo_marketplace.synthetic_stock_transfer(source_batch_id,destination_inventory_id,quantity,state,sender_account_id) VALUES($1,$2,$3,'in-transit',$4) RETURNING transfer_id",
              [l.batch_id, b.destinationInventoryId, b.quantity, actor]
            )
          ).rows[0]!;
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_inventory_batch SET on_hand=on_hand-$2,version=version+1 WHERE batch_id=$1",
            [l.batch_id, b.quantity]
          );
          await batchMovement(db, l.batch_id, actor, "transfer-out", -b.quantity, t.transfer_id);
          await refreshAggregate(db, l.inventory_id);
          return { state: "in-transit", id: t.transfer_id };
        }
        return "invalid";
      });
    }
  };
}
