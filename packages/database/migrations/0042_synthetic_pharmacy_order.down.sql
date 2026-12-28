DROP TABLE nelyo_marketplace.synthetic_pharmacy_order_history;
DROP TABLE nelyo_marketplace.synthetic_pharmacy_order;
-- Rollback is intentionally blocked if consumed holds exist.
ALTER TABLE nelyo_marketplace.synthetic_stock_hold DROP CONSTRAINT synthetic_stock_hold_state_check;
ALTER TABLE nelyo_marketplace.synthetic_stock_hold ADD CHECK(state IN ('reserved','released','expired'));
ALTER TABLE nelyo_marketplace.synthetic_stock_event DROP CONSTRAINT synthetic_stock_event_action_check;
ALTER TABLE nelyo_marketplace.synthetic_stock_event ADD CHECK(action IN ('inventory-created','inventory-updated','reserved','released','expired'));
