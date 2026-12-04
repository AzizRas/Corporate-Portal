-- Which units a candidate has been a candidate for: kept when the vacancy closes or is deleted, so the candidate base
-- can be filtered by unit. Filled by triggers, whatever code path puts a candidate into a vacancy.
CREATE TABLE hire_applicant_units (
  applicant_id int NOT NULL REFERENCES hire_applicants(id) ON DELETE CASCADE,
  node_id int NOT NULL REFERENCES org_nodes(id) ON DELETE CASCADE,
  vacancy_id int REFERENCES hire_vacancies(id) ON DELETE SET NULL,   -- null: the vacancy was deleted, or the candidate was put in the unit directly
  vacancy_title text NOT NULL DEFAULT '',                             -- what they applied for, kept after the vacancy is gone
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX hire_applicant_units_vac ON hire_applicant_units (applicant_id, vacancy_id) WHERE vacancy_id IS NOT NULL;
CREATE INDEX hire_applicant_units_node ON hire_applicant_units (node_id);

-- a candidate enters a vacancy that has a unit
CREATE FUNCTION hire_pipeline_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO hire_applicant_units(applicant_id, node_id, vacancy_id, vacancy_title)
    SELECT NEW.applicant_id, v.node_id, v.id, v.title FROM hire_vacancies v WHERE v.id = NEW.vacancy_id AND v.node_id IS NOT NULL
    ON CONFLICT (applicant_id, vacancy_id) WHERE vacancy_id IS NOT NULL DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER hire_pipeline_unit AFTER INSERT ON hire_pipeline FOR EACH ROW EXECUTE FUNCTION hire_pipeline_unit();

-- HR sets or fixes the vacancy's unit (or its title): its candidates follow
CREATE FUNCTION hire_vacancy_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.node_id IS NULL THEN
    DELETE FROM hire_applicant_units WHERE vacancy_id = NEW.id;
  ELSE
    UPDATE hire_applicant_units SET node_id = NEW.node_id, vacancy_title = NEW.title WHERE vacancy_id = NEW.id;
    INSERT INTO hire_applicant_units(applicant_id, node_id, vacancy_id, vacancy_title)
      SELECT DISTINCT p.applicant_id, NEW.node_id, NEW.id, NEW.title FROM hire_pipeline p WHERE p.vacancy_id = NEW.id
      ON CONFLICT (applicant_id, vacancy_id) WHERE vacancy_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hire_vacancy_unit AFTER UPDATE OF node_id, title ON hire_vacancies FOR EACH ROW
  WHEN (OLD.node_id IS DISTINCT FROM NEW.node_id OR OLD.title IS DISTINCT FROM NEW.title) EXECUTE FUNCTION hire_vacancy_unit();

-- the candidates already in vacancies with a unit
INSERT INTO hire_applicant_units(applicant_id, node_id, vacancy_id, vacancy_title, created_at)
  SELECT DISTINCT ON (p.applicant_id, v.id) p.applicant_id, v.node_id, v.id, v.title, p.created_at
  FROM hire_pipeline p JOIN hire_vacancies v ON v.id = p.vacancy_id WHERE v.node_id IS NOT NULL
  ORDER BY p.applicant_id, v.id, p.created_at;
