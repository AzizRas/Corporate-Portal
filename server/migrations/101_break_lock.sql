-- Экран перерыва: личный PIN для «Я на месте», проверка возвращения контролёром, возражение «я не выходил».
CREATE TABLE break_pins (
  user_id int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE breaks
  ADD COLUMN check_state text CHECK (check_state IN ('pending','ok')),   -- вернулся по PIN: ждёт контролёра / подтверждён; NULL — проверка не нужна
  ADD COLUMN pin_fails smallint NOT NULL DEFAULT 0,                      -- счёт на сервере: обновление страницы попытки не возвращает
  ADD COLUMN objected_at timestamptz;
