-- Помощник оператора: какие причины звонка выбирают. По этим данным причины на стартовом экране стоят по частоте, а редактор видит статистику.
CREATE TABLE assist_reason_log (
  id bigserial PRIMARY KEY,
  user_id int REFERENCES users(id) ON DELETE SET NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assist_reason_log_at ON assist_reason_log (created_at DESC);
