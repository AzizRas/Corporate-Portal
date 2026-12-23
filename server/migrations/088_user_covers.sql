-- Личный фон шапки на главной: каждый сотрудник может поставить своё изображение вместо гор.
ALTER TABLE users ADD COLUMN cover_v int NOT NULL DEFAULT 0;   -- 0 — стандартный фон; иначе время загрузки (версия для кэша браузера)

CREATE TABLE user_covers (
  user_id int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime text NOT NULL,
  data bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
