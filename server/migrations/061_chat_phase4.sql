-- Чат, этап 4 (как в Telegram): каналы с комментариями, закреплённые чаты, папки, отложенные и тихие сообщения, опросы.
ALTER TABLE chats DROP CONSTRAINT IF EXISTS chats_kind_check;
ALTER TABLE chats ADD CONSTRAINT chats_kind_check CHECK (kind IN ('dm','group','channel'));
ALTER TABLE chats ADD COLUMN IF NOT EXISTS about text NOT NULL DEFAULT '';

-- комментарии к посту канала: отдельная ветка, в общей ленте канала не показываются
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS thread_id bigint REFERENCES chat_messages(id) ON DELETE CASCADE;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS silent boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS chat_messages_thread_idx ON chat_messages(thread_id) WHERE thread_id IS NOT NULL;

-- закреплённые вверху списка чаты (у каждого свои, до 5, порядок задаёт человек)
CREATE TABLE IF NOT EXISTS chat_pinned_chats (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  pos int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, channel)
);

-- папки: набор типов чатов и/или выбранные чаты
CREATE TABLE IF NOT EXISTS chat_folders (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  pos int NOT NULL DEFAULT 0,
  kinds text[] NOT NULL DEFAULT '{}',          -- dm | group | channel | company (общие и отделы)
  channels text[] NOT NULL DEFAULT '{}',
  exclude_muted boolean NOT NULL DEFAULT false,
  exclude_read boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS chat_folders_user_idx ON chat_folders(user_id, pos);

-- отложенные сообщения: уходят в чат в назначенное время
CREATE TABLE IF NOT EXISTS chat_scheduled (
  id bigserial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  body text NOT NULL,
  reply_to bigint,
  mentions int[] NOT NULL DEFAULT '{}',
  silent boolean NOT NULL DEFAULT false,
  send_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_scheduled_due_idx ON chat_scheduled(send_at);

-- опросы: сообщение-опрос, варианты, голоса
CREATE TABLE IF NOT EXISTS chat_polls (
  message_id bigint PRIMARY KEY REFERENCES chat_messages(id) ON DELETE CASCADE,
  question text NOT NULL,
  options jsonb NOT NULL,                     -- ["вариант 1", "вариант 2", …]
  multiple boolean NOT NULL DEFAULT false,
  anonymous boolean NOT NULL DEFAULT true,
  correct int,                                -- викторина: номер правильного ответа
  closed boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS chat_poll_votes (
  message_id bigint NOT NULL REFERENCES chat_polls(message_id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option int NOT NULL,
  voted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, option)
);
