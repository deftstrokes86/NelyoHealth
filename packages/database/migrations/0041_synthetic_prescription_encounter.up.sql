-- A synthetic signed medication line cannot be duplicated for the same visit.
CREATE UNIQUE INDEX synthetic_prescription_encounter_sku_unique
ON nelyo_prescription.prescription(consultation_ref,medication_code)
WHERE code_system='SYN-CATALOG' AND consultation_ref IS NOT NULL;
