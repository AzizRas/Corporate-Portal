ALTER TABLE hire_applicants
  ADD COLUMN do_not_contact boolean NOT NULL DEFAULT false,
  ADD COLUMN do_not_contact_reason text NOT NULL DEFAULT '',
  ADD COLUMN do_not_contact_at timestamptz,
  ADD COLUMN do_not_contact_by int REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX hire_applicants_contactable
  ON hire_applicants (id)
  WHERE NOT anonymized AND NOT do_not_contact;
