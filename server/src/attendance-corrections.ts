// Запросы на исправление отметок: сотрудник просит добавить пропущенный приход/уход (за последние 7 дней), решает его руководитель.
import type { FastifyInstance } from 'fastify';
import { q } from './db.js';
import { audit, requireAuth, requireLead, teamIds } from './auth.js';
import { adminIds, approversOf, mayDecideFor } from './org-core.js';
import { monthClosed } from './attendance-days.js';
import { notify } from './notify.js';
import { changed } from './breaks.js';
import { tzDate } from './settings.js';

export const CORRECTION_DAYS = 7;
const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));
const isTime = (x: unknown): x is string => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const ddmm = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}`;
const err = (reply: any, code: number, error: string) => reply.code(code).send({ error });
const SEL = `c.id, c.user_id, u.name, u.position, to_char(c.work_date,'YYYY-MM-DD') AS work_date, c.kind, c.at, c.reason, c.status, c.decision_note, c.created_at`;

export async function attendanceCorrectionRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth }, mgr = { preHandler: requireLead('admin') };

  app.post('/api/attendance/corrections', auth, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as any;
    const today = tzDate(), oldest = tzDate(new Date(Date.now() - CORRECTION_DAYS * 864e5));
    if (!isDay(b.date) || !isTime(b.time) || !['in', 'out'].includes(b.kind)) return err(reply, 400, 'invalid');
    if (b.date > today) return err(reply, 400, 'future');
    if (b.date < oldest) return err(reply, 400, 'too_old');
    if (await monthClosed(b.date)) return err(reply, 409, 'month_closed');
    const reason = String(b.reason ?? '').trim();
    if (!reason) return err(reply, 400, 'reason_required');
    const at = new Date(`${b.date}T${b.time}:00+05:00`);      // время вводится по Ташкенту
    if (at.getTime() > Date.now()) return err(reply, 400, 'future');
    const dup = await q(`SELECT 1 FROM attendance_corrections WHERE user_id=$1 AND work_date=$2 AND kind=$3 AND status='pending'`, [u.id, b.date, b.kind]);
    if (dup.rows.length) return err(reply, 409, 'already_pending');
    const r = (await q(
      `INSERT INTO attendance_corrections(user_id,work_date,kind,at,reason) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [u.id, b.date, b.kind, at, reason.slice(0, 500)])).rows[0];
    // приходит прямому руководителю; у кого руководителей нет (верх структуры) — администратору. HR в этом не участвует
    const ap = await approversOf(u.id);
    await notify(ap.length ? [ap[0]] : await adminIds(u.id), 'attendance', 'Исправление отметки',
      `${u.name}: ${b.kind === 'in' ? 'приход' : 'уход'} ${b.time}, ${ddmm(b.date)}`, '#/team');
    await audit(req, 'attendance_correction_create', String(r.id), { date: b.date, kind: b.kind });
    return { id: r.id };
  });

  app.get('/api/attendance/corrections/mine', auth, async (req) => ({
    items: (await q(`SELECT ${SEL} FROM attendance_corrections c JOIN users u ON u.id=c.user_id WHERE c.user_id=$1 ORDER BY c.created_at DESC LIMIT 30`, [req.user!.id])).rows,
  }));

  app.post('/api/attendance/corrections/:id/cancel', auth, async (req, reply) => {
    const r = await q(`UPDATE attendance_corrections SET status='cancelled' WHERE id=$1 AND user_id=$2 AND status='pending'`, [Number((req.params as any).id), req.user!.id]);
    return r.rowCount ? { ok: true } : err(reply, 404, 'not_found');
  });

  // ждут решения: только за тех, за кого этот человек вправе решать
  app.get('/api/attendance/corrections/team', mgr, async (req) => {
    const u = req.user!, ids = await teamIds(u);
    const rows = (await q(`SELECT ${SEL} FROM attendance_corrections c JOIN users u ON u.id=c.user_id WHERE c.status='pending' AND c.user_id = ANY($1::int[]) ORDER BY c.created_at`, [ids])).rows;
    const out = [];
    for (const r of rows) if (await mayDecideFor(u, r.user_id)) out.push(r);
    return { items: out };
  });

  app.post('/api/attendance/corrections/:id/decide', mgr, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id), b = (req.body ?? {}) as any;
    const c = (await q(`SELECT *, to_char(work_date,'YYYY-MM-DD') AS wd FROM attendance_corrections WHERE id=$1`, [id])).rows[0];
    if (!c) return err(reply, 404, 'not_found');
    if (!(await mayDecideFor(u, c.user_id))) { await audit(req, 'access_denied', req.url); return err(reply, 403, 'forbidden'); }
    if (c.status !== 'pending') return err(reply, 409, 'already_decided');
    const approve = !!b.approve, note = String(b.note ?? '').trim().slice(0, 300);
    if (approve && (await monthClosed(c.wd))) return err(reply, 409, 'month_closed');
    let markId: number | null = null;
    if (approve) {
      markId = (await q(
        `INSERT INTO attendance_marks(user_id,kind,at,work_date,methods,reason,status,decided_by) VALUES($1,$2,$3,$4,'{manual}',$5,'approved',$6) RETURNING id`,
        [c.user_id, c.kind, c.at, c.wd, c.reason, u.id])).rows[0].id;
      // руководитель подтвердил другое время прихода — запись контролёра за этот день уступает
      if (c.kind === 'in') { const was = (await q('DELETE FROM attendance_days WHERE user_id=$1 AND day=$2 RETURNING status, at, note, entered_by', [c.user_id, c.wd])).rows[0]; if (was) await audit(req, 'davomat_replaced', String(c.user_id), { day: c.wd, was }); }
      await changed(c.user_id);
    }
    await q(`UPDATE attendance_corrections SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4, mark_id=$5 WHERE id=$1`, [id, approve ? 'approved' : 'rejected', u.id, note, markId]);
    await notify([c.user_id], 'attendance', approve ? 'Исправление подтверждено' : 'Исправление отклонено',
      `${c.kind === 'in' ? 'Приход' : 'Уход'}, ${ddmm(tzDate(new Date(c.at)))}${note ? `: ${note}` : ''}`, '#/schedule');
    await audit(req, 'attendance_correction_decide', String(id), { approve, user: c.user_id, day: c.wd });
    return { ok: true };
  });
}
