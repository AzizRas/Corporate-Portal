-- Уход до конца смены: причина обязательна, решает руководитель (approversOf/mayDecideFor). Одна строка на человека и день.
-- ask_at — просьба заранее «уйду в 16:00»; одобрена — в это время уходят без причины. left_at — когда ушёл на самом деле (пусто: ещё только просит).
CREATE TABLE attendance_early (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  ask_at time,
  reason text NOT NULL CHECK (reason IN ('health','family','work','boss','other')),
  note text NOT NULL DEFAULT '',
  left_at timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by int REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, work_date)
);
CREATE INDEX attendance_early_pending ON attendance_early (status) WHERE status = 'pending';
