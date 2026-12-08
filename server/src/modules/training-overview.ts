// Обзор обучения для руководителя («Моя команда → Обучение»): показатели стажировки, «нужно внимание», по группам,
// «Где чаще ошибаются». Видит только свою ветку структуры (руководитель группы — группу, отдела — отдел); администратор — всю компанию.
// HR этот экран не нужен: стажёрами занимаются руководители. Фильтры: узел внутри своей ветки и период (30 или 90 дней).
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth } from '../auth.js';
import { tzDate } from '../settings.js';
import { planDayOn } from '../internship.js';
import { orgNodes, subtreeIds } from '../org-core.js';
import { itemsOf, rightOf } from './training.js';

const DAY = 86_400_000;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);

export async function trainingOverviewRoutes(app: FastifyInstance) {
  app.get('/api/training/team/overview', { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!, admin = u.roles.includes('admin');
    if (!admin && !u.branch_nodes.length) return reply.code(403).send({ error: 'forbidden' });
    const qs = req.query as { node?: string; days?: string };
    const days = qs.days === '90' ? 90 : 30, since = new Date(Date.now() - days * DAY), today = tzDate();
    const all = await orgNodes();
    const branch = admin ? null : u.branch_nodes;                 // своя ветка (с вложенными узлами и делегированием)
    const nodeId = Number(qs.node) || null;
    const sub = nodeId && all.some((n) => n.id === nodeId) ? subtreeIds(all, nodeId).filter((id) => !branch || branch.includes(id)) : [];
    const scope = sub.length ? sub : branch;
    const nodes = all.filter((n) => !n.archived && (!branch || branch.includes(n.id)) && (n.kind === 'dept' || n.kind === 'subdept' || n.kind === 'group'))
      .map((n) => ({ id: n.id, parent_id: n.parent_id, kind: n.kind, name_ru: n.name_ru, name_uz: n.name_uz }));
    const inScope = `u.active AND NOT u.is_system AND ($1::int[] IS NULL OR u.node_id = ANY($1::int[]))`;

    /* стажёры программы стажёра (курс по умолчанию) */
    const ens = (await q(
      `SELECT e.id,e.user_id,e.started_at,e.cleared_at,e.mentor_id,EXISTS (SELECT 1 FROM active_internships ai WHERE ai.id=e.id) AS is_intern,u.name,u.node_id,u.days_off,u.employment,
              to_char(e.started_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS start,
              (SELECT count(*) FROM lessons l WHERE l.course_id=e.course_id AND l.active)::int AS total,
              (SELECT count(*) FROM lesson_progress p JOIN lessons l ON l.id=p.lesson_id WHERE p.user_id=e.user_id AND l.course_id=e.course_id AND l.active AND p.status='done')::int AS done,
              (SELECT min(l.day) FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
                WHERE l.course_id=e.course_id AND l.active AND COALESCE(p.status,'')<>'done') AS cur_day,
              (SELECT max(l.day) FROM lessons l WHERE l.course_id=e.course_id AND l.active) AS last_day,
              (SELECT max(p.updated_at) FROM lesson_progress p WHERE p.user_id=e.user_id) AS last_at,
              EXISTS (SELECT 1 FROM readiness_sessions s WHERE s.user_id=e.user_id AND s.finished_at IS NOT NULL) AS interviewed,
              EXISTS (SELECT 1 FROM probations pr WHERE pr.user_id=e.user_id) AS probation,
              (SELECT min(a) FROM training_pulse tp, jsonb_array_elements_text(tp.answers) a WHERE tp.user_id=e.user_id AND tp.low AND tp.created_at > now() - interval '14 days')::int AS pulse_low,
              (SELECT n.status FROM training_notes n WHERE n.enrollment_id=e.id ORDER BY n.id DESC LIMIT 1) AS note
         FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.is_default JOIN users u ON u.id=e.user_id
        WHERE ${inScope} AND e.closed_at IS NULL AND u.employment='intern'`, [scope])).rows;
    const plan = (r: any) => {
      const day = planDayOn(r.start, today, r.days_off), last = r.last_day ?? 1;
      return { day, started: today >= r.start, behind: r.cur_day != null && day > r.cur_day ? Math.min(day, last) - r.cur_day : 0 };
    };
    const learning = ens.filter((r) => r.is_intern).map((r) => ({ ...r, p: plan(r), pct: r.total ? Math.round((r.done / r.total) * 100) : 0 }));
    const active = learning.filter((r) => r.p.started);

    /* до допуска: рабочих дней плана от выхода до допуска, по допущенным за период */
    const cleared = ens.filter((r) => r.cleared_at && new Date(r.cleared_at) >= since);
    const toClear = round1(avg(cleared.map((r) => planDayOn(r.start, tzDate(new Date(r.cleared_at)), r.days_off))));
    const planDays = ens.find((r) => r.last_day)?.last_day ?? 10;

    /* тест с первой попытки: сдачи за период — какая доля с 1-й попытки */
    const ft = (await q(
      `SELECT count(*) FILTER (WHERE x.n=1)::int AS first, count(*)::int AS n FROM (
         SELECT DISTINCT ON (a.user_id,a.lesson_id) a.n FROM quiz_attempts a JOIN users u ON u.id=a.user_id
          WHERE a.passed AND a.finished_at >= $2 AND ${inScope} ORDER BY a.user_id,a.lesson_id,a.n) x`, [scope, since])).rows[0];

    /* просрочено обязательных (кроме программы стажёра) */
    const od = (await q(
      `SELECT count(*)::int AS n, count(DISTINCT e.user_id)::int AS people FROM enrollments e
         JOIN courses c ON c.id=e.course_id AND c.required AND NOT c.is_default AND c.active AND c.status='published' JOIN users u ON u.id=e.user_id
        WHERE ${inScope} AND e.due_on < $2::date
          AND (SELECT count(*) FROM lessons l WHERE l.course_id=e.course_id AND l.active) >
              (SELECT count(*) FROM lesson_progress p JOIN lessons l ON l.id=p.lesson_id AND l.active WHERE p.user_id=e.user_id AND l.course_id=e.course_id AND p.status='done')`,
      [scope, today])).rows[0];

    /* воронка: кто пришёл за период и до какого этапа дошёл */
    const came = ens.filter((r) => new Date(r.started_at) >= since || r.start >= tzDate(since));
    const funnel = [
      { key: 'hired', n: came.length },
      { key: 'learning', n: came.filter((r) => today >= r.start).length },
      { key: 'interview', n: came.filter((r) => r.interviewed || r.cleared_at).length },
      { key: 'cleared', n: came.filter((r) => r.cleared_at).length },
      { key: 'probation', n: came.filter((r) => r.cleared_at && r.probation).length },
    ];

    /* где чаще ошибаются: доля неверных ответов по вопросу (не меньше 3 ответов) */
    const atts = (await q(
      `SELECT a.lesson_id,a.n,a.qs,a.items,a.answers FROM quiz_attempts a JOIN users u ON u.id=a.user_id
        WHERE a.finished_at >= $2 AND ${inScope}`, [scope, since])).rows;
    const lessonIds = [...new Set(atts.map((a) => a.lesson_id))];
    const ls = new Map((lessonIds.length ? (await q('SELECT id,title_ru,quiz FROM lessons WHERE id = ANY($1::int[])', [lessonIds])).rows : []).map((l) => [l.id, l]));
    // вопрос — по номеру в банке урока, текст — из снимка попытки (правки урока статистику не путают)
    const stat = new Map<string, { lesson: number; q: string; n: number; wrong: number }>();
    for (const a of atts) {
      const l = ls.get(a.lesson_id);
      if (!l) continue;
      const it = itemsOf(a, l.quiz);
      (a.qs as number[]).forEach((qi, pos) => {
        const ans = (a.answers ?? {})[pos], x = it[pos];
        if (ans === undefined || !x) return;
        const k = `${a.lesson_id}:${qi}`, s = stat.get(k) ?? { lesson: a.lesson_id, q: x.q_ru, n: 0, wrong: 0 };
        s.n++; if (!rightOf(x, ans)) s.wrong++;
        stat.set(k, s);
      });
    }
    const hard = [...stat.values()].filter((s) => s.n >= 3 && s.wrong > 0)
      .map((s) => ({ lesson_id: s.lesson, lesson: ls.get(s.lesson).title_ru, q: s.q, n: s.n, pct: Math.round((s.wrong / s.n) * 100) }))
      .sort((a, b) => b.pct - a.pct || b.n - a.n).slice(0, 5);

    /* нужно внимание: низкий пульс, отставание, нет входов, заметка наставника */
    const attention = learning.map((r) => {
      const sig: { k: string; v?: number | string }[] = [];
      if (r.pulse_low) sig.push({ k: 'pulse', v: r.pulse_low });
      if (r.p.behind >= 2) sig.push({ k: 'behind', v: r.p.behind });
      const idle = r.p.started && Date.now() - new Date(r.last_at ?? r.started_at).getTime() >= 3 * DAY && r.start < tzDate(new Date(Date.now() - 3 * DAY));
      if (idle) sig.push({ k: 'idle', v: Math.floor((Date.now() - new Date(r.last_at ?? r.started_at).getTime()) / DAY) });
      if (r.note === 'risk' || r.note === 'help') sig.push({ k: `note_${r.note}` });
      if (!r.mentor_id) sig.push({ k: 'no_mentor' });   // стажёр без наставника: назначьте супервайзера (фильтр «Без наставника»)
      return { user: { id: r.user_id, name: r.name }, signals: sig };
    }).filter((x) => x.signals.length).sort((a, b) => b.signals.length - a.signals.length || a.user.name.localeCompare(b.user.name, 'ru'));

    /* по группам: стажёры на обучении по узлу структуры */
    const pulseAvg = new Map((await q(
      `SELECT tp.user_id, avg(a::int) AS v FROM training_pulse tp, jsonb_array_elements_text(tp.answers) a GROUP BY tp.user_id`)).rows.map((x) => [x.user_id, Number(x.v)]));
    const byNode = new Map<number | null, any[]>();
    for (const r of active) byNode.set(r.node_id, [...(byNode.get(r.node_id) ?? []), r]);
    const groups = [...byNode.entries()].map(([id, rs]) => {
      const n = all.find((x) => x.id === id);
      return {
        node_id: id, name_ru: n?.name_ru ?? '—', name_uz: n?.name_uz ?? '', interns: rs.length,
        pct: Math.round(avg(rs.map((r) => r.pct)) ?? 0), behind: rs.filter((r) => r.p.behind >= 2).length,
        pulse: round1(avg(rs.map((r) => pulseAvg.get(r.user_id)).filter((v): v is number => v != null))),
      };
    }).sort((a, b) => b.interns - a.interns || a.name_ru.localeCompare(b.name_ru, 'ru'));

    /* курсы: назначено, завершили, просрочено, средний балл */
    const courses = (await q(
      `SELECT c.id,c.title_ru,c.title_uz,c.is_default,c.audience,c.required,
              count(e.id)::int AS assigned, count(e.id) FILTER (WHERE x.done >= x.total AND x.total > 0)::int AS completed,
              count(e.id) FILTER (WHERE e.due_on < $2::date AND x.done < x.total)::int AS overdue,
              (SELECT round(avg(m.best))::int FROM (SELECT max(a.score) AS best FROM quiz_attempts a JOIN lessons l ON l.id=a.lesson_id AND l.course_id=c.id
                 JOIN users u ON u.id=a.user_id WHERE a.finished_at IS NOT NULL AND ${inScope} GROUP BY a.user_id,a.lesson_id) m) AS score
         FROM courses c
         LEFT JOIN enrollments e ON e.course_id=c.id AND EXISTS (SELECT 1 FROM users u WHERE u.id=e.user_id AND ${inScope})
         LEFT JOIN LATERAL (SELECT (SELECT count(*) FROM lessons l WHERE l.course_id=c.id AND l.active) AS total,
                                   (SELECT count(*) FROM lesson_progress p JOIN lessons l ON l.id=p.lesson_id AND l.active WHERE p.user_id=e.user_id AND l.course_id=c.id AND p.status='done') AS done) x ON true
        WHERE c.active AND c.status='published'
        GROUP BY c.id ORDER BY c.is_default DESC, count(e.id) DESC, c.title_ru`, [scope, today])).rows;

    return {
      days, node: sub.length ? nodeId : null, nodes,
      // разбор по группам и сложным вопросам — руководителю отдела (в ветке несколько узлов) и администратору
      deep: admin || u.roles.includes('head') || nodes.length > 1,
      kpi: {
        learning: active.length, on_plan: active.filter((r) => r.p.behind === 0).length, behind: active.filter((r) => r.p.behind >= 2).length,
        upcoming: learning.length - active.length,
        to_clear: toClear, cleared: cleared.length, plan_days: planDays,
        first_try: ft.n ? Math.round((ft.first / ft.n) * 100) : null, passes: ft.n,
        overdue: od.n, overdue_people: od.people,
      },
      funnel, hard, attention, groups, courses,
    };
  });
}
