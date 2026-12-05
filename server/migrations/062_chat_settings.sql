-- Настройки групп и каналов как в Telegram: права участников, медленный режим, подпись авторов и комментарии в канале, фото.
ALTER TABLE chats ADD COLUMN IF NOT EXISTS perms jsonb NOT NULL DEFAULT
  '{"send_messages":true,"send_media":true,"send_stickers":true,"send_polls":true,"add_members":false,"pin_messages":false,"change_info":false}'::jsonb;
ALTER TABLE chats ADD COLUMN IF NOT EXISTS slow_mode int NOT NULL DEFAULT 0;          -- секунд между сообщениями участника; 0 — выкл.
ALTER TABLE chats ADD COLUMN IF NOT EXISTS sign_posts boolean NOT NULL DEFAULT false; -- канал: подписывать посты именем автора
ALTER TABLE chats ADD COLUMN IF NOT EXISTS comments boolean NOT NULL DEFAULT true;    -- канал: комментарии под постами
ALTER TABLE chats ADD COLUMN IF NOT EXISTS photo_v int NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS chat_photos (
  channel text PRIMARY KEY REFERENCES chats(channel) ON DELETE CASCADE,
  mime text NOT NULL,
  data bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_channel_user_idx ON chat_messages(channel, user_id, id DESC);
