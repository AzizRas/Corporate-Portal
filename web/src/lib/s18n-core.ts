// Здесь только то, что нужно на первом экране (оболочка, главная, вход): файл входит в стартовый бандл. Остальные слова — в s18n.ts, он подгружается с разделами.
// Модули разделов берут функции из s18n.ts: там доступны все слова.
import { app } from './state.svelte';
const ru: Record<string, string> = {
  n_collapse: 'Свернуть меню', n_expand: 'Развернуть меню',
  // уведомления
  nt_title: 'Уведомления', nt_none: 'Пока ничего нового', nt_read_all: 'Прочитать все', nt_enable: 'Включить уведомления в браузере', nt_enabled: 'Уведомления в браузере включены',
  // отметка
  ci_text: 'Не забудьте отметиться — смена уже скоро или идёт.', ci_btn: 'Я пришёл(а)', ci_ok: 'Отмечено. Хорошей смены!', ci_later: 'Позже', ci_open: 'Отметиться', ci_err: 'Не получилось отметиться. Попробуйте ещё раз.',
  s_off: 'Выходной',
  d1: 'Пн', d2: 'Вт', d3: 'Ср', d4: 'Чт', d5: 'Пт', d6: 'Сб', d7: 'Вс',
};
const uz: Record<string, string> = {
  n_collapse: 'Menyuni yig‘ish', n_expand: 'Menyuni yoyish',
  nt_title: 'Bildirishnomalar', nt_none: 'Hozircha yangilik yo‘q', nt_read_all: 'Hammasini o‘qilgan qilish', nt_enable: 'Brauzerda bildirishnomalarni yoqish', nt_enabled: 'Brauzer bildirishnomalari yoqilgan',
  ci_text: 'Kelganingizni belgilashni unutmang — smena yaqin yoki boshlangan.', ci_btn: 'Keldim', ci_ok: 'Belgilandi. Ish kuningiz yaxshi o‘tsin!', ci_later: 'Keyinroq', ci_open: 'Belgilash', ci_err: 'Belgilab bo‘lmadi. Qayta urinib ko‘ring.',
  s_off: 'Dam olish',
  d1: 'Du', d2: 'Se', d3: 'Chor', d4: 'Pay', d5: 'Ju', d6: 'Sha', d7: 'Yak',
};
/** Слова разделов добавляет s18n.ts */
export function addSt(r: Record<string, string>, u: Record<string, string>) { Object.assign(ru, r); Object.assign(uz, u); }
export const st = (k: string, v?: Record<string, string | number>) => {
  let s = (app.lang === 'uz' && uz[k]) || ru[k] || k;
  if (v) for (const [a, b] of Object.entries(v)) s = s.replace(`{${a}}`, String(b));
  return s;
};
