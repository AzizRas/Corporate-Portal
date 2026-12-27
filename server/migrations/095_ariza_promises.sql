-- Нарушенные обещания и повторные обращения по запросам срока (server/src/arizalar/eta.js, notices.ts).
-- Запрос остаётся одной строкой eta_requests, а здесь его история: каждая названная дата и каждое обращение клиента.
-- Пишут триггеры: ответы и запросы приходят и из портала, и из дашборда (мост), история должна быть полной в обоих случаях.
SET LOCAL search_path = arizalar;

CREATE TABLE eta_promises (
  id serial PRIMARY KEY, eta_id int NOT NULL REFERENCES eta_requests(id) ON DELETE CASCADE, request_id bigint NOT NULL,
  date date NOT NULL, note text NOT NULL DEFAULT '', login text, at timestamptz NOT NULL, UNIQUE (eta_id, at)
);
CREATE INDEX eta_promises_request ON eta_promises(request_id, at, id);
CREATE TABLE eta_asks (
  id serial PRIMARY KEY, eta_id int NOT NULL REFERENCES eta_requests(id) ON DELETE CASCADE, request_id bigint NOT NULL,
  login text NOT NULL, category text NOT NULL, note text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX eta_asks_eta ON eta_asks(eta_id, id);
CREATE INDEX eta_asks_request ON eta_asks(request_id);

-- когда сообщили о нарушенном обещании и когда — старшему менеджеру; новый ответ начинает отсчёт заново. Через мост не передаются
ALTER TABLE eta_requests ADD COLUMN broken_notified_at timestamptz, ADD COLUMN senior_notified_at timestamptz;

INSERT INTO eta_promises(eta_id, request_id, date, note, login, at)
  SELECT id, request_id, promised_date, reply_note, answered_by, answered_at FROM eta_requests WHERE status = 'answered' AND promised_date IS NOT NULL AND answered_at IS NOT NULL ORDER BY id;
INSERT INTO eta_asks(eta_id, request_id, login, category, note, at) SELECT id, request_id, requested_by, category, note, requested_at FROM eta_requests ORDER BY id;

CREATE FUNCTION eta_first_ask() RETURNS trigger LANGUAGE plpgsql SET search_path = arizalar AS $$
BEGIN
  INSERT INTO eta_asks(eta_id, request_id, login, category, note, at) VALUES (NEW.id, NEW.request_id, NEW.requested_by, NEW.category, NEW.note, NEW.requested_at);
  RETURN NULL;
END $$;
CREATE TRIGGER eta_first_ask AFTER INSERT ON eta_requests FOR EACH ROW EXECUTE FUNCTION eta_first_ask();

CREATE FUNCTION eta_promise() RETURNS trigger LANGUAGE plpgsql SET search_path = arizalar AS $$
BEGIN
  IF NEW.status = 'answered' AND NEW.promised_date IS NOT NULL AND NEW.answered_at IS NOT NULL THEN
    INSERT INTO eta_promises(eta_id, request_id, date, note, login, at) VALUES (NEW.id, NEW.request_id, NEW.promised_date, NEW.reply_note, NEW.answered_by, NEW.answered_at)
      ON CONFLICT (eta_id, at) DO UPDATE SET date = excluded.date, note = excluded.note, login = excluded.login;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER eta_promise AFTER INSERT OR UPDATE OF status, promised_date, reply_note, answered_by, answered_at ON eta_requests FOR EACH ROW EXECUTE FUNCTION eta_promise();

CREATE FUNCTION eta_new_answer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.due_notified_at := NULL; NEW.broken_notified_at := NULL; NEW.senior_notified_at := NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER eta_new_answer BEFORE UPDATE OF answered_at ON eta_requests FOR EACH ROW WHEN (NEW.answered_at IS DISTINCT FROM OLD.answered_at) EXECUTE FUNCTION eta_new_answer();

SET LOCAL search_path TO DEFAULT;
