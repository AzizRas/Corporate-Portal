-- Повторное обучение (C1): руководитель или наставник выводит сотрудника из штата на время повторного обучения
-- (стандартно 7 рабочих дней, вернуть на линию можно раньше). Отдельное состояние «retraining»: не стажёр и не штат;
-- раздел «ЗП и KPI» открыт как обычно.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_employment_check;
ALTER TABLE users ADD CONSTRAINT users_employment_check CHECK (employment IN ('intern','staff','retraining','dismissed'));

CREATE TABLE retrainings (
  id          serial PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      text NOT NULL,                       -- script | product | complaint | quality | test | other
  note        text NOT NULL DEFAULT '',
  lessons     int[] NOT NULL,                      -- какие уроки пройти заново (из существующих курсов)
  days        int NOT NULL DEFAULT 7,              -- срок в рабочих днях (продление увеличивает)
  starts_on   date NOT NULL,
  due_on      date NOT NULL,
  prev        jsonb NOT NULL DEFAULT '{}',         -- прежний прогресс по этим урокам (история не теряется)
  assigned_by int REFERENCES users(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','returned','no_result')),
  ready_at    timestamptz,                         -- все уроки пройдены
  reminded_at timestamptz,
  closed_at   timestamptz,
  closed_by   int REFERENCES users(id) ON DELETE SET NULL,
  result_note text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX retrainings_one_active ON retrainings (user_id) WHERE status = 'active';
CREATE INDEX retrainings_user ON retrainings (user_id, id DESC);

-- попытки теста до повторного обучения остаются в истории, но не считаются в текущем прохождении
ALTER TABLE quiz_attempts ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
