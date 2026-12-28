ALTER TABLE nelyo_marketplace.synthetic_pharmacy_staff_credential ADD COLUMN staff_kind TEXT NOT NULL DEFAULT 'pharmacist' CHECK(staff_kind IN ('pharmacist','pharmacy-operations'));
ALTER TABLE nelyo_marketplace.synthetic_pharmacy_order ADD COLUMN dispense_authorized_by UUID REFERENCES nelyo_identity.user_account(id),
  ADD COLUMN dispense_authorized_at TIMESTAMPTZ,
  ADD COLUMN fulfilled_by UUID REFERENCES nelyo_identity.user_account(id),
  ADD COLUMN handed_off_by UUID REFERENCES nelyo_identity.user_account(id),
  ADD CHECK((dispense_authorized_by IS NULL)=(dispense_authorized_at IS NULL));
