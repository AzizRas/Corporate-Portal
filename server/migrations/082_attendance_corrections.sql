-- Запрос на исправление отметки: сотрудник просит добавить пропущенный приход или уход, решает его руководитель (approversOf/mayDecideFor).
-- Подтверждённый запрос превращается в обычную отметку (attendance_marks, methods={manual}); итог дня пересчитывается сам.
CREATE TABLE attendance_corrections (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('in','out')),
  at timestamptz NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by int REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  mark_id bigint REFERENCES attendance_marks(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attendance_corrections_user ON attendance_corrections (user_id, work_date DESC);
CREATE INDEX attendance_corrections_pending ON attendance_corrections (status) WHERE status = 'pending';
-- один открытый запрос на день и вид отметки
CREATE UNIQUE INDEX attendance_corrections_open ON attendance_corrections (user_id, work_date, kind) WHERE status = 'pending';
