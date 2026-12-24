-- Кто есть кто в заявках. В таблицах, перенесённых из дашборда, автор записан логином дашборда; сотрудник портала пишется как «#<id>».
-- Функции сводят оба вида к сотруднику портала: подтвердили соответствие (source_users.user_id) — прежние записи сразу стали его записями.
CREATE FUNCTION arizalar.who(key text) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN key ~ '^#[0-9]{1,9}$' THEN substr(key, 2)::int ELSE (SELECT s.user_id FROM arizalar.source_users s WHERE s.login = key) END $$;
CREATE FUNCTION arizalar.role_of(key text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT a.role FROM arizalar.access a WHERE a.user_id = arizalar.who(key)), (SELECT s.role FROM arizalar.source_users s WHERE s.login = key)) $$;
CREATE FUNCTION arizalar.name_of(key text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT u.name FROM public.users u WHERE u.id = arizalar.who(key)), (SELECT NULLIF(s.manager, '') FROM arizalar.source_users s WHERE s.login = key), key) $$;
