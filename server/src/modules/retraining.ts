/**
 * Повторное обучение (C1). Руководитель сотрудника (по цепочке) или его наставник выводит сотрудника из штата на повторное обучение:
 * выбирает причину и уроки из существующих курсов; срок — 7 рабочих дней по умолчанию. На время обучения сотрудник в состоянии
 * «retraining» (не штат и не стажёр; «ЗП и KPI» открыт как обычно). Вернуть на линию можно раньше срока: уроки пройдены — руководитель
 * получает сообщение и нажимает «Вернуть на линию». Срок истёк — напоминание: вернуть, продлить или «без результата».
 * Прежний прогресс по выбранным урокам сохраняется в истории (prev, archived попытки), уроки проходятся заново.
 */
import type { FastifyInstance } from 'fastify';
import { q, tx } from '../db.js';
import { audit, hasRole, isLead, requireAuth, type AuthUser } from '../auth.js';
import { approversOf, logEmployment, mayDecideFor } from '../org-core.js';
import { notify } from '../notify.js';
import { tzDate } from '../settings.js';
import { planDate, planDayOn } from '../internship.js';
import { dropPanelCache } from '../panel-cache.js';

export const RETRAIN_REASONS = ['script', 'product', 'complaint', 'quality', 'test', 'other'] as const;
const REASON_RU: Record<string, string> = { script: 'нарушение скрипта', product: 'знание продукта', complaint: 'жалоба клиента', quality: 'низкая оценка качества', test: 'не сдан тест', other: 'другое' };
const DEFAULT_DAYS = 7;
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Кто вправе направить и вернуть: руководитель по цепочке (или замещающий; у кого руководителей нет — админ) и наставник сотрудника. */
export async function canRetrain(u: Pick<AuthUser, 'id' | 'roles' | 'acting_for'>, targetId: number): Promise<boolean> {
  if (u.id === targetId) return false;
  if (await mayDecideFor(u, targetId)) return true;
  return (await q('SELECT 1 FROM enrollments WHERE user_id=$1 AND mentor_id=$2 LIMIT 1', [targetId, u.id])).rows.length > 0;
}

/** Активное повторное обучение сотрудника с уроками и прогрессом. */
export async function activeRetraining(userId: number) {
  const r = (await q(`SELECT r.*, to_char(r.starts_on,'YYYY-MM-DD') AS starts_on, to_char(r.due_on,'YYYY-MM-DD') AS due_on, b.name AS by_name, u.days_off
                        FROM retrainings r JOIN users u ON u.id=r.user_id LEFT JOIN users b ON b.id=r.assigned_by WHERE r.user_id=$1 AND r.status='active'`, [userId])).rows[0];
  if (!r) return null;
  const lessons = (await q(
    `SELECT l.id, l.title_ru, l.title_uz, l.kind, l.day, c.id AS course_id, c.title_ru AS course_ru, c.title_uz AS course_uz, COALESCE(p.status,'') = 'done' AS done
       FROM lessons l JOIN courses c ON c.id=l.course_id LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=$1
      WHERE l.id = ANY($2::int[]) ORDER BY array_position($2::int[], l.id)`, [userId, r.lessons])).rows;
  const today = tzDate();
  return {
    id: r.id, reason: r.reason, note: r.note, days: r.days, starts_on: r.starts_on, due_on: r.due_on, by_name: r.by_name, ready: !!r.ready_at,
    day: Math.min(planDayOn(r.starts_on, today, r.days_off), r.days), overdue: today > r.due_on,
    lessons, done: lessons.filter((l) => l.done).length,
  };
}

