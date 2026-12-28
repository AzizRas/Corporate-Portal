// Перерывы сотрудников: лимиты, подсчёт времени, кто контролёр. Адреса — modules/breaks.ts.
// Обед и остальные перерывы считаются раздельно; что не потрачено на обед, после возвращения с него добавляется к остальным перерывам.
// «По работе» (work) больше не выбирают: вид остался только у старых записей, времени он не тратит.
import type { AuthUser } from './auth.js';
import { q } from './db.js';
import { liveBus } from './live.js';
import { getSetting, tzDate } from './settings.js';

export const KINDS = ['lunch', 'tea', 'prayer', 'wc', 'personal', 'other', 'work'] as const;
export type Kind = (typeof KINDS)[number];
/** Причины, которые можно отметить. */
export const PICK_KINDS = KINDS.filter((k) => k !== 'work');
export interface BreakSettings { lunch: number; rest: number; head_limited: boolean; max_out: Record<string, number>; depts: number[]; office_only: boolean; /** сколько минут в день руководитель может обнулить одному сотруднику; 0 — без предела, администратора не касается */ clear_max: number }
export const DEFAULTS: BreakSettings = { lunch: 30, rest: 60, head_limited: false, max_out: { 1: 3, 2: 2 }, depts: [], office_only: false, clear_max: 0 };
export const PIN_TRIES = 3;
export const breakSettings = async (): Promise<BreakSettings> => ({ ...DEFAULTS, ...(await getSetting<Partial<BreakSettings>>('breaks', {})) });

/** Доску видят и правят администратор (всегда) и люди с ролью «Контролёр перерывов» — её выдаёт администратор в «Управлении». */
export const isControl = (u: Pick<AuthUser, 'roles' | 'external'>): boolean => !u.external && (u.roles.includes('admin') || u.roles.includes('break_control'));
/** Участник: сидит на месте доски или работает в отделе из настроек (новичок без места тоже отмечает перерывы). */
export async function isMember(u: Pick<AuthUser, 'id' | 'dept_id' | 'external' | 'is_system'>): Promise<boolean> {
  if (u.external || u.is_system) return false;
  if (u.dept_id != null && (await breakSettings()).depts.includes(u.dept_id)) return true;
  return (await q('SELECT 1 FROM break_seats WHERE user_id=$1', [u.id])).rows.length > 0;
}
/** Для меню (GET /api/me). */
export async function breakAccess(u: AuthUser): Promise<'control' | 'member' | null> {
  return isControl(u) ? 'control' : (await isMember(u)) ? 'member' : null;
}

export interface BreakRow { id: number; user_id: number; kind: Kind; started_at: Date; ended_at: Date | null; by_control: boolean; auto_closed: boolean; check_state: 'pending' | 'ok' | null; pin_locked: boolean; objected: boolean }
/** Перерывы дня по людям; время идёт в порядке начала. */
export async function dayBreaks(ids: number[], day = tzDate()): Promise<Map<number, BreakRow[]>> {
  const r = await q<BreakRow>(
    `SELECT id::int AS id, user_id, kind, started_at, ended_at, auto_closed, (started_by IS NOT NULL OR ended_by IS NOT NULL) AS by_control, check_state,
            (ended_at IS NULL AND pin_fails >= ${PIN_TRIES}) AS pin_locked, (ended_at IS NULL AND objected_at IS NOT NULL) AS objected
       FROM breaks WHERE user_id = ANY($1::int[]) AND (work_date=$2::date OR ended_at IS NULL) ORDER BY started_at`, [ids, day]);
  const out = new Map<number, BreakRow[]>();
  for (const b of r.rows) out.set(b.user_id, [...(out.get(b.user_id) ?? []), b]);
  return out;
}
export interface Clear { id: number; user_id: number; pot: 'lunch' | 'rest'; sec: number; reason: string; actor: string | null }
/** Что обнулено за день: сами перерывы остаются, списанные секунды вычитаются из потраченных. */
export async function dayClears(ids: number[], day = tzDate(), run: { query: (t: string, p?: any[]) => Promise<any> } = { query: q as any }): Promise<Map<number, Clear[]>> {
  const out = new Map<number, Clear[]>();
  for (const c of (await run.query('SELECT c.id, c.user_id, c.pot, c.sec, c.reason, a.name AS actor FROM break_clears c LEFT JOIN users a ON a.id=c.actor_id WHERE c.user_id=ANY($1::int[]) AND c.work_date=$2::date ORDER BY c.id', [ids, day])).rows as Clear[]) out.set(c.user_id, [...(out.get(c.user_id) ?? []), c]);
  return out;
}
/** Потрачено секунд за завершённые перерывы; идущий сейчас страница досчитывает сама от его начала. */
export function usedSec(rows: BreakRow[], clears: Pick<Clear, 'pot' | 'sec'>[] = []): { lunch: number; rest: number } {
  const u = { lunch: 0, rest: 0 };
  for (const b of rows) if (b.ended_at && b.kind !== 'work') u[b.kind === 'lunch' ? 'lunch' : 'rest'] += Math.round((b.ended_at.getTime() - b.started_at.getTime()) / 1000);
  for (const c of clears) u[c.pot] = Math.max(0, u[c.pot] - c.sec);
  return u;
}

