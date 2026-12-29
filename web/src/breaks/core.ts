// Чистые расчёты перерывов: сколько потрачено и осталось. Время — в секундах.
import { firstName } from '../lib/person-name';
export const KINDS = ['lunch', 'tea', 'prayer', 'wc', 'personal', 'other', 'work'] as const;
export type Kind = (typeof KINDS)[number];
/** Причины на кнопках. «По работе» и «Личное дело» остались только в старых записях. */
export const PICK_KINDS = KINDS.filter((k) => k !== 'work' && k !== 'personal');
export interface Item { id: number; kind: Kind; /** пояснение к «Другое» */ note?: string; /** выбранная причина, если система перенесла перерыв в обед */ auto_from?: Kind | null; /** сколько минут давалось на этот выход, кроме обеда; пусто — без предела */ one_max?: number | null; started_at: string; ended_at: string | null; by_control: boolean; auto_closed: boolean; check_state: 'pending' | 'ok' | null; objected: boolean }
/** Обнулённое время за день: из какого лимита, сколько секунд, почему и кем. */
export interface Clear { id: number; pot: 'lunch' | 'rest'; sec: number; reason: string; actor: string | null }
/** На работе ли человек по отметкам «Пришёл / Ушёл»; null — офис не задан, отметки не учитываются. */
export interface Presence { state: 'in' | 'out' | 'no'; at: string | null }
export const canBreak = (p: { presence?: Presence | null }) => !p.presence || p.presence.state === 'in';
/** Сколько человек сейчас вышло из зала и сколько можно; v — версия события, из которого взято. */
export interface Room { out: number; max: number; v?: number }
export const roomFull = (r?: Room | null) => !!r && r.out >= r.max;
export interface Limits { lunch: number; rest: number; /** «Другое» дольше стольких минут — обед; 0 — нет */ one?: number; /** обед короче стольких минут за день не засчитан: остаток не переходит */ min_lunch?: number; /** минут на один выход, кроме обеда; 0 — без предела */ each?: number }
export interface Person { user_id: number; name: string; position?: string; avatar_v?: number; items: Item[]; used: { lunch: number; rest: number }; off: string | null; presence?: Presence | null; can_clear?: boolean; /** false — руководитель: контролёр его время не отмечает и не правит */ can_mark?: boolean; clears?: Clear[] }
export interface Seat extends Partial<Person> { id: number; room: number; no: number; is_head: boolean; closed: boolean; /** предел зала не касается: администратор, контролёр, руководитель */ no_limit?: boolean }

export const openOf = (items?: Item[]) => items?.find((i) => !i.ended_at) ?? null;
/** Последний перерыв завершён самим сотрудником и ждёт проверки контролёра. */
export const toCheck = (items?: Item[]) => { const i = items?.at(-1); return i?.ended_at && i.check_state === 'pending' ? i : null; };
export const elapsed = (i: Item, now: number) => Math.max(0, Math.floor((now - Date.parse(i.started_at)) / 1000));
export const pot = (k: Kind): 'lunch' | 'rest' => (k === 'lunch' ? 'lunch' : 'rest');
/** Потрачено с учётом идущего перерыва. */
export function spent(p: { used: Limits; items: Item[] }, which: 'lunch' | 'rest', now: number): number {
  const o = openOf(p.items);
  return p.used[which] + (o && o.kind !== 'work' && pot(o.kind) === which ? elapsed(o, now) : 0);
}
/** Осталось секунд у идущего перерыва (меньше нуля — сверх); null — время не ограничено. */
export function leftOf(p: { used: Limits; items: Item[] }, limits: Limits | null, now: number): number | null {
  const o = openOf(p.items);
  if (!o || !limits || o.kind === 'work') return null;
  const L = limits.lunch * 60 - spent(p, 'lunch', now), R = restLimit(p, limits, now) - spent(p, 'rest', now);
  return pot(o.kind) === 'rest' ? Math.min(R, exitLeft(o, now)) : lunchDone(p.items, limits) ? Math.min(L, limits.rest * 60 + L - spent(p, 'rest', now)) : L;
}
/** Осталось секунд на этот выход; без предела — бесконечность. Неиспользованное остаётся в дневном лимите. */
const exitLeft = (o: Item, now: number) => (o.one_max && pot(o.kind) === 'rest' ? o.one_max * 60 - elapsed(o, now) : Infinity);
/** Время идущего перерыва ограничено самим выходом (15 минут), а не остатком на день. */
export function byExit(p: { used: Limits; items: Item[] }, limits: Limits | null, now: number): boolean {
  const o = openOf(p.items);
  return !!o && leftOf(p, limits, now) === exitLeft(o, now);
}
/** Доля оставшегося времени идущего перерыва (0…100) для дуги таймера. */
export function shareOf(p: { used: Limits; items: Item[] }, limits: Limits, now: number): number {
  const o = openOf(p.items), l = leftOf(p, limits, now);
  if (!o || l === null || l < 0) return 100;
  return (l / Math.max(1, exitLeft(o, now) < Infinity ? l + elapsed(o, now) : limitOf(p, o.kind, limits, now))) * 100;
}
const lunches = (items: Item[]) => items.filter((i) => i.kind === 'lunch' && !!i.ended_at && !i.auto_closed);
const lunchMs = (items: Item[]) => lunches(items).reduce((n, i) => n + Date.parse(i.ended_at!) - Date.parse(i.started_at), 0);
const lunchDone = (items: Item[], l: Limits) => lunches(items).length > 0 && lunchMs(items) >= (l.min_lunch ?? 0) * 60_000;
/** С обеда вернулись слишком быстро: он не засчитан, остаток ждёт настоящего обеда. */
export const lunchShort = (items: Item[], l: Limits) => lunches(items).length > 0 && !lunchDone(items, l) && openOf(items)?.kind !== 'lunch';
/** Лимит остальных перерывов в секундах: вернулся с обеда раньше — остаток обеда добавляется сюда. То же правило на сервере — server/src/breaks.ts. */
export const restLimit = (p: { used: Limits; items: Item[] }, limits: Limits, now: number) => limits.rest * 60 + (lunchDone(p.items, limits) ? Math.max(0, limits.lunch * 60 - spent(p, 'lunch', now)) : 0);
/** Лимит (секунды) того вида, к которому относится перерыв. */
export const limitOf = (p: { used: Limits; items: Item[] }, k: Kind, limits: Limits, now: number) => (pot(k) === 'lunch' ? limits.lunch * 60 : restLimit(p, limits, now));
/** Обед на сегодня закончился: потрачен сам или его остаток ушёл на другие перерывы. */
export const lunchSpent = (p: { used: Limits; items: Item[] }, limits: Limits, now: number) => spent(p, 'lunch', now) >= limits.lunch * 60 || (lunchDone(p.items, limits) && spent(p, 'rest', now) >= restLimit(p, limits, now));
export const clock = (sec: number) => { const s = Math.abs(Math.trunc(sec)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
/** ФИО в базе обычно начинается с фамилии: «KARIMOV DAVRON …» → имя «Davron» и первая буква фамилии «K». */
function nameParts(n: string): [string, string] {
  const [a = '', b = ''] = n.trim().split(/\s+/), first = firstName(n), last = first.toLowerCase() === a.toLowerCase() ? b : a;
  return [first, /^\p{L}/u.test(last) ? last[0].toUpperCase() : ''];
}
/** «Davron K.» — так люди подписаны на доске. */
export const shortName = (n: string) => { const [f, l] = nameParts(n); return l ? `${f} ${l}.` : f; };
export const initials = (n: string) => nameParts(n).map((x) => x[0] ?? '').join('').toUpperCase();
