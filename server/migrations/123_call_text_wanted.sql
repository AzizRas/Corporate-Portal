-- Звонок, открытый контролёром, распознаётся раньше остальных: wanted_at — когда его открыли.
ALTER TABLE call_texts ADD COLUMN wanted_at timestamptz;
DROP INDEX call_texts_queue;
CREATE INDEX call_texts_queue ON call_texts(wanted_at DESC NULLS LAST, started) WHERE status IN ('queued','running');
