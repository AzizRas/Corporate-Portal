// Доступ сотрудника к заявкам в «Кадрах»: справочники для формы, чтение и сохранение.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { q, tx } from '../db.js';
import { audit, requireRole } from '../auth.js';
import { ArizaError, arizaAccessOf, parseArizaAccess, saveArizaAccess } from '../arizalar-access.js';

/** Ошибку доступа к заявкам — в ответ; остальное пробрасывается. */
export const sendArizaError = (reply: FastifyReply, e: unknown) => {
  if (!(e instanceof ArizaError)) throw e;
  return reply.code(e.status).send({ error: e.code, ...(e.taken ? { taken: e.taken } : {}) });
};

export async function arizalarAdminRoutes(app: FastifyInstance) {
  const adm = { preHandler: requireRole('admin') };

  app.get('/api/admin/arizalar/options', adm, async () => ({
    regions: (await q(`SELECT r.id,r.name,r.user_id,u.name AS user_name FROM arizalar.regions r LEFT JOIN users u ON u.id=r.user_id WHERE r.active ORDER BY r.id`)).rows,
    brands: (await q('SELECT id,name FROM arizalar.brands WHERE active ORDER BY id')).rows,
    managers: (await q(`SELECT u.id,u.name FROM arizalar.access a JOIN users u ON u.id=a.user_id WHERE a.role='manager' AND u.active ORDER BY u.name`)).rows,
  }));

  const target = async (req: any, reply: FastifyReply): Promise<number | null> => {
    const id = Number(req.params.id);
    if (Number.isInteger(id) && id > 0 && id <= 2147483647 && (await q('SELECT 1 FROM users WHERE id=$1 AND active AND NOT is_system', [id])).rows.length) return id;
    reply.code(404).send({ error: 'not_found' });
    return null;
  };
  app.get('/api/admin/users/:id/arizalar', adm, async (req, reply) => {
    const id = await target(req, reply);
    return id === null ? reply : { access: await arizaAccessOf(id) };
  });
  app.put('/api/admin/users/:id/arizalar', adm, async (req, reply) => {
    const id = await target(req, reply);
    if (id === null) return reply;
    try {
      const b = (req.body ?? {}) as any, a = parseArizaAccess(b), before = await arizaAccessOf(id);
      const moved = await tx((c) => saveArizaAccess(c, id, a, b.takeover === true));
      await audit(req, 'arizalar_access', String(id), { before, after: a, ...(moved.length ? { moved } : {}) });
      return { ok: true };
    } catch (e) { return sendArizaError(reply, e); }
  });
}
