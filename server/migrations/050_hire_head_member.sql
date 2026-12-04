-- Vacancies opened by HR through «Новая вакансия» or moved to the guided process did not add the deciding head
-- as a member, so the head saw neither the candidates nor the interview plan. Add them.
INSERT INTO hire_vacancy_members(vacancy_id,user_id,role)
SELECT v.id, v.hiring_manager_id, 'hm' FROM hire_vacancies v
 WHERE v.guided AND v.hiring_manager_id IS NOT NULL
ON CONFLICT (vacancy_id,user_id) DO NOTHING;
