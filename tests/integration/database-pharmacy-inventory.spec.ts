import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabasePool } from "../../packages/database/src/index.js";
import {
  createPgActingContextPorts,
  resolveActingContext
} from "../../apps/api/src/acting-context-resolver.js";
import { createLocalPharmacyInventoryService } from "../../apps/api/src/local-synthetic/pharmacy-inventory-service.js";

describe.skipIf(process.env.NELYO_RUN_DB_INTEGRATION !== "1")(
  "synthetic pharmacy inventory and 4 km matching",
  () => {
    const pool = createDatabasePool();
    afterAll(() => pool.end());
    it("persists stock, filters exact matches and prices without leaking branch location, reserves once and restores expiry", async () => {
      const id = () => randomUUID();
      const care = id(),
        pharmacy = id(),
        external = id(),
        reviewer = id();
      const db = await pool.connect();
      const resolved = createPgActingContextPorts(pool);
      const env = {
        NODE_ENV: "test" as const,
        NELYO_DEPLOYMENT_ENV: "local",
        NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
        NELYO_LOCAL_CARE_JOURNEY_TENANT: care,
        NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer,
        NELYO_LOCAL_PHARMACY: "1"
      };
      const svc = createLocalPharmacyInventoryService(pool, env);
      async function org(orgId: string, name: string, type: string) {
        await db.query(
          "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,$2,$2,$3)",
          [orgId, name, type]
        );
      }
      async function account(tenant?: string) {
        const person = id(),
          accountId = id(),
          sessionId = id();
        await db.query(
          "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Person')",
          [person]
        );
        await db.query(
          "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,$4,NOW())",
          [accountId, person, accountId + "@example.invalid", !tenant]
        );
        if (tenant) {
          const m = id();
          await db.query(
            "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
            [m, tenant, person]
          );
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_pharmacy_staff_credential(pharmacy_org_id,account_id,status) VALUES($1,$2,'verified-fixture')",
            [tenant, accountId]
          );
          await db.query(
            "INSERT INTO nelyo_tenancy.role_assignment(organization_id,membership_id,role_code) VALUES($1,$2,'pharmacist')",
            [tenant, m]
          );
        }
        await db.query(
          "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
          [sessionId, accountId, tenant ?? null, tenant ? "elevated" : "primary"]
        );
        return {
          ctx: await resolveActingContext(resolved, { accountId, sessionId }),
          person,
          accountId
        };
      }
      async function branch(owner: string, label: string, lon: number, verified = true) {
        const branchId = id();
        await db.query(
          "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,$3)",
          [branchId, owner, "SYN-Branch"]
        );
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_pharmacy_branch(branch_id,pharmacy_org_id,care_tenant_id,provider_display_name,position,verified,pickup_enabled,delivery_enabled) VALUES($1,$2,$3,$4,ST_SetSRID(ST_MakePoint($5,0),4326)::geography,$6,true,true)",
          [branchId, owner, care, label, lon, verified]
        );
        return branchId;
      }
      async function rx(person: string, sku = "SYN-MED-ALPHA", controlled: string | null = null) {
        const prescription = id();
        await db.query(
          `INSERT INTO nelyo_prescription.prescription(prescription_id,patient_ref,prescriber_ref,organization_ref,medication_name,medication_code,code_system,dosage_instructions,quantity,refills_authorized,refills_remaining,controlled_schedule,status,prescribed_at,expires_at)
        VALUES($1,$2,$3,$4,'SYN-Medicine',$5,'SYN-CATALOG','SYN-Instructions','2',1,1,$6,'active',NOW(),NOW()+INTERVAL '1 hour')`,
          [prescription, person, reviewer, care, sku, controlled]
        );
        return prescription;
      }
      try {
        await org(care, "SYN-Care", "hospital");
        await org(pharmacy, "SYN-Pharmacy", "pharmacy");
        await org(external, "SYN-Other", "pharmacy");
        const p = await account(),
          q = await account(),
          pharmacist = await account(pharmacy),
          outsider = await account(external);
        expect(pharmacist.ctx.persona.actorRoles).toContain("pharmacist");
        const near = await branch(pharmacy, "SYN-Near", 0.02),
          far = await branch(pharmacy, "SYN-Far", 0.04);
        const stale = await branch(pharmacy, "SYN-Stale", 0.015),
          unverified = await branch(pharmacy, "SYN-Unverified", 0.01, false);
        const item = {
          branchId: near,
          sku: "SYN-MED-ALPHA",
          strength: "SYN-Strength",
          dosageForm: "SYN-Tablet",
          onHand: 2,
          unitPriceMinor: 250000,
          version: 0,
          openingBatch: "SYN-OPENING-LOT",
          openingExpiry: "2099-12-31"
        };
        // Geodesic boundary just inside/outside the exact 4 km radius.
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_branch SET position=ST_Project(ST_SetSRID(ST_MakePoint(0,0),4326)::geography,$2::double precision,radians(90.0)) WHERE branch_id=$1",
          [near, 3999]
        );
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_branch SET position=ST_Project(ST_SetSRID(ST_MakePoint(0,0),4326)::geography,$2::double precision,radians(90.0)) WHERE branch_id=$1",
          [far, 4001]
        );
        expect(await svc.saveInventory(outsider.ctx, item)).toBeNull();
        expect(await svc.saveInventory(p.ctx, item)).toBeNull();
        expect(
          await svc.saveInventory(pharmacist.ctx, { ...item, branchId: unverified })
        ).toBeNull();
        expect(await svc.saveInventory(pharmacist.ctx, item)).toEqual({ version: 1 });
        expect(
          await svc.saveInventory(pharmacist.ctx, { ...item, branchId: far, unitPriceMinor: 1 })
        ).toEqual({ version: 1 });
        expect(
          await svc.saveInventory(pharmacist.ctx, { ...item, branchId: stale, unitPriceMinor: 5 })
        ).toEqual({ version: 1 });
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET stock_updated_at=NOW()-INTERVAL '30 minutes' WHERE branch_id=$1",
          [stale]
        );
        const a = await rx(p.person),
          b = await rx(q.person);
        expect(await svc.discover(q.ctx, a, 0, 0, true)).toBeNull();
        expect(await svc.discover(p.ctx, a, 0, 0, false)).toBe("invalid");
        expect(await svc.discover(p.ctx, a, 91, 0, true)).toBe("invalid");
        expect(await svc.discover(p.ctx, await rx(p.person, "SYN-MED-OTHER"), 0, 0, true)).toEqual(
          []
        );
        expect(
          await svc.discover(p.ctx, await rx(p.person, "SYN-MED-ALPHA", "II"), 0, 0, true)
        ).toBeNull();
        const operationsOnly = await account(pharmacy);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_staff_credential SET staff_kind='pharmacy-operations' WHERE pharmacy_org_id=$1 AND account_id=$2",
          [pharmacy, operationsOnly.accountId]
        );
        await db.query(
          "UPDATE nelyo_tenancy.role_assignment r SET role_code='pharmacy-operations',facility_id=$1 FROM nelyo_tenancy.organization_membership m WHERE r.membership_id=m.id AND m.organization_id=$2 AND m.person_id=$3",
          [near, pharmacy, operationsOnly.person]
        );
        const opsCtx = await resolveActingContext(resolved, {
          accountId: operationsOnly.accountId,
          sessionId: operationsOnly.ctx.sessionId
        });
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_staff_credential SET status='suspended' WHERE pharmacy_org_id=$1 AND account_id=$2",
          [pharmacy, pharmacist.accountId]
        );
        expect(await svc.discover(p.ctx, a, 0, 0, true)).toEqual([]);
        expect(await svc.pharmacyInventory(pharmacist.ctx, near)).toBeNull();
        expect(await svc.pharmacyInventory(opsCtx, near)).toHaveLength(1);
        expect(await svc.pharmacyInventory(opsCtx, far)).toBeNull();

        await db.query(
          "UPDATE nelyo_marketplace.synthetic_pharmacy_staff_credential SET status='verified-fixture' WHERE pharmacy_org_id=$1 AND account_id=$2",
          [pharmacy, pharmacist.accountId]
        );
        const offers = await svc.discover(p.ctx, a, 0, 0, true);
        expect(Array.isArray(offers)).toBe(true);
        if (!Array.isArray(offers)) throw new Error("No fixture offer");
        expect(offers).toHaveLength(1);
        expect(offers[0]).toMatchObject({
          providerDisplayName: "SYN-Near",
          quantity: 2,
          totalPriceMinor: 500000,
          pickupAvailable: true,
          deliveryAvailable: true
        });
        expect(Object.keys(offers[0]!).sort()).toEqual(
          [
            "currency",
            "deliveryAvailable",
            "expiresAt",
            "pickupAvailable",
            "providerDisplayName",
            "quantity",
            "token",
            "totalPriceMinor",
            "unitPriceMinor"
          ].sort()
        );
        const other = await svc.discover(q.ctx, b, 0, 0, true);
        if (!Array.isArray(other)) throw new Error("No second offer");
        expect(await svc.reserve(q.ctx, offers[0]!.token, "pickup")).toBeNull();
        const candidates = await Promise.all([
          svc.reserve(p.ctx, offers[0]!.token, "pickup"),
          svc.reserve(q.ctx, other[0]!.token, "delivery")
        ]);
        const won = candidates.findIndex((x) => typeof x === "object" && x !== null);
        expect(won).toBeGreaterThanOrEqual(0);
        expect(candidates.filter((x) => typeof x === "object" && x !== null)).toHaveLength(1);
        const hold = candidates[won];
        if (typeof hold !== "object" || !hold) throw new Error("No hold");
        expect(await svc.saveInventory(pharmacist.ctx, { ...item, onHand: 1, version: 1 })).toBe(
          "conflict"
        );
        expect(await svc.release(won === 0 ? q.ctx : p.ctx, hold.holdId)).toBeNull();
        expect(
          await svc.discover(won === 0 ? q.ctx : p.ctx, won === 0 ? b : a, 0, 0, true)
        ).toEqual([]);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_stock_hold SET expires_at=NOW()-INTERVAL '1 minute' WHERE hold_id=$1",
          [hold.holdId]
        );
        const available = await svc.discover(p.ctx, a, 0, 0, true);
        expect(available).toHaveLength(1);
        if (!Array.isArray(available)) throw new Error("No expiry recovery");
        expect(
          await svc.saveInventory(pharmacist.ctx, { ...item, version: 1, unitPriceMinor: 300000 })
        ).toEqual({ version: 2 });
        expect(await svc.reserve(p.ctx, available[0]!.token, "pickup")).toBe("conflict");
        const fresh = await svc.discover(p.ctx, a, 0, 0, true);
        if (!Array.isArray(fresh)) throw new Error("No updated quote");
        const h = await svc.reserve(p.ctx, fresh[0]!.token, "delivery");
        if (!h || typeof h !== "object") throw new Error("No second hold");
        expect(await svc.release(p.ctx, h.holdId)).toEqual({ state: "released" });
        expect(await svc.release(p.ctx, h.holdId)).toBeNull();
        expect(
          (
            await db.query(
              "SELECT reserved,on_hand FROM nelyo_marketplace.synthetic_inventory WHERE branch_id=$1",
              [near]
            )
          ).rows[0]
        ).toEqual({ reserved: 0, on_hand: 2 });
        // Order-specific failure paths; no real payment or external dispatch.
        async function holdFor(prescriptionId: string) {
          const options = await svc.discover(p.ctx, prescriptionId, 0, 0, true);
          if (!Array.isArray(options) || !options.length) throw new Error("Missing test offer");
          const hold = await svc.reserve(p.ctx, options[0]!.token, "delivery");
          if (!hold || typeof hold !== "object") throw new Error("Missing test hold");
          return hold.holdId;
        }
        async function submit(holdId: string) {
          expect(await svc.patientOrder(q.ctx, holdId, "share", 0, "bolt")).toBeNull();
          expect(await svc.patientOrder(p.ctx, holdId, "share", 0, "unverified")).toBe("invalid");
          expect(await svc.patientOrder(p.ctx, holdId, "share", 0, "bolt")).toEqual({
            state: "submitted"
          });
          return (
            await db.query(
              "SELECT order_id FROM nelyo_marketplace.synthetic_pharmacy_order WHERE hold_id=$1",
              [holdId]
            )
          ).rows[0].order_id;
        }
        const expiredRx = await rx(p.person);
        const ex = await holdFor(expiredRx),
          exo = await submit(ex);
        await db.query(
          "UPDATE nelyo_prescription.prescription SET expires_at=NOW()-INTERVAL '1 minute' WHERE prescription_id=$1",
          [expiredRx]
        );
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, exo, "accept", 1)).toBe("conflict");
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, exo, "reject", 1)).toEqual({
          state: "rejected"
        });
        const cancelRx = await rx(p.person);
        const can = await holdFor(cancelRx),
          cano = await submit(can);
        expect(await svc.pharmacyOrder(pharmacist.ctx, far, cano, "accept", 1)).toBeNull();
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, cano, "clarify", 1)).toEqual({
          state: "clarification"
        });
        expect(await svc.patientOrder(p.ctx, can, "fixture-pay", 2)).toBe("conflict");
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, cano, "reject", 2)).toEqual({
          state: "rejected"
        });
        const revokedRx = await rx(p.person);
        const revoked = await holdFor(revokedRx),
          revokedOrder = await submit(revoked);
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, revokedOrder, "accept", 1)).toEqual({
          state: "accepted"
        });
        await db.query(
          "UPDATE nelyo_prescription.prescription SET status='cancelled' WHERE prescription_id=$1",
          [revokedRx]
        );
        expect(await svc.patientOrder(p.ctx, revoked, "fixture-pay", 2)).toBe("conflict");
        expect(await svc.release(p.ctx, revoked)).toEqual({ state: "released" });
        const failRx = await rx(p.person);
        const fail = await holdFor(failRx),
          failo = await submit(fail);
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, failo, "accept", 1)).toEqual({
          state: "accepted"
        });
        await db.query("UPDATE nelyo_tenancy.facility SET status='suspended' WHERE id=$1", [near]);
        expect(await svc.patientOrder(p.ctx, fail, "fixture-pay", 2)).toBe("conflict");
        await db.query("UPDATE nelyo_tenancy.facility SET status='active' WHERE id=$1", [near]);
        const pay = await svc.patientOrder(p.ctx, fail, "fixture-pay", 2);
        if (!pay || typeof pay !== "object" || !("pickupCode" in pay))
          throw new Error("No fixture proof");
        expect(await svc.release(p.ctx, fail)).toBe("conflict");
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, failo, "dispense", 3)).toEqual({
          state: "dispensed"
        });
        const rotated = await svc.patientOrder(p.ctx, fail, "recover-proof", 4);
        if (!rotated || typeof rotated !== "object" || !("pickupCode" in rotated))
          throw new Error("No replacement proof");
        expect(
          await svc.pharmacyOrder(pharmacist.ctx, near, failo, "handoff", 5, pay.pickupCode)
        ).toBe("conflict");
        expect(
          await svc.pharmacyOrder(pharmacist.ctx, near, failo, "handoff", 5, rotated.pickupCode)
        ).toEqual({ state: "handed-off" });
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, failo, "delivery-failed", 6)).toEqual({
          state: "delivery-failed"
        });
        expect(await svc.patientOrder(p.ctx, fail, "receive", 7)).toBe("conflict");
        expect(
          (
            await db.query(
              "SELECT reserved,on_hand FROM nelyo_marketplace.synthetic_inventory WHERE branch_id=$1",
              [near]
            )
          ).rows[0]
        ).toEqual({ reserved: 0, on_hand: 0 });
        // Batch ledger, supplier controls, alerts, FEFO, transfer and reconciliation.
        const adv = (who: typeof opsCtx, br: string, cmd: Record<string, unknown>) =>
          svc.advancedCommand(who, br, cmd);
        const invRow = async (br: string) =>
          (
            await db.query(
              "SELECT inventory_id,version,on_hand,reserved FROM nelyo_marketplace.synthetic_inventory WHERE branch_id=$1",
              [br]
            )
          ).rows[0];
        const lotRow = async (code: string, inventoryId: string) =>
          (
            await db.query(
              "SELECT batch_id,version,on_hand,reserved,quarantined FROM nelyo_marketplace.synthetic_inventory_batch WHERE inventory_id=$1 AND batch_code=$2",
              [inventoryId, code]
            )
          ).rows[0];
        const src = (await invRow(near)).inventory_id,
          dst = (await invRow(far)).inventory_id;
        expect(
          await adv(opsCtx, far, {
            action: "supplier-add",
            name: "SYN-Other",
            reference: "SYN-OTHER"
          })
        ).toBeNull();
        expect(
          await adv(opsCtx, near, {
            action: "supplier-add",
            name: "SYN-Supplier",
            reference: "SYN-SUP-001"
          })
        ).toEqual({ state: "added" });
        expect(
          await adv(opsCtx, near, {
            action: "supplier-add",
            name: "SYN-Supplier",
            reference: "SYN-SUP-001"
          })
        ).toBe("conflict");
        const supplier = (
          await db.query(
            "SELECT supplier_id FROM nelyo_marketplace.synthetic_supplier WHERE branch_id=$1",
            [near]
          )
        ).rows[0].supplier_id;
        const later = (days: number) =>
          new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
        const receipt = async (code: string, expiry: string, quantity: number) =>
          adv(opsCtx, near, {
            action: "receive",
            inventoryId: src,
            version: (await invRow(near)).version,
            batchCode: code,
            expiry,
            quantity,
            supplierId: supplier
          });
        expect(await receipt("SYN-EXPIRED", later(-1), 2)).toBe("invalid");
        expect(await receipt("SYN-EARLY", later(7), 3)).toEqual({ state: "received" });
        const staleVersion = (await invRow(near)).version;
        expect(await receipt("SYN-LATE", later(90), 4)).toEqual({ state: "received" });
        expect(
          await adv(opsCtx, near, {
            action: "receive",
            inventoryId: src,
            version: staleVersion,
            batchCode: "SYN-DUPLICATE",
            expiry: later(90),
            quantity: 1,
            supplierId: supplier
          })
        ).toBe("conflict");
        expect(
          await adv(opsCtx, near, {
            action: "reorder",
            inventoryId: src,
            version: (await invRow(near)).version,
            point: 8
          })
        ).toEqual({ state: "updated" });
        const bulkBefore = await invRow(near),
          farBefore = await invRow(far);
        expect(
          await adv(opsCtx, near, {
            action: "bulk-reorder",
            point: 9,
            confirmed: true,
            entries: [
              { id: src, version: bulkBefore.version },
              { id: dst, version: farBefore.version }
            ]
          })
        ).toBe("conflict");
        expect((await invRow(near)).version).toBe(bulkBefore.version);
        expect(
          await adv(opsCtx, near, {
            action: "bulk-reorder",
            point: 8,
            confirmed: false,
            entries: [{ id: src, version: bulkBefore.version }]
          })
        ).toBe("invalid");
        const staleObservation = await lotRow("SYN-EARLY", src);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory_batch SET observed_at=NOW()-INTERVAL '30 minutes' WHERE batch_id=$1",
          [staleObservation.batch_id]
        );
        expect((await svc.advancedInventory(opsCtx, near))?.stock).toEqual(
          expect.arrayContaining([expect.objectContaining({ available: 4, stale: 3 })])
        );
        expect(
          await adv(opsCtx, near, {
            action: "count",
            batchId: staleObservation.batch_id,
            version: staleObservation.version,
            observed: 3,
            reason: "routine-count"
          })
        ).toEqual({ state: "reconciled" });
        const health = await svc.advancedInventory(opsCtx, near);
        expect(health?.stock).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ sku: item.sku, available: 7, reorderPoint: 8, nearExpiry: 3 })
          ])
        );
        const fefoRx = await rx(p.person),
          fefo = await holdFor(fefoRx);
        const allocations = await db.query(
          "SELECT b.batch_code,h.quantity FROM nelyo_marketplace.synthetic_hold_batch h JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=h.batch_id WHERE h.hold_id=$1",
          [fefo]
        );
        expect(allocations.rows).toEqual([{ batch_code: "SYN-EARLY", quantity: 2 }]);
        const early = await lotRow("SYN-EARLY", src);
        expect(
          await adv(opsCtx, near, {
            action: "quarantine",
            batchId: early.batch_id,
            version: early.version
          })
        ).toEqual({ state: "quarantined" });
        expect(await svc.patientOrder(p.ctx, fefo, "share", 0, "bolt")).toBe("conflict");
        expect(await svc.release(p.ctx, fefo)).toEqual({ state: "released" });
        const late = await lotRow("SYN-LATE", src);
        const sent = await adv(opsCtx, near, {
          action: "transfer-send",
          batchId: late.batch_id,
          version: late.version,
          destinationInventoryId: dst,
          quantity: 2
        });
        if (!sent || typeof sent !== "object" || !("id" in sent)) throw new Error("No transfer");
        expect((await lotRow("SYN-LATE", src)).on_hand).toBe(2);
        expect((await invRow(far)).on_hand).toBe(2);
        expect(
          await adv(opsCtx, near, { action: "transfer-receive", transferId: sent.id, version: 1 })
        ).toBe("conflict");
        expect(
          await adv(pharmacist.ctx, far, {
            action: "transfer-receive",
            transferId: sent.id,
            version: 1
          })
        ).toEqual({ state: "received" });
        expect(
          await adv(pharmacist.ctx, far, {
            action: "transfer-receive",
            transferId: sent.id,
            version: 1
          })
        ).toBe("conflict");
        expect((await invRow(far)).on_hand).toBe(4);
        const returnedLot = await lotRow("SYN-LATE", src);
        const returned = await adv(opsCtx, near, {
          action: "transfer-send",
          batchId: returnedLot.batch_id,
          version: returnedLot.version,
          destinationInventoryId: dst,
          quantity: 1
        });
        if (!returned || typeof returned !== "object" || !("id" in returned))
          throw new Error("No return transfer");
        expect(
          await adv(opsCtx, near, {
            action: "transfer-return",
            transferId: returned.id,
            version: 1
          })
        ).toEqual({ state: "returned" });
        expect(
          await adv(pharmacist.ctx, far, {
            action: "transfer-receive",
            transferId: returned.id,
            version: 1
          })
        ).toBe("conflict");
        const lateAfter = await lotRow("SYN-LATE", src);
        expect(
          await adv(opsCtx, near, {
            action: "count",
            batchId: lateAfter.batch_id,
            version: lateAfter.version,
            observed: 3,
            reason: "variance"
          })
        ).toEqual({ state: "pending" });
        const count = (
          await db.query(
            "SELECT count_id FROM nelyo_marketplace.synthetic_stocktake WHERE batch_id=$1 AND state='pending'",
            [lateAfter.batch_id]
          )
        ).rows[0].count_id;
        expect(await adv(opsCtx, near, { action: "review-count", countId: count })).toBeNull();
        expect(await adv(pharmacist.ctx, near, { action: "review-count", countId: count })).toEqual(
          { state: "reconciled" }
        );
        expect((await lotRow("SYN-LATE", src)).on_hand).toBe(3);
        expect(await adv(pharmacist.ctx, near, { action: "review-count", countId: count })).toBe(
          "conflict"
        );
        const staleLot = await lotRow("SYN-LATE", src);
        expect(
          await adv(opsCtx, near, {
            action: "count",
            batchId: staleLot.batch_id,
            version: staleLot.version,
            observed: 4,
            reason: "routine-count"
          })
        ).toEqual({ state: "pending" });
        const staleCount = (
          await db.query(
            "SELECT count_id FROM nelyo_marketplace.synthetic_stocktake WHERE batch_id=$1 AND state='pending'",
            [staleLot.batch_id]
          )
        ).rows[0].count_id;
        const reservedRx = await rx(p.person),
          reservedHold = await holdFor(reservedRx);
        expect(
          await adv(pharmacist.ctx, near, { action: "review-count", countId: staleCount })
        ).toEqual({ state: "stale" });
        expect(await svc.release(p.ctx, reservedHold)).toEqual({ state: "released" });
        // Expiry after payment is blocked, even though reserved stock is still physically present.
        const expiredAfterPay = await rx(p.person),
          paidHold = await holdFor(expiredAfterPay),
          paidOrder = await submit(paidHold);
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, paidOrder, "accept", 1)).toEqual({
          state: "accepted"
        });
        expect(await svc.patientOrder(p.ctx, paidHold, "fixture-pay", 2)).toMatchObject({
          state: "fixture-paid"
        });
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory_batch SET expires_on=CURRENT_DATE-1 WHERE batch_id=$1",
          [staleLot.batch_id]
        );
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, paidOrder, "dispense", 3)).toBe(
          "conflict"
        );
        expect((await invRow(near)).reserved).toBe(2);
        // A reconciliation defect must not be silently trusted or repaired by discovery.
        expect(await receipt("SYN-INTEGRITY", later(120), 3)).toEqual({ state: "received" });
        const integrityRx = await rx(p.person);
        const integrityOffers = await svc.discover(p.ctx, integrityRx, 0, 0, true);
        if (!Array.isArray(integrityOffers)) throw Error("Integrity fixture offer unavailable");
        const integrityOffer = integrityOffers.find(
          (offer) => offer.providerDisplayName === "SYN-Near"
        )!;
        expect(integrityOffer).toBeDefined();
        expect((await svc.advancedInventory(opsCtx, near))?.stock).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: src, reconciliation: "matched" })])
        );
        const beforeMismatch = await invRow(near);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=on_hand+1 WHERE inventory_id=$1",
          [src]
        );
        expect((await svc.advancedInventory(opsCtx, near))?.stock).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: src, reconciliation: "review-required", available: 0 })
          ])
        );
        expect(await svc.reserve(p.ctx, integrityOffer.token, "pickup")).toBe("conflict");
        const blocked = await svc.discover(p.ctx, integrityRx, 0, 0, true);
        expect(
          Array.isArray(blocked) &&
            blocked.some((offer) => offer.providerDisplayName === "SYN-Near")
        ).toBe(false);
        expect((await invRow(near)).on_hand).toBe(beforeMismatch.on_hand + 1);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=$2 WHERE inventory_id=$1",
          [src, beforeMismatch.on_hand]
        );
        const lot = await lotRow("SYN-INTEGRITY", src);
        await expect(
          db.query(
            "UPDATE nelyo_marketplace.synthetic_batch_movement SET quantity_delta=0 WHERE batch_id=$1",
            [lot.batch_id]
          )
        ).rejects.toThrow("append-only");
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory_batch SET on_hand=on_hand+1 WHERE batch_id=$1",
          [lot.batch_id]
        );
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=on_hand+1 WHERE inventory_id=$1",
          [src]
        );
        // Even matching aggregate and batch counts do not excuse a missing movement.
        expect((await svc.advancedInventory(opsCtx, near))?.stock).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: src, reconciliation: "review-required", available: 0 })
          ])
        );
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory_batch SET on_hand=$2 WHERE batch_id=$1",
          [lot.batch_id, lot.on_hand]
        );
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=$2 WHERE inventory_id=$1",
          [src, beforeMismatch.on_hand]
        );
        // Recheck the same reconciliation invariant after payment and before dispense.
        const cleanHold = await holdFor(await rx(p.person)),
          cleanOrder = await submit(cleanHold);
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, cleanOrder, "accept", 1)).toEqual({
          state: "accepted"
        });
        expect(await svc.patientOrder(p.ctx, cleanHold, "fixture-pay", 2)).toMatchObject({
          state: "fixture-paid"
        });
        const beforeDispenseDrift = await invRow(near);
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=on_hand+1 WHERE inventory_id=$1",
          [src]
        );
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, cleanOrder, "dispense", 3)).toBe(
          "conflict"
        );
        await db.query(
          "UPDATE nelyo_marketplace.synthetic_inventory SET on_hand=$2 WHERE inventory_id=$1",
          [src, beforeDispenseDrift.on_hand]
        );
        expect(await svc.pharmacyOrder(pharmacist.ctx, near, cleanOrder, "dispense", 3)).toEqual({
          state: "dispensed"
        });
        expect(
          await adv(opsCtx, near, { action: "supplier-disable", supplierId: supplier })
        ).toEqual({ state: "disabled" });
        expect(await receipt("SYN-NEW", later(90), 1)).toBe("conflict");
        const totals = await db.query(
          "SELECT i.on_hand,i.reserved,COALESCE(sum(b.on_hand),0)::int AS batch_total,COALESCE(sum(b.reserved),0)::int AS batch_reserved FROM nelyo_marketplace.synthetic_inventory i LEFT JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.inventory_id=i.inventory_id WHERE i.inventory_id=$1 GROUP BY i.inventory_id",
          [src]
        );
        expect(totals.rows[0].on_hand).toBe(totals.rows[0].batch_total);
        expect(totals.rows[0].reserved).toBe(totals.rows[0].batch_reserved);
        // Independent pharmacy: a single verified branch suffices, no transfer targets required.
        const one = await branch(external, "SYN-Single Store", 0.02);
        expect(await svc.saveInventory(outsider.ctx, { ...item, branchId: one })).toEqual({
          version: 1
        });
        const single = await svc.advancedInventory(outsider.ctx, one);
        expect(single?.stock).toHaveLength(1);
        expect(single?.targets).toEqual([]);
        const audit = await db.query(
          "SELECT command_name,outcome,safe_details FROM nelyo_foundation.audit_event WHERE actor_account_ref=$1 AND command_name LIKE 'local-pharmacy.%'",
          [p.accountId]
        );
        expect(
          audit.rows.some(
            (row) => row.command_name === "local-pharmacy.reserve" && row.outcome === "committed"
          )
        ).toBe(true);
        expect(JSON.stringify(audit.rows)).not.toContain("SYN-MED-ALPHA");
        expect(
          await createLocalPharmacyInventoryService(pool, {
            ...env,
            NELYO_LOCAL_PHARMACY: "0"
          }).discover(p.ctx, a, 0, 0, true)
        ).toBeNull();
      } finally {
        // Disposable synthetic database only; leave auditable history for readback.
        db.release();
      }
    });
  }
);
