// ИИ: статус по ролям, настройки (стиль, лимит стоимости, включение ролей), учёт использования, журнал и оценки «полезно / не помогло».
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { AI_ROLES, AI_VOICE, DEFAULT_AI_CONFIG, aiConfig, aiStatus, dropSpentCache, type AiRole } from '../ai.js';
import { audit, hasRole, requireAuth, requireRole } from '../auth.js';
import { rejectAnswer } from '../ai-answers.js';
import { setSetting, tzDate, tzMonth } from '../settings.js';

export async function aiAdminRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const adm = { preHandler: requireRole('admin') };

  // что доступно сейчас: обычному сотруднику причина не показывается, администратору — да
  app.get('/api/ai/status', auth, async (req) => {
    const roles: Record<string, { available: boolean; reason: string | null }> = {};
    for (const r of AI_ROLES) { const s = await aiStatus(r); roles[r] = { available: s.available, reason: hasRole(req.user, 'admin') ? s.reason : null }; }
    return { roles };
  });

  app.post('/api/ai/feedback', auth, async (req, reply) => {
    const b = (req.body ?? {}) as { role?: string; ref?: string; helpful?: boolean; comment?: string };
    if (!AI_ROLES.includes(b.role as AiRole) || !b.ref || typeof b.helpful !== 'boolean') return reply.code(400).send({ error: 'invalid' });
    await q(`INSERT INTO ai_feedback(user_id,role,ref,helpful,comment) VALUES($1,$2,$3,$4,$5)
             ON CONFLICT (user_id,ref) DO UPDATE SET helpful=$4, comment=$5, at=now()`, [req.user!.id, b.role, String(b.ref).slice(0, 120), b.helpful, String(b.comment ?? '').slice(0, 500)]);
    // ответ базы знаний (kb:<id>): «не помогло» убирает его из кэша, чтобы ошибку не получали остальные. Оценить так можно только свой ответ
    const kb = /^kb:(\d{1,15})$/.exec(b.ref);
    if (kb) {
      const own = (await q('UPDATE kb_answers SET feedback=$3 WHERE id=$1 AND user_id=$2 RETURNING id', [kb[1], req.user!.id, b.helpful ? 1 : -1])).rowCount;
      if (own && !b.helpful) await rejectAnswer(Number(kb[1]));
    }
    return { ok: true };
  });

  app.get('/api/admin/ai/config', adm, async () => {
    const c = await aiConfig();
    const st = await aiStatus();
    return { config: c, default_style: AI_VOICE, spent: st.spent, enabled: st.reason !== 'no_key', roles: AI_ROLES, provider: process.env.OPENROUTER_API_KEY ? 'openrouter' : process.env.ANTHROPIC_API_KEY ? 'anthropic' : null };
  });
  app.put('/api/admin/ai/config', adm, async (req, reply) => {
    const b = (req.body ?? {}) as any, cur = await aiConfig();
    const budget = b.budget_month === null || b.budget_month === '' ? null : Number(b.budget_month);
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return reply.code(400).send({ error: 'invalid' });
    const daily = b.user_daily === null || b.user_daily === '' || b.user_daily === undefined ? (b.user_daily === undefined ? cur.user_daily ?? null : null) : Math.floor(Number(b.user_daily));
    if (daily !== null && (!Number.isFinite(daily) || daily < 1 || daily > 10000)) return reply.code(400).send({ error: 'invalid' });
    const roles: Record<string, boolean> = {};
    for (const r of AI_ROLES) roles[r] = b.roles?.[r] !== false;
    const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
    const next = {
      budget_month: budget, user_daily: daily, roles, style: String(b.style ?? cur.style).slice(0, 4000),
      prices: { in: num(b.prices?.in, cur.prices.in ?? DEFAULT_AI_CONFIG.prices.in), out: num(b.prices?.out, cur.prices.out ?? DEFAULT_AI_CONFIG.prices.out) },
    };
    await setSetting('ai_config', next);
    dropSpentCache();                      // сумма в памяти пересчитается из журнала
    await audit(req, 'ai_config', null as any, { budget_month: budget, user_daily: daily, roles_off: AI_ROLES.filter((r) => !roles[r]), style_changed: next.style !== cur.style });
    return { ok: true, config: next };
  });

  app.get('/api/admin/ai/usage', adm, async () => {
    const st = await aiStatus();
    const byRole = (await q(
      `SELECT role, count(*)::int AS calls, count(*) FILTER (WHERE cached)::int AS cached, count(*) FILTER (WHERE NOT ok)::int AS errors,
              COALESCE(sum(tokens_in+tokens_out),0)::int AS tokens, COALESCE(sum(cost),0)::float AS cost
         FROM ai_usage WHERE at >= date_trunc('month', now()) GROUP BY role ORDER BY cost DESC`)).rows;
    const byDay = (await q(
      `SELECT to_char(at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS day, count(*)::int AS calls, COALESCE(sum(cost),0)::float AS cost
         FROM ai_usage WHERE at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`)).rows;
    const errors = (await q(`SELECT at,role,model,error FROM ai_usage WHERE NOT ok ORDER BY id DESC LIMIT 10`)).rows;
    const fb = (await q(`SELECT role, count(*) FILTER (WHERE helpful)::int AS yes, count(*) FILTER (WHERE NOT helpful)::int AS no FROM ai_feedback GROUP BY role ORDER BY role`)).rows;
    return { spent: st.spent, budget: st.budget, reason: st.reason, by_role: byRole, by_day: byDay, errors, feedback: fb };
  });

  // расходы на ИИ по всей компании: администратору и руководителям отделов (только просмотр; лимиты меняет администратор)
  app.get('/api/ai/spend', { preHandler: requireRole('head') }, async (req, reply) => {
    const now = tzMonth(), month = String((req.query as any).month ?? now);
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return reply.code(400).send({ error: 'invalid' });
    const W = `a.at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Tashkent' AND a.at < ($1::date + interval '1 month') AT TIME ZONE 'Asia/Tashkent'`;
    const P = [`${month}-01`], SUM = `COALESCE(sum(a.cost),0)::float AS cost, COALESCE(sum(a.saved),0)::float AS saved, count(*) FILTER (WHERE a.ok AND NOT a.helper)::int AS calls, count(*) FILTER (WHERE a.cached AND NOT a.helper)::int AS cached`;
    const rows = async (sql: string) => (await q(sql, P)).rows;
    const [total] = await rows(`SELECT ${SUM}, COALESCE(sum(a.tokens_in),0)::float AS tokens_in, COALESCE(sum(a.tokens_out),0)::float AS tokens_out FROM ai_usage a WHERE ${W}`);
    const by_role = await rows(`SELECT a.role, ${SUM} FROM ai_usage a WHERE ${W} GROUP BY 1 ORDER BY cost DESC, calls DESC`);
    const by_model = await rows(`SELECT a.model, ${SUM}, COALESCE(sum(a.tokens_in+a.tokens_out),0)::float AS tokens FROM ai_usage a WHERE ${W} AND a.cost > 0 GROUP BY 1 ORDER BY cost DESC LIMIT 15`);
    const by_unit = await rows(`SELECT n.id, n.name_ru, n.name_uz, ${SUM} FROM ai_usage a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN org_nodes n ON n.id=u.node_id WHERE ${W} GROUP BY 1,2,3 ORDER BY cost DESC, calls DESC LIMIT 50`);
    const by_user = await rows(`SELECT u.id, u.name, u.position, ${SUM} FROM ai_usage a JOIN users u ON u.id=a.user_id WHERE ${W} GROUP BY 1,2,3 ORDER BY cost DESC, calls DESC LIMIT 20`);
    const by_day = await rows(`SELECT to_char(a.at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS day, ${SUM} FROM ai_usage a WHERE ${W} GROUP BY 1 ORDER BY 1`);
    const { budget } = await aiStatus();
    // прогноз на конец месяца — по среднему дню; в первые два дня он ничего не говорит
    const [y, m] = month.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate(), today = Number(tzDate().slice(8));
    return { month, current: month === now, budget, forecast: month === now && today >= 3 ? (total.cost / today) * days : null, total, by_role, by_model, by_unit, by_user, by_day };
  });

  // сохранённые ответы: что чаще спрашивают и что отдаётся из кэша; неудачный ответ можно убрать
  app.get('/api/admin/ai/answers', adm, async () => ({
    items: (await q(`SELECT a.id, a.lang, a.question, a.answer, cardinality(a.variants) AS variants, a.hits, (a.hits*a.cost)::float AS saved, a.created_at, a.last_hit_at,
                            (SELECT count(*)::int FROM ai_answer_phrases p WHERE p.answer_id=a.id) AS phrases
                       FROM ai_answers a WHERE a.active AND a.created_at > now() - interval '30 days' ORDER BY a.hits DESC, a.id DESC LIMIT 200`)).rows,
  }));
  app.post('/api/admin/ai/answers/:id/off', adm, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!Number.isSafeInteger(id) || !(await q('UPDATE ai_answers SET active=false WHERE id=$1 AND active', [id])).rowCount) return reply.code(404).send({ error: 'not_found' });
    await audit(req, 'ai_answer_off', String(id));
    return { ok: true };
  });

  app.get('/api/admin/ai/log', adm, async (req) => {
    const limit = Math.min(Number((req.query as any).limit) || 100, 300);
    return { items: (await q(
      `SELECT a.id,a.at,a.role,a.model,a.tokens_in,a.tokens_out,a.cost::float AS cost,a.cached,a.ok,a.error,u.name AS user_name
         FROM ai_usage a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT $1`, [limit])).rows };
  });

  app.get('/api/admin/ai/feedback', adm, async () => ({
    items: (await q(
      `SELECT f.id,f.at,f.role,f.ref,f.helpful,f.comment,u.name AS user_name FROM ai_feedback f JOIN users u ON u.id=f.user_id WHERE NOT f.helpful ORDER BY f.id DESC LIMIT 100`)).rows,
  }));
}
