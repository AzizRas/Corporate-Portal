// Кому и что сообщать по заявкам: колокольчик и push на языке сотрудника, событие в открытые вкладки, напоминания менеджерам о запросах срока.
import { q } from '../db.js';
import { liveBus } from '../live.js';
import { notify } from '../notify.js';
import { pushTo } from '../push.js';
import { NOT_OPEN } from './data.js';
import { arizaPool } from './pool.js';

export type Text = (t: (ru: string, uz: string) => string) => { title: string; body: string };
/** Событие без содержимого: вкладка сама перечитает то, что человеку доступно. */
export interface ArizaEvent { kind: 'eta' | 'akt' | 'data' | 'calls'; manager: number | null; to: number[] }
export const ETA_URL = '/#/ariza/eta', AKT_URL = '/#/ariza/akt';
/** Уведомление открывает сам запрос, а в шторке телефона разные заявки не вытесняют друг друга: там сообщения различаются по ссылке. */
export const etaUrl = (id: number) => `${ETA_URL}/${id}`;

export async function regionManagers(regionIds: number[]): Promise<{ regionId: number; userId: number }[]> {
  return (await q('SELECT r.id AS "regionId",u.id AS "userId" FROM arizalar.regions r JOIN users u ON u.id=r.user_id AND u.active WHERE r.active AND r.id=ANY($1::int[])', [regionIds])).rows as any;
}
export const chiefs = async (role: 'admin'): Promise<number[]> => (await q('SELECT a.user_id AS id FROM arizalar.access a JOIN users u ON u.id=a.user_id AND u.active WHERE a.role=$1', [role])).rows.map((r) => r.id);

export async function changed(kind: 'eta' | 'akt', regionId: number | null, to: number[] = []) {
  const manager = regionId ? (await regionManagers([regionId]))[0]?.userId ?? null : null;
  liveBus.emit('ariza', { kind, manager, to } satisfies ArizaEvent);
  return manager;
}

async function byLang(ids: number[], send: (ids: number[], m: { title: string; body: string }) => Promise<unknown>, text: Text) {
  if (!ids.length) return;
  const rows = (await q('SELECT id,lang FROM users WHERE id=ANY($1::int[]) AND active', [[...new Set(ids)]])).rows;
  for (const uz of [false, true]) {
    const part = rows.filter((r) => (r.lang === 'uz') === uz).map((r) => r.id as number);
    if (part.length) await send(part, text((ru, z) => (uz ? z : ru)));
  }
}
/** Ошибка уведомления не отменяет уже сохранённое действие. */
export const tell = (ids: number[], link: string, text: Text, sticky = false) =>
  byLang(ids, (to, m) => notify(to, 'ariza', m.title, m.body, link, { sticky }), text).catch((e) => console.error('[ariza]', e));

/* ---------- напоминания ---------- */
export const REMIND_MINUTES = 5;
const SLACK_MS = 15_000;   // проверка идёт раз в 30 секунд: пятиминутное напоминание не должно съезжать на шаг
const range = (v: string | undefined, d: [number, number]): [number, number] => { const m = /^(\d{1,2})-(\d{1,2})$/.exec(v ?? ''); return m ? [Number(m[1]), Number(m[2])] : d; };
const LATEST = (where: string) => `(SELECT DISTINCT ON (request_id) request_id, filial, status FROM history
  WHERE request_id IN (SELECT request_id FROM eta_requests WHERE ${where}) ORDER BY request_id, day DESC) n
  JOIN filials f ON f.name = n.filial JOIN regions r ON r.id = f.region_id AND r.active`;
type Row = { request: string; regionId: number; category?: string };
const list = (rows: Row[]) => `${rows.slice(0, 5).map((r) => r.request).join(', ')}${rows.length > 5 ? ' …' : ''}`;
async function byManager(rows: Row[]) {
  const out = new Map<number, Row[]>();
  for (const m of await regionManagers([...new Set(rows.map((r) => r.regionId))])) out.set(m.userId, [...(out.get(m.userId) ?? []), ...rows.filter((r) => r.regionId === m.regionId)]);
  return out;
}

/** Пока данные — копия дашборда, писать в портал нельзя: следующая копия всё заменит (см. copy.ts). После последней копии или без копирования — можно. */
export async function readOnly(): Promise<boolean> {
  return (await arizaPool().query('SELECT EXISTS(SELECT 1 FROM copy_runs) AND NOT EXISTS(SELECT 1 FROM copy_runs WHERE final) AS ro')).rows[0].ro;
}

/** Менеджеру: утром в обещанный день — «сегодня срок», а по запросам без ответа — каждые 5 минут в рабочее время (WORK_HOURS, WORK_DAYS). В колокольчик не пишем, только push. */
export async function remind(now = new Date()): Promise<number> {
  if (await readOnly()) return 0;   // напоминает дашборд
  const d = new Date(now.getTime() + 5 * 3600_000), day = d.toISOString().slice(0, 10), hour = d.getUTCHours(), weekday = d.getUTCDay() || 7;
  const [from, to] = range(process.env.WORK_HOURS, [9, 18]), [first, last] = range(process.env.WORK_DAYS, [1, 6]);
  if (hour < from || hour >= to) return 0;
  const pool = arizaPool(), push = (ids: number[], text: Text, what: 'today' | 'wait', sticky: boolean) => byLang(ids, (x, m) => pushTo(x, { ...m, url: `${ETA_URL}/${what}`, sticky }, { kind: 'ariza' }), text);
  const due = (await pool.query(
    `UPDATE eta_requests e SET due_notified_at = $1 FROM ${LATEST("status = 'answered'")}
     WHERE n.request_id = e.request_id AND n.status <> ALL($2) AND e.promised_date = $3 AND e.due_notified_at IS NULL
       AND (e.answered_at AT TIME ZONE 'Asia/Tashkent')::date < $3::date
       AND e.id IN (SELECT DISTINCT ON (request_id) id FROM eta_requests WHERE status = 'answered' ORDER BY request_id, id DESC)
     RETURNING e.request_id::text AS request, r.id AS "regionId"`, [now, NOT_OPEN, day])).rows as Row[];
  for (const [id, rows] of await byManager(due)) await push([id], (t) => ({ title: t(`Срок сегодня, заявок: ${rows.length}`, `Bugun muddat: ${rows.length} ta ariza`), body: list(rows) }), 'today', true);
  if (weekday < first || weekday > last) return due.length;
  const waiting = (await pool.query(
    `UPDATE eta_requests e SET auto_reminded_at = $1 FROM ${LATEST("status = 'pending'")}
     WHERE n.request_id = e.request_id AND n.status <> ALL($2) AND e.status = 'pending' AND coalesce(e.auto_reminded_at, e.requested_at) <= $3
     RETURNING e.request_id::text AS request, r.id AS "regionId", e.category`, [now, NOT_OPEN, new Date(now.getTime() - REMIND_MINUTES * 60_000 + SLACK_MS)])).rows as Row[];
  for (const [id, rows] of await byManager(waiting)) {
    const urgent = rows.some((r) => r.category === 'urgent');
    await push([id], (t) => ({ title: `${urgent ? t('СРОЧНО! ', 'ZARUR! ') : ''}${t(`Ждут ответа, запросов: ${rows.length}`, `Javob kutilmoqda: ${rows.length} ta so‘rov`)}`, body: list(rows) }), 'wait', urgent);
  }
  return due.length + waiting.length;
}
