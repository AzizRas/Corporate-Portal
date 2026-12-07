-- Правила тестов: попытки с историей, 3 попытки и 30 минут между ними, дальше — решение наставника/руководителя;
-- вопрос с ошибкой в новой попытке заменяется другим из запаса урока; урок засчитывается, только если прочитан.
ALTER TABLE lessons ADD COLUMN IF NOT EXISTS ask int;                       -- сколько вопросов в одной попытке (NULL — все/по правилу)
ALTER TABLE lesson_progress ADD COLUMN IF NOT EXISTS opened_at timestamptz;  -- когда урок впервые открыт (для «прочитан до конца»)
ALTER TABLE lesson_progress ADD COLUMN IF NOT EXISTS extra_tries int NOT NULL DEFAULT 0;   -- дополнительные попытки от наставника
ALTER TABLE lesson_progress ADD COLUMN IF NOT EXISTS unlocked_at timestamptz;              -- когда наставник разрешил ещё попытку
ALTER TABLE lesson_progress ADD COLUMN IF NOT EXISTS unlocked_by int REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id int NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  n int NOT NULL,                                   -- номер попытки
  qs int[] NOT NULL,                                -- номера вопросов урока в этой попытке, по порядку показа
  answers jsonb NOT NULL DEFAULT '{}',              -- {"позиция": исходный номер варианта}
  score int,
  passed boolean,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (user_id, lesson_id, n)
);
CREATE INDEX IF NOT EXISTS quiz_attempts_user ON quiz_attempts (user_id, lesson_id);

-- уже сданные/проваленные тесты — первой попыткой в истории
INSERT INTO quiz_attempts(user_id,lesson_id,n,qs,answers,score,passed,started_at,finished_at)
SELECT p.user_id, p.lesson_id, 1, ARRAY(SELECT generate_series(0, jsonb_array_length(l.quiz) - 1)), COALESCE(p.answer->'answers', '{}'),
       p.score, p.status = 'done', p.updated_at, p.updated_at
  FROM lesson_progress p JOIN lessons l ON l.id = p.lesson_id
 WHERE p.status IN ('done','failed') AND p.score IS NOT NULL AND l.kind IN ('quiz','exam') AND jsonb_array_length(l.quiz) > 0
ON CONFLICT DO NOTHING;
