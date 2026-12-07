-- «Ответы», как в Telegram: до какого ответа на свои комментарии в каналах человек дочитал.
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_replies_read bigint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS chat_messages_thread_reply_idx ON chat_messages(reply_to) WHERE thread_id IS NOT NULL;
