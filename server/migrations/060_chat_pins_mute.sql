-- Закрепить «только для себя» и отключить уведомления чата на время (как в Telegram: на час, 8 часов, сутки, неделю)
CREATE TABLE IF NOT EXISTS chat_user_pins (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  pinned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
-- канал → до какого момента отключён; отсутствие ключа при записи в muted — «навсегда»
ALTER TABLE notify_prefs ADD COLUMN IF NOT EXISTS mute_until jsonb NOT NULL DEFAULT '{}'::jsonb;