/** Урок пройден: если это последний урок активного повторного обучения — руководителю и направившему: можно возвращать на линию. */
export async function retrainingProgress(userId: number): Promise<void> {
  const r = (await q(`SELECT r.id, r.lessons, r.assigned_by, u.name FROM retrainings r JOIN users u ON u.id=r.user_id WHERE r.user_id=$1 AND r.status='active' AND r.ready_at IS NULL`, [userId])).rows[0];
  if (!r) return;
  const left = (await q(`SELECT count(*)::int n FROM unnest($2::int[]) x LEFT JOIN lesson_progress p ON p.lesson_id=x AND p.user_id=$1 WHERE COALESCE(p.status,'')<>'done'`, [userId, r.lessons])).rows[0].n;
  if (left) return;
  await q('UPDATE retrainings SET ready_at=now() WHERE id=$1', [r.id]);
  const ap = await approversOf(userId);
  await notify([...new Set([r.assigned_by, ap[0]])].filter((x): x is number => !!x), 'training', `Повторное обучение пройдено: ${r.name}`, 'Все уроки пройдены — можно вернуть на линию.', `#/team/${userId}`);
}

/** Раз в час: срок истёк — напоминание руководителю и направившему (один раз; после продления — снова). */
export async function retrainingReminders(): Promise<number> {
  const rows = (await q(`SELECT r.id, r.user_id, r.assigned_by, u.name FROM retrainings r JOIN users u ON u.id=r.user_id
                          WHERE r.status='active' AND r.due_on < $1::date AND r.reminded_at IS NULL`, [tzDate()])).rows;
  for (const r of rows) {
    const ap = await approversOf(r.user_id);
    await notify([...new Set([r.assigned_by, ap[0]])].filter((x): x is number => !!x), 'training', `Срок повторного обучения истёк: ${r.name}`,
      'Верните на линию, продлите срок или отметьте «без результата».', `#/team/${r.user_id}`);
    await q('UPDATE retrainings SET reminded_at=now() WHERE id=$1', [r.id]);
  }
  return rows.length;
}

