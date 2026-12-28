-- Причина «Другое»: что именно, словами сотрудника. У остальных причин и у старых записей пусто.
ALTER TABLE breaks ADD COLUMN note text NOT NULL DEFAULT '';
