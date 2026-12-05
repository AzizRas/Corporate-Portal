-- «Отправить как файл» (Telegram): фото и видео показываются файлом, без превью в ленте
ALTER TABLE chat_files ADD COLUMN as_doc boolean NOT NULL DEFAULT false;