export async function retrainingRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const err = (reply: any, code: number, error: string) => reply.code(code).send({ error });
  const may = (u: AuthUser) => isLead(u) || hasRole(u, 'mentor', 'senior') || (u.acting_for?.length ?? 0) > 0;

  /** Уроки для выбора: опубликованные курсы и их уроки. */
  app.get('/api/retraining/catalog', auth, async (req, reply) => {
    if (!may(req.user!) && !(await q('SELECT 1 FROM enrollments WHERE mentor_id=$1 LIMIT 1', [req.user!.id])).rows.length) return err(reply, 403, 'forbidden');
    const rows = (await q(`SELECT c.id AS course_id, c.title_ru AS course_ru, c.title_uz AS course_uz, c.is_default, l.id, l.title_ru, l.title_uz, l.kind, l.day
                             FROM courses c JOIN lessons l ON l.course_id=c.id AND l.active WHERE c.active AND c.status='published' ORDER BY c.is_default DESC, c.id, l.day, l.sort, l.id`)).rows;
    const courses: any[] = [];
    for (const r of rows) {
      let c = courses.find((x) => x.id === r.course_id);
      if (!c) courses.push((c = { id: r.course_id, title_ru: r.course_ru, title_uz: r.course_uz, lessons: [] }));
      c.lessons.push({ id: r.id, title_ru: r.title_ru, title_uz: r.title_uz, kind: r.kind, day: r.day });
    }
    return { courses, reasons: RETRAIN_REASONS, default_days: DEFAULT_DAYS };
  });

  /** Сотрудник: активное обучение, история и права. Видят сам сотрудник, его руководители, наставник и админ. */
  app.get('/api/retraining/user/:uid', auth, async (req, reply) => {
    const u = req.user!, uid = Number((req.params as any).uid);
    const can = await canRetrain(u, uid);
    if (u.id !== uid && !can && !hasRole(u, 'admin')) return err(reply, 403, 'forbidden');
    const t = (await q(`SELECT id, employment, active, is_system FROM users WHERE id=$1`, [uid])).rows[0];
    if (!t) return err(reply, 404, 'not_found');
    const history = (await q(`SELECT r.id, r.reason, r.note, r.days, r.status, to_char(r.starts_on,'YYYY-MM-DD') AS starts_on, to_char(r.closed_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS closed_on,
                                     r.result_note, cardinality(r.lessons) AS lessons, b.name AS by_name, c.name AS closed_by_name
                                FROM retrainings r LEFT JOIN users b ON b.id=r.assigned_by LEFT JOIN users c ON c.id=r.closed_by
                               WHERE r.user_id=$1 AND r.status<>'active' ORDER BY r.id DESC LIMIT 20`, [uid])).rows;
    return { active: await activeRetraining(uid), history, can, can_start: can && t.active && !t.is_system && t.employment === 'staff' };
  });

  app.get('/api/retraining/me', auth, async (req) => ({ active: await activeRetraining(req.user!.id) }));

  app.post('/api/retraining', auth, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as any, uid = Number(b.user_id);
    const t = (await q(`SELECT id, name, employment, active, is_system, days_off FROM users WHERE id=$1`, [uid])).rows[0];
    if (!t) return err(reply, 404, 'not_found');
    if (!(await canRetrain(u, uid))) { await audit(req, 'access_denied', req.url); return err(reply, 403, 'forbidden'); }
    if (!t.active || t.is_system || t.employment === 'intern') return err(reply, 409, 'not_staff');   // стажёр и так на обучении
    if (t.employment === 'retraining') return err(reply, 409, 'already');
    const reason = String(b.reason ?? '');
    if (!(RETRAIN_REASONS as readonly string[]).includes(reason)) return err(reply, 400, 'invalid_reason');
    const days = b.days === undefined || b.days === null || b.days === '' ? DEFAULT_DAYS : Number(b.days);
    if (!Number.isInteger(days) || days < 1 || days > 30) return err(reply, 400, 'invalid_days');
    const ids = [...new Set((Array.isArray(b.lessons) ? b.lessons : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0))] as number[];
    const ok = ids.length ? (await q(`SELECT l.id, l.course_id FROM lessons l JOIN courses c ON c.id=l.course_id WHERE l.id=ANY($1::int[]) AND l.active AND c.active AND c.status='published'`, [ids])).rows : [];
    if (!ids.length || ok.length !== ids.length || ids.length > 40) return err(reply, 400, 'invalid_lessons');
    const start = tzDate(), due = planDate(start, days, t.days_off), note = String(b.note ?? '').trim().slice(0, 500);
    let id: number;
    try {
      id = await tx(async (c) => {
        const prev = (await c.query(`SELECT lesson_id, status, score, to_char(done_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS done_on FROM lesson_progress WHERE user_id=$1 AND lesson_id=ANY($2::int[])`, [uid, ids])).rows;
        const rid = (await c.query(`INSERT INTO retrainings(user_id,reason,note,lessons,days,starts_on,due_on,prev,assigned_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [uid, reason, note, ids, days, start, due, JSON.stringify(Object.fromEntries(prev.map((p) => [p.lesson_id, { status: p.status, score: p.score, done_on: p.done_on }]))), u.id])).rows[0].id as number;
        // уроки — заново: прежние попытки теста в истории, прогресс сброшен
        await c.query(`UPDATE quiz_attempts SET archived=true WHERE user_id=$1 AND lesson_id=ANY($2::int[]) AND NOT archived`, [uid, ids]);
        await c.query(`UPDATE lesson_progress SET status='in_progress', score=NULL, done_at=NULL, opened_at=NULL, extra_tries=0, unlocked_at=NULL, unlocked_by=NULL, updated_at=now()
                        WHERE user_id=$1 AND lesson_id=ANY($2::int[])`, [uid, ids]);
        for (const cid of new Set(ok.map((l) => l.course_id as number))) await c.query(`INSERT INTO enrollments(user_id,course_id,source) VALUES($1,$2,'retrain') ON CONFLICT (user_id,course_id) DO NOTHING`, [uid, cid]);
        await c.query(`UPDATE users SET employment='retraining' WHERE id=$1`, [uid]);
        return rid;
      });
    } catch (e: any) {
      if (e.code === '23505') return err(reply, 409, 'already');
      throw e;
    }
    await logEmployment(uid, 'retraining_start', { retraining_id: id, reason, days, lessons: ids.length }, u.id);
    await audit(req, 'retraining_start', String(uid), { id, reason, days, lessons: ids.length });
    await notify([uid], 'training', 'Повторное обучение', `${ids.length} ур. до ${ddmm(due)}. Причина: ${REASON_RU[reason]}. Пройдёте раньше — вернётесь на линию раньше.`, '#/training');
    const mgr = (await approversOf(uid))[0];
    if (mgr && mgr !== u.id) await notify([mgr], 'training', `Направлен на повторное обучение: ${t.name}`, `${u.name}: ${REASON_RU[reason]}, до ${ddmm(due)}`, `#/team/${uid}`);
    dropPanelCache();
    return { id, due_on: due };
  });

  const own = async (req: any, reply: any) => {
    const r = (await q(`SELECT r.*, to_char(r.starts_on,'YYYY-MM-DD') AS start_s, u.name, u.days_off FROM retrainings r JOIN users u ON u.id=r.user_id WHERE r.id=$1`, [Number(req.params.id)])).rows[0];
    if (!r) { err(reply, 404, 'not_found'); return null; }
    if (!(await canRetrain(req.user!, r.user_id))) { await audit(req, 'access_denied', req.url); err(reply, 403, 'forbidden'); return null; }
    if (r.status !== 'active') { err(reply, 409, 'closed'); return null; }
    return r;
  };
  const finish = async (req: any, r: any, status: 'returned' | 'no_result', note: string) => {
    await q(`UPDATE retrainings SET status=$2, closed_at=now(), closed_by=$3, result_note=$4 WHERE id=$1`, [r.id, status, req.user!.id, note]);
    await q(`UPDATE users SET employment='staff' WHERE id=$1 AND employment='retraining'`, [r.user_id]);   // снова в штате
    await logEmployment(r.user_id, 'retraining_end', { retraining_id: r.id, result: status, ...(note ? { note } : {}) }, req.user!.id);
    await audit(req, 'retraining_end', String(r.user_id), { id: r.id, result: status });
    dropPanelCache();
  };

  /** Вернуть на линию — в любой момент, в том числе раньше срока. */
  app.post('/api/retraining/:id/return', auth, async (req, reply) => {
    const r = await own(req, reply);
    if (!r) return;
    await finish(req, r, 'returned', String((req.body as any)?.note ?? '').trim().slice(0, 500));
    await notify([r.user_id], 'training', 'Вы снова на линии', 'Повторное обучение завершено. Удачи!', '#/home');
    return { ok: true };
  });

  /** Без результата: обучение закрыто, сотрудник снова в штате; дальше — решение руководителя. Причина обязательна. */
  app.post('/api/retraining/:id/close', auth, async (req, reply) => {
    const note = String((req.body as any)?.note ?? '').trim().slice(0, 500);
    if (!note) return err(reply, 400, 'note_required');
    const r = await own(req, reply);
    if (!r) return;
    await finish(req, r, 'no_result', note);
    return { ok: true };
  });

  /** Продлить на N рабочих дней. */
  app.post('/api/retraining/:id/extend', auth, async (req, reply) => {
    const n = Number((req.body as any)?.days);
    if (!Number.isInteger(n) || n < 1 || n > 30) return err(reply, 400, 'invalid_days');
    const r = await own(req, reply);
    if (!r) return;
    const days = r.days + n, due = planDate(r.start_s, days, r.days_off);
    await q('UPDATE retrainings SET days=$2, due_on=$3, reminded_at=NULL WHERE id=$1', [r.id, days, due]);
    await audit(req, 'retraining_extend', String(r.user_id), { id: r.id, days });
    await notify([r.user_id], 'training', 'Повторное обучение продлено', `До ${ddmm(due)}.`, '#/training');
    return { ok: true, due_on: due };
  });
}
