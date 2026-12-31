// Выбранный период и фильтры общие для списка, «следующего звонка» и отчёта: после оценки контролёр возвращается туда же.
import { dtf } from '../lib/dtf';
import { app } from '../lib/state.svelte';
export const day = (shift: number) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(Date.now() + shift * 86_400_000));
export const flt = $state({ from: day(-6), to: day(0), who: '', status: '', page: 1, rate: 1 });
export const range = () => `from=${flt.from}&to=${flt.to}`;
export const t = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
export const tx = (x: { ru: string; uz: string }) => (app.lang === 'uz' ? x.uz : x.ru);
export const callHref = (brand: string, uuid: string, at?: number) => `#/quality/${encodeURIComponent(brand)}/${encodeURIComponent(uuid)}${at === undefined ? '' : `?t=${Math.floor(at)}`}`;
export const SKIP = { silence: ['Тишина', 'Jimlik'], wrong: ['Ошибочный номер', 'Noto‘g‘ri raqam'], internal: ['Внутренний звонок', 'Ichki qo‘ng‘iroq'] } as const;
