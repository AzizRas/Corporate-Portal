-- Праздничное поздравление на весь экран: кто его уже закрыл (один раз на человека, на любом устройстве)
CREATE TABLE greetings_seen (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
