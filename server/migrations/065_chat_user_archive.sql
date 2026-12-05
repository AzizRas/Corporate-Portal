-- Личный архив чатов, как в Telegram: чат уходит из основного списка только у этого пользователя.
-- Новое сообщение возвращает чат, если уведомления включены (у заглушённых чат остаётся в архиве).
CREATE TABLE chat_user_archive (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, channel)
);
