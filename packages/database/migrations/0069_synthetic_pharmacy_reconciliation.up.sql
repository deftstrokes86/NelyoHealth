CREATE INDEX synthetic_batch_movement_batch_idx ON nelyo_marketplace.synthetic_batch_movement(batch_id);
CREATE INDEX synthetic_hold_batch_batch_idx ON nelyo_marketplace.synthetic_hold_batch(batch_id);
CREATE FUNCTION nelyo_marketplace.reject_synthetic_batch_movement_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic batch movement is append-only'; END; $$;
CREATE TRIGGER synthetic_batch_movement_immutable BEFORE UPDATE OR DELETE ON nelyo_marketplace.synthetic_batch_movement
FOR EACH ROW EXECUTE FUNCTION nelyo_marketplace.reject_synthetic_batch_movement_mutation();
