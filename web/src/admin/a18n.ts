// Тексты волны «ИИ-ядро»: админка ИИ, опрос настроения, плашки ИИ. Узбекский — латиница (перевод проверить носителем).
import { app } from '../lib/state.svelte';

const ru: Record<string, string> = {
  ai_tab_answers: 'Готовые ответы', ai_s_month: 'Месяц', ai_s_spent: 'Потрачено', ai_s_saved: 'Сэкономлено кэшем', ai_s_forecast: 'Прогноз на месяц', ai_s_hit: 'Ответов из кэша', ai_s_of: '{x} из {y}', ai_s_limit: 'лимит ${x}', ai_s_nolimit: 'лимит не задан',
  ai_s_over: 'По прогнозу лимит закончится раньше конца месяца.', ai_s_out: 'Лимит исчерпан: новые ответы ИИ приостановлены, готовые из кэша работают.', ai_s_units: 'По подразделениям', ai_s_people: 'Кто расходует больше всего', ai_s_models: 'По моделям', ai_s_unit: 'Подразделение', ai_s_person: 'Сотрудник', ai_s_model: 'Модель',
  ai_s_system: 'Без подразделения и фоновые задачи', ai_s_err: 'Не удалось загрузить расходы.', ai_s_retry: 'Повторить', ai_s_question: 'Вопрос', ai_s_hits: 'Повторов', ai_s_phrases: 'Формулировок', ai_s_variants: 'Вариантов', ai_s_off: 'Убрать', ai_s_answers_hint: 'Ответы по базе знаний, которые отдаются на такие же и похожие вопросы без дорогой модели. Хранятся 30 дней; при изменении статьи или отметке «Не помогло» обновляются сами.', ai_s_answers_none: 'Готовых ответов пока нет: они появятся после первых вопросов по базе знаний.',
  ai_tab_settings: 'Настройки', ai_tab_usage: 'Использование', ai_tab_log: 'Журнал', ai_tab_bad: 'Не помогло',
  ai_on_openrouter: 'ИИ подключён через OpenRouter', ai_on_anthropic: 'ИИ подключён через Anthropic', ai_no_key: 'Ключ не задан — добавьте OPENROUTER_API_KEY в переменные сервиса.',
  ai_daily: 'Запросов к ИИ на человека в сутки', ai_daily_hint: 'Пусто — без лимита. Защищает бюджет от одного человека, который задаёт слишком много вопросов; ответы из кэша не считаются.',
  ai_budget: 'Месячный лимит стоимости, $', ai_budget_hint: 'Пусто — без лимита. Когда лимит исчерпан, ИИ до конца месяца отвечает «недоступен».', ai_spent_of: 'Потрачено ${x} из ${y}', ai_spent_nolimit: 'Потрачено ${x} (без лимита)',
  ai_roles: 'Роли ИИ', ai_roles_hint: 'Выключенная роль перестаёт работать у всех; остальные части портала не страдают.',
  ai_role_mentor: 'ИИ-советник', ai_role_mentor_d: 'отвечает сотруднику',
  ai_role_analyst: 'Аналитик руководителя', ai_role_analyst_d: 'подсказки по команде',
  ai_role_editor: 'Редактор контента', ai_role_editor_d: 'черновики тестов и статей',
  ai_role_supervisor: 'Школа руководителя', ai_role_supervisor_d: 'разбор ситуаций и вопросы руководителя',
  ai_role_trainer: 'Тренажёр обучения', ai_role_trainer_d: 'диалоги для практики',
  ai_role_search: 'Умный поиск по базе знаний', ai_role_search_d: 'ответы по ЧАВО и статьям',
  ai_role_recruiter: 'Помощник рекрутёра', ai_role_recruiter_d: 'разбор резюме и совет по кандидату (решает человек)',
  ai_prices: 'Цены за 1 млн токенов, $', ai_price_in: 'Вход', ai_price_out: 'Выход', ai_prices_hint: 'Используются для подсчёта стоимости, если провайдер не прислал её сам.',
  ai_style: 'Стиль общения ИИ', ai_style_hint: 'Применяется ко всем ролям ИИ: советнику, аналитику, редактору, поиску и остальным.', ai_style_default: 'Подставить стиль по умолчанию', ai_style_count: '{n} из 4000',
  ai_save: 'Сохранить', ai_saved: 'Сохранено', ai_err: 'Не получилось сохранить. Проверьте значения.', ai_load_err: 'Не удалось загрузить данные.',
  ai_u_total: 'Потрачено за месяц', ai_u_budget: 'Лимит', ai_u_nolimit: 'без лимита', ai_u_reason_budget: 'Лимит на этот месяц исчерпан — ИИ приостановлен.', ai_u_reason_no_key: 'Ключ провайдера не задан.',
  ai_u_by_role: 'По ролям', ai_u_role: 'Роль', ai_u_calls: 'Вызовов', ai_u_cached: 'Из кэша', ai_u_errors: 'Ошибок', ai_u_tokens: 'Токенов', ai_u_cost: 'Стоимость, $', ai_u_none: 'В этом месяце вызовов ещё не было.',
  ai_u_by_day: 'По дням, $', ai_u_day_none: 'Нет данных за последние 30 дней.', ai_u_calls_n: 'вызовов: {n}',
  ai_u_err_title: 'Последние ошибки провайдера', ai_u_err_none: 'Ошибок нет.', ai_u_when: 'Дата', ai_u_text: 'Текст',
  ai_u_fb: 'Оценки ответов', ai_u_fb_none: 'Оценок пока нет.', ai_u_yes: 'Полезно', ai_u_no: 'Не помогло',
  ai_l_time: 'Время', ai_l_user: 'Пользователь', ai_l_model: 'Модель', ai_l_tokens: 'Токены (вх/вых)', ai_l_cost: 'Стоимость, $', ai_l_cached: 'Кэш', ai_l_error: 'Ошибка', ai_l_none: 'Журнал пуст.', ai_l_yes: 'да', ai_l_system: 'система',
  ai_b_none: 'Негативных оценок нет.', ai_b_hint: 'Ответы, которые сотрудники отметили как «не помогло».', ai_b_nocomment: 'без комментария',
  // настроение
  // наставник
  mn_reason_budget: 'Лимит ИИ на этот месяц исчерпан. Чат вернётся в начале следующего месяца.', mn_reason_role_off: 'ИИ-советник временно выключен администратором.', mn_reason_no_key: 'ИИ пока не подключён.',
};
const uz: Record<string, string> = {
  ai_tab_answers: 'Tayyor javoblar', ai_s_month: 'Oy', ai_s_spent: 'Sarflandi', ai_s_saved: 'Kesh tejagan', ai_s_forecast: 'Oy oxiriga prognoz', ai_s_hit: 'Keshdan javoblar', ai_s_of: '{y} tadan {x}', ai_s_limit: 'limit ${x}', ai_s_nolimit: 'limit belgilanmagan',
  ai_s_over: 'Prognozga ko‘ra limit oy tugashidan oldin tugaydi.', ai_s_out: 'Limit tugadi: AI yangi javob bermaydi, keshdagi tayyor javoblar ishlaydi.', ai_s_units: 'Bo‘linmalar bo‘yicha', ai_s_people: 'Eng ko‘p sarflayotganlar', ai_s_models: 'Modellar bo‘yicha', ai_s_unit: 'Bo‘linma', ai_s_person: 'Xodim', ai_s_model: 'Model',
  ai_s_system: 'Bo‘linmasiz va fon vazifalari', ai_s_err: 'Xarajatlarni yuklab bo‘lmadi.', ai_s_retry: 'Qayta urinish', ai_s_question: 'Savol', ai_s_hits: 'Takrorlar', ai_s_phrases: 'Ifodalar', ai_s_variants: 'Variantlar', ai_s_off: 'Olib tashlash', ai_s_answers_hint: 'Bilimlar bazasi bo‘yicha javoblar: xuddi shunday va o‘xshash savollarga qimmat modelsiz beriladi. 30 kun saqlanadi; maqola o‘zgarsa yoki «Yordam bermadi» belgilansa, o‘zi yangilanadi.', ai_s_answers_none: 'Hozircha tayyor javob yo‘q: ular bilimlar bazasi bo‘yicha birinchi savollardan keyin paydo bo‘ladi.',
  ai_tab_settings: 'Sozlamalar', ai_tab_usage: 'Foydalanish', ai_tab_log: 'Jurnal', ai_tab_bad: 'Yordam bermadi',
  ai_on_openrouter: 'AI OpenRouter orqali ulangan', ai_on_anthropic: 'AI Anthropic orqali ulangan', ai_no_key: 'Kalit berilmagan — xizmat o‘zgaruvchilariga OPENROUTER_API_KEY qo‘shing.',
  ai_daily: 'Bir kishiga kunlik AI so‘rovlari', ai_daily_hint: 'Bo‘sh qoldirilsa — limitsiz. Byudjetni bir kishining haddan tashqari ko‘p savolidan himoya qiladi; keshdagi javoblar hisobga olinmaydi.',
  ai_budget: 'Oylik narx limiti, $', ai_budget_hint: 'Bo‘sh qoldirilsa — limitsiz. Limit tugasa, AI oy oxirigacha «mavjud emas» deb javob beradi.', ai_spent_of: 'Sarflandi ${x} / ${y}', ai_spent_nolimit: 'Sarflandi ${x} (limitsiz)',
  ai_roles: 'AI rollari', ai_roles_hint: 'O‘chirilgan rol hamma uchun ishlamaydi; portalning boshqa qismlariga ta’sir qilmaydi.',
  ai_role_mentor: 'AI-maslahatchi', ai_role_mentor_d: 'xodimga javob beradi',
  ai_role_analyst: 'Rahbar tahlilchisi', ai_role_analyst_d: 'jamoa bo‘yicha maslahatlar',
  ai_role_editor: 'Kontent muharriri', ai_role_editor_d: 'test va maqola qoralamalari',
  ai_role_supervisor: 'Rahbarlar maktabi', ai_role_supervisor_d: 'vaziyatlar tahlili va rahbar savollari',
  ai_role_trainer: 'O‘qitish trenajyori', ai_role_trainer_d: 'mashq uchun suhbatlar',
  ai_role_search: 'Bilimlar bazasida aqlli qidiruv', ai_role_search_d: 'savol-javob va maqolalar bo‘yicha javoblar',
  ai_role_recruiter: 'Rekruter yordamchisi', ai_role_recruiter_d: 'rezyumeni tahlil qilish va nomzod bo‘yicha maslahat (qaror odamda)',
  ai_prices: '1 mln token narxi, $', ai_price_in: 'Kirish', ai_price_out: 'Chiqish', ai_prices_hint: 'Provayder narxni o‘zi yubormasa, xarajatni hisoblash uchun ishlatiladi.',
  ai_style: 'AI muloqot uslubi', ai_style_hint: 'Barcha AI rollariga qo‘llanadi: maslahatchi, tahlilchi, muharrir, qidiruv va boshqalar.', ai_style_default: 'Standart uslubni qo‘yish', ai_style_count: '{n} / 4000',
  ai_save: 'Saqlash', ai_saved: 'Saqlandi', ai_err: 'Saqlab bo‘lmadi. Qiymatlarni tekshiring.', ai_load_err: 'Ma’lumotlarni yuklab bo‘lmadi.',
  ai_u_total: 'Oy davomida sarflandi', ai_u_budget: 'Limit', ai_u_nolimit: 'limitsiz', ai_u_reason_budget: 'Shu oy uchun limit tugadi — AI to‘xtatilgan.', ai_u_reason_no_key: 'Provayder kaliti berilmagan.',
  ai_u_by_role: 'Rollar bo‘yicha', ai_u_role: 'Rol', ai_u_calls: 'Chaqiruvlar', ai_u_cached: 'Keshdan', ai_u_errors: 'Xatolar', ai_u_tokens: 'Tokenlar', ai_u_cost: 'Narxi, $', ai_u_none: 'Bu oy hali chaqiruvlar bo‘lmagan.',
  ai_u_by_day: 'Kunlar bo‘yicha, $', ai_u_day_none: 'So‘nggi 30 kun uchun ma’lumot yo‘q.', ai_u_calls_n: 'chaqiruvlar: {n}',
  ai_u_err_title: 'Provayderning so‘nggi xatolari', ai_u_err_none: 'Xatolar yo‘q.', ai_u_when: 'Sana', ai_u_text: 'Matn',
  ai_u_fb: 'Javoblarga baholar', ai_u_fb_none: 'Hozircha baholar yo‘q.', ai_u_yes: 'Foydali', ai_u_no: 'Yordam bermadi',
  ai_l_time: 'Vaqt', ai_l_user: 'Foydalanuvchi', ai_l_model: 'Model', ai_l_tokens: 'Tokenlar (kir/chiq)', ai_l_cost: 'Narxi, $', ai_l_cached: 'Kesh', ai_l_error: 'Xato', ai_l_none: 'Jurnal bo‘sh.', ai_l_yes: 'ha', ai_l_system: 'tizim',
  ai_b_none: 'Salbiy baholar yo‘q.', ai_b_hint: 'Xodimlar «yordam bermadi» deb belgilagan javoblar.', ai_b_nocomment: 'izohsiz',
  mn_reason_budget: 'Shu oy uchun AI limiti tugadi. Chat keyingi oy boshida qaytadi.', mn_reason_role_off: 'AI-maslahatchi administrator tomonidan vaqtincha o‘chirilgan.', mn_reason_no_key: 'AI hali ulanmagan.',
};
export const at = (k: string, v?: Record<string, string | number>) => {
  let s = (app.lang === 'uz' && uz[k]) || ru[k] || k;
  if (v) for (const [a, b] of Object.entries(v)) s = s.replace(`{${a}}`, String(b));
  return s;
};
