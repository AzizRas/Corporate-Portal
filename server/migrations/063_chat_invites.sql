-- Пригласительные ссылки в группы и каналы (как в Telegram): срок, лимит, вход по заявке; заявки на вступление.
CREATE TABLE IF NOT EXISTS chat_invites (
  code text PRIMARY KEY,
  channel text NOT NULL REFERENCES chats(channel) ON DELETE CASCADE,
  created_by int REFERENCES users(id),
  title text,
  approval boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  usage_limit int,
  uses int NOT NULL DEFAULT 0,
  revoked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_invites_channel_idx ON chat_invites(channel);
CREATE TABLE IF NOT EXISTS chat_join_requests (
  channel text NOT NULL REFERENCES chats(channel) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite text REFERENCES chat_invites(code) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel, user_id)
);
-- глобальный поиск по сообщениям
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS chat_messages_body_trgm ON chat_messages USING gin (body gin_trgm_ops);
