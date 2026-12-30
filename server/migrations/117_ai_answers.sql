-- Умный кэш ответов ИИ по базе знаний: сохранённый ответ отдаётся и на похожие вопросы, каждый раз другими словами. Плюс учёт экономии.

CREATE TABLE ai_answers (
  id bigserial PRIMARY KEY,
  lang text NOT NULL,
  scope text NOT NULL,                             -- какие закрытые статьи видел спросивший: ответ отдаём только тем, у кого доступ такой же
  question text NOT NULL,
  answer text NOT NULL,
  reply text NOT NULL DEFAULT '',                  -- готовый текст клиенту (пусто, если вопрос не о клиенте)
  variants text[] NOT NULL DEFAULT '{}',           -- тот же ответ другими словами (создаются при первом повторе)
  citations jsonb NOT NULL DEFAULT '[]',           -- [{n, article_id, title}]
  article_ids int[] NOT NULL DEFAULT '{}',
  cost numeric(12,6) NOT NULL DEFAULT 0,           -- сколько стоил ответ модели: столько экономит каждый повтор
  hits int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,            -- false: сотрудник отметил «не то», администратор убрал или статья изменилась
  created_at timestamptz NOT NULL DEFAULT now(),
  last_hit_at timestamptz
);
CREATE INDEX ai_answers_active ON ai_answers (lang, scope, created_at DESC) WHERE active;

-- все известные формулировки вопроса: узнанная однажды формулировка дальше находится без обращения к модели
CREATE TABLE ai_answer_phrases (
  id bigserial PRIMARY KEY,
  answer_id bigint NOT NULL REFERENCES ai_answers(id) ON DELETE CASCADE,
  norm text NOT NULL,
  question text NOT NULL,
  embedding real[],
  embed_model text,
  UNIQUE (answer_id, norm)
);
CREATE INDEX ai_answer_phrases_norm ON ai_answer_phrases (norm);

ALTER TABLE kb_answers ADD COLUMN ai_answer_id bigint REFERENCES ai_answers(id) ON DELETE SET NULL;

ALTER TABLE ai_usage
  ADD COLUMN saved numeric(12,6) NOT NULL DEFAULT 0,        -- сколько стоил бы ответ без кэша, USD
  ADD COLUMN helper boolean NOT NULL DEFAULT false;         -- служебный запрос (сравнение вопросов, пересказ, эмбеддинг): в дневной лимит человека не входит
ALTER TABLE ai_cache ADD COLUMN cost numeric(12,6) NOT NULL DEFAULT 0;
