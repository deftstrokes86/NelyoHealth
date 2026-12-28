-- Branch-scoped local-only suppliers and batch stock, with immutable movement evidence.
ALTER TABLE nelyo_marketplace.synthetic_inventory ADD COLUMN reorder_point INT NOT NULL DEFAULT 0 CHECK(reorder_point BETWEEN 0 AND 1000000);
CREATE TABLE nelyo_marketplace.synthetic_supplier (
  supplier_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_pharmacy_branch(branch_id),
  name TEXT NOT NULL CHECK(name LIKE 'SYN-%'),
  reference_code TEXT NOT NULL CHECK(reference_code LIKE 'SYN-%'),
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE(branch_id,reference_code)
);
CREATE TABLE nelyo_marketplace.synthetic_inventory_batch (
  batch_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory(inventory_id),
  batch_code TEXT NOT NULL CHECK(batch_code LIKE 'SYN-%'),
  expires_on DATE NOT NULL,
  supplier_id UUID REFERENCES nelyo_marketplace.synthetic_supplier(supplier_id),
  on_hand INT NOT NULL CHECK(on_hand BETWEEN 0 AND 1000000),
  reserved INT NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=on_hand),
  quarantined BOOLEAN NOT NULL DEFAULT false,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INT NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(inventory_id,batch_code,expires_on)
);
CREATE TABLE nelyo_marketplace.synthetic_hold_batch (
  hold_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_stock_hold(hold_id),
  batch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory_batch(batch_id),
  quantity INT NOT NULL CHECK(quantity>0),
  PRIMARY KEY(hold_id,batch_id)
);
CREATE TABLE nelyo_marketplace.synthetic_batch_movement (
  movement_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory_batch(batch_id),
  actor_account_id UUID REFERENCES nelyo_identity.user_account(id),
  kind TEXT NOT NULL CHECK(kind IN ('opening','receipt','reserve','release','dispense','transfer-out','transfer-in','transfer-return','stocktake','quarantine')),
  quantity_delta INT NOT NULL,
  reference_id UUID,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Historical untraceable local stock is preserved but never offered or dispensed.
INSERT INTO nelyo_marketplace.synthetic_inventory_batch(inventory_id,batch_code,expires_on,on_hand,reserved,quarantined)
SELECT inventory_id,'SYN-UNVERIFIED-OPENING',CURRENT_DATE,on_hand,reserved,true FROM nelyo_marketplace.synthetic_inventory WHERE on_hand>0;
INSERT INTO nelyo_marketplace.synthetic_hold_batch(hold_id,batch_id,quantity)
SELECT h.hold_id,b.batch_id,h.quantity FROM nelyo_marketplace.synthetic_stock_hold h JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.inventory_id=h.inventory_id WHERE h.state='reserved';
CREATE TABLE nelyo_marketplace.synthetic_stock_transfer (
  transfer_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_batch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory_batch(batch_id),
  destination_inventory_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory(inventory_id),
  quantity INT NOT NULL CHECK(quantity>0),
  state TEXT NOT NULL CHECK(state IN ('in-transit','received','returned')),
  sender_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  receiver_account_id UUID REFERENCES nelyo_identity.user_account(id),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE nelyo_marketplace.synthetic_stocktake (
  count_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory_batch(batch_id),
  batch_version INT NOT NULL,
  expected_count INT NOT NULL CHECK(expected_count>=0),
  observed_count INT NOT NULL CHECK(observed_count BETWEEN 0 AND 1000000),
  reason TEXT NOT NULL CHECK(reason IN ('routine-count','damage','expiry','variance')),
  state TEXT NOT NULL CHECK(state IN ('pending','reconciled','rejected','stale')),
  counted_by UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  reviewed_by UUID REFERENCES nelyo_identity.user_account(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  CHECK(reviewed_by IS NULL OR reviewed_by<>counted_by)
);
