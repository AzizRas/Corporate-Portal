-- Заявки: таблицы дашборда. Структура та же, чтобы правила подсчёта перенеслись без изменений; вместо таблицы managers — сотрудники портала (users).
SET LOCAL search_path = arizalar;

ALTER TABLE brands ADD COLUMN logo bytea, ADD COLUMN logo_at timestamptz;

CREATE TABLE filials (name text PRIMARY KEY, region_id int REFERENCES regions(id));

-- одна строка на заявку в день, только если что-то изменилось; состояние на день D — последняя строка с day <= D
CREATE TABLE history (
  request_id bigint NOT NULL, day date NOT NULL, received date NOT NULL, deadline date NOT NULL,
  kind text NOT NULL, status text NOT NULL, filial text NOT NULL REFERENCES filials(name), brand_id int NOT NULL REFERENCES brands(id),
  creator text NOT NULL DEFAULT '', closed date, delivery boolean,
  product text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '',
  PRIMARY KEY (request_id, day)
);
CREATE INDEX history_day ON history(day);

CREATE TABLE imports (
  id serial PRIMARY KEY, day date NOT NULL, at timestamptz NOT NULL DEFAULT now(), user_login text NOT NULL,
  total int NOT NULL, incoming int NOT NULL, closed int NOT NULL, open int NOT NULL, written int NOT NULL DEFAULT 0
);
CREATE INDEX imports_day ON imports(day);

-- телефон клиента не хранится: только необратимый код с секретным ключом (PHONE_KEY)
CREATE TABLE request_phones (request_id bigint NOT NULL, hash bytea NOT NULL, PRIMARY KEY (request_id, hash));
CREATE INDEX request_phones_hash ON request_phones(hash);

CREATE TABLE request_parts (
  id serial PRIMARY KEY, request_id bigint NOT NULL, name text NOT NULL, qty int NOT NULL CHECK (qty BETWEEN 1 AND 999), note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','notfound','ordered','arrived','given','cancelled')),
  user_id int REFERENCES public.users(id) ON DELETE SET NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL DEFAULT 'part' CHECK (kind IN ('part','firmware')), url text NOT NULL DEFAULT '', status_at timestamptz NOT NULL DEFAULT now(), reason text NOT NULL DEFAULT '',
  akt_status text NOT NULL DEFAULT '' CHECK (akt_status IN ('','accepted','ready','cancelled')), akt_reason text NOT NULL DEFAULT '', akt_by text, akt_at timestamptz, akt_new boolean NOT NULL DEFAULT false
);
CREATE INDEX request_parts_request ON request_parts(request_id);
CREATE TABLE part_photos (
  id serial PRIMARY KEY, part_id int NOT NULL REFERENCES request_parts(id) ON DELETE CASCADE, file text NOT NULL UNIQUE, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX part_photos_part ON part_photos(part_id);

CREATE TABLE eta_requests (
  id serial PRIMARY KEY, request_id bigint NOT NULL, requested_by text NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(), note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','answered')), answered_by text, user_id int REFERENCES public.users(id) ON DELETE SET NULL,
  answered_at timestamptz, promised_date date, reply_note text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'other' CHECK (category IN ('urgent','repeat','overdue','info','other')),
  reminded_at timestamptz, auto_reminded_at timestamptz, due_notified_at timestamptz, office_skip_at timestamptz, manager_skip_at timestamptz
);
CREATE INDEX eta_requests_request ON eta_requests(request_id, id DESC);
CREATE UNIQUE INDEX eta_requests_one_pending ON eta_requests(request_id) WHERE status='pending';
CREATE TABLE eta_comments (
  id serial PRIMARY KEY, eta_id int NOT NULL REFERENCES eta_requests(id) ON DELETE CASCADE, login text NOT NULL, author text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX eta_comments_eta ON eta_comments(eta_id, id);
CREATE TABLE eta_seen (eta_id int NOT NULL REFERENCES eta_requests(id) ON DELETE CASCADE, login text NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (eta_id, login));

CREATE TABLE drafts (
  id bigint PRIMARY KEY, created_at timestamptz NOT NULL, client_type text NOT NULL DEFAULT '', brand text NOT NULL DEFAULT '', product text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT '', status text NOT NULL DEFAULT '', amo_profile text NOT NULL DEFAULT '', amo_lead text NOT NULL DEFAULT '', registered date, sold date,
  description text NOT NULL DEFAULT '', converted boolean NOT NULL, request_id bigint, closed_at timestamptz, cancelled boolean NOT NULL, cancel_reason text NOT NULL DEFAULT '', comments jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE calls (brand text NOT NULL, uuid text NOT NULL, ext text NOT NULL, started timestamptz NOT NULL, talk int NOT NULL, outbound boolean NOT NULL, PRIMARY KEY (brand, uuid));
CREATE INDEX calls_started ON calls(started);
CREATE INDEX calls_ext ON calls(brand, ext, started);
CREATE TABLE operators (
  id serial PRIMARY KEY, brand text NOT NULL, ext text NOT NULL, name text NOT NULL, user_id int REFERENCES public.users(id) ON DELETE SET NULL,
  since date NOT NULL DEFAULT '2000-01-01', till date, CHECK (till IS NULL OR till >= since)
);
CREATE TABLE pbx_sync (brand text PRIMARY KEY, synced_to timestamptz NOT NULL);

CREATE TABLE feedback (
  id serial PRIMARY KEY, brand text NOT NULL, chat_id bigint, msg_id bigint, author bytea, points smallint NOT NULL, link text, body text NOT NULL, at timestamptz NOT NULL,
  removed boolean NOT NULL DEFAULT false, approved boolean NOT NULL DEFAULT true, UNIQUE (chat_id, msg_id)
);
CREATE INDEX feedback_at ON feedback(at);

CREATE TABLE yearly (
  id bigint PRIMARY KEY, received date NOT NULL, closed date, kind text NOT NULL, product text NOT NULL, brand text NOT NULL, model text NOT NULL, filial text NOT NULL, broken text NOT NULL
);
CREATE TABLE leader (one boolean PRIMARY KEY DEFAULT true CHECK (one), token text, uploaded_at timestamptz);
CREATE TABLE leader_requests (id bigint NOT NULL, received date NOT NULL, brand text NOT NULL, filial text, region text, uploaded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (brand, id));
CREATE TABLE leader_incoming (brand text NOT NULL, region text NOT NULL, day date NOT NULL, n int NOT NULL CHECK (n >= 0), uploaded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (brand, region, day));

CREATE TABLE audit (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), user_login text NOT NULL, action text NOT NULL, details text NOT NULL);

/* ----- перенос из дашборда ----- */
-- люди дашборда; user_id — кто это в портале (подтверждает администратор), повторное копирование его не трогает
CREATE TABLE source_users (login text PRIMARY KEY, role text NOT NULL, active boolean NOT NULL, manager text, brands text[] NOT NULL DEFAULT '{}', user_id int REFERENCES public.users(id) ON DELETE SET NULL);
CREATE TABLE source_managers (name text PRIMARY KEY, phone text NOT NULL, active boolean NOT NULL, regions text[] NOT NULL DEFAULT '{}', user_id int REFERENCES public.users(id) ON DELETE SET NULL);
-- final — портал стал основным: копирование поверх его данных больше не запускается
CREATE TABLE copy_runs (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), source_day date, rows jsonb NOT NULL, final boolean NOT NULL DEFAULT false);

-- запись о миграции портал делает в той же транзакции, в обычной схеме
SET LOCAL search_path TO DEFAULT;
