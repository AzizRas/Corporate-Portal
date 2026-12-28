// Уход до конца смены: без причины отметить нельзя, решает руководитель. Можно попросить заранее: одобренное время ухода причины уже не требует.
// Отметку ухода решение не отменяет (человек действительно ушёл) — оно показывает, по уважительной ли причине.
import type { FastifyInstance } from 'fastify';
import { q } from './db.js';
import { audit, requireAuth, requireLead, teamIds } from './auth.js';
import { adminIds, approversOf, mayDecideFor } from './org-core.js';
import { dayTable, monthClosed } from './attendance-days.js';
import { notify } from './notify.js';
import { changed } from './breaks.js';
import { presenceOf } from './presence.js';
import { tzDate, tzMinutes } from './settings.js';

export const REASONS = ['health', 'family', 'work', 'boss', 'other'] as const;
export type Reason = (typeof REASONS)[number];
const RU: Record<Reason, string> = { health: 'плохо себя чувствует', family: 'семейные обстоятельства', work: 'по работе вне офиса', boss: 'руководитель разрешил', other: 'другая причина' };
/** Уйти на столько минут раньше одобренного времени — ещё не нарушение. */
const SLACK = 5;
type Run = { query: (t: string, p?: any[]) => Promise<any> };
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export interface Early { id: number; ask_at: string | null; reason: Reason; note: string; left_at: Date | null; status: 'pending' | 'approved' | 'rejected'; decision_note: string }

export const earlyOf = async (userId: number, day = tzDate(), run: Run = { query: q as any }): Promise<Early | null> => (await run.query(
  `SELECT id, to_char(ask_at,'HH24:MI') AS ask_at, reason, note, left_at, status, decision_note FROM attendance_early WHERE user_id=$1 AND work_date=$2::date`, [userId, day])).rows[0] ?? null;
/** Начало и конец сегодняшней смены; в выходной, отпуск и при ночной смене через полночь — null: рано уйти нельзя. */
export async function shiftToday(userId: number): Promise<{ start: string; end: string } | null> {
  const d = (await dayTable([userId], tzDate(), tzDate())).get(userId)?.[0];
  return d?.work && toMin(d.end) > toMin(d.start) ? { start: d.start, end: d.end } : null;
}
/** Одобрено ли уйти в эту минуту. */
export const permitted = (e: Early | null, nowMin: number) => e?.status === 'approved' && !!e.ask_at && nowMin >= toMin(e.ask_at) - SLACK;
/** Причина из запроса; «другое» без пояснения — не причина. */
export function parseReason(b: any): { reason: Reason; note: string } | null {
  const note = String(b?.note ?? '').trim().slice(0, 300), reason = b?.reason as Reason;
  return REASONS.includes(reason) && (reason !== 'other' || note) ? { reason, note } : null;
}

/** Уход раньше конца смены, внутри транзакции отметки. need — причины нет; ask — новую причину должен рассмотреть руководитель. */
export async function leaveEarly(run: Run, userId: number, end: string, now: Date, body: any): Promise<'fine' | 'need' | 'ask'> {
  const m = tzMinutes(now), day = tzDate(now);
  if (m >= toMin(end)) return 'fine';
  const e = await earlyOf(userId, day, run);
  if (permitted(e, m)) { await run.query('UPDATE attendance_early SET left_at=$2 WHERE id=$1', [e!.id, now]); return 'fine'; }
  // просьба ещё ждёт ответа — причина в ней уже есть
  const why = parseReason(body) ?? (e?.status === 'pending' && !e.left_at ? { reason: e.reason, note: e.note } : null);
  if (!why) return 'need';
  await run.query(
    `INSERT INTO attendance_early(user_id, work_date, reason, note, left_at) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (user_id, work_date) DO UPDATE SET reason=$3, note=$4, left_at=$5, status='pending', decided_by=NULL, decided_at=NULL, decision_note=''`,
    [userId, day, why.reason, why.note, now]);
  return 'ask';
}
/** Прямому руководителю; у кого руководителей нет — администратору. */
export async function tellLeader(u: { id: number; name: string }, title: string, time: string, e: { reason: Reason; note: string }) {
  const ap = await approversOf(u.id);
  await notify(ap.length ? [ap[0]] : await adminIds(u.id), 'attendance', title, `${u.name}: ${time}, ${RU[e.reason]}${e.note ? `. ${e.note}` : ''}`, '#/team');
}

