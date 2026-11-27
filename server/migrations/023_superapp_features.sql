-- Миграция для расширенных возможностей чата (Telegram-стиль) и признания (Kudos)

-- 1. Реакции на сообщения
CREATE TABLE IF NOT EXISTS chat_reactions (
  id serial PRIMARY KEY,
  message_id bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_chat_reactions_msg ON chat_reactions(message_id);

-- 2. Время редактирования сообщения
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS edited_at timestamptz;

-- 3. Публичные благодарности и признание (Kudos) с адресатом и монетами/баллами
CREATE TABLE IF NOT EXISTS user_kudos (
  id serial PRIMARY KEY,
  from_user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge text NOT NULL DEFAULT 'star', -- star, rocket, heart, genius, support, hero
  comment text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_kudos_to ON user_kudos(to_user_id, created_at DESC);

-- 4. Статусы и приоритеты задач (Канбан)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done'));
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent'));
