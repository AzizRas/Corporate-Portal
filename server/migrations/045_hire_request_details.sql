ALTER TABLE hire_vacancies
  ADD COLUMN salary_range text NOT NULL DEFAULT '',
  ADD COLUMN category text NOT NULL DEFAULT '',
  ADD COLUMN opening_reason text NOT NULL DEFAULT '';

INSERT INTO hire_form_fields(form,key,label,label_uz,type,required,ord) VALUES
  ('request','dept_id','Отдел','Bo‘lim','number',false,4),
  ('request','salary_range','Зарплата','Maosh','text',false,5),
  ('request','category','Категория вакансии','Vakansiya toifasi','text',false,6),
  ('request','opening_reason','Причина открытия вакансии','Vakansiya ochilish sababi','text',false,7)
ON CONFLICT (form,key) DO NOTHING;
