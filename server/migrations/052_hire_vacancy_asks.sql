-- The deciding head writes to HR about a vacancy («Написать HR») or asks to close / pause it; HR sees it in the vacancy and marks it done.
CREATE TABLE hire_vacancy_asks (
  id serial PRIMARY KEY,
  vacancy_id int NOT NULL REFERENCES hire_vacancies(id) ON DELETE CASCADE,
  by_id int NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('note','close','hold')),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  done_by int REFERENCES users(id)
);
CREATE INDEX hire_vacancy_asks_open ON hire_vacancy_asks (vacancy_id) WHERE done_at IS NULL;
