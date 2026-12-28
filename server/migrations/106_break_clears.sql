-- Обнуление времени перерывов: руководитель сотрудника или администратор списывает часть потраченных минут за день. Сами перерывы не меняются, списание можно отменить.
CREATE TABLE break_clears (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  pot text NOT NULL CHECK (pot IN ('lunch','rest')),
  sec int NOT NULL CHECK (sec > 0),
  reason text NOT NULL,
  actor_id int REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX break_clears_day ON break_clears(work_date, user_id);
