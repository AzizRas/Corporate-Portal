-- Фото кандидата, вынутое из резюме один раз (а не при каждом показе аватара). photo_ver — версия алгоритма:
-- если поиск фото улучшится, старые резюме пересмотрятся при следующем показе.
ALTER TABLE hire_resumes ADD COLUMN photo bytea;
ALTER TABLE hire_resumes ADD COLUMN photo_mime text;
ALTER TABLE hire_resumes ADD COLUMN photo_ver smallint NOT NULL DEFAULT 0;
