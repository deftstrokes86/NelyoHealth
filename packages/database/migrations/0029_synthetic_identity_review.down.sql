-- Remove booking approvals granted by this synthetic-only rehearsal.
UPDATE nelyo_identity.user_account a SET identity_verified_at = NULL
FROM nelyo_identity.synthetic_id_review r
WHERE r.account_id = a.id AND r.person_id = a.person_id AND r.state = 'approved'
  AND a.identity_verified_at = r.updated_at;
DROP TABLE nelyo_identity.synthetic_id_review_history;
DROP TABLE nelyo_identity.synthetic_id_review;
