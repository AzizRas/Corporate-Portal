-- Сопровождение по этапам (макет «Сообщения, встречи и опросы по этапам»): события курса срабатывают сами по плану стажёра.
-- kind: msg — сообщение, meet — встреча 1:1 (задача наставнику + уведомления), pulse — пульс-опрос, behind — «если отстаёт на N дней».
-- day: рабочий день плана (1…), -1 — накануне выхода; у behind — на сколько дней отстаёт.
CREATE TABLE IF NOT EXISTS course_events (
  id serial PRIMARY KEY,
  course_id int NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('msg', 'meet', 'pulse', 'behind')),
  day int NOT NULL,
  recipients text NOT NULL DEFAULT 'intern' CHECK (recipients IN ('intern', 'mentor', 'both')),
  title_ru text NOT NULL DEFAULT '',
  title_uz text NOT NULL DEFAULT '',
  body_ru text NOT NULL DEFAULT '',
  body_uz text NOT NULL DEFAULT '',
  minutes int,
  sort int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS course_events_course ON course_events (course_id, sort, id);
-- события курса уже настроены (в т.ч. удалены все) — программе стажёра стандартный набор больше не подставляется
ALTER TABLE courses ADD COLUMN IF NOT EXISTS events_set boolean NOT NULL DEFAULT false;

-- какое событие кому уже отправлено — каждое срабатывает один раз
CREATE TABLE IF NOT EXISTS course_event_log (
  event_id int NOT NULL REFERENCES course_events(id) ON DELETE CASCADE,
  enrollment_id int NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, enrollment_id)
);

-- заметка наставника после встречи: видят наставник, HR и руководители; стажёр — нет
CREATE TABLE IF NOT EXISTS training_notes (
  id serial PRIMARY KEY,
  enrollment_id int NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  event_id int REFERENCES course_events(id) ON DELETE SET NULL,
  author_id int REFERENCES users(id) ON DELETE SET NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'help', 'risk')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_notes_en ON training_notes (enrollment_id, id DESC);
