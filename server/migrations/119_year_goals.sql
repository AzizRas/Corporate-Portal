-- «Мои цели на 2027»: план сотрудника на год. Та же таблица личных целей: у цели года заполнен year, у прежних личных целей он пуст.
ALTER TABLE personal_goals
  ADD COLUMN year int,
  ADD COLUMN measure text NOT NULL DEFAULT '',          -- по чему сотрудник поймёт, что цель достигнута
  ADD COLUMN area text CHECK (area IN ('work', 'learn', 'life')),
  ADD COLUMN quarter int CHECK (quarter BETWEEN 1 AND 4),
  ADD COLUMN shared boolean NOT NULL DEFAULT true;      -- видит ли цель руководитель отдела; прежние цели он видел всегда
CREATE INDEX personal_goals_year ON personal_goals (user_id, year) WHERE year IS NOT NULL;
