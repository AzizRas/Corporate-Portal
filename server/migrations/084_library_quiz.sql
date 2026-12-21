-- Мини-тест к материалу библиотеки: «Изучено» ставится только после прохождения (если тест есть).
-- questions: [{q_ru,q_uz,o_ru[],o_uz[],a}] — тот же формат, что у тестов обучения (без пояснений).
CREATE TABLE library_quiz (
  item_id int PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE,
  questions jsonb NOT NULL,
  updated_by int REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE library_quiz_attempts (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id int NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  score int NOT NULL,
  total int NOT NULL,
  passed boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX library_quiz_attempts_user ON library_quiz_attempts (user_id, item_id, created_at DESC);
