-- Контролёр перерывов — роль человека (выдаёт администратор в «Управлении»), а не список в настройках раздела.
INSERT INTO user_roles(user_id, role)
  SELECT u.id, 'break_control' FROM settings s CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.value->'controllers')='array' THEN s.value->'controllers' ELSE '[]' END) x
    JOIN users u ON u.id::text = x WHERE s.key='breaks'
  ON CONFLICT DO NOTHING;
UPDATE settings SET value = value - 'controllers' WHERE key='breaks';
