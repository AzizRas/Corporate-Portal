import { dtf, nf } from './dtf';
import { app } from './state.svelte';

export const fmtMoney = (n: number | null | undefined) =>
  n == null ? '—' : nf('ru-RU').format(Math.round(n)).replace(/ /g, ' ');
export const fmtSum = (n: number | null | undefined) => (n == null ? '—' : `${fmtMoney(n)} ${app.lang === 'uz' ? 'so‘m' : 'сум'}`);
export const fmtMln = (n: number) => `${(n / 1e6).toFixed(1).replace('.', ',')} ${app.lang === 'uz' ? 'mln' : 'млн'}`;
const MONTHS_RU = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_UZ = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
const MONTHS_RU_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_UZ_FULL = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
export const monthShort = (ym: string) => (app.lang === 'uz' ? MONTHS_UZ : MONTHS_RU)[Number(ym.slice(5, 7)) - 1];
export const monthLong = (ym: string) => `${(app.lang === 'uz' ? MONTHS_UZ_FULL : MONTHS_RU_FULL)[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const fmtTime = (iso: string) => dtf('ru', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
// дата по Ташкенту [год, месяц, день]; в браузерах нет узбекских названий месяцев (выходит «2026 M12 6»), поэтому для uz собираем строку сами
const tkYmd = (iso: string) => dtf('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).split('-').map(Number);
export const fmtDate = (iso: string) => {
  if (app.lang !== 'uz') return dtf('ru', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
  const [y, m, d] = tkYmd(iso); return `${d} ${MONTHS_UZ[m - 1]} ${y}`;
};
/** Короткая дата без года: «7 дек.» / «7 dek». */
export const fmtDay = (iso: string) => {
  if (app.lang !== 'uz') return dtf('ru', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'short' }).format(new Date(iso));
  const [, m, d] = tkYmd(iso); return `${d} ${MONTHS_UZ[m - 1]}`;
};
/** Короткий день недели по Ташкенту: «пн» / «Du» (в браузерах нет узбекских названий — выходит «Mon»). */
const WD_UZ: Record<string, string> = { Sun: 'Yak', Mon: 'Du', Tue: 'Se', Wed: 'Chor', Thu: 'Pay', Fri: 'Ju', Sat: 'Sha' };
export const fmtWeekday = (iso: string) => {
  if (app.lang !== 'uz') return dtf('ru', { timeZone: 'Asia/Tashkent', weekday: 'short' }).format(new Date(iso));
  return WD_UZ[dtf('en-US', { timeZone: 'Asia/Tashkent', weekday: 'short' }).format(new Date(iso))];
};
/** День недели и дата: «пятница, 1 января» / «Juma, 1-yanvar». */
const WD_UZ_FULL: Record<string, string> = { Sun: 'Yakshanba', Mon: 'Dushanba', Tue: 'Seshanba', Wed: 'Chorshanba', Thu: 'Payshanba', Fri: 'Juma', Sat: 'Shanba' };
export const fmtDayLong = (iso: string) => {
  if (app.lang !== 'uz') return dtf('ru', { timeZone: 'Asia/Tashkent', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
  const [, m, d] = tkYmd(iso);
  return `${WD_UZ_FULL[dtf('en-US', { timeZone: 'Asia/Tashkent', weekday: 'short' }).format(new Date(iso))]}, ${d}-${MONTHS_UZ_FULL[m - 1].toLowerCase()}`;
};
/** «7 дек., 10:28» / «7 dek, 10:28». */
export const fmtDayTime = (iso: string) => `${fmtDay(iso)}, ${fmtTime(iso)}`;
export const fmtDateTime = (iso: string) => `${fmtDate(iso)} ${fmtTime(iso)}`;
export const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const nowMonth = () => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()).slice(0, 7);
export const pick = <T extends Record<string, any>>(o: T, base: string) => (app.lang === 'uz' && o[`${base}_uz`]) || o[`${base}_ru`];

/** Уведомления с сервера могут начинаться с эмодзи (например, значок календаря перед именем): в интерфейсе значки линейные, поэтому эмодзи в начале убираем. */
export const stripEmoji = (t: string) => t.replace(/^[\p{Extended_Pictographic}️\s]+/u, '') || t;
