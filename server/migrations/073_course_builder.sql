-- Конструктор курса: черновик → публикация, «для кого» (аудитория), обязательность, срок, автоназначение, значок курса.
-- Аудитория — ИЛИ условий: {"all":bool,"interns":bool,"nodes":[id],"positions":[text],"roles":[text],"users":[id]}.
-- scope_nodes — курс руководителя отдела: назначается только внутри его ветки структуры (NULL — вся компания).
ALTER TABLE courses ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published'));
ALTER TABLE courses ADD COLUMN IF NOT EXISTS audience jsonb NOT NULL DEFAULT '{}';
ALTER TABLE courses ADD COLUMN IF NOT EXISTS required boolean NOT NULL DEFAULT true;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS due_days int;           -- срок: через N дней после назначения
ALTER TABLE courses ADD COLUMN IF NOT EXISTS due_date date;          -- или до даты
ALTER TABLE courses ADD COLUMN IF NOT EXISTS auto_assign boolean NOT NULL DEFAULT true;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS icon text NOT NULL DEFAULT 'training';
ALTER TABLE courses ADD COLUMN IF NOT EXISTS color text NOT NULL DEFAULT 'cyan';
ALTER TABLE courses ADD COLUMN IF NOT EXISTS scope_nodes int[];
ALTER TABLE courses ADD COLUMN IF NOT EXISTS created_by int REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE courses ADD COLUMN IF NOT EXISTS published_at timestamptz;

-- программа стажёра: для всех новых стажёров, с первого дня стажировки (саму запись по-прежнему делает internship.ts)
UPDATE courses SET audience='{"interns":true}', published_at=COALESCE(published_at, created_at) WHERE is_default AND audience='{}';
UPDATE courses SET published_at=created_at WHERE status='published' AND published_at IS NULL;

ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS due_on date;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';   -- manual | auto | self | intern
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS reminded text;                            -- последнее напоминание о сроке: soon | today | late
