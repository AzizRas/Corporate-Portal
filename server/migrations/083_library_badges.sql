-- Значки уровней библиотеки (выдаются автоматически в syncBadges по баллам «Изучено»: 3 / 6 / 12 / 24)
INSERT INTO badges (id, icon, name_ru, name_uz, descr_ru, descr_uz, sort, auto, goal) VALUES
  ('lib1', '📖', 'Читатель',   'O‘quvchi',    'Библиотека: 3 балла за изученные материалы',  'Kutubxona: o‘rganilgan materiallar uchun 3 ball',  20, true, 1),
  ('lib2', '🧠', 'Знаток',     'Bilimdon',    'Библиотека: 6 баллов',                         'Kutubxona: 6 ball',                                 21, true, 1),
  ('lib3', '🎓', 'Эксперт',    'Mutaxassis',  'Библиотека: 12 баллов',                        'Kutubxona: 12 ball',                                22, true, 1),
  ('lib4', '🏅', 'Наставник',  'Ustoz',       'Библиотека: 24 балла',                         'Kutubxona: 24 ball',                                23, true, 1)
ON CONFLICT (id) DO NOTHING;
