-- «Удалить навсегда» падало с ошибкой 500: девять ссылок на users не давали удалить строку (чаще всего — решения и журнал найма у HR).
-- История найма и чаты остаются, автор в них становится пустым.
ALTER TABLE hire_approvals ALTER COLUMN submitted_by DROP NOT NULL, ALTER COLUMN reviewer_id DROP NOT NULL,
  DROP CONSTRAINT hire_approvals_submitted_by_fkey, DROP CONSTRAINT hire_approvals_reviewer_id_fkey,
  ADD CONSTRAINT hire_approvals_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT hire_approvals_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hire_flow_log ALTER COLUMN by_id DROP NOT NULL, DROP CONSTRAINT hire_flow_log_by_id_fkey,
  ADD CONSTRAINT hire_flow_log_by_id_fkey FOREIGN KEY (by_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hire_vacancy_asks ALTER COLUMN by_id DROP NOT NULL,
  DROP CONSTRAINT hire_vacancy_asks_by_id_fkey, DROP CONSTRAINT hire_vacancy_asks_done_by_fkey,
  ADD CONSTRAINT hire_vacancy_asks_by_id_fkey FOREIGN KEY (by_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT hire_vacancy_asks_done_by_fkey FOREIGN KEY (done_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hire_request_approvals DROP CONSTRAINT hire_request_approvals_reviewer_id_fkey,
  ADD CONSTRAINT hire_request_approvals_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hire_vacancies DROP CONSTRAINT hire_vacancies_hiring_manager_id_fkey,
  ADD CONSTRAINT hire_vacancies_hiring_manager_id_fkey FOREIGN KEY (hiring_manager_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE chats DROP CONSTRAINT chats_creator_id_fkey,
  ADD CONSTRAINT chats_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE chat_invites DROP CONSTRAINT chat_invites_created_by_fkey,
  ADD CONSTRAINT chat_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
