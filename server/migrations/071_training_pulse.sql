-- Пульс-опрос стажёра (идея «опросы по этапам»): на 3-й, 7-й и 30-й рабочий день плана — 3 вопроса по шкале 1–5 и комментарий.
-- Низкая оценка (1–2) сразу уходит наставнику и HR. Ответы видят только HR и наставник.
CREATE TABLE IF NOT EXISTS training_pulse (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day int NOT NULL,
  answers jsonb NOT NULL,
  comment text NOT NULL DEFAULT '',
  low boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, day)
);
