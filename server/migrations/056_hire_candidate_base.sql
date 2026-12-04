-- «База кандидатов»: archive and a 30-day trash (the unit's head does both; HR asks them), personal stars,
-- asks about a candidate (HR → the head: archive / delete; the head → HR: propose for my vacancy)
ALTER TABLE hire_applicants ADD COLUMN archived_at timestamptz;
ALTER TABLE hire_applicants ADD COLUMN archived_by int REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hire_applicants ADD COLUMN deleted_at timestamptz;          -- in the trash: restorable, purged 30 days later
ALTER TABLE hire_applicants ADD COLUMN deleted_by int REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX hire_applicants_trash ON hire_applicants (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE hire_applicant_stars (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  applicant_id int NOT NULL REFERENCES hire_applicants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, applicant_id)
);

CREATE TABLE hire_applicant_asks (
  id serial PRIMARY KEY,
  applicant_id int NOT NULL REFERENCES hire_applicants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('archive','delete','propose')),
  by_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vacancy_id int REFERENCES hire_vacancies(id) ON DELETE SET NULL,     -- propose: the head's vacancy
  text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  done_by int REFERENCES users(id) ON DELETE SET NULL,
  outcome text CHECK (outcome IN ('done','declined')),
  answer text
);
CREATE INDEX hire_applicant_asks_open ON hire_applicant_asks (applicant_id) WHERE done_at IS NULL;
