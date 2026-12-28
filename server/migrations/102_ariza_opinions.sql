-- Мнение клиента о закрытой заявке: оператор звонит клиенту и отмечает «доволен» или «недоволен». На недовольство отвечает менеджер региона.
-- Каждый звонок — отдельная строка. Та же таблица есть в дашборде (его миграция 047), строки ходят через мост в обе стороны:
-- люди записаны логином («#id» сотрудника портала), номера портала чётные, дашборда — нечётные.
CREATE TABLE arizalar.opinions (
  id serial PRIMARY KEY, request_id bigint NOT NULL, happy boolean NOT NULL, note text NOT NULL DEFAULT '',
  login text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  reply text, replied_by text, replied_at timestamptz,
  CHECK (happy OR note <> '')
);
ALTER SEQUENCE arizalar.opinions_id_seq INCREMENT BY 2 RESTART WITH 2;
CREATE INDEX opinions_request ON arizalar.opinions(request_id, at DESC);
CREATE INDEX opinions_waiting ON arizalar.opinions(id) WHERE NOT happy AND replied_at IS NULL;
