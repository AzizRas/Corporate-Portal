// Здесь только то, что нужно на первом экране (оболочка, главная, вход): файл входит в стартовый бандл. Остальные слова — в w18n.ts, он подгружается с разделами.
// Модули разделов берут функции из w18n.ts: там доступны все слова.
import { app } from './state.svelte';
const ru: Record<string, string> = {
  // уведомления
  nt_today: 'Сегодня', nt_earlier: 'Раньше', nt_mark: 'Отметить прочитанным', nt_close: 'Закрыть', nt_unread_n: 'Новых: {n}',
  sr_open: 'Поиск',
  tr_restart: 'Пройти тур по порталу заново',
  ld_title: 'Моя нагрузка', ld_low: 'низкая', ld_mid: 'средняя', ld_high: 'высокая', ld_tips: 'Что можно сделать:', ld_note: 'Видите вы и ваш руководитель. Это ориентир, а не оценка.', ldr_overtime: 'Задерживались после смены: {n} раз за 2 недели', ldr_no_days_off: 'Дней подряд без выходных: {n}', ldr_no_vacation: 'Последний отпуск был {n} мес. назад', ldr_skipped_breaks: 'Пропущено пауз: {n}%', ldr_night: 'Заходили в портал ночью: {n} раз за 2 недели', ldr_questions_up: 'Вопросов к помощнику стало больше: {n}', ldt_finish_on_time: 'Заканчивайте смену вовремя, а затянувшиеся задачи обсудите с руководителем.', ldt_take_day_off: 'Возьмите выходной: в графике можно попросить любой день.', ldt_plan_vacation: 'Запланируйте отпуск вместе с руководителем.', ldt_take_breaks: 'Не пропускайте паузы: пара минут снимает усталость.', ldt_stop_night: 'Отложите дела на утро: ночная работа в портале копит усталость.', ldt_ask_mentor: 'Много вопросов? Спросите наставника или руководителя.',
  ck_title: 'Первые шаги', ck_hide: 'Скрыть', ck_done_all: 'Всё готово — вы освоились в портале!', ck_n: '{d} из {n}',
  ck_profile: 'Добавьте фото или статус', ck_chat: 'Напишите в чат', ck_lesson: 'Пройдите первый урок', ck_test: 'Пройдите первый тест', ck_schedule: 'Посмотрите график', ck_search: 'Попробуйте поиск (Ctrl+K)', ck_kb: 'Загляните в базу знаний',
  ck_panel: 'Откройте панель команды', ck_task: 'Поставьте задачу сотруднику', ck_assistant: 'Разберите ситуацию в «Школе руководителя»', ck_queue: 'Загляните во «Входящие»', ck_structure: 'Откройте структуру компании', ck_admin: 'Загляните в «Управление»', ck_editor: 'Попробуйте ИИ-редактор', ck_training: 'Откройте обучение',
  // меню по кругам «я → моя команда → компания»: разделы, подзаголовки «для кого», вкладки, режим «Управление», карточка внизу колонки, «Нет доступа», нижняя панель (ТЗ №4, A1/A5, E1)
  n2_home: 'Главная', n2_chat: 'Чаты', n2_team: 'Моя команда', n2_work: 'Моя работа', n2_learn: 'Обучение', n2_grow: 'Рост', n2_company: 'Компания', n2_ariza: 'Заявки клиентов',
  hs_home: 'Что сделать сегодня', hs_chat: 'Личные, группы и каналы', hs_team: 'Ваши люди: кто на месте, что согласовать, новички, обучение и рост', hs_work: 'Смена, заявки и зарплата',
  hs_learn: 'Что нужно знать и уметь для работы: назначает компания, есть срок и зачёт', hs_grow: 'Куда расти дальше: цели, встречи 1:1, оценка 360° и карьера — вместе с руководителем', hs_company: 'Новости, люди, база знаний и опросы', hs_ariza: 'Ремонт по регионам: открытые заявки, запчасти и сроки',
  ut_quick: 'Быстрый доступ', ut_below: 'Ниже есть ещё пункты',
  i2_today: 'Сегодня', i2_inbox: 'Входящие', i2_chat: 'Чаты', i2_team: 'Обзор', i2_team_schedule: 'График и отпуска', i2_team_newbies: 'Обучение команды', i2_team_learning: 'Тесты команды', i2_team_growth: 'Рост команды', i2_team_tasks: 'Поручения', i2_team_hire: 'Приём на работу',
  i2_schedule: 'График', i2_breaks: 'Перерывы', i2_requests: 'Заявки', i2_pay: 'Зарплата и KPI', i2_start: 'Мой старт', i2_dept_courses: 'Курсы отдела', i2_courses: 'Курсы', i2_reference: 'Справочник', i2_trainer: 'Тренажёр', i2_tests: 'Проверка знаний', i2_library: 'Библиотека', i2_lead_school: 'Школа руководителя',
  i2_path: 'Карьера', i2_talks: 'Встречи и цели', i2_reviews: 'Оценка 360°', i2_self: 'Самопознание', i2_advisor: 'ИИ-советник', i2_news: 'Новости', i2_people: 'Люди', i2_kb: 'База знаний', i2_assist: 'Помощник оператора', i2_surveys: 'Опросы',
  i2_z_day: 'Обзор дня', i2_z_list: 'Мои заявки', i2_z_drafts: 'В процессе', i2_z_eta: 'Запросы', i2_z_map: 'Карта', i2_z_akt: 'АКТ', i2_z_report: 'Отчёт', i2_z_stats: 'Статистика', i2_z_rating: 'Доска рейтинга', i2_z_import: 'Загрузка', i2_z_managers: 'Менеджеры', i2_z_settings: 'Настройки', i2_z_audit: 'История', zg_requests: 'Заявки', zg_parts: 'Запчасти', zg_analysis: 'Аналитика', zg_manage: 'Управление', ai_a_ariza: 'Люди из дашборда заявок',
  i2_profile: 'Профиль', i2_settings: 'Настройки', i2_help: 'Помощь',
  m_staff: 'Кадры', m_hire: 'Найм', m_talent: 'Оценка и рост', m_learn: 'Курсы и тесты', m_content: 'Контент', m_pay: 'Зарплата', m_system: 'Система',
  ai_a_users: 'Учёт сотрудников', ai_a_org: 'Структура', ai_a_onboarding: 'Адаптация', ai_a_leaves: 'Отпуска и календарь', ai_a_attendance: 'Учёт прихода', ai_a_offboarding: 'Увольнения', ai_a_analytics: 'Аналитика',
  ai_h_vac: 'Вакансии', ai_h_people: 'Кандидаты', ai_h_req: 'Заявки на подбор', ai_h_cal: 'Собеседования', ai_h_rep: 'Отчёты по найму', ai_h_cfg: 'Настройки найма',
  ai_a_reviews: 'Циклы 360°', ai_a_reserve: 'Резерв и 9-box', ai_a_growth: 'Модель роста', ai_a_training: 'Курсы и уроки', ai_a_tests: 'Тесты и опросы',
  ai_a_kb: 'База знаний', ai_a_wiki: 'Источники базы', ai_a_assist: 'Помощник оператора', ai_a_questions: 'Вопросы сотрудников', ai_a_editor: 'ИИ-редактор', ai_a_stickers: 'Стикеры',
  ai_a_payroll: 'Расчёт и KPI', ai_a_requests: 'Вопросы по зарплате', ai_a_access: 'Доступ к разделам', ai_a_security: 'Безопасность и чат', ai_a_ai: 'ИИ', ai_a_decide: 'Решения ИИ (Jev)', ai_a_wellness: 'Напоминания о паузах', ai_a_usage: 'Использование портала', ai_a_audit: 'Журнал действий',
  am_enter: 'Управление', am_back: '← Вернуться в портал', ut_profile_settings: 'Профиль и настройки', ut_help: 'Помощь', ut_logout: 'Выйти',
  na_title: 'Нет доступа', na_text: 'Этот раздел для другой роли. Если он нужен вам для работы, обратитесь к руководителю или в HR.', na_home: 'На главную',
  mt_ariza: 'Заявки', mt_home: 'Главная', mt_chat: 'Чаты', mt_schedule: 'График', mt_learn: 'Обучение', mt_start: 'Мой старт', mt_team: 'Команда', mt_inbox: 'Входящие', mt_people: 'Люди', mt_manage: 'Управление', mt_news: 'Новости', mt_kb: 'База знаний', mt_help: 'Помощь', mt_more: 'Ещё',
};
const uz: Record<string, string> = {
  nt_today: 'Bugun', nt_earlier: 'Avvalroq', nt_mark: 'O‘qilgan deb belgilash', nt_close: 'Yopish', nt_unread_n: 'Yangi: {n}',
  sr_open: 'Qidiruv',
  tr_restart: 'Portal turini qayta ko‘rish',
  ld_title: 'Mening yuklamam', ld_low: 'past', ld_mid: 'o‘rtacha', ld_high: 'yuqori', ld_tips: 'Nima qilish mumkin:', ld_note: 'Siz va rahbaringiz ko‘radi. Bu mo‘ljal, baho emas.', ldr_overtime: 'Smenadan keyin qolish: 2 haftada {n} marta', ldr_no_days_off: 'Dam olmasdan ketma-ket kunlar: {n}', ldr_no_vacation: 'Oxirgi ta’til {n} oy oldin bo‘lgan', ldr_skipped_breaks: 'O‘tkazib yuborilgan tanaffuslar: {n}%', ldr_night: 'Portalga tunda kirish: 2 haftada {n} marta', ldr_questions_up: 'Yordamchiga savollar ko‘paydi: {n}', ldt_finish_on_time: 'Smenani o‘z vaqtida tugating, cho‘zilgan vazifalarni rahbar bilan muhokama qiling.', ldt_take_day_off: 'Dam olish kunini oling: jadvalda istalgan kunni so‘rash mumkin.', ldt_plan_vacation: 'Ta’tilni rahbar bilan birga rejalashtiring.', ldt_take_breaks: 'Tanaffuslarni o‘tkazib yubormang: bir necha daqiqa charchoqni olib tashlaydi.', ldt_stop_night: 'Ishni ertalabga qoldiring: tunda ishlash charchoqni to‘playdi.', ldt_ask_mentor: 'Savollar ko‘pmi? Murabbiy yoki rahbardan so‘rang.',
  ck_title: 'Birinchi qadamlar', ck_hide: 'Yashirish', ck_done_all: 'Hammasi tayyor — siz portalga o‘rganib oldingiz!', ck_n: '{n} tadan {d}',
  ck_profile: 'Rasm yoki holat qo‘shing', ck_chat: 'Chatga yozing', ck_lesson: 'Birinchi darsdan o‘ting', ck_test: 'Birinchi testdan o‘ting', ck_schedule: 'Jadvalni ko‘ring', ck_search: 'Qidiruvni sinab ko‘ring (Ctrl+K)', ck_kb: 'Bilimlar bazasiga qarang',
  ck_panel: 'Jamoa panelini oching', ck_task: 'Xodimga vazifa qo‘ying', ck_assistant: '«Rahbarlar maktabi»da vaziyatni tahlil qiling', ck_queue: '«Kiruvchi»ga qarang', ck_structure: 'Kompaniya tuzilmasini oching', ck_admin: '«Boshqaruv»ga qarang', ck_editor: 'AI-muharrirni sinab ko‘ring', ck_training: 'O‘qishni oching',
  n2_home: 'Bosh sahifa', n2_chat: 'Chatlar', n2_team: 'Mening jamoam', n2_work: 'Mening ishim', n2_learn: 'O‘qish', n2_grow: 'O‘sish', n2_company: 'Kompaniya', n2_ariza: 'Mijoz arizalari',
  hs_home: 'Bugun nima qilish kerak', hs_chat: 'Shaxsiy, guruhlar va kanallar', hs_team: 'Xodimlaringiz: kim joyida, nimani tasdiqlash, yangi xodimlar, o‘qish va o‘sish', hs_work: 'Smena, arizalar va maosh',
  hs_learn: 'Ish uchun nimani bilish kerak: kompaniya tayinlaydi, muddat va sinov bor', hs_grow: 'Qayerga o‘sish: maqsadlar, 1:1 uchrashuvlar, 360° baholash va martaba — rahbar bilan birga', hs_company: 'Yangiliklar, xodimlar, bilimlar bazasi va so‘rovnomalar', hs_ariza: 'Hududlar bo‘yicha ta’mir: ochiq arizalar, zapchast va muddatlar',
  ut_quick: 'Tezkor kirish', ut_below: 'Pastda yana bo‘limlar bor',
  i2_today: 'Bugun', i2_inbox: 'Kiruvchi', i2_chat: 'Chatlar', i2_team: 'Umumiy holat', i2_team_schedule: 'Jadval va ta’tillar', i2_team_newbies: 'Jamoa o‘qishi', i2_team_learning: 'Jamoa testlari', i2_team_growth: 'Jamoa o‘sishi', i2_team_tasks: 'Topshiriqlar', i2_team_hire: 'Ishga qabul qilish',
  i2_schedule: 'Ish jadvali', i2_breaks: 'Tanaffuslar', i2_requests: 'Arizalar', i2_pay: 'Maosh va KPI', i2_start: 'Moslashuv', i2_dept_courses: 'Bo‘lim kurslari', i2_courses: 'Kurslar', i2_reference: 'Ma’lumotnoma', i2_trainer: 'Trenajyor', i2_tests: 'Bilimni tekshirish', i2_library: 'Kutubxona', i2_lead_school: 'Rahbarlar maktabi',
  i2_path: 'Martaba', i2_talks: 'Uchrashuvlar va maqsadlar', i2_reviews: '360° baholash', i2_self: 'O‘zini anglash', i2_advisor: 'AI-maslahatchi', i2_news: 'Yangiliklar', i2_people: 'Xodimlar', i2_kb: 'Bilimlar bazasi', i2_assist: 'Operator yordamchisi', i2_surveys: 'So‘rovnomalar',
  i2_z_day: 'Ko‘rish', i2_z_list: 'Mening arizalarim', i2_z_drafts: 'Jarayondagi', i2_z_eta: 'So‘rovlar', i2_z_map: 'Xarita', i2_z_akt: 'AKT', i2_z_report: 'Hisobot', i2_z_stats: 'Statistika', i2_z_rating: 'Reyting doskasi', i2_z_import: 'Yuklash', i2_z_managers: 'Menejerlar', i2_z_settings: 'Sozlamalar', i2_z_audit: 'Tarix', zg_requests: 'Arizalar', zg_parts: 'Zapchast', zg_analysis: 'Tahlil', zg_manage: 'Boshqaruv', ai_a_ariza: 'Arizalar dashboardidagi odamlar',
  i2_profile: 'Profil', i2_settings: 'Sozlamalar', i2_help: 'Yordam',
  m_staff: 'Kadrlar', m_hire: 'Yollash', m_talent: 'Baholash va o‘sish', m_learn: 'Kurslar va testlar', m_content: 'Kontent', m_pay: 'Maosh', m_system: 'Tizim',
  ai_a_users: 'Xodimlar hisobi', ai_a_org: 'Tuzilma', ai_a_onboarding: 'Moslashuv', ai_a_leaves: 'Ta’tillar va kalendar', ai_a_attendance: 'Kelish hisobi', ai_a_offboarding: 'Ishdan bo‘shash', ai_a_analytics: 'Tahlil',
  ai_h_vac: 'Vakansiyalar', ai_h_people: 'Nomzodlar', ai_h_req: 'Xodim so‘rovlari', ai_h_cal: 'Suhbatlar', ai_h_rep: 'Yollash hisobotlari', ai_h_cfg: 'Yollash sozlamalari',
  ai_a_reviews: '360° davralari', ai_a_reserve: 'Zaxira va 9-box', ai_a_growth: 'O‘sish modeli', ai_a_training: 'Kurslar va darslar', ai_a_tests: 'Testlar va so‘rovnomalar',
  ai_a_kb: 'Bilimlar bazasi', ai_a_wiki: 'Baza manbalari', ai_a_assist: 'Operator yordamchisi', ai_a_questions: 'Xodimlar savollari', ai_a_editor: 'AI-muharrir', ai_a_stickers: 'Stikerlar',
  ai_a_payroll: 'Hisob-kitob va KPI', ai_a_requests: 'Maosh bo‘yicha savollar', ai_a_access: 'Bo‘limlarga kirish', ai_a_security: 'Xavfsizlik va chat', ai_a_ai: 'AI', ai_a_decide: 'AI qarorlari (Jev)', ai_a_wellness: 'Tanaffus eslatmalari', ai_a_usage: 'Portaldan foydalanish', ai_a_audit: 'Harakatlar jurnali',
  am_enter: 'Boshqaruv', am_back: '← Portalga qaytish', ut_profile_settings: 'Profil va sozlamalar', ut_help: 'Yordam', ut_logout: 'Chiqish',
  na_title: 'Ruxsat yo‘q', na_text: 'Bu bo‘lim boshqa rol uchun. Ish uchun kerak bo‘lsa, rahbaringizga yoki HR ga murojaat qiling.', na_home: 'Bosh sahifaga',
  mt_ariza: 'Arizalar', mt_home: 'Bosh sahifa', mt_chat: 'Chatlar', mt_schedule: 'Jadval', mt_learn: 'O‘qish', mt_start: 'Moslashuv', mt_team: 'Jamoa', mt_inbox: 'Kiruvchi', mt_people: 'Xodimlar', mt_manage: 'Boshqaruv', mt_news: 'Yangiliklar', mt_kb: 'Bilimlar bazasi', mt_help: 'Yordam', mt_more: 'Yana',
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
