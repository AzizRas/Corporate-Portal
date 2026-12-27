-- «Общий», отделы и внешние подразделения — группы: в них пишут все. Готовые папки «Группы» и «Каналы» создаются
-- каждому сотруднику один раз, поэтому исправляем уже созданные. Папки, где человек сам менял типы, не трогаем.
UPDATE chat_folders SET kinds='{group,company}' WHERE preset='group' AND kinds='{group}';
UPDATE chat_folders SET kinds='{channel}' WHERE preset='channel' AND kinds='{channel,company}';
