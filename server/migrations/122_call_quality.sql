-- Качество звонков: оценка по критериям, возражения операторов.
-- Критерии хранятся версиями: правка баллов действует на новые оценки, прежние считаются по своей версии.
CREATE TABLE call_criteria (
  id serial PRIMARY KEY, data jsonb NOT NULL, created_by int REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- marks — только снятые баллы: {"g0": {"v": 3, "t": 12, "c": "…"}}; v = null — «не успел» (связь оборвалась). zero — условие «0 баллов за вид обращения».
-- Итог и имя оператора записываются при завершении: переименование или новый внутренний номер прошлые оценки не меняют.
CREATE TABLE call_reviews (
  brand text NOT NULL, uuid text NOT NULL, started timestamptz NOT NULL, talk int NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','done','skip')),
  criteria_id int NOT NULL REFERENCES call_criteria(id), type int, marks jsonb NOT NULL DEFAULT '{}', zero jsonb, cut boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '', skip_reason text CHECK (skip_reason IN ('silence','wrong','internal')),
  score numeric(5,2), op_name text, user_id int REFERENCES users(id) ON DELETE SET NULL,
  reviewer_id int REFERENCES users(id) ON DELETE SET NULL, rev int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), done_at timestamptz,
  PRIMARY KEY (brand, uuid), CHECK (status <> 'done' OR (type IS NOT NULL AND score IS NOT NULL))
);
CREATE INDEX call_reviews_started ON call_reviews(started);
CREATE INDEX call_reviews_user ON call_reviews(user_id, started) WHERE status = 'done';

CREATE TABLE call_disputes (
  id serial PRIMARY KEY, brand text NOT NULL, uuid text NOT NULL, k text NOT NULL, body text NOT NULL,
  user_id int REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')), answered_by int REFERENCES users(id) ON DELETE SET NULL, answered_at timestamptz,
  UNIQUE (brand, uuid, k), FOREIGN KEY (brand, uuid) REFERENCES call_reviews(brand, uuid) ON DELETE CASCADE
);
CREATE INDEX call_disputes_open ON call_disputes(created_at) WHERE status = 'open';
