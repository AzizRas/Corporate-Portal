-- Паспортные данные сотрудника. Отдельная таблица: в users их нет, поэтому они не попадают в списки, поиск, выгрузки и контекст ИИ.
CREATE TABLE employee_passports (
  user_id    integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  number     text CHECK (number ~ '^[A-Z]{2}[0-9]{7}$'),
  pinfl      text CONSTRAINT employee_passports_pinfl_key UNIQUE CHECK (pinfl ~ '^[0-9]{14}$'),
  issued_on  date,
  expires_on date,
  issued_by  text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by integer REFERENCES users(id) ON DELETE SET NULL
);
