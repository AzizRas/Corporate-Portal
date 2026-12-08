-- Шаблоны курсов (макет «Новый курс: шаблоны»): готовый курс можно отметить шаблоном — новый курс копирует его
-- программу, тесты и файлы в черновик; сам шаблон не меняется. Программа стажёра (is_default) — шаблон всегда.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS is_template boolean NOT NULL DEFAULT false;
