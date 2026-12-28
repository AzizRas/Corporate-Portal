// Здесь только то, что нужно на первом экране (оболочка, главная, вход): файл входит в стартовый бандл. Остальные слова — в i18n.ts, он подгружается с разделами.
// Модули разделов берут функции из i18n.ts: там доступны все слова.
import { app } from './state.svelte';

const ru = {
  cancel: 'Отмена', close: 'Закрыть', send: 'Отправить', back: 'Назад', loading: 'Загрузка…', error: 'Что-то пошло не так. Попробуйте ещё раз.',
  yes: 'Да', no: 'Нет', open: 'Открыть', delete: 'Удалить', add: 'Добавить', search: 'Поиск', today: 'Сегодня', all: 'Все', more: 'Ещё',
  // меню
  nav_home: 'Главная', nav_pay: 'Зарплата и KPI',
  // вход
  login_title: 'Вход в Qadam', login_sub: 'Платформа роста сотрудников', login_id: 'Логин или табельный номер', login_pw: 'Пароль', login_btn: 'Войти',
  login_bad: 'Неверный логин или пароль', login_locked: 'Слишком много попыток. Подождите немного и повторите.',
  // главная
  hello: 'Здравствуйте', home_pay: 'Моя зарплата', home_kb: 'Найти ответ', home_kb_ph: 'Например: когда аванс', home_assist: 'Помощник оператора', home_assist_sub: 'Скрипты, коды ошибок, карточки amoCRM', home_path: 'Готовность к должности',
  path_threshold: 'порог',
  public: 'публично',
  badges: 'Значки', soon: 'Ближайшее',
  pay_net: 'На руки',
  pay_none: 'Бухгалтерия ещё не опубликовала данные',
  profile_theme: 'Тема', role: 'Роли',
};
export type CoreKey = keyof typeof ru;

const uz: Partial<Record<CoreKey, string>> = {
  cancel: 'Bekor qilish', close: 'Yopish', send: 'Yuborish', back: 'Orqaga', loading: 'Yuklanmoqda…', error: 'Xatolik yuz berdi. Qayta urinib ko‘ring.',
  yes: 'Ha', no: 'Yo‘q', open: 'Ochish', delete: 'O‘chirish', add: 'Qo‘shish', search: 'Qidiruv', today: 'Bugun', all: 'Hammasi', more: 'Yana',
  nav_home: 'Bosh sahifa', nav_pay: 'Maosh va KPI',
  login_title: 'Qadam’ga kirish', login_sub: 'Xodimlar o‘sishi platformasi', login_id: 'Login yoki tabel raqami', login_pw: 'Parol', login_btn: 'Kirish',
  login_bad: 'Login yoki parol noto‘g‘ri', login_locked: 'Urinishlar ko‘p. Biroz kutib, qayta urinib ko‘ring.',
  hello: 'Assalomu alaykum', home_pay: 'Mening maoshim', home_kb: 'Javob topish', home_kb_ph: 'Masalan: avans qachon', home_assist: 'Operator yordamchisi', home_assist_sub: 'Skriptlar, xato kodlari, amoCRM kartalari', home_path: 'Lavozimga tayyorlik',
  path_threshold: 'chegara',
  public: 'ochiq',
  badges: 'Nishonlar', soon: 'Yaqinda',
  pay_net: 'Qo‘lga',
  pay_none: 'Buxgalteriya hali e’lon qilmagan',
  profile_theme: 'Mavzu', role: 'Rollar',
};

/** Слова разделов добавляет i18n.ts */
export function addT(r: Record<string, string>, u: Record<string, string | undefined>) { Object.assign(ru, r); Object.assign(uz, u); }
export function t(key: CoreKey, vars?: Record<string, string | number>): string {
  let s = (app.lang === 'uz' && (uz as any)[key]) || (ru as any)[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
  return s;
}
