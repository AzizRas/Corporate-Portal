-- Ответ на часть текста, как в Telegram: выделенный фрагмент исходного сообщения
ALTER TABLE chat_messages ADD COLUMN reply_quote text;
ALTER TABLE chat_scheduled ADD COLUMN reply_quote text;
