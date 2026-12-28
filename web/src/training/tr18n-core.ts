// Слова карточки «Обучение» на главной (HomeCard.svelte): входят в стартовый бандл. Остальные — в tr18n.ts, грузятся с разделом.
import { app } from '../lib/state.svelte';

const ru: Record<string, string> = {
  next: 'Дальше',
  day_of: 'день {n} из {m}', day: 'День {n}',
  mentor: 'Наставник',
  behind: 'отстаёт на {n} дн.',
  hm_learn: 'Обучение', hm_free: 'Курсы и уроки', hm_free_sub: 'Обязательных уроков сейчас нет. Выберите курс сами.',
  hm_plan: 'Моя стажировка', hm_next: 'Дальше', hm_all_done: 'Все уроки пройдены — ждём интервью и допуск.', hm_continue: 'Продолжить обучение', hm_pulse: 'Как проходит обучение? Ответьте на 3 вопроса — это займёт минуту.', hm_pulse_go: 'Пройти пульс-опрос', hm_required: 'Обязательные курсы', hm_late: 'просрочено: {n}', hm_due: 'ближайший срок — {d}', hm_req_sub: 'без срока', hm_open: 'Открыть', hm_learning: 'учатся', hm_behind: 'отстают', hm_decide: 'ждут решения', hm_attention: 'нужно внимание', hm_hr: 'Стажёры отдела', hm_upcoming: 'скоро выйдут: {n}',
  rt_title: 'Повторное обучение', rt_done: 'Все уроки пройдены — руководитель вернёт вас на линию.', rt_early: 'До {d}. Пройдёте раньше — вернётесь на линию раньше.',
  sv_title: 'Мои стажёры', sv_not_started_t: 'обучение начнётся {d}',
};
const uz: Record<string, string> = {
  next: 'Keyingi',
  day_of: '{m} kundan {n}-kun', day: '{n}-kun',
  mentor: 'Murabbiy',
  behind: '{n} kun orqada',
  hm_learn: 'Ta’lim', hm_free: 'Kurslar va darslar', hm_free_sub: 'Hozir majburiy darsingiz yo‘q. Kursni o‘zingiz tanlang.',
  hm_plan: 'Mening stajirovkam', hm_next: 'Keyingisi', hm_all_done: 'Barcha darslar o‘tildi — intervyu va ruxsatni kutamiz.', hm_continue: 'O‘qishni davom ettirish', hm_pulse: 'O‘qish qanday ketyapti? 3 ta savolga javob bering — bir daqiqa oladi.', hm_pulse_go: 'Puls-so‘rovdan o‘tish', hm_required: 'Majburiy kurslar', hm_late: 'muddati o‘tgan: {n}', hm_due: 'eng yaqin muddat — {d}', hm_req_sub: 'muddatsiz', hm_open: 'Ochish', hm_learning: 'o‘qiyapti', hm_behind: 'orqada', hm_decide: 'qaror kutmoqda', hm_attention: 'e’tibor kerak', hm_hr: 'Bo‘lim stajyorlari', hm_upcoming: 'tez orada chiqadi: {n}',
  rt_title: 'Qayta o‘qish', rt_done: 'Barcha darslar tugadi — rahbaringiz sizni liniyaga qaytaradi.', rt_early: '{d} gacha. Oldinroq tugatsangiz, liniyaga oldinroq qaytasiz.',
  sv_title: 'Stajyorlarim', sv_not_started_t: 'o‘qish {d} boshlanadi',
};

/** Слова раздела добавляет tr18n.ts */
export function addTr(r: Record<string, string>, u: Record<string, string>) { Object.assign(ru, r); Object.assign(uz, u); }
export function tt(key: string, vars?: Record<string, string | number>): string {
  let s = (app.lang === 'uz' && uz[key]) || ru[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
/** Локализованное поле {base}_ru / {base}_uz с запасным русским. */
export const lf = (o: Record<string, any> | null | undefined, base: string): string => (o ? (app.lang === 'uz' && o[`${base}_uz`]) || o[`${base}_ru`] || '' : '');
