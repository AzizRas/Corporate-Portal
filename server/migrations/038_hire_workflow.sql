-- Existing recruitment records keep their previous workflow.
ALTER TABLE hire_vacancies ADD COLUMN guided boolean NOT NULL DEFAULT false;
ALTER TABLE hire_pipeline ADD COLUMN flow_step text NOT NULL DEFAULT 'resume'
  CHECK (flow_step IN ('resume','phone','interview','decision','approved','ready','hired','rejected'));
ALTER TABLE hire_pipeline ADD COLUMN phone_summary text NOT NULL DEFAULT '';
ALTER TABLE hire_pipeline ADD COLUMN start_date date;
ALTER TABLE hire_interviews ADD COLUMN kind text NOT NULL DEFAULT 'office' CHECK (kind IN ('phone','office','online','final'));
ALTER TABLE hire_interviews ADD COLUMN outcome text NOT NULL DEFAULT '';
ALTER TABLE hire_interviews ADD COLUMN reminder_version int NOT NULL DEFAULT 1;
ALTER TABLE hire_interviews ADD COLUMN scheduled_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE hire_interview_reminders (
  interview_id int NOT NULL REFERENCES hire_interviews(id) ON DELETE CASCADE,
  version int NOT NULL,
  minutes int NOT NULL CHECK (minutes IN (1440,30)),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(interview_id,version,minutes)
);
CREATE TABLE hire_flow_log (
  id serial PRIMARY KEY,
  pipeline_id int NOT NULL REFERENCES hire_pipeline(id) ON DELETE CASCADE,
  step text NOT NULL,
  note text NOT NULL DEFAULT '',
  by_id int NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hire_flow_log_pipe ON hire_flow_log(pipeline_id,id);
