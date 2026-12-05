-- «Удалить у себя»: сообщение скрыто только для одного читателя, у остальных остаётся
CREATE TABLE IF NOT EXISTS chat_hidden (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  hidden_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
