CREATE TABLE hire_request_approvals (
  request_id int PRIMARY KEY REFERENCES hire_requests(id) ON DELETE CASCADE,
  reviewer_id int REFERENCES users(id),
  status text NOT NULL DEFAULT 'unassigned' CHECK (status IN ('unassigned','pending','approved','rejected')),
  note text NOT NULL DEFAULT '',
  decided_at timestamptz,
  CHECK ((status = 'pending') = (reviewer_id IS NOT NULL AND decided_at IS NULL) OR status <> 'pending')
);
CREATE INDEX hire_request_approvals_reviewer ON hire_request_approvals(reviewer_id,status);
