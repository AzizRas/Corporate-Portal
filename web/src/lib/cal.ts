// Расчёты календаря без DOM: дни — строки ГГГГ-ММ-ДД, месяцы — ГГГГ-ММ, неделя с понедельника.
const pad = (n: number, l = 2) => String(n).padStart(l, '0');
const iso = (d: Date) => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export const MONTHS = {
  ru: ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'],
  uz: ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'],
};
const OF_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const WEEK = { ru: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'], uz: ['Du', 'Se', 'Chor', 'Pay', 'Ju', 'Sha', 'Yak'] };

export const addDay = (day: string, n: number) => { const d = utc(day); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const addMonth = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number), k = y * 12 + m - 1 + n; return `${pad(Math.floor(k / 12), 4)}-${pad((k % 12) + 1)}`; };
/** Тот же день через n месяцев; если такого числа нет — последнее число месяца. */
export function sameDay(day: string, n: number) {
  const ym = addMonth(day.slice(0, 7), n), last = addDay(`${addMonth(ym, 1)}-01`, -1);
  return `${ym}-${day.slice(8)}` > last ? last : `${ym}-${day.slice(8)}`;
}
/** Шесть недель, в которые попадает месяц. */
export function cells(ym: string): string[] {
  const first = `${ym}-01`, start = addDay(first, -((utc(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDay(start, i));
}
export const clamp = (v: string, min: string, max: string) => (min && v < min ? min : max && v > max ? max : v);
/** Подпись дня в переписке: «24 декабря», прошлые годы — с годом. */
export function dayTitle(day: string, today: string, uz: boolean) {
  const [y, m, d] = day.split('-').map(Number), old = day.slice(0, 4) !== today.slice(0, 4);
  return uz ? `${old ? `${y}-yil ` : ''}${d}-${MONTHS.uz[m - 1].toLowerCase()}` : `${d} ${OF_RU[m - 1]}${old ? ` ${y}` : ''}`;
}

/** Сколько дней в периоде, считая оба края. */
export const daysIn = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 864e5) + 1;
export const daysWord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'дня' : 'дней');
/** Готовые периоды для отчётов; текущие неделя и месяц — по сегодняшний день. */
export function presets(today: string): { ru: string; uz: string; from: string; to: string }[] {
  const mon = addDay(today, -((utc(today).getUTCDay() + 6) % 7)), first = `${today.slice(0, 7)}-01`;
  return [
    { ru: 'Сегодня', uz: 'Bugun', from: today, to: today },
    { ru: 'Эта неделя', uz: 'Bu hafta', from: mon, to: today },
    { ru: 'Прошлая неделя', uz: 'O‘tgan hafta', from: addDay(mon, -7), to: addDay(mon, -1) },
    { ru: 'Этот месяц', uz: 'Bu oy', from: first, to: today },
    { ru: 'Прошлый месяц', uz: 'O‘tgan oy', from: `${addMonth(today.slice(0, 7), -1)}-01`, to: addDay(first, -1) },
  ];
}