export async function earlyLeaveRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth }, mgr = { preHandler: requireLead('admin') };
  const err = (reply: any, code: number, error: string) => reply.code(code).send({ error });

  app.post('/api/attendance/early', auth, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as any, day = tzDate(), why = parseReason(b);
    if (typeof b.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)) return err(reply, 400, 'invalid');
    if (!why) return err(reply, 400, 'reason_required');
    const s = await shiftToday(u.id);
    if (!s || toMin(b.time) >= toMin(s.end) || toMin(b.time) <= toMin(s.start) || toMin(b.time) < tzMinutes()) return err(reply, 400, 'bad_time');
    if ((await presenceOf([u.id])).get(u.id)?.state === 'out') return err(reply, 409, 'changed');
    // ждущую или одобренную просьбу второй не заменяют; отклонённую и уже состоявшийся уход (человек вернулся) — можно
    const r = (await q(
      `INSERT INTO attendance_early(user_id, work_date, ask_at, reason, note) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, work_date) DO UPDATE SET ask_at=$3, reason=$4, note=$5, left_at=NULL, status='pending', decided_by=NULL, decided_at=NULL, decision_note='', created_at=now()
         WHERE attendance_early.status='rejected' OR attendance_early.left_at IS NOT NULL RETURNING id`, [u.id, day, b.time, why.reason, why.note])).rows[0];
    if (!r) return err(reply, 409, 'already_pending');
    await tellLeader(u, 'Просит уйти раньше', `в ${b.time}`, why);
    await audit(req, 'early_leave_ask', String(r.id), { time: b.time, reason: why.reason });
    return { early: await earlyOf(u.id) };
  });
  app.post('/api/attendance/early/cancel', auth, async (req, reply) => {
    const r = await q('DELETE FROM attendance_early WHERE user_id=$1 AND work_date=$2::date AND left_at IS NULL', [req.user!.id, tzDate()]);
    return r.rowCount ? { ok: true } : err(reply, 404, 'not_found');
  });
  // ждут решения: ушедшие раньше и сегодняшние просьбы; вчерашняя просьба, по которой не ушли, решения уже не требует
  app.get('/api/attendance/early/team', mgr, async (req) => {
    const u = req.user!, rows = (await q(
      `SELECT e.id, e.user_id, u.name, to_char(e.work_date,'YYYY-MM-DD') AS work_date, to_char(e.ask_at,'HH24:MI') AS ask_at, e.reason, e.note, e.left_at
         FROM attendance_early e JOIN users u ON u.id=e.user_id
        WHERE e.status='pending' AND (e.left_at IS NOT NULL OR e.work_date=$2::date) AND e.user_id=ANY($1::int[]) ORDER BY e.created_at`, [await teamIds(u), tzDate()])).rows;
    const items = [];
    for (const r of rows) if (await mayDecideFor(u, r.user_id)) items.push(r);
    return { items };
  });
  app.post('/api/attendance/early/:id/decide', mgr, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const e = Number.isInteger(id) ? (await q(`SELECT user_id, to_char(work_date,'YYYY-MM-DD') AS day, to_char(ask_at,'HH24:MI') AS ask_at, left_at FROM attendance_early WHERE id=$1`, [id])).rows[0] : null;
    if (!e) return err(reply, 404, 'not_found');
    if (!(await mayDecideFor(u, e.user_id))) { await audit(req, 'access_denied', req.url); return err(reply, 403, 'forbidden'); }
    if (await monthClosed(e.day)) return err(reply, 409, 'month_closed');
    const approve = b.approve === true, note = String(b.note ?? '').trim().slice(0, 300);
    const done = await q(`UPDATE attendance_early SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 AND status='pending'`, [id, approve ? 'approved' : 'rejected', u.id, note]);
    if (!done.rowCount) return err(reply, 409, 'already_decided');
    await notify([e.user_id], 'attendance', approve ? 'Ранний уход разрешён' : 'Ранний уход не согласован',
      `${e.left_at ? `${e.day.slice(8)}.${e.day.slice(5, 7)}` : `Сегодня в ${e.ask_at}`}${note ? `: ${note}` : ''}`, '#/schedule');
    await audit(req, 'early_leave_decide', String(id), { approve, user: e.user_id, day: e.day });
    await changed(e.user_id);
    return { ok: true };
  });
}
