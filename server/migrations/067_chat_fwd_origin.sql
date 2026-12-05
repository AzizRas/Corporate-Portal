-- Откуда переслано (как в Telegram): исходный чат, сообщение и автор.
-- По ним «Избранное» группирует сохранённое по каналам и людям, а кнопка «→» открывает оригинал.
ALTER TABLE chat_messages
  ADD COLUMN fwd_channel text,
  ADD COLUMN fwd_msg_id bigint,
  ADD COLUMN fwd_user_id int REFERENCES users(id) ON DELETE SET NULL;
