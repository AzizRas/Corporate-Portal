-- Перерывы: места в двух залах, перерывы сотрудников и журнал изменений. Место и человек хранятся отдельно: уволился — место остаётся пустым.
CREATE TABLE break_seats (
  id serial PRIMARY KEY,
  room smallint NOT NULL,
  no smallint NOT NULL,
  is_head boolean NOT NULL DEFAULT false,
  closed boolean NOT NULL DEFAULT false,
  user_id int UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (room, no)
);
INSERT INTO break_seats(room, no) SELECT 1, n FROM generate_series(1, 19) n;
INSERT INTO break_seats(room, no, is_head) SELECT 2, n, n = 1 FROM generate_series(1, 13) n;

CREATE TABLE breaks (
  id bigserial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('lunch','tea','prayer','wc','personal','other','work')),
  work_date date NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  started_by int REFERENCES users(id) ON DELETE SET NULL,   -- NULL — отметил сам, иначе контролёр
  ended_by int REFERENCES users(id) ON DELETE SET NULL,
  auto_closed boolean NOT NULL DEFAULT false,               -- забыли отметить возвращение: закрыт системой, время недостоверно
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX breaks_open_uq ON breaks(user_id) WHERE ended_at IS NULL;
CREATE INDEX breaks_user_day ON breaks(user_id, work_date);
CREATE INDEX breaks_day ON breaks(work_date);

CREATE TABLE break_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id int REFERENCES users(id) ON DELETE SET NULL,     -- NULL — система
  user_id int REFERENCES users(id) ON DELETE CASCADE,
  action text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX break_log_at ON break_log(at DESC);
CREATE INDEX break_log_user ON break_log(user_id, at DESC);
