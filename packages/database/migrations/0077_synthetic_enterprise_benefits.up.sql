-- Internal synthetic benefit limits, not insurance, cash, payments or employer clinical access.
CREATE TABLE nelyo_foundation.synthetic_benefit_plan(
  plan_id UUID PRIMARY KEY,tenant_ref UUID NOT NULL,budget_minor INTEGER NOT NULL CHECK(budget_minor BETWEEN 1 AND 1000000000),
  member_cap_minor INTEGER NOT NULL CHECK(member_cap_minor BETWEEN 1 AND budget_minor),active BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE nelyo_foundation.synthetic_benefit_member(
  plan_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_benefit_plan(plan_id),member_id UUID NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,participation_approved BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY(plan_id,member_id)
);
CREATE TABLE nelyo_foundation.synthetic_benefit_allocation(
  allocation_id UUID PRIMARY KEY,plan_id UUID NOT NULL,member_id UUID NOT NULL,service_ref UUID NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000),command_key UUID NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),released_at TIMESTAMPTZ,
  FOREIGN KEY(plan_id,member_id) REFERENCES nelyo_foundation.synthetic_benefit_member(plan_id,member_id),
  UNIQUE(plan_id,service_ref),UNIQUE(plan_id,command_key),
  CHECK((state='released')=(released_at IS NOT NULL))
);
CREATE FUNCTION nelyo_foundation.protect_synthetic_benefit_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'synthetic benefit history must be preserved'; END IF;
  IF ROW(NEW.allocation_id,NEW.plan_id,NEW.member_id,NEW.service_ref,NEW.amount_minor,NEW.command_key,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.allocation_id,OLD.plan_id,OLD.member_id,OLD.service_ref,OLD.amount_minor,OLD.command_key,OLD.created_at)
     OR OLD.state<>'reserved' OR NEW.state<>'released' THEN
    RAISE EXCEPTION 'synthetic benefit allocation is immutable except explicit release';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER synthetic_benefit_allocation_guard BEFORE UPDATE OR DELETE ON nelyo_foundation.synthetic_benefit_allocation
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.protect_synthetic_benefit_allocation();
