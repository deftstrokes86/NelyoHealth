import type { PoolClient } from "pg";
// Alias i is the inventory row from the existing branch-scoped query.
// Historical unverified quarantined opening lots have no invented movement
// balance; they remain unsellable and are excluded only from movement totals.
export const inventoryReconciledSql = `(
  i.on_hand=(SELECT COALESCE(sum(x.on_hand),0) FROM nelyo_marketplace.synthetic_inventory_batch x WHERE x.inventory_id=i.inventory_id)
  AND i.reserved=(SELECT COALESCE(sum(x.reserved),0) FROM nelyo_marketplace.synthetic_inventory_batch x WHERE x.inventory_id=i.inventory_id)
  AND NOT EXISTS(
    SELECT 1 FROM nelyo_marketplace.synthetic_inventory_batch x WHERE x.inventory_id=i.inventory_id
    AND (
      (NOT (x.quarantined AND x.batch_code='SYN-UNVERIFIED-OPENING')
       AND x.on_hand<>(SELECT COALESCE(sum(m.quantity_delta),0) FROM nelyo_marketplace.synthetic_batch_movement m WHERE m.batch_id=x.batch_id))
      OR x.reserved<>(SELECT COALESCE(sum(hb.quantity),0) FROM nelyo_marketplace.synthetic_hold_batch hb
         JOIN nelyo_marketplace.synthetic_stock_hold h ON h.hold_id=hb.hold_id
         WHERE hb.batch_id=x.batch_id AND h.state='reserved')
    )
  )
)`;
export const availableBatchesSql = `(CASE WHEN ${inventoryReconciledSql}
  THEN (SELECT COALESCE(sum(bat.on_hand-bat.reserved),0) FROM nelyo_marketplace.synthetic_inventory_batch bat WHERE bat.inventory_id=i.inventory_id AND NOT bat.quarantined AND bat.expires_on>CURRENT_DATE AND bat.observed_at>=NOW()-INTERVAL '15 minutes')
  ELSE 0 END)`;
export async function batchMovement(
  db: PoolClient,
  id: string,
  actor: string | null,
  kind: string,
  delta: number,
  reference?: string
) {
  await db.query(
    "INSERT INTO nelyo_marketplace.synthetic_batch_movement(batch_id,actor_account_id,kind,quantity_delta,reference_id) VALUES($1,$2,$3,$4,$5)",
    [id, actor, kind, delta, reference ?? null]
  );
}
export async function allocateBatches(
  db: PoolClient,
  inventory: string,
  hold: string,
  quantity: number,
  actor: string
) {
  const rows = (
    await db.query<{ batch_id: string; available: number }>(
      "SELECT batch_id,on_hand-reserved AS available FROM nelyo_marketplace.synthetic_inventory_batch WHERE inventory_id=$1 AND NOT quarantined AND expires_on>CURRENT_DATE AND observed_at>=NOW()-INTERVAL '15 minutes' AND on_hand>reserved ORDER BY expires_on,batch_id FOR UPDATE",
      [inventory]
    )
  ).rows;
  let remaining = quantity;
  for (const row of rows) {
    const count = Math.min(row.available, remaining);
    if (!count) break;
    await db.query(
      "UPDATE nelyo_marketplace.synthetic_inventory_batch SET reserved=reserved+$2,version=version+1 WHERE batch_id=$1",
      [row.batch_id, count]
    );
    await db.query(
      "INSERT INTO nelyo_marketplace.synthetic_hold_batch(hold_id,batch_id,quantity) VALUES($1,$2,$3)",
      [hold, row.batch_id, count]
    );
    await batchMovement(db, row.batch_id, actor, "reserve", 0, hold);
    remaining -= count;
  }
  if (remaining) throw new Error("FEFO reservation invariant");
}
export async function validAllocatedBatches(db: PoolClient, hold: string, quantity: number) {
  const rows = (
    await db.query<{ quantity: number; eligible: boolean }>(
      `SELECT h.quantity,(NOT b.quarantined AND b.expires_on>CURRENT_DATE AND b.reserved>=h.quantity AND b.on_hand>=h.quantity AND ${inventoryReconciledSql}) AS eligible FROM nelyo_marketplace.synthetic_hold_batch h JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=h.batch_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=b.inventory_id WHERE h.hold_id=$1 FOR UPDATE OF b,i`,
      [hold]
    )
  ).rows;
  return rows.every((r) => r.eligible) && rows.reduce((s, r) => s + r.quantity, 0) === quantity;
}
export async function settleBatches(
  db: PoolClient,
  hold: string,
  quantity: number,
  actor: string | null,
  dispense: boolean
) {
  const rows = (
    await db.query<{ batch_id: string; quantity: number }>(
      "SELECT h.batch_id,h.quantity FROM nelyo_marketplace.synthetic_hold_batch h JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.batch_id=h.batch_id WHERE h.hold_id=$1 ORDER BY h.batch_id FOR UPDATE OF b",
      [hold]
    )
  ).rows;
  if (rows.reduce((s, r) => s + r.quantity, 0) !== quantity)
    throw new Error("Batch settlement invariant");
  for (const r of rows) {
    const updated = await db.query(
      "UPDATE nelyo_marketplace.synthetic_inventory_batch SET reserved=reserved-$2,on_hand=on_hand-CASE WHEN $3 THEN $2 ELSE 0 END,version=version+1 WHERE batch_id=$1 AND reserved>=$2",
      [r.batch_id, r.quantity, dispense]
    );
    if (updated.rowCount !== 1) throw new Error("Batch quantity invariant");
    await batchMovement(
      db,
      r.batch_id,
      actor,
      dispense ? "dispense" : "release",
      dispense ? -r.quantity : 0,
      hold
    );
  }
}
