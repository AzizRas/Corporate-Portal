// Чистые расчёты перерывов: сколько потрачено и осталось. Время — в секундах.
export const KINDS = ['lunch', 'tea', 'prayer', 'wc', 'personal', 'other', 'work'] as const;
export type Kind = (typeof KINDS)[number];
export interface Item { id: number; kind: Kind; started_at: string; ended_at: string | null; by_control: boolean; auto_closed: boolean; check_state: 'pending' | 'ok' | null; pin_locked: boolean; objected: boolean }
export interface Limits { lunch: number; rest: number }
export interface Person { user_id: number; name: string; position?: string; items: Item[]; used: { lunch: number; rest: number }; off: string | null; limited: boolean }
export interface Seat extends Partial<Person> { id: number; room: number; no: number; is_head: boolean; closed: boolean }

export const openOf = (items?: Item[]) => items?.find((i) => !i.ended_at) ?? null;
/** Последний перерыв завершён по PIN и ждёт проверки контролёра. */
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
  return limits[pot(o.kind)] * 60 - spent(p, pot(o.kind), now);
}
export const clock = (sec: number) => { const s = Math.abs(Math.trunc(sec)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
export const shortName = (n: string) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0]; };
export const initials = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
