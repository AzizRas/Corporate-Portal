-- Удаление и выход из чатов как в Telegram: создатель может вернуться в покинутую группу или канал,
-- удалённые у всех чаты помечаются; «пометить как непрочитанное»; стандартные папки для всех.
ALTER TABLE chats ADD COLUMN IF NOT EXISTS creator_id int REFERENCES users(id);
UPDATE chats SET creator_id = owner_id WHERE creator_id IS NULL AND kind IN ('group','channel');
ALTER TABLE chats ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE chat_reads ADD COLUMN IF NOT EXISTS marked boolean NOT NULL DEFAULT false;
ALTER TABLE chat_folders ADD COLUMN IF NOT EXISTS preset text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_folders_seeded boolean NOT NULL DEFAULT false;
