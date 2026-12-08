-- Программа стажёра: 7 рабочих дней вместо 10. Уроки те же, в том же порядке — только плотнее по дням.
-- Меняется лишь то, что не правили в конструкторе: урок — по seed_key, название и события — если совпадают со старыми.
UPDATE lessons l SET day=m.day, sort=m.sort
  FROM courses c, (VALUES
  ('d1_crm',1,1),
  ('d1_fields',1,2),
  ('d1_phrases',1,3),
  ('d1_quiz',1,4),
  ('d2_safety',2,1),
  ('d2_quiz',2,2),
  ('d2_trainer',2,3),
  ('d3_warranty',2,4),
  ('d3_exc',2,5),
  ('d3_quiz',2,6),
  ('d4_model',3,1),
  ('d4_codes',3,2),
  ('d4_quiz',3,3),
  ('d5_trees',3,4),
  ('d5_task',3,5),
  ('d5_quiz',3,6),
  ('d6_deal',4,1),
  ('d6_close',4,2),
  ('d6_errors',4,3),
  ('d6_quiz',4,4),
  ('d7_listen',5,1),
  ('d7_trainer',5,2),
  ('d8_first',5,3),
  ('d8_hc_read',6,1),
  ('d8_hc_task',6,2),
  ('d9_quiz',6,3),
  ('d9_trainer',6,4),
  ('d10_exam',7,1),
  ('d10_ready',7,2),
  ('d10_clear',7,3)) AS m(key,day,sort)
 WHERE c.id=l.course_id AND c.is_default AND l.seed_key=m.key;

UPDATE courses SET title_ru='Новый оператор: 7 рабочих дней', title_uz='Yangi operator: 7 ish kuni'
 WHERE is_default AND title_ru='Новый оператор: 10 рабочих дней';

UPDATE course_events e SET day=m.new_day
  FROM courses c, (VALUES
  ('msg',5,'Половина пути пройдена',4),
  ('meet',5,'Промежуточная проверка',4),
  ('meet',10,'Решение о допуске на линию',7)) AS m(kind,old_day,title,new_day)
 WHERE c.id=e.course_id AND c.is_default AND e.kind=m.kind AND e.day=m.old_day AND e.title_ru=m.title;
