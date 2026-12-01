-- HR submits an immutable interview/AI/resume snapshot to one decision maker.
CREATE TABLE hire_approvals (
  id serial PRIMARY KEY,
  pipeline_id int NOT NULL REFERENCES hire_pipeline(id) ON DELETE CASCADE,
  submitted_by int NOT NULL REFERENCES users(id),
  reviewer_id int NOT NULL REFERENCES users(id),
  summary text NOT NULL CHECK (length(trim(summary)) BETWEEN 1 AND 4000),
  snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CHECK (submitted_by <> reviewer_id),
  CHECK (status <> 'rejected' OR length(trim(reason)) > 0)
);
CREATE UNIQUE INDEX hire_approvals_pending ON hire_approvals(pipeline_id) WHERE status='pending';
CREATE INDEX hire_approvals_reviewer ON hire_approvals(reviewer_id,status,id);
CREATE INDEX hire_approvals_pipeline ON hire_approvals(pipeline_id,id DESC);
