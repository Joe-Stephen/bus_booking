-- Phase 6: Notifications queue, user preferences & Web Push subscription storage

ALTER TABLE device_tokens
  ADD COLUMN IF NOT EXISTS subscription_json JSONB;

CREATE TABLE notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  push_enabled BOOLEAN NOT NULL DEFAULT true,
  email_enabled BOOLEAN NOT NULL DEFAULT false,
  sms_enabled BOOLEAN NOT NULL DEFAULT true,
  email_address TEXT,
  locale TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  operator_id UUID REFERENCES operators(id),
  device_token_id UUID REFERENCES device_tokens(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('push', 'email', 'sms')),
  template_key TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  recipient_hint TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notifications_pending_due
  ON notifications (next_attempt_at ASC)
  WHERE status = 'pending';

CREATE INDEX idx_notifications_user_created
  ON notifications (user_id, created_at DESC);

