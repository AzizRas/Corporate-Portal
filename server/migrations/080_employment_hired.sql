-- Один вид события приёма в журнале: «hired» (раньше импорт структуры писал «hire» / «hire_intern»).
UPDATE employment_log SET event='hired', data = COALESCE(data,'{}'::jsonb) || jsonb_build_object('intern', event='hire_intern')
 WHERE event IN ('hire','hire_intern');

-- У кого записи о приёме нет (создан в админке или импортом сотрудников до общего createEmployee) — дописываем «Принят»
-- с датой приёма (или создания учётной записи). via=backfill: в статистику найма по месяцам не входит.
INSERT INTO employment_log(user_id,event,data,by_user,at)
SELECT u.id, 'hired', jsonb_build_object('via','backfill','intern', u.employment='intern'), NULL, COALESCE(u.hired_at::timestamptz, u.created_at)
  FROM users u
 WHERE NOT u.is_system AND NOT EXISTS(SELECT 1 FROM employment_log l WHERE l.user_id=u.id AND l.event='hired');
