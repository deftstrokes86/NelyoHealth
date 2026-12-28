ALTER TABLE nelyo_marketplace.synthetic_stock_event DROP CONSTRAINT synthetic_stock_event_action_check;
ALTER TABLE nelyo_marketplace.synthetic_stock_event ADD CHECK(action IN ('inventory-created','inventory-updated','reserved','released','expired','dispensed'));
ALTER TABLE nelyo_marketplace.synthetic_stock_hold DROP CONSTRAINT synthetic_stock_hold_state_check;
ALTER TABLE nelyo_marketplace.synthetic_stock_hold ADD CHECK(state IN ('reserved','released','expired','consumed'));
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_order (
  order_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id UUID NOT NULL UNIQUE REFERENCES nelyo_marketplace.synthetic_stock_hold(hold_id),
  state TEXT NOT NULL CHECK(state IN ('submitted','clarification','accepted','rejected','fixture-paid','dispensed','handed-off','received','delivery-failed','cancelled')),
  version INT NOT NULL DEFAULT 1 CHECK(version>0),
  delivery_candidate TEXT CHECK(delivery_candidate IN ('uber','bolt','indrive')),
  pickup_digest TEXT CHECK(pickup_digest IS NULL OR length(pickup_digest)=64),
  pickup_failures INT NOT NULL DEFAULT 0 CHECK(pickup_failures BETWEEN 0 AND 5),
  payment_fixture_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(state NOT IN ('fixture-paid','dispensed','handed-off','received','delivery-failed') OR payment_fixture_at IS NOT NULL)
);
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_order_history (
  order_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_pharmacy_order(order_id),
  version INT NOT NULL,
  state TEXT NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(order_id,version)
);
