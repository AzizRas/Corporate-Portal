-- Guided hiring, phase 2: facts that were recomputed on every read become columns.
--   hire_vacancies.hiring_manager_id — who decides on candidates (was derived from hire_requests + hire_request_approvals in every query).
--   hire_pipeline.step_entered_at / waiting_on / due_at — who the candidate is waiting for and by when (SLA). Set by the app (hire-flow.ts), guided vacancies only.
--   hire_pipeline.ai_state — is the latest AI review still valid for the current resume/profile; kept by triggers below.

ALTER TABLE hire_vacancies ADD COLUMN hiring_manager_id int REFERENCES users(id);
UPDATE hire_vacancies v SET hiring_manager_id = x.hm
  FROM (SELECT DISTINCT ON (rq.vacancy_id) rq.vacancy_id,
               CASE WHEN rq.data->>'auto_open'='true' THEN ra.reviewer_id ELSE rq.requester_id END AS hm
          FROM hire_requests rq LEFT JOIN hire_request_approvals ra ON ra.request_id=rq.id
         WHERE rq.vacancy_id IS NOT NULL AND rq.status='accepted'
         ORDER BY rq.vacancy_id, rq.id) x
 WHERE x.vacancy_id=v.id;
CREATE INDEX hire_vacancies_hiring_manager ON hire_vacancies (hiring_manager_id) WHERE hiring_manager_id IS NOT NULL;

ALTER TABLE hire_pipeline
  ADD COLUMN step_entered_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN waiting_on text CHECK (waiting_on IN ('hr','head','admin')),
  ADD COLUMN due_at timestamptz,
  ADD COLUMN ai_state text NOT NULL DEFAULT 'none' CHECK (ai_state IN ('none','fresh','stale'));

UPDATE hire_pipeline p SET step_entered_at = COALESCE(
  (SELECT max(l.created_at) FROM hire_flow_log l WHERE l.pipeline_id=p.id AND l.step=p.flow_step), p.status_changed_at, p.created_at);

-- must match STEP_WAITING in server/src/hire-flow.ts; due_at is filled by the app at startup (working-day calendar)
UPDATE hire_pipeline p SET waiting_on = CASE
    WHEN p.user_id IS NOT NULL THEN NULL
    WHEN p.flow_step='decision' THEN 'head'
    WHEN p.flow_step='ready' THEN 'admin'
    WHEN p.flow_step IN ('hired','rejected') THEN NULL
    ELSE 'hr' END
  FROM hire_vacancies v WHERE v.id=p.vacancy_id AND v.guided;

CREATE INDEX hire_pipeline_waiting ON hire_pipeline (waiting_on, due_at) WHERE waiting_on IS NOT NULL;
CREATE INDEX hire_pipeline_flow ON hire_pipeline (vacancy_id, flow_step);

-- ai_state of every pipeline of one applicant: none — no review; stale — resume or profile changed after the latest review; fresh — otherwise
CREATE FUNCTION hire_ai_state_refresh(aid int) RETURNS void LANGUAGE sql AS $$
  UPDATE hire_pipeline p SET ai_state = s.state
    FROM (SELECT p2.id,
                 CASE WHEN r.created_at IS NULL THEN 'none'
                      WHEN EXISTS (SELECT 1 FROM hire_resumes x WHERE x.applicant_id=p2.applicant_id AND x.created_at>r.created_at)
                        OR EXISTS (SELECT 1 FROM hire_applicant_profile pr WHERE pr.applicant_id=p2.applicant_id AND pr.updated_at>r.created_at) THEN 'stale'
                      ELSE 'fresh' END AS state
            FROM hire_pipeline p2
            LEFT JOIN LATERAL (SELECT ar.created_at FROM hire_ai_reviews ar
                                WHERE ar.pipeline_id=p2.id AND ar.result->>'kind' IS DISTINCT FROM 'screen'
                                ORDER BY ar.id DESC LIMIT 1) r ON true
           WHERE p2.applicant_id=aid) s
   WHERE p.id=s.id AND p.ai_state IS DISTINCT FROM s.state;
$$;

CREATE FUNCTION hire_ai_state_trg() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  aid int;
BEGIN
  IF TG_TABLE_NAME='hire_ai_reviews' THEN
    IF TG_OP='DELETE' THEN SELECT applicant_id INTO aid FROM hire_pipeline WHERE id=OLD.pipeline_id;
    ELSE SELECT applicant_id INTO aid FROM hire_pipeline WHERE id=NEW.pipeline_id; END IF;
  ELSIF TG_OP='DELETE' THEN aid := OLD.applicant_id;
  ELSE aid := NEW.applicant_id;
  END IF;
  -- a cascading delete of the applicant or the pipeline: nothing left to update
  IF aid IS NULL OR NOT EXISTS (SELECT 1 FROM hire_applicants WHERE id=aid) THEN RETURN NULL; END IF;
  PERFORM hire_ai_state_refresh(aid);
  RETURN NULL;
END $$;

CREATE TRIGGER hire_ai_state_reviews AFTER INSERT OR UPDATE OR DELETE ON hire_ai_reviews FOR EACH ROW EXECUTE FUNCTION hire_ai_state_trg();
CREATE TRIGGER hire_ai_state_resumes AFTER INSERT OR UPDATE OR DELETE ON hire_resumes FOR EACH ROW EXECUTE FUNCTION hire_ai_state_trg();
CREATE TRIGGER hire_ai_state_profile AFTER INSERT OR UPDATE OR DELETE ON hire_applicant_profile FOR EACH ROW EXECUTE FUNCTION hire_ai_state_trg();

SELECT hire_ai_state_refresh(a.applicant_id) FROM (SELECT DISTINCT applicant_id FROM hire_pipeline) a;
