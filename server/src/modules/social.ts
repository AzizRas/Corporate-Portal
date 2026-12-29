// Профиль (фото, статус, день рождения), уведомления и счётчики непрочитанного, дни рождения.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth, type AuthUser } from '../auth.js';
import { bdaySql } from '../notify.js';
import { tzDate } from '../settings.js';
import { isBirthday } from '../employee.js';
import { isMuted, channelsFor, repliesUnread, unseenReactions } from '../chat-core.js';
import { SYSTEM_USER_SQL, externalRootOf, orgNodes, subtreeIds } from '../org-core.js';

export { channelsFor } from '../chat-core.js';

async function peopleScope(user: AuthUser) {
  if (!user.external) return null;
  const all = await orgNodes();
  const ext = externalRootOf(all, user.node_id);
  return ext ? subtreeIds(all, ext.id) : [];
}

export async function socialRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };

  app.patch('/api/me/profile', auth, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const u = req.user!;
    if (b.birthday && !isBirthday(b.birthday)) return reply.code(400).send({ error: 'invalid' });
    if (b.status !== undefined) await q('UPDATE users SET status=$2 WHERE id=$1', [u.id, String(b.status).trim().slice(0, 80)]);
    if (b.birthday !== undefined) await q('UPDATE users SET birthday=$2 WHERE id=$1', [u.id, b.birthday || null]);
    return { ok: true };
  });

  // фото профиля: клиент присылает уже уменьшенный квадрат (data URL) и full — он же до 1280 px, для просмотра во весь экран
  app.post('/api/me/avatar', auth, async (req, reply) => {
    const b = (req.body ?? {}) as { data?: unknown; full?: unknown };
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data ?? ''));
    const big = b.full == null ? null : /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.full));
    if (!m || (b.full != null && !big)) return reply.code(400).send({ error: 'invalid' });
    const buf = Buffer.from(m[2], 'base64'), full = big ? Buffer.from(big[1], 'base64') : null;
    if (buf.length > 400_000 || (full && full.length > 700_000)) return reply.code(413).send({ error: 'too_big' });
    await q(`INSERT INTO user_avatars(user_id,mime,data,"full") VALUES($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET mime=$2,data=$3,"full"=$4,updated_at=now()`, [req.user!.id, m[1], buf, full]);
    const v = (await q('UPDATE users SET avatar_v=avatar_v+1 WHERE id=$1 RETURNING avatar_v', [req.user!.id])).rows[0].avatar_v;
    return { avatar_v: v };
  });
  app.delete('/api/me/avatar', auth, async (req) => {
    await q('DELETE FROM user_avatars WHERE user_id=$1', [req.user!.id]);
    await q('UPDATE users SET avatar_v=0 WHERE id=$1', [req.user!.id]);
    return { avatar_v: 0 };
  });
  app.get('/api/avatar/:id', auth, async (req, reply) => {
    // ?full=1 — крупное фото; у загруженных раньше его нет, отдаём обычное
    const sql = (req.query as any).full ? `SELECT CASE WHEN "full" IS NULL THEN mime ELSE 'image/jpeg' END AS mime,COALESCE("full",data) AS data` : 'SELECT mime,data';
    const r = (await q(`${sql} FROM user_avatars WHERE user_id=$1`, [Number((req.params as any).id)])).rows[0];
    if (!r) return reply.code(404).send({ error: 'not_found' });
    reply.header('content-type', r.mime).header('cache-control', 'private, max-age=86400');
    return reply.send(r.data);
  });

  // личный фон шапки на главной: виден только самому сотруднику; клиент присылает уже уменьшенный JPEG (data URL)
  app.post('/api/me/cover', auth, async (req, reply) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body as any)?.data ?? ''));
    if (!m) return reply.code(400).send({ error: 'invalid' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 700_000) return reply.code(413).send({ error: 'too_big' });
    await q(`INSERT INTO user_covers(user_id,mime,data) VALUES($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET mime=$2,data=$3,updated_at=now()`, [req.user!.id, m[1], buf]);
    // версия — время, а не счётчик: после «удалить и загрузить снова» браузер не покажет старую картинку из кэша
    const v = (await q('UPDATE users SET cover_v=GREATEST(cover_v+1, extract(epoch FROM now())::int) WHERE id=$1 RETURNING cover_v', [req.user!.id])).rows[0].cover_v;
    return { cover_v: v };
  });
  app.delete('/api/me/cover', auth, async (req) => {
    await q('DELETE FROM user_covers WHERE user_id=$1', [req.user!.id]);
    await q('UPDATE users SET cover_v=0 WHERE id=$1', [req.user!.id]);
    return { cover_v: 0 };
  });
  app.get('/api/me/cover', auth, async (req, reply) => {
    const r = (await q('SELECT mime,data FROM user_covers WHERE user_id=$1', [req.user!.id])).rows[0];
    if (!r) return reply.code(404).send({ error: 'not_found' });
    reply.header('content-type', r.mime).header('cache-control', 'private, max-age=86400');
    return reply.send(r.data);
  });

  /* ----- уведомления: непрочитанные сообщения чата, новости, упоминания, решения по выходным ----- */
  app.get('/api/notify', auth, async (req) => {
    const u = req.user!;
    const chans = (await channelsFor(u)).filter((c) => !c.archived);
    const prefs = (await q(`SELECT chat,mentions,news,reactions,to_char(quiet_from,'HH24:MI') AS quiet_from,to_char(quiet_to,'HH24:MI') AS quiet_to,muted,mute_until FROM notify_prefs WHERE user_id=$1`, [u.id])).rows[0]
      ?? { chat: true, mentions: true, news: true, reactions: true, quiet_from: null, quiet_to: null, muted: [], mute_until: {} };
    // для каналов без отметки о прочтении начинаем с последнего сообщения, чтобы не завалить историей
    await q(
      `INSERT INTO chat_reads(user_id,channel,last_id)
       SELECT $1, c, COALESCE((SELECT max(id) FROM chat_messages WHERE channel=c),0) FROM unnest($2::text[]) AS c
       ON CONFLICT DO NOTHING`, [u.id, chans.map((c) => c.id)]);
    const un = await q(
      `SELECT r.channel, count(m.id)::int AS n, max(m.id) AS last,
              count(m.id) FILTER (WHERE $1 = ANY(m.mentions) OR (rp.user_id=$1 AND m.channel NOT LIKE 'dm:%'))::int AS mentions
         FROM chat_reads r JOIN chat_messages m ON m.channel=r.channel AND m.id>r.last_id AND m.user_id IS DISTINCT FROM $1 AND m.system IS NULL AND m.thread_id IS NULL
         LEFT JOIN chat_messages rp ON rp.id=m.reply_to   -- ответ на моё сообщение — тоже «@», как в Telegram
        WHERE r.user_id=$1 AND r.channel = ANY($2::text[]) GROUP BY r.channel`, [u.id, chans.map((c) => c.id)]);
    const chat: Record<string, { n: number; mentions: number; rx?: number; muted?: boolean; marked?: boolean }> = {};
    for (const r of un.rows) {
      const muted = !prefs.chat || isMuted(prefs, r.channel);
      // как в Telegram: у заглушённого чата полное число (в списке и на вкладках — серым), а в общий счётчик идут только упоминания
      if (r.n > 0) chat[r.channel] = { n: r.n, mentions: r.mentions, muted };
    }
    // «помечен как непрочитанный» — точка в списке без числа, пока чат не откроют
    const marked = (await q('SELECT channel FROM chat_reads WHERE user_id=$1 AND marked AND channel = ANY($2::text[])', [u.id, chans.map((c) => c.id)])).rows;
    for (const r of marked) if (!chat[r.channel]) chat[r.channel] = { n: 0, mentions: 0, marked: true };
    // ♥ — на мои сообщения отреагировали, а я ещё не видел; в общее число не входит, как в Telegram
    for (const r of await unseenReactions(u.id, chans.map((c) => c.id))) (chat[r.channel] ??= { n: 0, mentions: 0 }).rx = (chat[r.channel].rx ?? 0) + 1;
    // переписка — у «Чатов», а не в колокольчике: ответы и «@» в комментариях каналов добавляются к числу чата, если «Ответы» не заглушены
    const quietReplies = (await q('SELECT chat_replies_muted FROM users WHERE id=$1', [u.id])).rows[0]?.chat_replies_muted;
    const replies = quietReplies ? 0 : await repliesUnread(u.id, chans.filter((c) => c.kind === 'channel').map((c) => c.id));
    const cols = 'id,kind,title,body,link,read,created_at';
    const items = (await q(`SELECT ${cols} FROM notifications WHERE user_id=$1 AND kind NOT IN ('mention','reply') ORDER BY id DESC LIMIT 40`, [u.id])).rows;
    // только для всплывающей подсказки: в списке колокольчика их нет
    const pings = (await q(`SELECT ${cols} FROM notifications WHERE user_id=$1 AND kind IN ('mention','reply') AND NOT read ORDER BY id DESC LIMIT 5`, [u.id])).rows;
    return { chat, chat_total: Object.values(chat).reduce((a, c) => a + (c.muted ? c.mentions : c.n), 0) + replies, pings, items, unread: items.filter((i) => !i.read).length, prefs };
  });
  app.post('/api/notify/read', auth, async (req) => {
    const b = (req.body ?? {}) as { ids?: number[]; all?: boolean };
    if (b.all) await q('UPDATE notifications SET read=true WHERE user_id=$1 AND NOT read', [req.user!.id]);
    else if (Array.isArray(b.ids)) await q('UPDATE notifications SET read=true WHERE user_id=$1 AND id = ANY($2::bigint[])', [req.user!.id, b.ids.map(Number).filter(Boolean)]);
    return { ok: true };
  });

  /* ----- дни рождения ----- */
  app.get('/api/birthdays', auth, async () => {
    const today = tzDate();
    const r = await q(
      `SELECT u.id,u.name,u.position,u.avatar_v,to_char(u.birthday,'MM-DD') AS md, ${bdaySql('u')} AS today
         FROM users u WHERE u.active AND u.birthday IS NOT NULL
          AND to_char(u.birthday,'MM-DD') IN (SELECT to_char($1::date + g,'MM-DD') FROM generate_series(0,7) g)
        ORDER BY (to_char(u.birthday,'MM-DD') < $2), to_char(u.birthday,'MM-DD'), u.name`, [today, today.slice(5)]);
    return { people: r.rows };
  });

  // кто есть в команде: для упоминаний, списков и т. п.
  app.get('/api/people', auth, async (req) => {
    const only = await peopleScope(req.user!);
    return {
      people: (await q(
        `SELECT u.id,u.name,u.position,u.dept_id,u.phone,u.manager_id,u.status,u.avatar_v,${bdaySql('u')} AS bday,
                COALESCE((SELECT array_agg(role) FROM user_roles WHERE user_id=u.id),'{}') AS roles
           FROM users u WHERE u.active AND NOT ${SYSTEM_USER_SQL} AND ($1::int[] IS NULL OR u.node_id = ANY($1)) ORDER BY u.name`, [only])).rows,
    };
  });

  app.get('/api/people/:id/profile', auth, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return reply.code(404).send({ error: 'not_found' });
    const scope = await peopleScope(req.user!);
    const person = (await q(`SELECT u.id,u.name,u.position,u.avatar_v,d.name_ru AS dept_ru,d.name_uz AS dept_uz,
      CASE WHEN u.show_presence THEN date_trunc('minute',u.last_active_at) END AS last_active_at,
      NOT u.show_presence AS recently
      FROM users u LEFT JOIN departments d ON d.id=u.dept_id
      WHERE u.id=$2 AND u.active AND NOT ${SYSTEM_USER_SQL} AND ($1::int[] IS NULL OR u.node_id=ANY($1))`, [scope,id])).rows[0];
    if (!person) return reply.code(404).send({ error: 'not_found' });
    return { person };
  });

  app.get('/api/me/presence', auth, async (req) => ({
    visible: (await q('SELECT show_presence FROM users WHERE id=$1', [req.user!.id])).rows[0]?.show_presence ?? false,
  }));

  app.put('/api/me/presence', auth, async (req, reply) => {
    const visible = (req.body as { visible?: unknown } | null)?.visible;
    if (typeof visible !== 'boolean') return reply.code(400).send({ error: 'invalid' });
    await q('UPDATE users SET show_presence=$2,last_active_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1', [req.user!.id, visible]);
    return { visible };
  });

  app.post('/api/me/presence', auth, async (req, reply) => {
    await q(`UPDATE users SET activity_at=now(),
      last_active_at=CASE WHEN show_presence THEN now() ELSE NULL END
      WHERE id=$1 AND (activity_at IS NULL OR activity_at < now() - interval '45 seconds')`, [req.user!.id]);
    return reply.code(204).send();
  });

}
