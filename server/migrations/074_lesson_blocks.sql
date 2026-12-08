-- Урок из блоков (конструктор курса, шаг 3): текст, фото, YouTube, файлы, «Важно», «Проверь себя».
-- body_ru/body_uz и video_url остаются: при сохранении блоков сервер выводит их из блоков (поиск, время чтения, ИИ).
ALTER TABLE lessons ADD COLUMN IF NOT EXISTS blocks jsonb NOT NULL DEFAULT '[]';

-- фото и файлы уроков; сам файл — в хранилище (storage.ts), здесь — ключ и описание
CREATE TABLE IF NOT EXISTS training_files (
  id serial PRIMARY KEY,
  course_id int NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL,
  size int NOT NULL,
  key text NOT NULL,
  created_by int REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_files_course ON training_files (course_id);
