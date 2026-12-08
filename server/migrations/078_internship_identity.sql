-- Preserve training history without inventing a line-clearance decision.
ALTER TABLE enrollments ADD COLUMN closed_at timestamptz;
ALTER TABLE enrollments ADD COLUMN clearance_reason text;
UPDATE enrollments e SET closed_at=now()
FROM users u, courses c
WHERE u.id=e.user_id AND c.id=e.course_id AND c.is_default AND u.employment='staff';

CREATE FUNCTION close_staff_internship() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.employment='staff' AND OLD.employment IS DISTINCT FROM NEW.employment THEN
    UPDATE enrollments e SET closed_at=COALESCE(closed_at,now())
    FROM courses c WHERE c.id=e.course_id AND c.is_default AND e.user_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER close_staff_internship AFTER UPDATE OF employment ON users
FOR EACH ROW EXECUTE FUNCTION close_staff_internship();

-- Single source of truth for active trainees across navigation, screens and jobs.
CREATE VIEW active_internships AS
SELECT e.* FROM enrollments e
JOIN users u ON u.id=e.user_id
JOIN courses c ON c.id=e.course_id
WHERE u.active AND NOT u.is_system AND u.employment='intern'
  AND c.is_default AND e.cleared_at IS NULL AND e.closed_at IS NULL;
