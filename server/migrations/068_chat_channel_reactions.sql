-- Реакции в канале, как в Telegram: владелец может выключить их в настройках канала.
ALTER TABLE chats ADD COLUMN IF NOT EXISTS reactions boolean NOT NULL DEFAULT true;
