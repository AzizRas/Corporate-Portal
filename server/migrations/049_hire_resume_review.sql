-- Guided hiring: the department head can look at a matching resume before the call and interview.
--   hire_pipeline.flow_step 'review' — the resume is with the head (HR dropped it on «Решение руководителя» from «Подходят»).
--   hire_approvals.kind — 'resume': invite to the interview or not; 'hire': the final decision after the interview (as before).
ALTER TABLE hire_pipeline DROP CONSTRAINT hire_pipeline_flow_step_check;
ALTER TABLE hire_pipeline ADD CONSTRAINT hire_pipeline_flow_step_check
  CHECK (flow_step IN ('resume','review','phone','interview','decision','approved','ready','hired','rejected'));
ALTER TABLE hire_approvals ADD COLUMN kind text NOT NULL DEFAULT 'hire' CHECK (kind IN ('hire','resume'));
