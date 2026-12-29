// Перерывы сотрудников: лимиты, подсчёт времени, кто контролёр. Адреса — modules/breaks.ts.
// Обед и остальные перерывы считаются раздельно; что не потрачено на обед, после возвращения с него добавляется к остальным перерывам.
// «По работе» (work) больше не выбирают: вид остался только у старых записей, времени он не тратит.
import type { AuthUser } from './auth.js';
import { q } from './db.js';
import { liveBus } from './live.js';
import { dayTable, type Day } from './attendance-days.js';
import { presenceOf, type Presence } from './presence.js';
import { getSetting, tzDate } from './settings.js';

export const KINDS = ['lunch', 'tea', 'prayer', 'wc', 'personal', 'other', 'work'] as const;
export type Kind = (typeof KINDS)[number];
/** Причины, которые можно отметить. «Личное дело» (personal) тоже убрано: вместо него «Другое» с обязательным пояснением. */
export const PICK_KINDS = KINDS.filter((k) => k !== 'work' && k !== 'personal');
export interface BreakSettings { lunch: number; rest: number; max_out: Record<string, number>; office_only: boolean; /** сколько минут в день руководитель может обнулить одному сотруднику; 0 — без предела, администратора не касается */ clear_max: number; /** «Другое» дольше стольких минут считается обедом; 0 — не считается. Чай, намаз и туалет не переносим никогда */ max_one: number; /** обед короче стольких минут за день не засчитан: его остаток к остальным перерывам не добавляется; 0 — засчитан любой */ min_lunch: number; /** сколько минут даётся на один выход, кроме обеда; что не потрачено, остаётся в дневном лимите rest; 0 — без предела */ each: number; /** сколько раз в день можно выйти (COUNTED); 0 — без предела */ max_exits: number; /** сколько минут бонуса можно добавить к одному выходу; 0 — бонуса нет */ bonus_max: number; /** выход короче стольких минут бонуса не даёт */ min_bonus: number }
export const DEFAULTS: BreakSettings = { lunch: 30, rest: 60, max_out: { 1: 3, 2: 2 }, office_only: false, clear_max: 0, max_one: 15, min_lunch: 10, each: 15, max_exits: 3, bonus_max: 15, min_bonus: 3 };
export const breakSettings = async (): Promise<BreakSettings> => ({ ...DEFAULTS, ...(await getSetting<Partial<BreakSettings>>('breaks', {})) });

/** Доску видят и правят администратор (всегда) и люди с ролью «Контролёр перерывов» — её выдаёт администратор в «Управлении». */
export const isControl = (u: Pick<AuthUser, 'roles' | 'external'>): boolean => !u.external && (u.roles.includes('admin') || u.roles.includes('break_control'));
/** Перерывы отмечают все сотрудники без исключений: и руководители, и администраторы, и контролёры, с местом на доске и без него. Не люди (служебная учётная запись) и внешние — нет. */
export const isMember = (u: Pick<AuthUser, 'external' | 'is_system' | 'employment'>): boolean => !u.external && !u.is_system && u.employment !== 'dismissed';
/** Для меню (GET /api/me). */
export const breakAccess = (u: AuthUser): 'control' | 'member' | null => (isControl(u) ? 'control' : isMember(u) ? 'member' : null);

