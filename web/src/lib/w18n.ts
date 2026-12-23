// Тексты волн A–E: меню по группам, поиск, центр уведомлений, ЗП в профиле, структура, чат, ИИ, обучение портала. Узбекский — латиница (перевод проверить носителем).
import { app } from './state.svelte';
const ru: Record<string, string> = {
  // кнопка «Отпуска» на странице команды и оценки ответов ИИ (подписи меню — ниже: n2_*, hs_*, i2_*, m_*, ai_*, mt_*)
  af_helpful: 'Полезно', af_not: 'Не помогло', af_thanks: 'Спасибо за оценку',
  // уведомления
  nt_today: 'Сегодня', nt_earlier: 'Раньше', nt_mark: 'Отметить прочитанным', nt_chat_unread: 'Непрочитанные сообщения', nt_close: 'Закрыть', nt_unread_n: 'Новых: {n}',
  // поиск
  sr_cands: 'Кандидаты', sr_open: 'Поиск', sr_ph: 'Поиск по порталу: база знаний, тесты, люди, чаты…', sr_sections: 'Разделы', sr_kb: 'База знаний', sr_tests: 'Тесты', sr_library: 'Библиотека', sr_people: 'Люди', sr_chats: 'Чаты',
  sr_none: 'Ничего не найдено', sr_ask: 'Спросить ИИ по базе знаний', sr_ask_hint: 'Нажмите Enter, чтобы спросить ИИ', sr_asking: 'Ищу ответ в базе знаний…', sr_answer: 'Ответ ИИ', sr_sources: 'Источники',
  sr_to_leader: 'Задать вопрос руководителю', sr_sent: 'Вопрос передан руководителю. Ответ вы увидите в «Заявках».', sr_ai_off: 'ИИ сейчас не подключён.', sr_err: 'Ошибка ИИ',
  sr_hint: 'Ctrl+K', sr_hint_keys: '↑↓ — выбор, Enter — открыть, Esc — закрыть', sr_person: 'Сотрудник', sr_msg_in: 'в канале',
  // ЗП
  pz_hidden: 'Суммы скрыты. Нажмите «Показать» — каждый просмотр записывается в журнал.', pz_show: 'Показать', pz_hide: 'Скрыть', pz_auto: 'скроются через {n} с', pz_load: 'Загрузка…',
  // справка
  hp_title: 'Как пользоваться порталом', hp_sub: 'Короткие инструкции по разделам',
  // отчёты
  // обучение пользованию порталом
  tr_next: 'Далее', tr_back: 'Назад', tr_skip: 'Пропустить тур', tr_done: 'Готово', tr_got: 'Понятно', tr_step: 'Шаг {i} из {n}', tr_more_hint: 'На телефоне этот пункт — в разделе «Ещё».', tr_restart: 'Пройти тур по порталу заново', tr_restart_hint: 'Короткий тур покажет главные разделы именно для вашей роли.',
  ld_title: 'Моя нагрузка', ld_low: 'низкая', ld_mid: 'средняя', ld_high: 'высокая', ld_tips: 'Что можно сделать:', ld_note: 'Видите вы и ваш руководитель. Это ориентир, а не оценка.', ldr_overtime: 'Задерживались после смены: {n} раз за 2 недели', ldr_no_days_off: 'Дней подряд без выходных: {n}', ldr_no_vacation: 'Последний отпуск был {n} мес. назад', ldr_skipped_breaks: 'Пропущено пауз: {n}%', ldr_night: 'Заходили в портал ночью: {n} раз за 2 недели', ldr_questions_up: 'Вопросов к помощнику стало больше: {n}', ldt_finish_on_time: 'Заканчивайте смену вовремя, а затянувшиеся задачи обсудите с руководителем.', ldt_take_day_off: 'Возьмите выходной: в графике можно попросить любой день.', ldt_plan_vacation: 'Запланируйте отпуск вместе с руководителем.', ldt_take_breaks: 'Не пропускайте паузы: пара минут снимает усталость.', ldt_stop_night: 'Отложите дела на утро: ночная работа в портале копит усталость.', ldt_ask_mentor: 'Много вопросов? Спросите наставника или руководителя.', dn_title: 'Плотность интерфейса', dn_normal: 'Обычная', dn_compact: 'Компактная', dn_hint: 'Компактная вмещает больше строк в таблицах и графике. По умолчанию она включена у операторов и рекрутёров.', lo_others: 'Выйти на других устройствах', lo_others_hint: 'Закроет вход на телефонах и компьютерах, где вы заходили раньше. Этот сеанс останется.', lo_done: 'Закрыто сеансов: {n}', tm_path_empty: 'Пока нет данных о готовности', tm_path_hint: 'Появятся, когда сотрудники выберут цель в разделе «Карьера» и пройдут оценки.', hp_how: 'Как это сделать', hp_show: 'Показать на экране', hp_all: 'Все инструкции', hp_ask_ph: 'Спросите: например, «как попросить выходной»', hp_ask: 'Найти', hp_none: 'Подходящей инструкции не нашлось. Попробуйте поиск Ctrl+K или задайте вопрос руководителю.', hp_ask_leader: 'Задать вопрос или предложить',
  hp_topics: 'Инструкции по разделам', hp_search_ph: 'Найти инструкцию…', hp_ai_note: 'Ответ ИИ', hp_q_title: 'Спросить, как что-то сделать', hp_where: 'Где найти',
  ck_title: 'Первые шаги', ck_hide: 'Скрыть', ck_done_all: 'Всё готово — вы освоились в портале!', ck_n: '{d} из {n}',
  ck_profile: 'Добавьте фото или статус', ck_chat: 'Напишите в чат', ck_lesson: 'Пройдите первый урок', ck_test: 'Пройдите первый тест', ck_schedule: 'Посмотрите график', ck_search: 'Попробуйте поиск (Ctrl+K)', ck_kb: 'Загляните в базу знаний',
  ck_panel: 'Откройте панель команды', ck_task: 'Поставьте задачу сотруднику', ck_assistant: 'Разберите ситуацию в «Школе руководителя»', ck_queue: 'Загляните во «Входящие»', ck_structure: 'Откройте структуру компании', ck_admin: 'Загляните в «Управление»', ck_editor: 'Попробуйте ИИ-редактор', ck_training: 'Откройте обучение',
  ts_title: 'Обучение порталу: где застревают', ts_started: 'начали', ts_done: 'прошли', ts_skipped: 'пропустили', ts_restarts: 'повторов', ts_reached: 'дошли', ts_skip_here: 'пропустили здесь', ts_pages: 'Какие разделы открывают', ts_misses: 'Вопросы «как сделать», на которые нет инструкции', ts_none: 'Данных пока нет', ts_users: 'Сотрудников', ts_pending: 'ещё не проходили',
  // чат
  ch_err: 'Не получилось. Попробуйте ещё раз.',
  np_title: 'Уведомления', np_chat: 'Считать новые сообщения чата', np_mentions: 'Упоминания и ответы', np_news: 'Объявления', np_quiet: 'Тихие часы: без всплывающих уведомлений', np_from: 'С', np_to: 'До', np_saved: 'Сохранено', np_off: 'Выключить', np_hint: 'Счётчик на значке остаётся. Отдельный чат можно отключить в его меню.',
  // структура
  o_title: 'Структура компании', o_sub: 'Руководитель → отдел → подотдел → группа → сотрудник → стажёр', o_tab_tree: 'Структура', o_tab_archive: 'Архив', o_tab_log: 'Журнал', o_tab_deleg: 'Замещение',
  o_k_root: 'Руководитель', o_k_dept: 'Отдел', o_k_subdept: 'Подотдел', o_k_group: 'Группа', o_k_external: 'Внешнее подразделение',
  o_add: 'Добавить', o_add_in: 'Добавить внутрь', o_edit: 'Изменить', o_head: 'Руководитель узла', o_no_head: 'не назначен', o_delete: 'Удалить', o_name_ru: 'Название (рус.)', o_name_uz: 'Название (узб.)', o_kind: 'Тип',
  o_allowed: 'Доступные разделы', o_move_hint: 'Админ: перетащите узел на другой, чтобы перенести его вместе с людьми.', o_not_empty: 'Нельзя удалить: внутри есть люди или узлы.', o_people: 'Сотрудники',
  o_people_none: 'В узле пока никого', o_no_access: 'Список сотрудников этого узла вам недоступен.', o_total: 'всего', o_direct: 'в узле', o_external_note: 'Внешнее подразделение: видит только разрешённые разделы, без ЗП и внутренних новостей.',
  o_s_chat: 'Чат', o_s_training: 'Обучение', o_s_tests: 'Тесты', o_s_library: 'Библиотека', o_s_kb: 'База знаний', o_s_schedule: 'График', o_s_news: 'Новости',
  o_e_intern: 'Стажёр', o_e_retraining: 'На повторном обучении', o_e_staff: 'В штате', o_on_leave: 'в отпуске / на больничном', o_pending_tr: 'перевод с {d}',
  o_a_transfer: 'Перевести', o_a_staff: 'В штат', o_a_leave: 'Отпуск', o_a_dismiss: 'Уволить', o_pick: 'Выберите…',
  o_transfer_to: 'В какой узел', o_transfer_date: 'С даты', o_transfer_note: 'Права и чат-группы обновятся с этой даты. Пустая дата — сразу.', o_leave_kind: 'Вид', o_vacation: 'Отпуск', o_sick: 'Больничный', o_from: 'С', o_to: 'По',
  o_deputy: 'Заместитель (получит права на срок)', o_none: 'нет', o_leave_note: 'Отпуск и больничный не считаются пропуском и не дают сигналов выгорания.', o_reason: 'Причина увольнения',
  o_exit_t: 'Выходное интервью (по желанию)', o_exit_hint: 'Короткий разговор при уходе: ответы видит администратор в архиве. Причины ухода помогают удерживать людей.', o_exit_q1: 'Что нравилось в работе?', o_exit_q2: 'Что стало причиной ухода?', o_exit_q3: 'Что стоит изменить?', o_exit_q4: 'Хотели бы вернуться?',
  o_dismiss_warn: 'Доступ закроется сразу, сессии завершатся, фото прихода и профиля будут удалены, руководство узлами снимется.', o_confirm: 'Подтвердить', o_cancel: 'Отмена', o_save: 'Сохранить',
  o_arch_none: 'Архив пуст', o_dismissed: 'Уволен', o_reason_l: 'Причина', o_restore: 'Восстановить', o_restored_pw: 'Восстановлен. Временный пароль (показывается один раз):', o_delete_person: 'Удалить навсегда',
  o_delete_hint: 'Это необратимо. Введите имя сотрудника, чтобы подтвердить:', o_log_none: 'Журнал пуст',
  o_export: 'Экспорт в Excel', o_import: 'Импорт из Excel', o_import_check: 'Проверить файл', o_import_apply: 'Применить', o_import_sum: 'Новых узлов: {n}, новых сотрудников: {u}, обновлений: {up}',
  o_import_pw: 'Временные пароли новых сотрудников (показываются один раз):', o_import_err: 'Ошибки в файле', o_import_hint: 'Файл — как в экспорте: листы «Структура» и «Сотрудники».',
  o_deleg_title: 'Замещение', o_deleg_hint: 'На срок отпуска заместитель получает ваши права и видит вашу ветку.', o_deleg_to: 'Кому', o_deleg_add: 'Делегировать', o_deleg_none: 'Активных замещений нет', o_acting: 'Вы замещаете руководителя',
  o_err: 'Не получилось. Проверьте данные.', o_err_level: 'Такой узел сюда не вкладывается.', o_err_cycle: 'Нельзя перенести узел внутрь самого себя.', o_drop_bad: 'Сюда нельзя',
  // окно-помощник оператора
  ac_title: 'Спросить ИИ', ac_hello: 'Опишите вопрос клиента или свой. Я посмотрю в базе знаний; если там нет — предложу готовый ответ и передам вопрос руководителю.', ac_ph: 'Вопрос или ситуация…', ac_send: 'Отправить',
  ac_from_kb: 'Из базы знаний', ac_general: 'Не из базы компании — проверьте', ac_reply: 'Готовый ответ клиенту', ac_copy: 'Скопировать', ac_copied: 'Скопировано', ac_busy: 'Ищу ответ…',
  ac_none: 'Точного ответа не нашлось.', ac_queued: 'Вопрос сохранён и передан руководителю — он ответит и дополнит базу.', ac_queued_dup: 'Такой вопрос уже ждёт ответа руководителя — мы учли ещё один голос.',
  ac_limit: 'Дневной лимит вопросов к ИИ исчерпан.', ac_err: 'Не получилось. Попробуйте ещё раз.', ac_priv: 'Телефоны и номера клиентов в ИИ не передаются.',
  ac_ai_wait: 'ИИ готовит ответ', ac_from_data: 'По данным портала', ac_data: 'Данные портала', ac_you: 'Вы', ac_head: 'руководитель', ac_books: 'книг за 90 дн.:', ac_other: 'материалов:', ac_now: 'читает сейчас:', ac_act: 'активность 14 дн.:', ac_breaks: 'перерывы (сделано/пропущено):', ac_lib: 'Можно почитать',
  ac_summary: 'В зоне {n} чел.; читали за 90 дней: {r}; не читали: {z}; в среднем {a} на человека.', ac_denied: 'Показатели сотрудников видят только они сами, их прямой руководитель и HR. Спросите у своего руководителя.',
  tg_reads_a_lot: 'читает много', tg_reads_little: 'не читает', tg_overload: 'признаки перегрузки', tg_mood_down: 'настроение снижается', tg_talk: 'стоит поговорить', tg_inactive: 'давно не заходил', tg_overdue: 'просрочены задачи', tg_late: 'опоздания', tg_test_waiting: 'ждёт тест',
  // меню по кругам «я → моя команда → компания»: разделы, подзаголовки «для кого», вкладки, режим «Управление», карточка внизу колонки, «Нет доступа», нижняя панель (ТЗ №4, A1/A5, E1)
  n2_home: 'Главная', n2_chat: 'Чаты', n2_team: 'Моя команда', n2_work: 'Моя работа', n2_learn: 'Обучение', n2_grow: 'Рост', n2_company: 'Компания',
  hs_home: 'Что сделать сегодня', hs_chat: 'Личные, группы и каналы', hs_team: 'Ваши люди: кто на месте, что согласовать, новички, обучение и рост', hs_work: 'Смена, заявки и зарплата',
  hs_learn: 'Что нужно знать и уметь для работы: назначает компания, есть срок и зачёт', hs_grow: 'Куда расти дальше: цели, встречи 1:1, оценка 360° и карьера — вместе с руководителем', hs_company: 'Новости, люди, база знаний и опросы',
  ut_quick: 'Быстрый доступ', ut_more: 'Помощь, язык и выход', ut_below: 'Ниже есть ещё пункты', tm_give: 'Поручить',
  i2_today: 'Сегодня', i2_inbox: 'Входящие', i2_chat: 'Чаты', i2_team: 'Обзор', i2_team_schedule: 'График и отпуска', i2_team_newbies: 'Обучение команды', i2_team_learning: 'Тесты команды', i2_team_growth: 'Рост команды', i2_team_tasks: 'Поручения', i2_team_hire: 'Приём на работу',
  i2_schedule: 'График', i2_requests: 'Заявки', i2_pay: 'Зарплата и KPI', i2_start: 'Мой старт', i2_dept_courses: 'Курсы отдела', i2_courses: 'Курсы', i2_reference: 'Справочник', i2_trainer: 'Тренажёр', i2_tests: 'Проверка знаний', i2_library: 'Библиотека', i2_lead_school: 'Школа руководителя',
  i2_path: 'Карьера', i2_talks: 'Встречи и цели', i2_reviews: 'Оценка 360°', i2_self: 'Самопознание', i2_advisor: 'ИИ-советник', i2_news: 'Новости', i2_people: 'Люди', i2_kb: 'База знаний', i2_assist: 'Помощник оператора', i2_surveys: 'Опросы',
  i2_profile: 'Профиль', i2_settings: 'Настройки', i2_help: 'Помощь',
  m_staff: 'Кадры', m_hire: 'Найм', m_talent: 'Оценка и рост', m_learn: 'Курсы и тесты', m_content: 'Контент', m_pay: 'Зарплата', m_system: 'Система',
  ai_a_users: 'Учёт сотрудников', ai_a_org: 'Структура', ai_a_onboarding: 'Адаптация', ai_a_leaves: 'Отпуска и календарь', ai_a_attendance: 'Учёт прихода', ai_a_offboarding: 'Увольнения', ai_a_analytics: 'Аналитика',
  ai_h_vac: 'Вакансии', ai_h_people: 'Кандидаты', ai_h_req: 'Заявки на подбор', ai_h_cal: 'Собеседования', ai_h_rep: 'Отчёты по найму', ai_h_cfg: 'Настройки найма',
  ai_a_reviews: 'Циклы 360°', ai_a_reserve: 'Резерв и 9-box', ai_a_growth: 'Модель роста', ai_a_training: 'Курсы и уроки', ai_a_tests: 'Тесты и опросы',
  ai_a_kb: 'База знаний', ai_a_wiki: 'Источники базы', ai_a_assist: 'Помощник оператора', ai_a_questions: 'Вопросы сотрудников', ai_a_editor: 'ИИ-редактор', ai_a_stickers: 'Стикеры',
  ai_a_payroll: 'Расчёт и KPI', ai_a_requests: 'Вопросы по зарплате', ai_a_access: 'Доступ к разделам', ai_a_security: 'Безопасность и чат', ai_a_ai: 'ИИ', ai_a_decide: 'Решения ИИ (Jev)', ai_a_wellness: 'Напоминания о паузах', ai_a_usage: 'Использование портала', ai_a_audit: 'Журнал действий',
  am_enter: 'Управление', am_back: '← Вернуться в портал', ut_profile_settings: 'Профиль и настройки', ut_help: 'Помощь', ut_logout: 'Выйти',
  na_title: 'Нет доступа', na_text: 'Этот раздел для другой роли. Если он нужен вам для работы, обратитесь к руководителю или в HR.', na_home: 'На главную',
  no_node: 'В структуре вы не указаны руководителем узла — обратитесь в HR',
  mt_home: 'Главная', mt_chat: 'Чаты', mt_schedule: 'График', mt_learn: 'Обучение', mt_start: 'Мой старт', mt_team: 'Команда', mt_inbox: 'Входящие', mt_people: 'Люди', mt_manage: 'Управление', mt_news: 'Новости', mt_kb: 'База знаний', mt_help: 'Помощь', mt_more: 'Ещё',
  // роли словами: в Профиле и в «Учёте сотрудников» роль не выводится кодом (E6); employee — «Сотрудник», а не «Оператор»
  role_employee: 'Сотрудник', role_newbie: 'Новичок', role_senior: 'Старший оператор', role_mentor: 'Наставник', role_manager: 'Руководитель группы', role_head: 'Руководитель отдела',
  role_hr: 'HR', role_recruiter: 'Рекрутёр', role_accountant: 'Бухгалтерия', role_editor: 'Редактор базы знаний', role_admin: 'Администратор',
};
const uz: Record<string, string> = {
  af_helpful: 'Foydali', af_not: 'Yordam bermadi', af_thanks: 'Bahoyingiz uchun rahmat',
  nt_today: 'Bugun', nt_earlier: 'Avvalroq', nt_mark: 'O‘qilgan deb belgilash', nt_chat_unread: 'O‘qilmagan xabarlar', nt_close: 'Yopish', nt_unread_n: 'Yangi: {n}',
  sr_cands: 'Nomzodlar', sr_open: 'Qidiruv', sr_ph: 'Portal bo‘yicha qidiruv: bilimlar bazasi, testlar, odamlar, chatlar…', sr_sections: 'Bo‘limlar', sr_kb: 'Bilimlar bazasi', sr_tests: 'Testlar', sr_library: 'Kutubxona', sr_people: 'Odamlar', sr_chats: 'Chatlar',
  sr_none: 'Hech narsa topilmadi', sr_ask: 'Bilimlar bazasi bo‘yicha AIdan so‘rash', sr_ask_hint: 'AIdan so‘rash uchun Enter bosing', sr_asking: 'Bilimlar bazasidan javob qidiryapman…', sr_answer: 'AI javobi', sr_sources: 'Manbalar',
  sr_to_leader: 'Rahbarga savol berish', sr_sent: 'Savol rahbarga yuborildi. Javobni «Arizalar»da ko‘rasiz.', sr_ai_off: 'AI hozir ulanmagan.', sr_err: 'AI xatosi',
  sr_hint: 'Ctrl+K', sr_hint_keys: '↑↓ — tanlash, Enter — ochish, Esc — yopish', sr_person: 'Xodim', sr_msg_in: 'kanalda',
  pz_hidden: 'Summalar yashirilgan. «Ko‘rsatish»ni bosing — har bir ko‘rish jurnalga yoziladi.', pz_show: 'Ko‘rsatish', pz_hide: 'Yashirish', pz_auto: '{n} soniyadan keyin yashiriladi', pz_load: 'Yuklanmoqda…',
  hp_title: 'Portaldan foydalanish', hp_sub: 'Bo‘limlar bo‘yicha qisqa yo‘riqnomalar',
  tr_next: 'Keyingi', tr_back: 'Orqaga', tr_skip: 'Turni o‘tkazib yuborish', tr_done: 'Tayyor', tr_got: 'Tushunarli', tr_step: '{i}-qadam, jami {n}', tr_more_hint: 'Telefonda bu band «Yana» bo‘limida.', tr_restart: 'Portal turini qayta ko‘rish', tr_restart_hint: 'Qisqa tur aynan sizning rolingiz uchun asosiy bo‘limlarni ko‘rsatadi.',
  tm_path_empty: 'Tayyorlik bo‘yicha ma’lumot hali yo‘q', tm_path_hint: 'Xodimlar «Martaba» bo‘limida maqsad tanlab, baholashdan o‘tgach paydo bo‘ladi.', ld_title: 'Mening yuklamam', ld_low: 'past', ld_mid: 'o‘rtacha', ld_high: 'yuqori', ld_tips: 'Nima qilish mumkin:', ld_note: 'Siz va rahbaringiz ko‘radi. Bu mo‘ljal, baho emas.', ldr_overtime: 'Smenadan keyin qolish: 2 haftada {n} marta', ldr_no_days_off: 'Dam olmasdan ketma-ket kunlar: {n}', ldr_no_vacation: 'Oxirgi ta’til {n} oy oldin bo‘lgan', ldr_skipped_breaks: 'O‘tkazib yuborilgan tanaffuslar: {n}%', ldr_night: 'Portalga tunda kirish: 2 haftada {n} marta', ldr_questions_up: 'Yordamchiga savollar ko‘paydi: {n}', ldt_finish_on_time: 'Smenani o‘z vaqtida tugating, cho‘zilgan vazifalarni rahbar bilan muhokama qiling.', ldt_take_day_off: 'Dam olish kunini oling: jadvalda istalgan kunni so‘rash mumkin.', ldt_plan_vacation: 'Ta’tilni rahbar bilan birga rejalashtiring.', ldt_take_breaks: 'Tanaffuslarni o‘tkazib yubormang: bir necha daqiqa charchoqni olib tashlaydi.', ldt_stop_night: 'Ishni ertalabga qoldiring: tunda ishlash charchoqni to‘playdi.', ldt_ask_mentor: 'Savollar ko‘pmi? Murabbiy yoki rahbardan so‘rang.', dn_title: 'Interfeys zichligi', dn_normal: 'Oddiy', dn_compact: 'Ixcham', dn_hint: 'Ixcham ko‘rinish jadval va grafikda ko‘proq qator sig‘diradi. Odatda operatorlar va rekruterlarda yoqilgan.', lo_others: 'Boshqa qurilmalardan chiqish', lo_others_hint: 'Avval kirgan telefon va kompyuterlardagi seanslar yopiladi. Joriy seans qoladi.', lo_done: 'Yopilgan seanslar: {n}', hp_how: 'Buni qanday qilish kerak', hp_show: 'Ekranda ko‘rsatish', hp_all: 'Barcha yo‘riqnomalar', hp_ask_ph: 'So‘rang: masalan, «dam olishni qanday so‘rash»', hp_ask: 'Topish', hp_none: 'Mos yo‘riqnoma topilmadi. Ctrl+K qidiruvini sinab ko‘ring yoki rahbarga savol bering.', hp_ask_leader: 'Savol berish yoki taklif qilish',
  hp_topics: 'Bo‘limlar bo‘yicha yo‘riqnomalar', hp_search_ph: 'Yo‘riqnoma topish…', hp_ai_note: 'AI javobi', hp_q_title: 'Nimanidir qanday qilishni so‘rash', hp_where: 'Qayerdan topish',
  ck_title: 'Birinchi qadamlar', ck_hide: 'Yashirish', ck_done_all: 'Hammasi tayyor — siz portalga o‘rganib oldingiz!', ck_n: '{n} tadan {d}',
  ck_profile: 'Rasm yoki holat qo‘shing', ck_chat: 'Chatga yozing', ck_lesson: 'Birinchi darsdan o‘ting', ck_test: 'Birinchi testdan o‘ting', ck_schedule: 'Jadvalni ko‘ring', ck_search: 'Qidiruvni sinab ko‘ring (Ctrl+K)', ck_kb: 'Bilimlar bazasiga qarang',
  ck_panel: 'Jamoa panelini oching', ck_task: 'Xodimga vazifa qo‘ying', ck_assistant: '«Rahbarlar maktabi»da vaziyatni tahlil qiling', ck_queue: '«Kiruvchi»ga qarang', ck_structure: 'Kompaniya tuzilmasini oching', ck_admin: '«Boshqaruv»ga qarang', ck_editor: 'AI-muharrirni sinab ko‘ring', ck_training: 'O‘qishni oching',
  ts_title: 'Portalni o‘rgatish: qayerda to‘xtab qolishadi', ts_started: 'boshladi', ts_done: 'tugatdi', ts_skipped: 'o‘tkazib yubordi', ts_restarts: 'takrorlash', ts_reached: 'yetib keldi', ts_skip_here: 'shu yerda o‘tkazib yubordi', ts_pages: 'Qaysi bo‘limlarni ochishadi', ts_misses: 'Yo‘riqnomasi yo‘q «qanday qilish» savollari', ts_none: 'Hozircha ma’lumot yo‘q', ts_users: 'Xodimlar', ts_pending: 'hali o‘tmagan',
  ch_err: 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.',
  np_title: 'Bildirishnomalar', np_chat: 'Chatdagi yangi xabarlarni hisoblash', np_mentions: 'Belgilashlar va javoblar', np_news: 'E’lonlar', np_quiet: 'Tinch soatlar: qalqib chiquvchi bildirishnomalarsiz', np_from: 'Dan', np_to: 'Gacha', np_saved: 'Saqlandi', np_off: 'O‘chirish', np_hint: 'Belgidagi hisoblagich qoladi. Alohida chatni uning menyusida o‘chirish mumkin.',
  o_title: 'Kompaniya tuzilmasi', o_sub: 'Rahbar → bo‘lim → ichki bo‘lim → guruh → xodim → stajyor', o_tab_tree: 'Tuzilma', o_tab_archive: 'Arxiv', o_tab_log: 'Jurnal', o_tab_deleg: 'O‘rinbosarlik',
  o_k_root: 'Rahbar', o_k_dept: 'Bo‘lim', o_k_subdept: 'Ichki bo‘lim', o_k_group: 'Guruh', o_k_external: 'Tashqi bo‘linma',
  o_add: 'Qo‘shish', o_add_in: 'Ichiga qo‘shish', o_edit: 'O‘zgartirish', o_head: 'Bo‘linma rahbari', o_no_head: 'tayinlanmagan', o_delete: 'O‘chirish', o_name_ru: 'Nomi (rus.)', o_name_uz: 'Nomi (o‘zb.)', o_kind: 'Turi',
  o_allowed: 'Ochiq bo‘limlar', o_move_hint: 'Admin: bo‘linmani odamlari bilan ko‘chirish uchun boshqasiga sudrab olib boring.', o_not_empty: 'O‘chirib bo‘lmaydi: ichida odamlar yoki bo‘linmalar bor.', o_people: 'Xodimlar',
  o_people_none: 'Bo‘linmada hozircha hech kim yo‘q', o_no_access: 'Bu bo‘linma xodimlari ro‘yxati siz uchun yopiq.', o_total: 'jami', o_direct: 'bo‘linmada', o_external_note: 'Tashqi bo‘linma: faqat ruxsat etilgan bo‘limlarni ko‘radi, maosh va ichki yangiliklarsiz.',
  o_s_chat: 'Chat', o_s_training: 'O‘qish', o_s_tests: 'Testlar', o_s_library: 'Kutubxona', o_s_kb: 'Bilimlar bazasi', o_s_schedule: 'Jadval', o_s_news: 'Yangiliklar',
  o_e_intern: 'Stajyor', o_e_retraining: 'Qayta o‘qishda', o_e_staff: 'Shtatda', o_on_leave: 'ta’tilda / kasallik varaqasida', o_pending_tr: '{d} dan ko‘chirish',
  o_a_transfer: 'Ko‘chirish', o_a_staff: 'Shtatga', o_a_leave: 'Ta’til', o_a_dismiss: 'Ishdan bo‘shatish', o_pick: 'Tanlang…',
  o_transfer_to: 'Qaysi bo‘linmaga', o_transfer_date: 'Sanadan', o_transfer_note: 'Huquqlar va chat guruhlari shu sanadan yangilanadi. Sana bo‘sh — darhol.', o_leave_kind: 'Turi', o_vacation: 'Ta’til', o_sick: 'Kasallik varaqasi', o_from: 'Dan', o_to: 'Gacha',
  o_deputy: 'O‘rinbosar (muddatga huquq oladi)', o_none: 'yo‘q', o_leave_note: 'Ta’til va kasallik varaqasi qoldirish hisoblanmaydi va charchash signalini bermaydi.', o_reason: 'Ishdan bo‘shatish sababi',
  o_exit_t: 'Ishdan ketish suhbati (ixtiyoriy)', o_exit_hint: 'Ketayotganda qisqa suhbat: javoblarni administrator arxivda ko‘radi. Ketish sabablari odamlarni ushlab qolishga yordam beradi.', o_exit_q1: 'Ishda nima yoqardi?', o_exit_q2: 'Ketishga nima sabab bo‘ldi?', o_exit_q3: 'Nimani o‘zgartirish kerak?', o_exit_q4: 'Qaytishni xohlarmidingiz?',
  o_dismiss_warn: 'Kirish darhol yopiladi, seanslar tugatiladi, kelish va profil rasmlari o‘chiriladi, bo‘linma rahbarligi olinadi.', o_confirm: 'Tasdiqlash', o_cancel: 'Bekor qilish', o_save: 'Saqlash',
  o_arch_none: 'Arxiv bo‘sh', o_dismissed: 'Bo‘shatilgan', o_reason_l: 'Sabab', o_restore: 'Tiklash', o_restored_pw: 'Tiklandi. Vaqtinchalik parol (bir marta ko‘rsatiladi):', o_delete_person: 'Butunlay o‘chirish',
  o_delete_hint: 'Bu qaytarib bo‘lmaydi. Tasdiqlash uchun xodim ismini kiriting:', o_log_none: 'Jurnal bo‘sh',
  o_export: 'Excelga eksport', o_import: 'Exceldan import', o_import_check: 'Faylni tekshirish', o_import_apply: 'Qo‘llash', o_import_sum: 'Yangi bo‘linmalar: {n}, yangi xodimlar: {u}, yangilanishlar: {up}',
  o_import_pw: 'Yangi xodimlarning vaqtinchalik parollari (bir marta ko‘rsatiladi):', o_import_err: 'Fayldagi xatolar', o_import_hint: 'Fayl eksportdagidek: «Tuzilma» va «Xodimlar» varaqlari.',
  o_deleg_title: 'O‘rinbosarlik', o_deleg_hint: 'Ta’til muddatiga o‘rinbosar sizning huquqlaringizni oladi va shoxobchangizni ko‘radi.', o_deleg_to: 'Kimga', o_deleg_add: 'Topshirish', o_deleg_none: 'Faol o‘rinbosarliklar yo‘q', o_acting: 'Siz rahbar o‘rnini bosyapsiz',
  o_err: 'Bajarib bo‘lmadi. Ma’lumotlarni tekshiring.', o_err_level: 'Bunday bo‘linma bu yerga qo‘yilmaydi.', o_err_cycle: 'Bo‘linmani o‘z ichiga ko‘chirib bo‘lmaydi.', o_drop_bad: 'Bu yerga mumkin emas',
  ac_title: 'AI’dan so‘rash', ac_hello: 'Mijoz yoki o‘z savolingizni yozing. Bilimlar bazasidan qidiraman; topilmasa — tayyor javob taklif qilib, savolni rahbarga yuboraman.', ac_ph: 'Savol yoki vaziyat…', ac_send: 'Yuborish',
  ac_from_kb: 'Bilimlar bazasidan', ac_general: 'Kompaniya bazasidan emas — tekshiring', ac_reply: 'Mijozga tayyor javob', ac_copy: 'Nusxalash', ac_copied: 'Nusxalandi', ac_busy: 'Javob qidiryapman…',
  ac_none: 'Aniq javob topilmadi.', ac_queued: 'Savol saqlandi va rahbarga yuborildi — u javob berib, bazani to‘ldiradi.', ac_queued_dup: 'Bunday savol rahbar javobini kutyapti — yana bir ovoz hisobga olindi.',
  ac_limit: 'AI’ga kunlik savollar limiti tugadi.', ac_err: 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.', ac_priv: 'Mijozlarning telefon va raqamlari AI’ga yuborilmaydi.',
  ac_ai_wait: 'AI javob tayyorlayapti', ac_from_data: 'Portal ma’lumotlari bo‘yicha', ac_data: 'Portal ma’lumotlari', ac_you: 'Siz', ac_head: 'rahbar', ac_books: '90 kunda kitob:', ac_other: 'materiallar:', ac_now: 'hozir o‘qiyapti:', ac_act: '14 kunlik faollik:', ac_breaks: 'tanaffuslar (bajarilgan/o‘tkazilgan):', ac_lib: 'O‘qish mumkin',
  ac_summary: 'Zonada {n} kishi; 90 kunda o‘qiganlar: {r}; o‘qimaganlar: {z}; o‘rtacha {a}.', ac_denied: 'Xodimlar ko‘rsatkichlarini faqat o‘zi, bevosita rahbari va HR ko‘radi. Rahbaringizdan so‘rang.',
  tg_reads_a_lot: 'ko‘p o‘qiydi', tg_reads_little: 'o‘qimaydi', tg_overload: 'ortiqcha yuklanish belgilari', tg_mood_down: 'kayfiyat pasaymoqda', tg_talk: 'suhbatlashish kerak', tg_inactive: 'uzoq kirmagan', tg_overdue: 'vazifalar muddati o‘tgan', tg_late: 'kechikishlar', tg_test_waiting: 'test kutmoqda',
  n2_home: 'Bosh sahifa', n2_chat: 'Chatlar', n2_team: 'Mening jamoam', n2_work: 'Mening ishim', n2_learn: 'O‘qish', n2_grow: 'O‘sish', n2_company: 'Kompaniya',
  hs_home: 'Bugun nima qilish kerak', hs_chat: 'Shaxsiy, guruhlar va kanallar', hs_team: 'Xodimlaringiz: kim joyida, nimani tasdiqlash, yangi xodimlar, o‘qish va o‘sish', hs_work: 'Smena, arizalar va maosh',
  hs_learn: 'Ish uchun nimani bilish kerak: kompaniya tayinlaydi, muddat va sinov bor', hs_grow: 'Qayerga o‘sish: maqsadlar, 1:1 uchrashuvlar, 360° baholash va martaba — rahbar bilan birga', hs_company: 'Yangiliklar, xodimlar, bilimlar bazasi va so‘rovnomalar',
  ut_quick: 'Tezkor kirish', ut_more: 'Yordam, til va chiqish', ut_below: 'Pastda yana bo‘limlar bor', tm_give: 'Topshiriq berish',
  i2_today: 'Bugun', i2_inbox: 'Kiruvchi', i2_chat: 'Chatlar', i2_team: 'Umumiy holat', i2_team_schedule: 'Jadval va ta’tillar', i2_team_newbies: 'Jamoa o‘qishi', i2_team_learning: 'Jamoa testlari', i2_team_growth: 'Jamoa o‘sishi', i2_team_tasks: 'Topshiriqlar', i2_team_hire: 'Ishga qabul qilish',
  i2_schedule: 'Ish jadvali', i2_requests: 'Arizalar', i2_pay: 'Maosh va KPI', i2_start: 'Moslashuv', i2_dept_courses: 'Bo‘lim kurslari', i2_courses: 'Kurslar', i2_reference: 'Ma’lumotnoma', i2_trainer: 'Trenajyor', i2_tests: 'Bilimni tekshirish', i2_library: 'Kutubxona', i2_lead_school: 'Rahbarlar maktabi',
  i2_path: 'Martaba', i2_talks: 'Uchrashuvlar va maqsadlar', i2_reviews: '360° baholash', i2_self: 'O‘zini anglash', i2_advisor: 'AI-maslahatchi', i2_news: 'Yangiliklar', i2_people: 'Xodimlar', i2_kb: 'Bilimlar bazasi', i2_assist: 'Operator yordamchisi', i2_surveys: 'So‘rovnomalar',
  i2_profile: 'Profil', i2_settings: 'Sozlamalar', i2_help: 'Yordam',
  m_staff: 'Kadrlar', m_hire: 'Yollash', m_talent: 'Baholash va o‘sish', m_learn: 'Kurslar va testlar', m_content: 'Kontent', m_pay: 'Maosh', m_system: 'Tizim',
  ai_a_users: 'Xodimlar hisobi', ai_a_org: 'Tuzilma', ai_a_onboarding: 'Moslashuv', ai_a_leaves: 'Ta’tillar va kalendar', ai_a_attendance: 'Kelish hisobi', ai_a_offboarding: 'Ishdan bo‘shash', ai_a_analytics: 'Tahlil',
  ai_h_vac: 'Vakansiyalar', ai_h_people: 'Nomzodlar', ai_h_req: 'Xodim so‘rovlari', ai_h_cal: 'Suhbatlar', ai_h_rep: 'Yollash hisobotlari', ai_h_cfg: 'Yollash sozlamalari',
  ai_a_reviews: '360° davralari', ai_a_reserve: 'Zaxira va 9-box', ai_a_growth: 'O‘sish modeli', ai_a_training: 'Kurslar va darslar', ai_a_tests: 'Testlar va so‘rovnomalar',
  ai_a_kb: 'Bilimlar bazasi', ai_a_wiki: 'Baza manbalari', ai_a_assist: 'Operator yordamchisi', ai_a_questions: 'Xodimlar savollari', ai_a_editor: 'AI-muharrir', ai_a_stickers: 'Stikerlar',
  ai_a_payroll: 'Hisob-kitob va KPI', ai_a_requests: 'Maosh bo‘yicha savollar', ai_a_access: 'Bo‘limlarga kirish', ai_a_security: 'Xavfsizlik va chat', ai_a_ai: 'AI', ai_a_decide: 'AI qarorlari (Jev)', ai_a_wellness: 'Tanaffus eslatmalari', ai_a_usage: 'Portaldan foydalanish', ai_a_audit: 'Harakatlar jurnali',
  am_enter: 'Boshqaruv', am_back: '← Portalga qaytish', ut_profile_settings: 'Profil va sozlamalar', ut_help: 'Yordam', ut_logout: 'Chiqish',
  na_title: 'Ruxsat yo‘q', na_text: 'Bu bo‘lim boshqa rol uchun. Ish uchun kerak bo‘lsa, rahbaringizga yoki HR ga murojaat qiling.', na_home: 'Bosh sahifaga',
  no_node: 'Tuzilmada siz bo‘lim rahbari sifatida ko‘rsatilmagansiz — HR ga murojaat qiling',
  mt_home: 'Bosh sahifa', mt_chat: 'Chatlar', mt_schedule: 'Jadval', mt_learn: 'O‘qish', mt_start: 'Moslashuv', mt_team: 'Jamoa', mt_inbox: 'Kiruvchi', mt_people: 'Xodimlar', mt_manage: 'Boshqaruv', mt_news: 'Yangiliklar', mt_kb: 'Bilimlar bazasi', mt_help: 'Yordam', mt_more: 'Yana',
  role_employee: 'Xodim', role_newbie: 'Yangi xodim', role_senior: 'Katta operator', role_mentor: 'Ustoz', role_manager: 'Guruh rahbari', role_head: 'Bo‘lim rahbari',
  role_hr: 'HR', role_recruiter: 'Rekruter', role_accountant: 'Buxgalteriya', role_editor: 'Bilimlar bazasi muharriri', role_admin: 'Administrator',
};
/** Словари разделов, которые грузятся отдельно (чат): добавляют свои слова при первом импорте, стартовый бандл не растёт */
export function addWords(r: Record<string, string>, u: Record<string, string>) { Object.assign(ru, r); Object.assign(uz, u); }
export const wt = (k: string, v?: Record<string, string | number>) => {
  let s = (app.lang === 'uz' && uz[k]) || ru[k] || k;
  if (v) for (const [a, b] of Object.entries(v)) s = s.replace(`{${a}}`, String(b));
  return s;
};
/** Роль словами на языке пользователя: employee → «Сотрудник» / «Xodim». Неизвестный код возвращается как есть. */
export const roleLabel = (code: string): string => {
  const k = `role_${code}`, s = wt(k);
  return s === k ? code : s;
};
