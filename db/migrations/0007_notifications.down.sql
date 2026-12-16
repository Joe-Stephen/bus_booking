DROP INDEX IF EXISTS idx_notifications_user_created;
DROP INDEX IF EXISTS idx_notifications_pending_due;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS notification_preferences;

ALTER TABLE device_tokens
  DROP COLUMN IF EXISTS subscription_json;

