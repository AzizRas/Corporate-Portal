-- «Скрыть под спойлер» (Telegram): фото или видео размыто в ленте, пока по нему не нажмут
ALTER TABLE chat_files ADD COLUMN spoiler boolean NOT NULL DEFAULT false;
