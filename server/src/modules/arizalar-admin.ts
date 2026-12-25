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
    // и архивные: в карточке сотрудника видны все бренды, архив скрывает бренд только в самих заявках
    brands: (await q('SELECT id,name FROM arizalar.brands ORDER BY id')).rows,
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

  /* ---------- кто есть кто: люди дашборда → сотрудники портала ---------- */
  const PEOPLE = `SELECT s.login,s.role,s.active,s.manager,s.brands,s.user_id,u.name AS user_name,COALESCE(m.regions,'{}') AS regions
      FROM arizalar.source_users s LEFT JOIN arizalar.source_managers m ON m.name=s.manager LEFT JOIN users u ON u.id=s.user_id
    UNION ALL
    SELECT NULL,'manager',m.active,m.name,'{}',m.user_id,u.name,m.regions
      FROM arizalar.source_managers m LEFT JOIN users u ON u.id=m.user_id WHERE NOT EXISTS (SELECT 1 FROM arizalar.source_users s WHERE s.manager=m.name)`;
  app.get('/api/admin/arizalar/people', adm, async () => {
    const people = (await q(`SELECT * FROM (${PEOPLE}) p ORDER BY active DESC,(user_id IS NULL) DESC,role,COALESCE(manager,login)`)).rows;
    const users = (await q('SELECT id,name,login FROM users WHERE active AND NOT is_system ORDER BY name')).rows as { id: number; name: string; login: string }[];
    const run = (await q('SELECT at,source_day,final FROM arizalar.copy_runs ORDER BY id DESC LIMIT 1')).rows[0] ?? null;
    const tokens = new Map(users.map((u) => [u.id, nameTokens(u.name)]));
    // подсказка — только если подходит ровно один человек; решает администратор
    const suggest = (p: any) => {
      const same = users.filter((u) => p.login && u.login.toLowerCase() === p.login.toLowerCase()), want = nameTokens(p.manager ?? '');
      const byName = want.length < 2 ? [] : users.filter((u) => { const t = tokens.get(u.id)!; return want.filter((w) => t.includes(w)).length >= 2; });
      const hit = byName.length ? byName : same;
      return hit.length === 1 ? hit[0].id : null;
    };
    return { run, users, people: people.map((p) => ({ ...p, suggest: p.user_id ? null : suggest(p) })) };
  });
  app.put('/api/admin/arizalar/people', adm, async (req, reply) => {
    const b = (req.body ?? {}) as any, login = typeof b.login === 'string' ? b.login : null, manager = typeof b.manager === 'string' ? b.manager : null;
    const userId = b.user_id == null ? null : Number(b.user_id);
    const p = (await q(`SELECT * FROM (${PEOPLE}) p WHERE ($1::text IS NOT NULL AND login=$1) OR ($1::text IS NULL AND login IS NULL AND manager=$2)`, [login, manager])).rows[0];
    if (!p || (userId !== null && (!Number.isInteger(userId) || userId < 1 || userId > 2147483647 || !(await q('SELECT 1 FROM users WHERE id=$1 AND active AND NOT is_system', [userId])).rowCount))) return reply.code(404).send({ error: 'not_found' });
    try {
      await tx(async (c) => {
        if (login !== null) await c.query('UPDATE arizalar.source_users SET user_id=$1 WHERE login=$2', [userId, login]);
        if (p.manager) await c.query('UPDATE arizalar.source_managers SET user_id=$1 WHERE name=$2', [userId, p.manager]);
        if (b.grant !== true || userId === null) return;
        // те же роль, регионы и бренды, что в дашборде; внутренние номера, если их уже ввели, сохраняются
        const ids = async (table: 'regions' | 'brands', names: string[]) => (await c.query(`SELECT id FROM arizalar.${table} WHERE active AND lower(name)=ANY($1::text[]) ORDER BY id`, [names.map((n) => n.toLowerCase())])).rows.map((r) => r.id as number);
        const lines = p.role === 'operator' ? (await arizaAccessOf(userId)).lines : [];
        await saveArizaAccess(c, userId, { role: p.role, regions: p.role === 'manager' ? await ids('regions', p.regions) : [], brands: p.role === 'brand' ? await ids('brands', p.brands) : [], lines }, b.takeover === true);
      });
    } catch (e) { return sendArizaError(reply, e); }
    await audit(req, 'arizalar_person', String(userId ?? ''), { login, manager: p.manager, user_id: userId, grant: b.grant === true });
    return { ok: true };
  });
}

const LAT: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
/** Слова имени без разницы кириллицы и латиницы, апострофов, «х/h», «q/k»: «Қодиров Анвар» и «Qodirov Anvar» совпадают. */
export const nameTokens = (s: string): string[] => [...new Set(s.toLowerCase().replace(/[‘’ʻʼ'`]/g, '').split(/[^\p{L}]+/u)
  .map((w) => [...w].map((ch) => LAT[ch] ?? ch).join('').replace(/kh|h/g, 'x').replace(/sx/g, 'sh').replace(/cx/g, 'ch').replace(/q/g, 'k').replace(/iy/g, 'i')).filter((w) => w.length > 2))];