/** Обед состоялся: с него вернулись. Закрытый системой не в счёт — сколько он длился, неизвестно. */
export const lunchDone = (rows: Pick<BreakRow, 'kind' | 'ended_at' | 'auto_closed'>[]) => rows.some((b) => b.kind === 'lunch' && !!b.ended_at && !b.auto_closed);
type Lims = Pick<BreakSettings, 'lunch' | 'rest'>;
/** Лимит остальных перерывов в секундах с остатком обеда. То же правило на странице — web/src/breaks/core.ts (restLimit). */
export const restLimit = (lunchSec: number, done: boolean, s: Lims) => s.rest * 60 + (done ? Math.max(0, s.lunch * 60 - lunchSec) : 0);
export const overSec = (u: { lunch: number; rest: number }, done: boolean, s: Lims) => Math.max(0, u.lunch - s.lunch * 60) + Math.max(0, u.rest - restLimit(u.lunch, done, s));
/** Можно ли ещё обедать: остаток первого обеда мог уже уйти на другие перерывы. */
export const lunchSpent = (u: { lunch: number; rest: number }, done: boolean, s: Lims) => u.lunch >= s.lunch * 60 || (done && u.rest >= restLimit(u.lunch, done, s));

export const logBreak = (actor: number | null, user: number | null, action: string, meta: unknown = {}, run: { query: (t: string, p?: any[]) => Promise<unknown> } = { query: q as any }) =>
  run.query('INSERT INTO break_log(actor_id,user_id,action,meta) VALUES($1,$2,$3,$4)', [actor, user, action, JSON.stringify(meta)]);

/** Открытым доскам и самим сотрудникам: «перечитайте». Содержимого в событии нет. */
export const changed = (...users: (number | null | undefined)[]) => { for (const u of users) if (u != null) outCache.delete(u); liveBus.emit('breaks', users.filter((x): x is number => x != null)); };

/* ---------- экран перерыва ----------
 * Пока идёт перерыв, портал на рабочем компьютере закрыт: не только размыт в браузере, но и сервер не отдаёт данные (423 on_break).
 * На телефоне портал открыт (таймер, чаты), но отметить возвращение с него нельзя. Контролёров и админа экран не закрывает: иначе некому снять блокировку. */
export const isPhone = (ua: string | undefined) => /Mobi|Android|iPhone|iPad/i.test(ua ?? '');
const outCache = new Map<number, { at: number; out: boolean }>();
const OUT_TTL = process.env.NODE_TEST_CONTEXT ? 0 : 10_000;
export async function isLocked(u: Pick<AuthUser, 'id' | 'roles' | 'external' | 'dept_id' | 'is_system'>, ua: string | undefined): Promise<boolean> {
  if (u.external || isPhone(ua)) return false;
  let c = outCache.get(u.id);
  if (!c || Date.now() - c.at >= OUT_TTL) {
    c = { at: Date.now(), out: (await q('SELECT 1 FROM breaks WHERE user_id=$1 AND ended_at IS NULL AND work_date=$2::date', [u.id, tzDate()])).rows.length > 0 };   // забытый со вчера утром портал не закрывает
    if (outCache.size > 5000) outCache.clear();
    outCache.set(u.id, c);
  }
  return c.out && !isControl(u) && await isMember(u);
}
const OPEN_API = new Set(['/api/me', '/api/me/consent', '/api/login', '/api/logout', '/api/live', '/api/breaks/me', '/api/breaks/stop', '/api/breaks/pin', '/api/breaks/object']);
/** Что доступно на экране перерыва. */
export const openOnBreak = (url: string) => OPEN_API.has(url.split('?')[0]);

/** Уборка перед чтением: место уволенного освобождается, а забытый со вчера перерыв закрывается (полночь по Ташкенту) с пометкой auto_closed. */
export async function tidy(): Promise<void> {
  const gone = (await q(
    `WITH g AS (SELECT s.id, s.user_id FROM break_seats s JOIN users u ON u.id=s.user_id WHERE NOT u.active OR u.employment='dismissed' FOR UPDATE OF s)
     UPDATE break_seats s SET user_id=NULL FROM g WHERE s.id=g.id RETURNING g.user_id, s.room, s.no`)).rows;
  for (const g of gone) await logBreak(null, g.user_id, 'left', { room: g.room, no: g.no });
  const old = (await q(
    `UPDATE breaks SET ended_at = GREATEST(started_at, ((work_date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent')), auto_closed=true
      WHERE ended_at IS NULL AND work_date < $1::date AND started_at < now() - interval '4 hours' RETURNING id::int AS id, user_id`, [tzDate()])).rows;
  for (const b of old) await logBreak(null, b.user_id, 'auto_closed', { id: b.id });
  if (gone.length || old.length) changed(...old.map((b) => b.user_id));
}
