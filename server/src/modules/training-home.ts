// Карточка «Обучение» на главной: у каждого своё — стажёр (день плана, следующий урок, пульс-опрос), сотрудник (обязательные курсы),
// наставник (мои стажёры: нужно решение, отстают), руководитель отдела (стажёры его ветки). HR карточки не получает. Пусто — карточки нет.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth } from '../auth.js';
import { tzDate } from '../settings.js';
import { planDayOn } from '../internship.js';
import { pulseDaysOf } from '../training-stages.js';
import { primaryEnrollment, QUIZ_TRIES } from './training.js';

/** Стажёры программы до допуска: день плана и отставание (как в «Моих стажёрах»). */
const INTERNS_SQL = `
  SELECT e.id,e.user_id,u.days_off,to_char(e.started_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS start,
         (SELECT min(l.day) FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
           WHERE l.course_id=e.course_id AND l.active AND COALESCE(p.status,'')<>'done') AS cur_day,
         (SELECT max(l.day) FROM lessons l WHERE l.course_id=e.course_id AND l.active) AS last_day,
         EXISTS (SELECT 1 FROM readiness_sessions s WHERE s.user_id=e.user_id AND s.finished_at IS NOT NULL
                  AND s.finished_at = (SELECT max(finished_at) FROM readiness_sessions s2 WHERE s2.user_id=e.user_id) AND s.verdict='ready') AS ready,
         EXISTS (SELECT 1 FROM lessons l JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id AND p.status='failed'
                  WHERE l.course_id=e.course_id AND l.active AND l.kind IN ('quiz','exam')
                    AND (SELECT count(*) FROM quiz_attempts a WHERE a.user_id=e.user_id AND a.lesson_id=l.id AND a.finished_at IS NOT NULL AND NOT a.passed) >= ${QUIZ_TRIES} + COALESCE(p.extra_tries,0)) AS locked,
         EXISTS (SELECT 1 FROM training_pulse tp WHERE tp.user_id=e.user_id AND tp.low AND tp.created_at > now() - interval '14 days') AS pulse_low,
         (SELECT n.status FROM training_notes n WHERE n.enrollment_id=e.id ORDER BY n.id DESC LIMIT 1) AS note
    FROM active_internships e JOIN courses c ON c.id=e.course_id AND c.is_default
    JOIN users u ON u.id=e.user_id AND u.active AND NOT u.is_system AND u.employment<>'dismissed'
   WHERE e.cleared_at IS NULL`;

function summarize(rows: any[], today: string) {
  let learning = 0, behind = 0, upcoming = 0;
  for (const r of rows) {
    if (today < r.start) { upcoming++; continue; }
    learning++;
    const day = planDayOn(r.start, today, r.days_off), last = r.last_day ?? 1;
    if (r.cur_day != null && day > r.cur_day && Math.min(day, last) - r.cur_day >= 2) { behind++; r.behind = true; }
  }
  return { learning, behind, upcoming };
}

export async function trainingHomeRoutes(app: FastifyInstance) {
  app.get('/api/training/home', { preHandler: requireAuth }, async (req) => {
    const u = req.user!, today = tzDate();
    const out: Record<string, unknown> = {};

    /* я — стажёр на программе */
    const en = await primaryEnrollment(u.id);
    if (en && (await q('SELECT 1 FROM active_internships WHERE id=$1', [en.id])).rows.length) {
      const c = (await q('SELECT is_default,required FROM courses WHERE id=$1', [en.course_id])).rows[0];
      // обязательный назначенный курс показывается ниже, в «Обязательных курсах», — без дубля
      if (c?.is_default || !c?.required) {
      const st = (await q(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE p.status='done')::int AS done, max(l.day)::int AS days,
                (SELECT row_to_json(x) FROM (SELECT l2.id,l2.day,l2.title_ru,l2.title_uz FROM lessons l2 LEFT JOIN lesson_progress p2 ON p2.lesson_id=l2.id AND p2.user_id=$2
                   WHERE l2.course_id=$1 AND l2.active AND COALESCE(p2.status,'')<>'done' ORDER BY l2.day,l2.sort,l2.id LIMIT 1) x) AS next
           FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=$2 WHERE l.course_id=$1 AND l.active`, [en.course_id, u.id])).rows[0];
      const start = tzDate(new Date(en.started_at)), off = (await q('SELECT days_off FROM users WHERE id=$1', [u.id])).rows[0]?.days_off;
      const day = planDayOn(start, today, off);
      let pulse: number | null = null;
      if (c?.is_default && day > 0) {
        const done = new Set((await q('SELECT day FROM training_pulse WHERE user_id=$1', [u.id])).rows.map((x) => x.day));
        pulse = (await pulseDaysOf(en.course_id)).find((d) => day >= d && !done.has(d)) ?? null;
      }
      out.intern = { program: !!c?.is_default, course_id: en.course_id, title_ru: en.c_title_ru, title_uz: en.c_title_uz, starts_on: start, started: today >= start,
        day: Math.min(Math.max(day, 1), st.days || 1), days: st.days || 0, pct: st.total ? Math.round((st.done / st.total) * 100) : 0, next: st.next, pulse };
      }
    }

    /* мои обязательные курсы (не программа стажёра) */
    const req_ = (await q(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE e.due_on < $2::date)::int AS late, to_char(min(e.due_on) FILTER (WHERE e.due_on >= $2::date),'YYYY-MM-DD') AS next_due,
              min(e.course_id) AS course_id
         FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.required AND NOT c.is_default AND c.active AND c.status='published'
        WHERE e.user_id=$1 AND e.course_id <> COALESCE($3, 0)   -- курс уже показан как «мой план»
          AND (SELECT count(*) FROM lessons l WHERE l.course_id=e.course_id AND l.active) >
              (SELECT count(*) FROM lesson_progress p JOIN lessons l ON l.id=p.lesson_id AND l.active WHERE p.user_id=e.user_id AND l.course_id=e.course_id AND p.status='done')`,
      [u.id, today, out.intern ? (out.intern as any).course_id : null])).rows[0];
    if (req_.n) out.required = { n: req_.n, late: req_.late, next_due: req_.next_due, course_id: req_.n === 1 ? req_.course_id : null };

    /* я — наставник */
    const mine = (await q(`${INTERNS_SQL} AND e.mentor_id=$1 AND e.user_id<>$1`, [u.id])).rows;
    if (mine.length) {
      const s = summarize(mine, today);
      out.mentor = { ...s, total: mine.length, decide: mine.filter((r) => r.locked || r.ready).length };
    }

    /* руководитель (отдела или группы, где он не наставник): стажёры его ветки структуры */
    if (u.branch_nodes.length) {
      const all = (await q(`${INTERNS_SQL} AND u.node_id = ANY($1::int[]) AND u.id<>$2 AND e.mentor_id IS DISTINCT FROM $2`, [u.branch_nodes, u.id])).rows;
      if (all.length) {
        const s = summarize(all, today);
        out.lead = { ...s, decide: all.filter((r) => r.locked || r.ready).length,
          attention: all.filter((r) => today >= r.start && (r.behind || r.pulse_low || r.note === 'risk' || r.note === 'help')).length };
      }
    }
    return out;
  });
}
