-- Закрытие месяца в «Давомате»: итог каждого дня сохраняется как есть, поэтому поздние правки графика, отпусков, отметок и настроек закрытый месяц не меняют.
CREATE TABLE attendance_months (
  month date PRIMARY KEY CHECK (extract(day FROM month) = 1),
  closed_by int REFERENCES users(id) ON DELETE SET NULL,
  closed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE attendance_frozen (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  month date NOT NULL REFERENCES attendance_months(month) ON DELETE CASCADE,
  data jsonb NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX attendance_frozen_month ON attendance_frozen (month);
