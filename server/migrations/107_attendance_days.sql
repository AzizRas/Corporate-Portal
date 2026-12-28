-- Журнал «Давомат»: что контролёр или администратор внёс за день. Запись главнее отметок самого сотрудника; нет записи — день считается по отметкам и графику.
CREATE TABLE attendance_days (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  status text NOT NULL CHECK (status IN ('in','off','sick','vacation','absent')),
  at timestamptz,
  note text NOT NULL DEFAULT '',
  bulk boolean NOT NULL DEFAULT false,
  entered_by int REFERENCES users(id) ON DELETE SET NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day),
  CHECK ((status = 'in') = (at IS NOT NULL))
);
CREATE INDEX attendance_days_day ON attendance_days (day);

-- Приход за день одной строкой: из журнала, а если записи нет — первая отметка самого сотрудника.
CREATE VIEW attendance_came AS
  SELECT user_id, day AS work_date, at FROM attendance_days WHERE status = 'in'
  UNION ALL
  SELECT m.user_id, m.work_date, min(m.at) FROM attendance_marks m
   WHERE m.kind = 'in' AND m.status <> 'rejected'
     AND NOT EXISTS (SELECT 1 FROM attendance_days d WHERE d.user_id = m.user_id AND d.day = m.work_date)
   GROUP BY m.user_id, m.work_date;
