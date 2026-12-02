-- Private activity timestamp powers coarse chat presence without exposing exact time
-- when an employee has hidden their activity status.
ALTER TABLE users ADD COLUMN activity_at timestamptz;
