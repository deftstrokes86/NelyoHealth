-- Local-only pharmacy marketplace rehearsal. Real provider credentials,
-- clinical authorization, payments and transport are separately gated.
CREATE SCHEMA IF NOT EXISTS nelyo_marketplace;
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_branch (
  branch_id UUID PRIMARY KEY REFERENCES nelyo_tenancy.facility(id),
  pharmacy_org_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  care_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  provider_display_name TEXT NOT NULL CHECK (provider_display_name LIKE 'SYN-%'),
  position geography(Point,4326) NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT false,
  pickup_enabled BOOLEAN NOT NULL DEFAULT true,
  delivery_enabled BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY (branch_id, pharmacy_org_id) REFERENCES nelyo_tenancy.facility(id,organization_id)
);
CREATE INDEX synthetic_pharmacy_branch_geo_idx ON nelyo_marketplace.synthetic_pharmacy_branch USING GIST(position);
CREATE TABLE nelyo_marketplace.synthetic_inventory (
  inventory_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_pharmacy_branch(branch_id),
  sku TEXT NOT NULL CHECK (sku ~ '^SYN-MED-[A-Z0-9-]{2,40}$'),
  strength TEXT NOT NULL CHECK (strength LIKE 'SYN-%'),
  dosage_form TEXT NOT NULL CHECK (dosage_form LIKE 'SYN-%'),
  on_hand INTEGER NOT NULL CHECK (on_hand BETWEEN 0 AND 1000000),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= on_hand),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor BETWEEN 1 AND 100000000),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  stock_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(branch_id,sku)
);
CREATE TABLE nelyo_marketplace.synthetic_pharmacy_quote (
  token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  prescription_id UUID NOT NULL REFERENCES nelyo_prescription.prescription(prescription_id),
  care_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  inventory_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory(inventory_id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor > 0),
  inventory_version INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  selected_at TIMESTAMPTZ
);
CREATE TABLE nelyo_marketplace.synthetic_stock_hold (
  hold_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_token UUID NOT NULL UNIQUE REFERENCES nelyo_marketplace.synthetic_pharmacy_quote(token),
  prescription_id UUID NOT NULL REFERENCES nelyo_prescription.prescription(prescription_id),
  inventory_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory(inventory_id),
  patient_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
  method TEXT NOT NULL CHECK(method IN ('pickup','delivery')),
  state TEXT NOT NULL CHECK(state IN ('reserved','released','expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)
);
CREATE UNIQUE INDEX synthetic_one_active_hold_per_rx ON nelyo_marketplace.synthetic_stock_hold(prescription_id) WHERE state='reserved';
CREATE TABLE nelyo_marketplace.synthetic_stock_event (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id UUID REFERENCES nelyo_marketplace.synthetic_stock_hold(hold_id),
  inventory_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_inventory(inventory_id),
  actor_account_id UUID REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL CHECK(action IN ('inventory-created','inventory-updated','reserved','released','expired')),
  version INTEGER NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
