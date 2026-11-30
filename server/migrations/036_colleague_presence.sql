ALTER TABLE users
  ADD COLUMN last_active_at timestamptz,
  ADD COLUMN show_presence boolean NOT NULL DEFAULT true;
