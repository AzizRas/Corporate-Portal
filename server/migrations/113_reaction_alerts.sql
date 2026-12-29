-- Реакции на мои сообщения, как в Telegram: уведомление и ♥ у чата, пока автор не увидел. Прежние реакции считаются увиденными.
ALTER TABLE chat_reactions ADD COLUMN seen boolean NOT NULL DEFAULT true;
CREATE INDEX chat_reactions_unseen ON chat_reactions (message_id) WHERE NOT seen;
ALTER TABLE notify_prefs ADD COLUMN reactions boolean NOT NULL DEFAULT true;