export interface BreakRow { id: number; user_id: number; kind: Kind; /** пояснение к «Другое» */ note: string; /** выбранная причина, если система перенесла перерыв в обед */ auto_from: Kind | null; /** сколько минут давалось на этот выход; null — без предела */ one_max: number | null; started_at: Date; ended_at: Date | null; by_control: boolean; auto_closed: boolean; check_state: 'pending' | 'ok' | null; objected: boolean }
/** Перерывы дня по людям; время идёт в порядке начала. */
export async function dayBreaks(ids: number[], day = tzDate()): Promise<Map<number, BreakRow[]>> {
  const r = await q<BreakRow>(
    `SELECT id::int AS id, user_id, kind, note, auto_from, one_max, started_at, ended_at, auto_closed, (started_by IS NOT NULL OR ended_by IS NOT NULL) AS by_control, check_state,
            (ended_at IS NULL AND objected_at IS NOT NULL) AS objected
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

/** Обед состоялся: с него вернулись, и за день на него ушло не меньше min_lunch минут (обед по частям складывается). Иначе «Обед» нажимали бы на несколько секунд ради остатка.
 *  Короткий обед остаётся в своём лимите, пообедать ещё можно. Закрытый системой не в счёт — сколько он длился, неизвестно. То же правило на странице — web/src/breaks/core.ts. */
export function lunchDone(rows: Pick<BreakRow, 'kind' | 'started_at' | 'ended_at' | 'auto_closed'>[], s: { min_lunch?: number }): boolean {
  const l = rows.filter((b) => b.kind === 'lunch' && !!b.ended_at && !b.auto_closed);
  return l.length > 0 && l.reduce((n, b) => n + b.ended_at!.getTime() - b.started_at.getTime(), 0) >= (s.min_lunch ?? 0) * 60_000;
}
type Lims = Pick<BreakSettings, 'lunch' | 'rest'>;
/** Лимит остальных перерывов в секундах с остатком обеда. То же правило на странице — web/src/breaks/core.ts (restLimit). */
export const restLimit = (lunchSec: number, done: boolean, s: Lims) => s.rest * 60 + (done ? Math.max(0, s.lunch * 60 - lunchSec) : 0);
/** Выходы, число которых ограничено. Обед считается отдельно, туалет и намаз не ограничены никогда. */
export const COUNTED: readonly Kind[] = ['tea', 'other', 'personal'];
/** Сколько раз за день вышел; закрытый меньше чем через минуту — случайное нажатие. То же правило на странице — web/src/breaks/core.ts. */
export const exitsUsed = (rows: Pick<BreakRow, 'kind' | 'started_at' | 'ended_at'>[]) => rows.filter((b) => COUNTED.includes(b.kind) && (!b.ended_at || b.ended_at.getTime() - b.started_at.getTime() >= 60_000)).length;
/** Бонус за день, в секундах: недобранное до one_max копится, выход дольше one_max сначала тратит бонус, и только остальное — превышение.
 *  Бонус — часть дневного лимита, а не прибавка к нему. rows — перерывы одного дня по порядку, обед и «По работе» пропускаем. То же правило на странице — web/src/breaks/core.ts. */
export function bonusDay(rows: (Pick<BreakRow, 'kind' | 'one_max' | 'auto_closed'> & { sec: number; open: boolean })[], s: Pick<BreakSettings, 'bonus_max' | 'min_bonus'>): { left: number; used: number; over: number } {
  const r = { left: 0, used: 0, over: 0 };
  for (const b of rows) {
    if (!b.one_max || b.auto_closed || b.kind === 'lunch' || b.kind === 'work') continue;
    const d = b.one_max * 60 - b.sec;
    if (d >= 0) { if (s.bonus_max && !b.open && b.sec >= s.min_bonus * 60) r.left += d; continue; }
    const take = Math.min(-d, r.left, s.bonus_max * 60);
    r.left -= take; r.used += take; r.over += -d - take;
  }
  return r;
}
/** Лимиты для страниц. */
export const limitsOf = (s: BreakSettings) => ({ lunch: s.lunch, rest: s.rest, one: s.max_one, min_lunch: s.min_lunch, each: s.each, max_exits: s.max_exits, bonus_max: s.bonus_max, min_bonus: s.min_bonus });
/** Превышение за день. each — сумма превышений по отдельным выходам: те же минуты могли превысить и дневной лимит, поэтому берём большее, а не складываем. */
export const overSec = (u: { lunch: number; rest: number }, done: boolean, s: Lims, each = 0) => Math.max(0, u.lunch - s.lunch * 60) + Math.max(0, each, u.rest - restLimit(u.lunch, done, s));
/** Обед на сегодня закончился: обедают один раз, остаток засчитанного обеда уже у остальных перерывов. Короче min_lunch — не засчитан, пообедать ещё можно. */
export const lunchSpent = (u: { lunch: number }, done: boolean, s: Pick<Lims, 'lunch'>) => done || u.lunch >= s.lunch * 60;

export const logBreak = (actor: number | null, user: number | null, action: string, meta: unknown = {}, run: { query: (t: string, p?: any[]) => Promise<unknown> } = { query: q as any }) =>
  run.query('INSERT INTO break_log(actor_id,user_id,action,meta) VALUES($1,$2,$3,$4)', [actor, user, action, JSON.stringify(meta)]);

/** «Другое» дольше max_one минут — обед, если сегодня человек ещё не обедал (обед короче min_lunch, а без этой настройки — короче минуты, не в счёт). Только идущие перерывы: завершённые и исправленные контролёром не трогаем.
 *  Вызывают раз в полминуты фоном и перед возвращением; user — один человек, at — когда он вернулся. */
export async function longToLunch(user: number | null = null, at = new Date()): Promise<number> {
  const { max_one, min_lunch } = await breakSettings();
  if (!max_one) return 0;
  const r = (await q(
    `UPDATE breaks b SET auto_from=b.kind, kind='lunch'
      WHERE b.ended_at IS NULL AND b.kind='other' AND b.work_date=$1::date AND ($2::int IS NULL OR b.user_id=$2)
        AND $3::timestamptz - b.started_at > make_interval(mins => $4::int)
        AND COALESCE((SELECT sum(l.ended_at - l.started_at) FROM breaks l WHERE l.user_id=b.user_id AND l.work_date=b.work_date AND l.kind='lunch' AND l.ended_at IS NOT NULL AND NOT l.auto_closed), interval '0') < make_interval(mins => $5::int)
      RETURNING b.id::int AS id, b.user_id, b.auto_from, b.note`, [tzDate(), user, at, max_one, Math.max(1, min_lunch)])).rows;
  for (const b of r) await logBreak(null, b.user_id, 'to_lunch', { id: b.id, kind: b.auto_from, ...(b.note ? { note: b.note } : {}) });
  if (r.length && user == null) await changed(...r.map((b) => b.user_id as number));
  return r.length;
}

/** Кого предел зала не касается: администратор, контролёр, руководитель (роль, узел структуры или место руководителя). s — break_seats. */
const trusted = (uid: string) => `(EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=${uid} AND r.role IN ('admin','break_control','manager','head'))
  OR EXISTS (SELECT 1 FROM org_nodes n WHERE n.head_user_id=${uid} AND NOT n.archived))`;
export const NO_LIMIT = `(s.is_head OR ${trusted('s.user_id')})`;
/** Чьё возвращение никто не подтверждает — те же люди: администратор, контролёр, руководитель. b — breaks. */
export const NO_CHECK = `(EXISTS (SELECT 1 FROM break_seats s WHERE s.user_id=b.user_id AND s.is_head) OR ${trusted('b.user_id')})`;
/** Кто сейчас вышел из зала и занимает место в лимите: идущий перерыв; забытый со вчера место в лимите не занимает. */
const OUT_NOW = `FROM breaks b JOIN break_seats s ON s.user_id=b.user_id WHERE b.ended_at IS NULL AND (b.work_date=$1::date OR b.started_at > now() - interval '4 hours') AND NOT ${NO_LIMIT}`;
/** Очередь на выход из зала: без неё двое, нажавшие одновременно, заняли бы одно последнее место. Возвращает, сколько уже вышло и предел; без места на доске и для тех, кого предел не касается, — null. Вызывать внутри транзакции. */
export async function lockRoom(c: { query: (t: string, p?: any[]) => Promise<any> }, userId: number): Promise<{ no: number; out: number; max: number } | null> {
  const no = (await c.query(`SELECT s.room FROM break_seats s WHERE s.user_id=$1 AND NOT ${NO_LIMIT}`, [userId])).rows[0]?.room;
  if (!no) return null;
  await c.query('SELECT pg_advisory_xact_lock(7107, $1::int)', [no]);
  return { no, out: (await c.query(`SELECT count(*)::int AS n ${OUT_NOW} AND s.room=$2`, [tzDate(), no])).rows[0].n, max: (await breakSettings()).max_out[no] ?? 50 };
}
export type Rooms = Record<string, { out: number; max: number }>;
export async function roomsNow(): Promise<Rooms> {
  const [s, r] = await Promise.all([breakSettings(), q(`SELECT s.room, count(*)::int AS n ${OUT_NOW} GROUP BY s.room`, [tzDate()])]);
  return Object.fromEntries(Object.entries(s.max_out).map(([no, max]) => [no, { max, out: r.rows.find((x) => String(x.room) === no)?.n ?? 0 }]));
}
let roomsSent = { v: 0, body: '' };
/** Сколько человек вышло из каждого зала — всем сотрудникам, без имён: у кого кнопки закрыты лимитом, у того они откроются сами. */
async function sendRooms() {
  const v = nextV(), rooms = await roomsNow(), body = JSON.stringify(rooms);
  if (v < roomsSent.v || body === roomsSent.body) return;
  roomsSent = { v, body };
  liveBus.emit('breaks_rooms', { v, rooms });
}

/* ---------- живые обновления ----------
 * Событие несёт готовое состояние людей: читаем его один раз и рассылаем всем, доски не перечитывают себя целиком. Кому что отправить, решает modules/live.ts. */
export interface LivePerson { user_id: number; items: BreakRow[]; used: { lunch: number; rest: number }; clears?: Clear[]; presence: Presence | null; off: string | null }
/** Не работает сегодня: выходной, отпуск или больничный. */
export const offKind = (d?: Day): string | null => (d && ['off', 'vacation', 'sick'].includes(d.kind) ? d.kind : null);
/** people нет — изменились места или настройки: перечитать. ids — чьи данные затронуты, nodes — их отделы (руководителю шлём только его людей). */
export interface LiveBreaks { v: number; ids: number[]; people?: LivePerson[]; nodes?: Record<number, number | null> }
let lastV = 0;
/** Номер версии: берётся ДО чтения, поэтому больший номер всегда видит не меньше изменений. */
export const nextV = () => (lastV = Math.max(Date.now(), lastV + 1));
/** Перерывы этих людей изменились. Возвращает то, что разослано: ответ на действие отдаёт это же, и страница обновляется без второго запроса. */
export async function changed(...ids: number[]): Promise<{ v: number; people?: LivePerson[] }> {
  for (const u of ids) outCache.delete(u);
  void sendRooms().catch(() => {});
  const v = nextV();
  try {
    const today = tzDate(), [br, cl, nd, pr, dt] = await Promise.all([dayBreaks(ids), dayClears(ids), q('SELECT id, node_id FROM users WHERE id=ANY($1::int[])', [ids]), presenceOf(ids), dayTable(ids, today, today)]);
    const people = ids.map((id) => ({ user_id: id, items: br.get(id) ?? [], clears: cl.get(id) ?? [], used: usedSec(br.get(id) ?? [], cl.get(id)), presence: pr.get(id) ?? null, off: offKind(dt.get(id)?.[0]) }));
    liveBus.emit('breaks', { v, ids, people, nodes: Object.fromEntries(nd.rows.map((r: any) => [r.id, r.node_id])) } satisfies LiveBreaks);
    return { v, people };
  } catch { changedAll(...ids); return { v }; }
}
/** Изменились места, настройки или состав: открытые страницы перечитывают себя. */
export function changedAll(...users: (number | null | undefined)[]) {
  const ids = users.filter((x): x is number => x != null);
  for (const u of ids) outCache.delete(u);
  void sendRooms().catch(() => {});
  liveBus.emit('breaks', { v: nextV(), ids } satisfies LiveBreaks);
}
/** Самому сотруднику — без причин обнуления: они для руководителя. */
export const mine = (e: { v: number; people?: LivePerson[] }) => ({ v: e.v, people: e.people?.map(({ clears: _, ...p }) => p) });

/* ---------- экран перерыва ----------
 * Пока идёт перерыв, портал на рабочем компьютере закрыт: не только размыт в браузере, но и сервер не отдаёт данные (423 on_break).
 * На телефоне портал открыт (таймер, чаты), и вернуться с него можно той же кнопкой: рабочий компьютер есть не у всех. Правило одно для всех, и для администратора. Возвращаются кнопкой «Я на месте» без кода: действительно ли сотрудник вернулся, проверяет контролёр; администратора, руководителя и самого контролёра не проверяет никто (NO_CHECK). (PIN убран; таблица break_pins и breaks.pin_fails остались от него и не используются.) */
export const isPhone = (ua: string | undefined) => /Mobi|Android|iPhone|iPad/i.test(ua ?? '');
const outCache = new Map<number, { at: number; out: boolean }>();
const OUT_TTL = process.env.NODE_TEST_CONTEXT ? 0 : 10_000;
export async function isLocked(u: Pick<AuthUser, 'id' | 'external' | 'is_system' | 'employment'>, ua: string | undefined): Promise<boolean> {
  if (!isMember(u) || isPhone(ua)) return false;
  let c = outCache.get(u.id);
  if (!c || Date.now() - c.at >= OUT_TTL) {
    c = { at: Date.now(), out: (await q('SELECT 1 FROM breaks WHERE user_id=$1 AND ended_at IS NULL AND work_date=$2::date', [u.id, tzDate()])).rows.length > 0 };   // забытый со вчера утром портал не закрывает
    if (outCache.size > 5000) outCache.clear();
    outCache.set(u.id, c);
  }
  return c.out;
}
const OPEN_API = new Set(['/api/me', '/api/me/consent', '/api/login', '/api/logout', '/api/live', '/api/breaks/me', '/api/breaks/stop', '/api/breaks/object']);
/** Что доступно на экране перерыва. */
export const openOnBreak = (url: string) => OPEN_API.has(url.split('?')[0]);

/** Уборка перед чтением: место уволенного освобождается, а забытый со вчера перерыв закрывается (полночь по Ташкенту) с пометкой auto_closed. */
let tidied = 0;
export async function tidy(): Promise<void> {
  // два UPDATE на каждое открытие доски не нужны: уборка раз в полминуты
  if (!process.env.NODE_TEST_CONTEXT && Date.now() - tidied < 30_000) return;
  tidied = Date.now();
  const gone = (await q(
    `WITH g AS (SELECT s.id, s.user_id FROM break_seats s JOIN users u ON u.id=s.user_id WHERE NOT u.active OR u.employment='dismissed' FOR UPDATE OF s)
     UPDATE break_seats s SET user_id=NULL FROM g WHERE s.id=g.id RETURNING g.user_id, s.room, s.no`)).rows;
  for (const g of gone) await logBreak(null, g.user_id, 'left', { room: g.room, no: g.no });
  const old = (await q(
    `UPDATE breaks SET ended_at = GREATEST(started_at, ((work_date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent')), auto_closed=true
      WHERE ended_at IS NULL AND work_date < $1::date AND started_at < now() - interval '4 hours' RETURNING id::int AS id, user_id`, [tzDate()])).rows;
  for (const b of old) await logBreak(null, b.user_id, 'auto_closed', { id: b.id });
  if (gone.length || old.length) changedAll(...old.map((b) => b.user_id));
}
