-- Голосовые сообщения (длительность и форма волны для плеера) и превью ссылок в чате
ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS voice boolean NOT NULL DEFAULT false;
ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS duration_ms int;
ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS waveform text;
CREATE INDEX IF NOT EXISTS chat_files_message_idx ON chat_files(message_id);
CREATE TABLE IF NOT EXISTS chat_link_previews (
  url text PRIMARY KEY,
  data jsonb,                       -- NULL: страница не отдала превью (кэшируем и отказ, чтобы не долбить сайт)
  fetched_at timestamptz NOT NULL DEFAULT now()
);
-- альбом: несколько файлов у одного сообщения (раньше файл был один — снимаем уникальность)
ALTER TABLE chat_files DROP CONSTRAINT IF EXISTS chat_files_message_id_key;
