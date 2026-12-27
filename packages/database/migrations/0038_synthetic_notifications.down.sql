-- Rehearsal-specific notifications and their fixture keys only.
DELETE FROM nelyo_notification.notification n
USING nelyo_notification.synthetic_occurrence s
WHERE n.notification_id = s.notification_id
  AND n.notification_type = s.kind;
DROP TABLE nelyo_notification.synthetic_occurrence;
DROP TABLE nelyo_notification.synthetic_preference;
