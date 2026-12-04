-- «Мои заявки»: a head withdraws a waiting request; asks HR to reopen, resume or delete (a vacancy, or a request without one).
ALTER TABLE hire_requests DROP CONSTRAINT hire_requests_status_check;
ALTER TABLE hire_requests ADD CONSTRAINT hire_requests_status_check CHECK (status IN ('new','accepted','declined','withdrawn'));

ALTER TABLE hire_vacancy_asks ALTER COLUMN vacancy_id DROP NOT NULL;
ALTER TABLE hire_vacancy_asks ADD COLUMN request_id int REFERENCES hire_requests(id) ON DELETE CASCADE;
ALTER TABLE hire_vacancy_asks ADD COLUMN outcome text CHECK (outcome IN ('done','declined'));
ALTER TABLE hire_vacancy_asks ADD COLUMN answer text;
ALTER TABLE hire_vacancy_asks DROP CONSTRAINT hire_vacancy_asks_kind_check;
ALTER TABLE hire_vacancy_asks ADD CONSTRAINT hire_vacancy_asks_kind_check CHECK (kind IN ('note','close','hold','reopen','resume','delete'));
ALTER TABLE hire_vacancy_asks ADD CONSTRAINT hire_vacancy_asks_target CHECK (vacancy_id IS NOT NULL OR request_id IS NOT NULL);
UPDATE hire_vacancy_asks SET outcome='done' WHERE done_at IS NOT NULL;
CREATE INDEX hire_vacancy_asks_request ON hire_vacancy_asks (request_id) WHERE request_id IS NOT NULL;
