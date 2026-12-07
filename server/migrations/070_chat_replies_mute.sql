-- «Ответы», как в Telegram: кнопка внизу заглушает уведомления об ответах на свои комментарии.
ALTER TABLE users ADD COLUMN IF NOT EXISTS chat_replies_muted boolean NOT NULL DEFAULT false;
