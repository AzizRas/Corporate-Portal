-- Размер фото и крошечная размытая копия (data:image/webp): место под снимок занято до загрузки, лента не прыгает.
-- У старых фото заполняется при первом показе.
ALTER TABLE chat_files ADD COLUMN w int, ADD COLUMN h int, ADD COLUMN mini text;
