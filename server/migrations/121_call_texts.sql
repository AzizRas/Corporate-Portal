-- Распознавание звонков на офисных компьютерах. Очередь своя: общую jobs разбирает сам сервер портала.
-- Ключ компьютера не хранится, только его sha256; отозванный остаётся в списке, чтобы было видно, кто распознавал.
CREATE TABLE call_workers (
  id serial PRIMARY KEY, name text NOT NULL, key_hash bytea NOT NULL UNIQUE,
  created_by int REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz, seen_at timestamptz, version text NOT NULL DEFAULT ''
);

-- Строка на звонок с разговором. lease — номер выдачи: ответ принимается только по нему, поэтому звонок, отданный другому компьютеру, старый не перезапишет.
-- words — [["слово", начало, конец], …], секунды от начала записи.
CREATE TABLE call_texts (
  brand text NOT NULL, uuid text NOT NULL, started timestamptz NOT NULL, talk int NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts int NOT NULL DEFAULT 0, run_after timestamptz NOT NULL DEFAULT now(),
  worker_id int REFERENCES call_workers(id) ON DELETE SET NULL, lease uuid, lease_until timestamptz,
  error text, lang text, words jsonb, audio_s real, work_s real, done_at timestamptz,
  PRIMARY KEY (brand, uuid)
);
CREATE INDEX call_texts_queue ON call_texts(started) WHERE status IN ('queued','running');
CREATE INDEX call_texts_done ON call_texts(done_at) WHERE status = 'done';
CREATE INDEX call_texts_failed ON call_texts(started) WHERE status = 'failed';
