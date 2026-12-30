// «Мои цели на 2027»: сотрудник сам пишет план на год. Открыто всем штатным, поэтому раздела в GATES нет; каждый работает только со своими целями.
// Руководитель отдела видит цели с отметкой shared через /api/growth/personal/user/:id (growth.ts).
import type { FastifyInstance } from 'fastify';
import { q, tx } from '../db.js';
import { requireAuth } from '../auth.js';

export const GOAL_YEAR = 2027;
export const GOAL_MAX = 5;
const AREAS = ['work', 'learn', 'life'];
const COLS = 'id, text, measure, area, quarter, shared, done';

interface GoalInput { text: string; measure: string; area: string; quarter: number; shared: boolean }
function parse(body: unknown): GoalInput | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 160) : '';
  const measure = typeof b.measure === 'string' ? b.measure.trim().slice(0, 160) : '';
  const quarter = Number(b.quarter);
  if (!text || !AREAS.includes(b.area as string) || ![1, 2, 3, 4].includes(quarter) || typeof b.shared !== 'boolean') return null;
  return { text, measure, area: b.area as string, quarter, shared: b.shared };
}
const idOf = (req: { params: unknown }) => { const n = Number((req.params as { id: string }).id); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0; };

export async function goalsRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };

  app.get('/api/goals', auth, async (req) => ({
    year: GOAL_YEAR, max: GOAL_MAX,
    items: (await q(`SELECT ${COLS} FROM personal_goals WHERE user_id=$1 AND year=$2 ORDER BY quarter, id`, [req.user!.id, GOAL_YEAR])).rows,
  }));

  app.post('/api/goals', auth, async (req, reply) => {
    const g = parse(req.body);
    if (!g) return reply.code(400).send({ error: 'bad_goal' });
    const id = await tx(async (c) => {
      await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [req.user!.id]);       // два окна сразу не обойдут предел
      const n = (await c.query('SELECT count(*)::int AS n FROM personal_goals WHERE user_id=$1 AND year=$2', [req.user!.id, GOAL_YEAR])).rows[0].n;
      if (n >= GOAL_MAX) return null;
      return (await c.query('INSERT INTO personal_goals(user_id,year,text,measure,area,quarter,shared) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [req.user!.id, GOAL_YEAR, g.text, g.measure, g.area, g.quarter, g.shared])).rows[0].id as number;
    });
    return id === null ? reply.code(409).send({ error: 'goals_full' }) : { id };
  });

  app.put('/api/goals/:id', auth, async (req, reply) => {
    const g = parse(req.body);
    if (!g) return reply.code(400).send({ error: 'bad_goal' });
    const r = await q('UPDATE personal_goals SET text=$4, measure=$5, area=$6, quarter=$7, shared=$8 WHERE id=$1 AND user_id=$2 AND year=$3',
      [idOf(req), req.user!.id, GOAL_YEAR, g.text, g.measure, g.area, g.quarter, g.shared]);
    return r.rowCount ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.patch('/api/goals/:id', auth, async (req, reply) => {
    const done = (req.body as { done?: unknown } | null)?.done;
    if (typeof done !== 'boolean') return reply.code(400).send({ error: 'bad_goal' });
    const r = await q('UPDATE personal_goals SET done=$4 WHERE id=$1 AND user_id=$2 AND year=$3', [idOf(req), req.user!.id, GOAL_YEAR, done]);
    return r.rowCount ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.delete('/api/goals/:id', auth, async (req, reply) => {
    const r = await q('DELETE FROM personal_goals WHERE id=$1 AND user_id=$2 AND year=$3', [idOf(req), req.user!.id, GOAL_YEAR]);
    return r.rowCount ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });
}
