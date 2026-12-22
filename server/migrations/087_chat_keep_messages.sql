-- «Удалить навсегда» больше не стирает сообщения сотрудника: переписка остаётся у собеседников и в группах,
-- автор становится пустым и показывается как «Удалённый аккаунт» (как в Telegram).
ALTER TABLE chat_messages ALTER COLUMN user_id DROP NOT NULL, DROP CONSTRAINT chat_messages_user_id_fkey,
  ADD CONSTRAINT chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
