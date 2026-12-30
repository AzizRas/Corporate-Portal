-- Постоянный график «с какой даты» и договор сотрудника.
-- users.days_off / shift_start / shift_end — график на сегодня; schedule_patterns — с какого дня какой график действует.
-- Пока график человека не меняли, строк нет: на все дни действует график из users.
CREATE TABLE schedule_patterns (
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_date   date NOT NULL,
  days_off    int[] NOT NULL,
  shift_start time NOT NULL,
  shift_end   time NOT NULL,
  set_by      int REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, from_date)
);

-- График меняют из нескольких мест (раздел «График», массовые действия, карточка). Триггер следит, чтобы при любом
-- изменении прошлые дни остались по прежнему графику: табель считается на лету и иначе переписал бы прошлое.
CREATE FUNCTION keep_schedule_pattern() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  cur schedule_patterns%ROWTYPE;
BEGIN
  INSERT INTO schedule_patterns(user_id, from_date, days_off, shift_start, shift_end)
    SELECT NEW.id, '1970-01-01', OLD.days_off, OLD.shift_start, OLD.shift_end
     WHERE NOT EXISTS (SELECT 1 FROM schedule_patterns WHERE user_id = NEW.id);
  SELECT * INTO cur FROM schedule_patterns WHERE user_id = NEW.id AND from_date <= today ORDER BY from_date DESC LIMIT 1;
  IF (cur.days_off, cur.shift_start, cur.shift_end) IS DISTINCT FROM (NEW.days_off, NEW.shift_start, NEW.shift_end) THEN
    INSERT INTO schedule_patterns(user_id, from_date, days_off, shift_start, shift_end)
      VALUES (NEW.id, today, NEW.days_off, NEW.shift_start, NEW.shift_end)
      ON CONFLICT (user_id, from_date) DO UPDATE
        SET days_off = EXCLUDED.days_off, shift_start = EXCLUDED.shift_start, shift_end = EXCLUDED.shift_end, set_by = NULL, created_at = now();
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER users_schedule_pattern AFTER UPDATE OF days_off, shift_start, shift_end ON users
  FOR EACH ROW WHEN ((OLD.days_off, OLD.shift_start, OLD.shift_end) IS DISTINCT FROM (NEW.days_off, NEW.shift_start, NEW.shift_end))
  EXECUTE FUNCTION keep_schedule_pattern();

-- Договор: официальный или ГПХ. Отдельная таблица, чтобы не попадал в списки, поиск и контекст ИИ.
CREATE TABLE employee_contracts (
  user_id      int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('official','gpx')),
  number       text NOT NULL DEFAULT '',
  ends_on      date,                      -- пусто — бессрочный
  reminded_for date,                      -- о каком окончании уже напомнили
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   int REFERENCES users(id) ON DELETE SET NULL
);
