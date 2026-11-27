-- Миграция 024: Супер-платформа v3
-- 1. BARS 5-балльная шкала для оценки 360° и качественная обратная связь
ALTER TABLE ratings DROP CONSTRAINT IF EXISTS ratings_level_check;
ALTER TABLE ratings ADD CONSTRAINT ratings_level_check CHECK (level BETWEEN 1 AND 5);
ALTER TABLE ratings ADD COLUMN IF NOT EXISTS feedback_continue text;
ALTER TABLE ratings ADD COLUMN IF NOT EXISTS feedback_improve text;

-- 2. Telegram стикерпаки и стикеры
CREATE TABLE IF NOT EXISTS chat_sticker_packs (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  title text NOT NULL,
  tg_name text,
  author_id int REFERENCES users(id) ON DELETE SET NULL,
  is_official boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_stickers (
  id serial PRIMARY KEY,
  pack_id int NOT NULL REFERENCES chat_sticker_packs(id) ON DELETE CASCADE,
  emoji text NOT NULL DEFAULT '👍',
  file_path text NOT NULL,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_stickers_pack ON chat_stickers (pack_id, sort);

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sticker jsonb;

-- 3. RAG + Karpathy LLM Wiki компилированные концепты и связи
CREATE TABLE IF NOT EXISTS kb_wiki_pages (
  id serial PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  summary text NOT NULL DEFAULT '',
  body_markdown text NOT NULL DEFAULT '',
  links text[] NOT NULL DEFAULT '{}',
  source_article_ids int[] NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 1,
  compiled_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_wiki_slug ON kb_wiki_pages (slug);
CREATE INDEX IF NOT EXISTS kb_wiki_cat ON kb_wiki_pages (category);

-- 4. Настройка администратора: Рашитов Азизбек (Генеральный директор)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = 1) THEN
    UPDATE users
    SET name = 'Рашитов Азизбек',
        position = 'Генеральный директор',
        node_id = 1
    WHERE id = 1;

    INSERT INTO user_roles (user_id, role)
    VALUES (1, 'employee'), (1, 'manager'), (1, 'head')
    ON CONFLICT DO NOTHING;

    UPDATE org_nodes
    SET head_user_id = 1
    WHERE id = 1;
  END IF;
END $$;

