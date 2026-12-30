// Чат: общий канал, отделы и внешние подразделения (состав по дереву), личные чаты и группы с ролями, файлы, ответы, @упоминания,
// прочитано, закреплённое, поиск по истории. Личные чаты и группы читают только их участники — админ тоже нет.
import { aiMark, aiSent } from '../ai-via.js';
import { deleteFile, getFile, putFile, storageKind } from '../storage.js';
import { deleteChatFile, photoMeta, thumb } from '../thumbs.js';
import { REACTION_SET } from '../chat-reactions.js';
import { allowedUrl, fetchPreview } from '../link-preview.js';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { q, tx } from '../db.js';
import { alertTo, pushTo } from '../push.js';
import { checkChatText, strictChatModeration } from '../chat-moderation.js';
import { STICKERS } from '../stickers.js';
import { audit, hasRole, loadUserById, requireAuth, type AuthUser } from '../auth.js';
import { bdaySql, notify } from '../notify.js';
import { channelsFor, chatAccess, DELETED_SQL, dmChannel, DEFAULT_PERMS, isRoom, type Channel, type ChatPerms, repliesWhere, repliesUnread, unseenReactions } from '../chat-core.js';
import { every } from '../jobs.js';
import { externalRootOf, orgHooks, orgNodes, subtreeIds, SYSTEM_USER_SQL } from '../org-core.js';

const ALLOWED_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip', 'mp3', 'ogg', 'wav', 'mp4', 'webm', 'm4a']);
// голосовые пишет браузер: Chrome — webm/opus, Firefox — ogg/opus, Safari — mp4/aac
const VOICE_EXT = new Set(['webm', 'ogg', 'm4a', 'mp4']);
const IMAGE = /^image\/(jpeg|png|gif|webp)$/;
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', zip: 'application/zip', webm: 'audio/webm', m4a: 'audio/mp4' };

import { EventEmitter } from 'node:events';
import { RM_CHAT, arizaChatMembers } from '../arizalar-access.js';
import { shortCard } from '../arizalar/eta.js';
import { arizaPool } from '../arizalar/pool.js';
export const chatBus = new EventEmitter();
let dispatchScheduledRef: (() => Promise<void>) | null = null;
/** Отправить созревшие отложенные сообщения сейчас (для тестов и ручного запуска). */
export const dispatchScheduledChat = () => dispatchScheduledRef?.();
chatBus.setMaxListeners(1000);

const MSG_SELECT = `SELECT m.id,m.channel,m.body,m.created_at,m.edited_at,m.user_id,m.reply_to,m.reply_quote,m.mentions,m.system,m.sticker,m.ariza_id::text AS ariza,m.fwd_from,m.thread_id,m.silent,
       m.fwd_channel,m.fwd_msg_id,m.fwd_user_id,(SELECT avatar_v FROM users fu WHERE fu.id=m.fwd_user_id) AS fwd_avatar_v,
       (SELECT json_build_object('kind',fc.kind,'name',fc.name,'photo_v',fc.photo_v) FROM chats fc WHERE fc.channel=m.fwd_channel) AS fwd_chat,
       (SELECT count(*) FROM chat_messages t WHERE t.thread_id=m.id)::int AS comments,
       (SELECT json_build_object('question',p.question,'options',p.options,'multiple',p.multiple,'anonymous',p.anonymous,'correct',p.correct,'closed',p.closed,
               'votes',(SELECT COALESCE(json_agg(json_build_object('o',v.option,'u',v.user_id)),'[]'::json) FROM chat_poll_votes v WHERE v.message_id=p.message_id))
          FROM chat_polls p WHERE p.message_id=m.id) AS poll,(m.pinned_at IS NOT NULL) AS pinned,m.pinned_at AS pinned_at_ts,
       COALESCE(u.name,${DELETED_SQL}) AS author,u.avatar_v,u.status,u.position AS author_position,COALESCE(NOT u.active,true) AS former,${bdaySql('u')} AS bday,
       rp.body AS reply_body, rp.user_id AS reply_user_id, CASE WHEN rp.id IS NOT NULL THEN COALESCE(ru.name,${DELETED_SQL}) END AS reply_author,
       CASE WHEN rp.id IS NOT NULL THEN json_build_object('sticker',rp.sticker IS NOT NULL,'poll',(SELECT question FROM chat_polls rq WHERE rq.message_id=rp.id),
         'n',(SELECT count(*) FROM chat_files rc WHERE rc.message_id=rp.id),
         'file',(SELECT json_build_object('id',rf.id,'name',rf.name,'mime',rf.mime,'voice',rf.voice,'as_doc',rf.as_doc,'spoiler',rf.spoiler,'mini',rf.mini) FROM chat_files rf WHERE rf.message_id=rp.id ORDER BY rf.id LIMIT 1)) END AS reply_media,
       CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object('id',f.id,'name',f.name,'mime',f.mime,'size',f.size,'voice',f.voice,'duration_ms',f.duration_ms,'waveform',f.waveform,'as_doc',f.as_doc,'spoiler',f.spoiler,'w',f.w,'h',f.h,'mini',f.mini) END AS file,
       (SELECT json_agg(json_build_object('id',af.id,'name',af.name,'mime',af.mime,'size',af.size,'voice',af.voice,'duration_ms',af.duration_ms,'waveform',af.waveform,'as_doc',af.as_doc,'spoiler',af.spoiler,'w',af.w,'h',af.h,'mini',af.mini) ORDER BY af.id) FROM chat_files af WHERE af.message_id=m.id HAVING count(*) > 1) AS files,
       COALESCE((
         SELECT json_agg(json_build_object('emoji', r.emoji, 'count', r.cnt, 'users', r.users, 'names', r.names, 'people', r.people))
         FROM (
           SELECT cr.emoji, count(*)::int AS cnt,
                  array_agg(cr.user_id) AS users,
                  array_agg(ru.name ORDER BY cr.created_at) AS names,
                  to_json((array_agg(json_build_object('id',ru.id,'name',ru.name,'avatar_v',ru.avatar_v) ORDER BY cr.created_at))[1:3]) AS people
           FROM chat_reactions cr JOIN users ru ON ru.id=cr.user_id
           WHERE cr.message_id = m.id
           GROUP BY cr.emoji
         ) r
       ), '[]'::json) AS reactions
  FROM chat_messages m LEFT JOIN users u ON u.id=m.user_id
  LEFT JOIN chat_messages rp ON rp.id=m.reply_to LEFT JOIN users ru ON ru.id=rp.user_id
  LEFT JOIN LATERAL (SELECT * FROM chat_files cf WHERE cf.message_id=m.id ORDER BY cf.id LIMIT 1) f ON true`;
/** Роли, которым открыты сами заявки и запросы срока (бренд-менеджеру — нет). */
const ARIZA_VIEW: string[] = ['admin', 'senior', 'supervisor', 'operator', 'manager'];
const finalAriza = (id: string) => `Заявка ${id}`;
function readSticker(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('{')) return value;
  try { return JSON.parse(value); } catch { return null; }
}
/** Опрос глазами читателя: число голосов по вариантам, свой выбор; кто голосовал — только в открытом опросе; ответ викторины — после своего голоса или закрытия */
function pollFor(p: any, viewerId: number) {
  if (!p) return null;
  const votes: { o: number; u: number }[] = p.votes ?? [];
  const mine = votes.filter((v) => v.u === viewerId).map((v) => v.o);
  const counts = (p.options as string[]).map((_, i) => votes.filter((v) => v.o === i).length);
  const voters = new Set(votes.map((v) => v.u)).size;
  return {
    question: p.question, options: p.options, multiple: p.multiple, anonymous: p.anonymous, closed: p.closed, quiz: p.correct != null,
    counts, voters, mine, correct: p.correct != null && (mine.length || p.closed) ? p.correct : null,
    by: p.anonymous ? null : (p.options as string[]).map((_, i) => votes.filter((v) => v.o === i).map((v) => v.u))
  };
}
/** Реакции глазами читателя. В канале, как в Telegram, видно только число: кто отреагировал, подписчикам не отдаём. */
const reactionsFor = (ch: string, list: any[] | null, viewerId: number) => (list ?? []).map(({ users, names, people, ...r }: any) =>
  ({ ...r, ...(ch.startsWith('c:') ? {} : { names, people }), has_mine: users.includes(viewerId) }));
/** Событие канала перед отправкой слушателю: имена и id отреагировавших заменяются на «моя / не моя» */
export const eventFor = (ev: any, viewerId: number) => (ev?.message?.reactions?.length && String(ev.channel).startsWith('c:')
  ? { ...ev, message: { ...ev.message, reactions: reactionsFor(ev.channel, ev.message.reactions, viewerId) } } : ev);
/** Цитата — только то, что в исходном сообщении есть на самом деле; скрытое под спойлер цитировать нельзя. Не сошлось — обычный ответ. */
export function quoteOf(body: unknown, quote: unknown): string | null {
  const q0 = typeof quote === 'string' ? quote.trim().slice(0, 300) : '';
  const bare = (s: string) => s.replace(/```[a-z0-9_+-]*\n/gi, '').replace(/\*\*|__|~~|`/g, '').replace(/\s+/g, '');
  const need = bare(q0);
  return need && bare(String(body ?? '').replace(/\|\|[\s\S]+?\|\|/g, '\u0000')).includes(need) ? q0 : null;
}
const shape = (m: any, viewerId: number) => ({
  ...m,
  poll: pollFor(m.poll, viewerId),
  sticker: readSticker(m.sticker),
  reactions: reactionsFor(m.channel, m.reactions, viewerId),
  reply_body: m.reply_body ? String(m.reply_body).slice(0, 140) : null
});
const markRead = async (uid: number, ch: string, id: number) => {
  const r = await q(`WITH prior AS (
      SELECT COALESCE((SELECT last_id FROM chat_reads WHERE user_id=$1 AND channel=$2),0) AS last_id
    ), advance AS (
      INSERT INTO chat_reads(user_id,channel,last_id) VALUES($1,$2,$3)
      ON CONFLICT (user_id,channel) DO UPDATE SET last_id=EXCLUDED.last_id
      WHERE chat_reads.last_id < EXCLUDED.last_id RETURNING last_id
    ), logged AS (
      INSERT INTO chat_message_reads(message_id,user_id,read_at)
      SELECT m.id,$1,now() FROM chat_messages m,prior p
      WHERE m.channel=$2 AND m.id>p.last_id AND m.id<=$3 AND m.user_id IS DISTINCT FROM $1 AND m.system IS NULL
      ON CONFLICT(message_id,user_id) DO NOTHING RETURNING message_id
    ) SELECT * FROM advance`, [uid, ch, id]);
  if (r.rowCount) emitChat(ch, { type: 'read', channel: ch, userId: uid, lastId: id });
  return r;
};

let hooked = false;
const typing = new Map<string, Map<number, ReturnType<typeof setTimeout>>>();
// cause 'msg' — новое сообщение: единый поток его не пересылает, клиент обновит список сам по событию new_msg
const chatChanged = (ch: string, cause?: 'msg') => chatBus.emit('change', ch, cause);
/** Событие чата: в поток этого чата и в единый поток /api/live (там — с проверкой доступа на каждого слушателя) */
function emitChat(ch: string, ev: Record<string, unknown>) { chatBus.emit(`chat:${ch}`, ev); chatBus.emit('chat:*', ev); }
/** Событие в поток чата вместе с самим сообщением: клиенту не нужно перезапрашивать историю (реакции — с id людей, has_mine он считает сам) */
async function emitMsg(type: 'new_msg' | 'edit_msg' | 'reaction' | 'pin' | 'poll', ch: string, id: number, extra: Record<string, unknown> = {}) {
  const row = (await q(`${MSG_SELECT} WHERE m.id=$1`, [id])).rows[0];
  if (!row) return;
  // опрос у каждого свой (свой голос, анонимность) — клиент сам дочитает сообщение по id
  if (row.poll) { emitChat(ch, { type, channel: ch, messageId: id, thread_id: row.thread_id, refetch: true, ...extra }); return; }
  emitChat(ch, { type, channel: ch, messageId: id, thread_id: row.thread_id, message: { ...row, sticker: readSticker(row.sticker), reply_body: row.reply_body ? String(row.reply_body).slice(0, 140) : null }, ...extra });
}

export async function chatRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const err = (reply: any, code: number, error: string) => reply.code(code).send({ error });
  async function moderationError(reply: import('fastify').FastifyReply, body: string) {
    const result = await checkChatText(body);
    if (result.unavailable) {
      reply.code(503).send({ error: 'moderation_unavailable' });
      return true;
    }
    if (!result.reasons.length) return false;
    reply.code(409).send({ error: 'moderation', reasons: result.reasons });
    return true;
  }
  const maxId = async (ch: string) => Number((await q('SELECT COALESCE(max(id),0) AS m FROM chat_messages WHERE channel=$1', [ch])).rows[0].m);
  const sysMsg = (ch: string, actor: number, meta: Record<string, unknown>) =>
    q(`INSERT INTO chat_messages(channel,user_id,body,system) VALUES($1,$2,'',$3) RETURNING id`, [ch, actor, JSON.stringify(meta)]);
  const nameOf = async (ids: number[]) => (await q('SELECT name FROM users WHERE id = ANY($1::int[]) ORDER BY name', [ids])).rows.map((r) => r.name as string);
  /** Кого ещё можно позвать: активные сотрудники; внешний видит только свою ветку. */
  const reachable = async (u: AuthUser, ids: number[]) => {
    const rows = (await q('SELECT id,node_id FROM users WHERE active AND id = ANY($1::int[]) AND id<>$2', [ids, u.id])).rows;
    if (!u.external) return rows.map((r) => r.id as number);
    const all = await orgNodes(), ext = externalRootOf(all, u.node_id), sub = ext ? subtreeIds(all, ext.id) : [];
    return rows.filter((r) => sub.includes(r.node_id)).map((r) => r.id as number);
  };
  const isStaff = (u: AuthUser) => hasRole(u, 'admin');
  /** Закреплять и удалять чужое: владелец/админ группы; в общих каналах — руководители, HR и админ. */
  const canModerate = (u: AuthUser, c: Channel) => (isRoom(c) ? c.role === 'owner' || c.role === 'admin' : c.kind === 'saved' ? true : c.kind === 'dm' ? false : c.kind === 'region' ? hasRole(u, 'admin') || u.arizalar_role === 'admin' || u.arizalar_role === 'senior' : hasRole(u, 'manager', 'head', 'editor'));
  /** Писать в ленту: в канале — только владелец и администраторы (как в Telegram), подписчики пишут комментарии */
  const canPost = (u: AuthUser, c: Channel) => c.kind !== 'channel' || canModerate(u, c);
  /** Право участника группы: админам и владельцу — всё, остальным — по настройкам группы */
  const may = (u: AuthUser, c: Channel, p: keyof ChatPerms) => c.kind !== 'group' || canModerate(u, c) || !!(c.perms ?? DEFAULT_PERMS)[p];

  /* ----- список чатов ----- */
  app.get('/api/chat/channels', auth, async (req) => {
    const list = await channelsFor(req.user!);
    const last = (await q(`SELECT DISTINCT ON (m.channel) m.channel,m.id AS mid,m.created_at AS at,m.user_id,m.body,m.sticker,m.system IS NOT NULL AS sys,m.system AS sysdata,EXISTS (SELECT 1 FROM chat_polls cp WHERE cp.message_id=m.id) AS poll,f.mime AS file_mime,f.name AS file_name,f.voice,
                                  (m.user_id=$2 AND EXISTS (SELECT 1 FROM chat_reads cr WHERE cr.channel=m.channel AND cr.user_id<>$2 AND cr.last_id>=m.id)) AS seen,
                                  (SELECT count(*) FROM chat_files cf WHERE cf.message_id=m.id)::int AS file_n,
                                  (SELECT json_agg(x) FROM (SELECT cf.id,cf.spoiler FROM chat_files cf WHERE cf.message_id=m.id AND cf.mime LIKE 'image/%' AND NOT cf.as_doc ORDER BY cf.id LIMIT 3) x) AS thumbs
                             FROM chat_messages m LEFT JOIN LATERAL (SELECT * FROM chat_files cf WHERE cf.message_id=m.id ORDER BY cf.id LIMIT 1) f ON true
                            WHERE m.channel = ANY($1::text[]) AND m.thread_id IS NULL AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2) ORDER BY m.channel,m.id DESC`, [list.map((c) => c.id), req.user!.id])).rows;
    const at = new Map(last.map((r) => [r.channel, r]));
    const pinnedChats = new Map((await q('SELECT channel,pos FROM chat_pinned_chats WHERE user_id=$1', [req.user!.id])).rows.map((r) => [r.channel as string, Number(r.pos)]));
    const archivedAt = new Map((await q('SELECT channel,at FROM chat_user_archive WHERE user_id=$1', [req.user!.id])).rows.map((r) => [r.channel as string, new Date(r.at).getTime()]));
    // last_kind — чем было последнее сообщение, чтобы список чатов подписал его как в Telegram («Фото», «Файл», «Стикер»)
    // в сети ли собеседник — точка на аватаре в списке, как в Telegram
    const peerIds = list.filter((c) => c.peer).map((c) => c.peer!.id);
    const pres = peerIds.length ? (await q(`SELECT id,(show_presence AND activity_at > now() - interval '2 minutes') AS online,NOT show_presence AS recently,
        CASE WHEN show_presence THEN date_trunc('minute',COALESCE(last_active_at,activity_at)) END AS last_active_at FROM users WHERE id = ANY($1::int[])`, [peerIds])).rows : [];
    const online = new Set(pres.filter((r) => r.online).map((r) => Number(r.id)));
    const seen = new Map(pres.map((r) => [Number(r.id), { recently: !!r.recently, last_active_at: r.last_active_at }]));
    // в поиске, как в Telegram: «N подписчиков» у канала, «N участников» у группы
    const rooms = list.filter((c) => isRoom(c)).map((c) => c.id);
    const counts = new Map(rooms.length ? (await q('SELECT channel,count(*)::int n FROM chat_members WHERE channel = ANY($1::text[]) AND left_at IS NULL GROUP BY channel', [rooms])).rows.map((r) => [r.channel as string, Number(r.n)]) : []);
    const kind = (r: any) => (!r ? null : r.sticker ? 'sticker' : r.sys ? 'system' : r.poll ? 'poll' : r.voice ? 'voice' : r.file_n > 1 ? 'album'
      : r.file_mime ? (/^image\//.test(r.file_mime) ? 'photo' : /^video\//.test(r.file_mime) ? 'video' : /^audio\//.test(r.file_mime) ? 'audio' : 'file') : 'text');
    return { channels: list.map((c) => {
      const r = at.get(c.id), a = archivedAt.get(c.id);
      // личный архив: новое сообщение после архивации возвращает незаглушённый чат в основной список
      const in_archive = a != null && (c.muted || !r || new Date(r.at).getTime() <= a || r.user_id === req.user!.id);
      return { ...c, ...(c.peer ? { peer: { ...c.peer, online: online.has(c.peer.id!), ...(seen.get(c.peer.id!) ?? {}) } } : {}), ...(counts.has(c.id) ? { members_n: counts.get(c.id) } : {}), in_archive, last_at: r?.at ?? null, last_body: r?.sticker ? '🖼 Стикер' : r?.body ?? null, last_user_id: r?.user_id ?? null, last_id: r ? Number(r.mid) : null, last_seen: !!r?.seen, last_kind: kind(r), last_system: r?.sys ? r.sysdata : null, last_file: r?.file_name ?? null, last_files: r?.file_n ?? 0, last_thumbs: r?.thumbs ?? null, pinned_pos: pinnedChats.get(c.id) ?? null };
    }) };
  });

  /* ----- сообщения ----- */
  app.get('/api/chat/:ch', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    const c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    const after = Number((req.query as any).after) || 0, before = Number((req.query as any).before) || 0;
    // from — догрузить историю вниз до нужного сообщения одним запросом (переход к найденному или к дате)
    const from = Number((req.query as any).from) || 0;
    const limit = before && from ? 1500 : Math.min(Number((req.query as any).limit) || 100, 200);
    // быстрый просмотр из списка (Alt + щелчок): чат остаётся непрочитанным
    const peek = (req.query as any).peek === '1';
    const r = before
      ? await q(`SELECT * FROM (${MSG_SELECT} WHERE m.channel=$1 AND m.thread_id IS NULL AND m.id<$2 AND m.id>=$5 AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$4) ORDER BY m.id DESC LIMIT $3) x ORDER BY id`, [ch, before, limit + 1, u.id, from ? Math.max(0, from - 30) : 0])
      : await q(`SELECT * FROM (${MSG_SELECT} WHERE m.channel=$1 AND m.thread_id IS NULL AND m.id>$2 AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$4) ORDER BY m.id DESC LIMIT $3) x ORDER BY id`, [ch, after, limit + (after ? 0 : 1), u.id]);
    let rows = r.rows;
    let more = !after && rows.length > limit;
    if (more) rows = rows.slice(1);
    if (before && from && !more && rows.length) more = (await q('SELECT 1 FROM chat_messages WHERE channel=$1 AND thread_id IS NULL AND id<$2 LIMIT 1', [ch, rows[0].id])).rows.length > 0;
    const mine = new Set((await q(`SELECT p.message_id FROM chat_user_pins p JOIN chat_messages m ON m.id=p.message_id WHERE p.user_id=$1 AND m.channel=$2`, [u.id, ch])).rows.map((r) => Number(r.message_id)));
    const msgs = rows.map((m) => { const x = shape(m, u.id); return mine.has(Number(x.id)) ? { ...x, pinned: true, pinned_me: true } : x; });
    // last_read — до какого сообщения читатель дочитал ДО этого открытия: по нему клиент ставит черту «Непрочитанные»
    const lastRead = !after && !before ? Number((await q('SELECT last_id FROM chat_reads WHERE user_id=$1 AND channel=$2', [u.id, ch])).rows[0]?.last_id ?? 0) : null;
    // непрочитанные упоминания и ответы мне — для кнопки «@»; считаем до отметки о прочтении
    const mentionIds = before ? [] : (await q(
      `SELECT m.id FROM chat_messages m LEFT JOIN chat_messages rp ON rp.id=m.reply_to
        WHERE m.channel=$2 AND m.thread_id IS NULL AND m.system IS NULL AND m.user_id IS DISTINCT FROM $1
          AND m.id > (SELECT last_id FROM chat_reads WHERE user_id=$1 AND channel=$2)
          AND ($1 = ANY(m.mentions) OR (rp.user_id=$1 AND m.channel NOT LIKE 'dm:%'))
          AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$1)
        ORDER BY m.id LIMIT 200`, [u.id, ch])).rows.map((x) => Number(x.id));
    const reactionIds = before ? [] : (await unseenReactions(u.id, [ch])).map((r) => r.id);
    if (msgs.length && !before && !peek) await markRead(u.id, ch, msgs[msgs.length - 1].id);
    if (!after && !before && !peek) await q('UPDATE chat_reads SET marked=false WHERE user_id=$1 AND channel=$2 AND marked', [u.id, ch]);
    // «прочитано»: в личных чатах и группах видно, до какого сообщения дочитал каждый участник
    let readers: { user_id: number; last_id: number }[] = [];
    if (c.kind === 'company' || c.kind === 'dept' || c.kind === 'ext' || c.kind === 'region')
      // в общих чатах участников нет в chat_members — читатели это те, кто открывал чат (есть запись chat_reads)
      readers = (await q(`SELECT r.user_id, r.last_id FROM chat_reads r JOIN users x ON x.id=r.user_id AND x.active WHERE r.channel=$1 AND r.user_id<>$2`, [ch, u.id])).rows;
    else if (c.kind === 'dm' || c.kind === 'group')
      readers = (await q(`SELECT m.user_id, COALESCE(r.last_id,0) AS last_id FROM chat_members m LEFT JOIN chat_reads r ON r.channel=m.channel AND r.user_id=m.user_id
                           WHERE m.channel=$1 AND m.left_at IS NULL AND m.user_id<>$2`, [ch, u.id])).rows;
    const now = Date.now();
    const since = Number((req.query as any).since);
    const updated = after && Number.isFinite(since) && since > 0
      ? (await q(`${MSG_SELECT} WHERE m.channel=$1 AND m.thread_id IS NULL AND m.id<=$2 AND m.touched_at>=to_timestamp($3::double precision / 1000) ORDER BY m.touched_at DESC LIMIT 200`, [ch, after, since])).rows.map((m) => shape(m, u.id))
      : [];
    const activeTyping = [...(typing.get(ch)?.keys() ?? [])].filter((id) => id !== u.id);
    const peer = c.peer ? { online: typing.get(ch)?.has(c.peer.id!) ?? false } : null;
    // просмотры постов канала, как в Telegram: сколько подписчиков дочитало канал до поста (автор и сам читающий — тоже)
    if (c.kind === 'channel' && (msgs.length || updated.length)) {
      const seen = (await q('SELECT last_id FROM chat_reads WHERE channel=$1', [ch])).rows.map((r) => Number(r.last_id));
      for (const m of [...msgs, ...updated] as any[]) if (!m.system) m.views = Math.max(1, seen.filter((x) => x >= Number(m.id)).length);
    }
    return { messages: msgs, updated, now, last_read: lastRead, mention_ids: mentionIds, reaction_ids: reactionIds, typing: activeTyping, peer, has_more: more, readers, channel: c, can_moderate: canModerate(u, c), can_post: canPost(u, c) };
  });

  /** Карточка заявки из сообщения: видна всем, кто видит сообщение. full — человеку доступно и окно «Подробнее». */
  app.get('/api/chat/message/:id/ariza', auth, async (req, reply) => {
    const m = (await q('SELECT channel,ariza_id::text AS ariza FROM chat_messages WHERE id=$1 AND ariza_id IS NOT NULL', [Number((req.params as any).id) || 0])).rows[0];
    if (!m || !(await chatAccess(req.user!, m.channel))) return err(reply, 404, 'not_found');
    const card = await shortCard(arizaPool(), m.ariza);
    return card ? { ...card, full: ARIZA_VIEW.includes(req.user!.arizalar_role ?? '') } : err(reply, 404, 'not_found');
  });
  app.get('/api/chat/message/:id/readers', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const message = (await q('SELECT channel,user_id,system FROM chat_messages WHERE id=$1', [id])).rows[0];
    if (!message || message.system) return err(reply, 404, 'not_found');
    const channel = await chatAccess(u, message.channel);
    if (!channel) return err(reply, 404, 'not_found');
    if (!['group', 'dm', 'company', 'dept', 'ext', 'region'].includes(channel.kind) || message.user_id !== u.id) return err(reply, 403, 'forbidden');
    const readers = (await q(`SELECT u.id AS user_id,u.name,u.avatar_v,r.read_at
      FROM chat_message_reads r JOIN users u ON u.id=r.user_id
      WHERE r.message_id=$1 ORDER BY r.read_at DESC,u.name`, [id])).rows;
    return { readers };
  });
  /** Кто какую реакцию поставил — видят все участники переписки; в канале, как в Telegram, список закрыт */
  app.get('/api/chat/message/:id/reactions', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const ch = (await q('SELECT channel FROM chat_messages WHERE id=$1', [id])).rows[0]?.channel;
    const c = ch ? await chatAccess(u, ch) : null;
    if (!c) return err(reply, 404, 'not_found');
    if (c.kind === 'channel') return err(reply, 403, 'forbidden');
    const people = (await q(`SELECT u.id AS user_id,u.name,u.avatar_v,r.emoji,r.created_at AS at
      FROM chat_reactions r JOIN users u ON u.id=r.user_id
      WHERE r.message_id=$1 ORDER BY r.created_at DESC,u.name`, [id])).rows;
    return { people };
  });

  type FileRec = { name: string; mime: string; size: number; path: string; data?: Buffer | null; voice?: boolean; duration_ms?: number | null; waveform?: string | null; as_doc?: boolean; spoiler?: boolean; w?: number | null; h?: number | null; mini?: string | null };
  type PostFields = { body: string; reply_to?: number; reply_quote?: string; mentions?: number[]; sticker?: any; fwd_from?: string; fwd?: { channel: string; msg: number; user: number | null }; client_id?: string; thread_id?: number; silent?: boolean;
    poll?: { question: string; options: string[]; multiple: boolean; anonymous: boolean; correct: number | null }; moderated?: boolean; /** номер заявки, которой делятся */ ariza?: string };
  async function post(req: any, reply: any, ch: string, fields: PostFields, fileArg?: FileRec | FileRec[]) {
    const files = !fileArg ? [] : Array.isArray(fileArg) ? fileArg : [fileArg];
    const file = files[0];
    const u = req.user as AuthUser;
    const c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    if (c.archived) return err(reply, 409, 'archived');
    if (c.kind === 'dm' && c.peer && !c.peer.active) return err(reply, 409, 'peer_gone');
    // комментарий — к посту канала верхнего уровня; без него в канал пишут только админы
    let threadId: number | null = null;
    if (fields.thread_id) {
      const t = (await q('SELECT id FROM chat_messages WHERE id=$1 AND channel=$2 AND thread_id IS NULL AND system IS NULL', [Number(fields.thread_id), ch])).rows[0];
      if (!t || c.kind !== 'channel') return err(reply, 400, 'no_thread');
      if (c.comments === false) return err(reply, 403, 'comments_off');
      threadId = Number(t.id);
    } else if (!canPost(u, c)) return err(reply, 403, 'channel_readonly');
    // права участников группы и медленный режим (админов не касаются)
    if (!may(u, c, 'send_messages')) return err(reply, 403, 'no_rights');
    if (files.length && !may(u, c, 'send_media')) return err(reply, 403, 'no_rights_media');
    if (fields.sticker && !may(u, c, 'send_stickers')) return err(reply, 403, 'no_rights_stickers');
    if (fields.poll && !may(u, c, 'send_polls')) return err(reply, 403, 'no_rights_polls');
    if (c.kind === 'group' && (c.slow_mode ?? 0) > 0 && !canModerate(u, c)) {
      const lastAt = (await q('SELECT created_at FROM chat_messages WHERE channel=$1 AND user_id=$2 AND system IS NULL ORDER BY id DESC LIMIT 1', [ch, u.id])).rows[0]?.created_at;
      const wait = lastAt ? Math.ceil((new Date(lastAt).getTime() + c.slow_mode! * 1000 - Date.now()) / 1000) : 0;
      if (wait > 0) return reply.code(429).send({ error: 'slow_mode', wait });
    }
    const body = fields.body.trim().slice(0, 4096);
    if (strictChatModeration() && fields.sticker && !STICKERS.some((code) => code === fields.sticker)) {
      return err(reply, 415, 'moderation_attachment');
    }
    let sticker: string | null = null;
    if (typeof fields.sticker === 'string') {
      const code = fields.sticker;
      if (!STICKERS.some((x) => x === code)) {
        const packId = /^p:([0-9]{1,10})$/.exec(code)?.[1];
        if (!packId || !(await q(`SELECT 1 FROM pack_stickers s JOIN sticker_packs p ON p.id=s.pack_id WHERE s.id=$1::bigint AND p.active AND p.status='ready'`, [packId])).rowCount) {
          return err(reply, 400, 'invalid_sticker');
        }
      }
      sticker = code;
    } else if (fields.sticker && typeof fields.sticker === 'object') {
      sticker = JSON.stringify(fields.sticker);
    }
    if (!body && !file && !sticker && !fields.poll && !fields.ariza) return err(reply, 400, 'empty');
    // «Избранное» видит только сам человек — проверку текста не делаем; отложенное уже проверено при постановке
    if (c.kind !== 'saved' && !fields.moderated) {
      const blocked = await moderationError(reply, fields.poll ? [body, ...fields.poll.options].join('\n') : body);
      if (blocked) return;
    }
    let replyTo: number | null = null, replyOwner: number | null = null, replyQuote: string | null = null;
    if (fields.reply_to) {
      const rp = (await q('SELECT id,user_id,body FROM chat_messages WHERE id=$1 AND channel=$2 AND thread_id IS NOT DISTINCT FROM $3', [Number(fields.reply_to), ch, threadId])).rows[0];
      if (rp) { replyTo = rp.id; replyOwner = rp.user_id; replyQuote = quoteOf(rp.body, fields.reply_quote); }
    }
    const asked = Array.isArray(fields.mentions) ? [...new Set(fields.mentions.map(Number).filter(Boolean))].slice(0, 10) : [];
    let mentions = asked.length ? (await q('SELECT id FROM users WHERE active AND id = ANY($1::int[]) AND id<>$2', [asked, u.id])).rows.map((x) => x.id as number) : [];
    if ((c.kind === 'dm' || isRoom(c)) && mentions.length) {
      const mem = new Set((await q('SELECT user_id FROM chat_members WHERE channel=$1 AND left_at IS NULL', [ch])).rows.map((r) => r.user_id as number));
      mentions = mentions.filter((id) => mem.has(id));
    }
    // упоминание несёт текст сообщения, поэтому в чатах заявок — только участникам
    const region = c.kind === 'region' ? await arizaChatMembers(ch) : [];
    if (c.kind === 'region') mentions = mentions.filter((id) => region.some((m) => m.id === id));
    if (c.kind === 'region' && !region.some((m) => m.id === replyOwner)) replyOwner = null;   // автор уже не в чате (регион передан) — ответ ему не уходит
    // служебный текст — только у стикера (для поиска и старых клиентов); файл без подписи остаётся без текста
    // карточка заявки без комментария подписана номером: он нужен поиску, списку чатов и ответам
    const finalBody = body || (fields.ariza ? finalAriza(fields.ariza) : !sticker ? '' : fields.sticker?.emoji ? `${fields.sticker.emoji} [Стикер]` : '🎨 [Стикер]');
    const silent = !!fields.silent;
    const id = Number((await q('INSERT INTO chat_messages(channel,user_id,body,reply_to,mentions,sticker,fwd_from,thread_id,silent,fwd_channel,fwd_msg_id,fwd_user_id,ariza_id,reply_quote) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id', [ch, u.id, finalBody, replyTo, mentions, sticker, fields.fwd_from?.slice(0, 80) ?? null, threadId, silent, fields.fwd?.channel ?? null, fields.fwd?.msg ?? null, fields.fwd?.user ?? null, fields.ariza ?? null, replyQuote])).rows[0].id);
    if (fields.poll) await q('INSERT INTO chat_polls(message_id,question,options,multiple,anonymous,correct) VALUES($1,$2,$3,$4,$5,$6)',
      [id, fields.poll.question, JSON.stringify(fields.poll.options), fields.poll.multiple, fields.poll.anonymous, fields.poll.correct]);
    for (const f of files) await q('INSERT INTO chat_files(message_id,name,mime,size,path,data,voice,duration_ms,waveform,as_doc,spoiler,w,h,mini) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [id, f.name, f.mime, f.size, f.path, f.data ?? null, !!f.voice, f.duration_ms ?? null, f.waveform ?? null, !!f.as_doc, !!f.spoiler, f.w ?? null, f.h ?? null, f.mini ?? null]);
    if (!threadId) await markRead(u.id, ch, id);
    const link = `#/chat/${encodeURIComponent(ch)}${threadId ? `?message=${threadId}&thread=${threadId}&comment=${id}` : ''}`, preview = (fields.poll ? `📊 ${fields.poll.question}` : fields.ariza ? (body && body !== finalAriza(fields.ariza) ? `${finalAriza(fields.ariza)}: ${body}` : finalAriza(fields.ariza)) : body || (fields.sticker?.emoji ? `${fields.sticker.emoji} [Стикер]` : file?.voice ? '🎤 Голосовое сообщение' : files.length > 1 ? `📎 Файлы: ${files.length}` : `📎 ${file?.name ?? ''}`)).slice(0, 160);
    // пост канала без подписи — от имени канала: автора не называем ни в push, ни в карточке
    const unsigned = c.kind === 'channel' && !threadId && !c.sign_posts, pushTitle = unsigned ? c.name_ru : `${c.name_ru} · ${u.name}`;
    const alert = (ids: number[], kind: string) => void alertTo(ids, { channel: ch, id, name_ru: c.kind === 'dm' ? '' : c.name_ru, name_uz: c.kind === 'dm' ? '' : c.name_uz,
      author: unsigned ? null : { id: u.id, name: u.name, avatar_v: u.avatar_v }, photo_v: c.photo_v, body: preview, link, silent }, { kind, ...(kind === 'chat' ? { channel: ch } : {}) });
    alert(mentions, 'mention');
    await notify(mentions, 'mention', `@ ${unsigned ? c.name_ru : u.name}`, preview, link, { silent });
    // ответ в комментариях не тревожит, если «Ответы» заглушены (кнопка внизу «Ответов», как в Telegram)
    const repliesMuted = threadId && replyOwner ? !!(await q('SELECT chat_replies_muted FROM users WHERE id=$1', [replyOwner])).rows[0]?.chat_replies_muted : false;
    if (replyOwner && replyOwner !== u.id && !mentions.includes(replyOwner) && !repliesMuted) {
      alert([replyOwner], 'reply');
      await notify([replyOwner], 'reply', `↩ ${u.name}`, preview, link, { silent });
    }
    if (c.kind === 'dm' && c.peer?.id != null && c.peer.id !== replyOwner && !mentions.includes(c.peer.id)) {
      alert([c.peer.id], 'chat');
      void pushTo([c.peer.id], { title: u.name, body: preview, url: `/${link}`, silent, reply: { channel: ch, id } }, { kind: 'chat', channel: ch });
    }
    // группы и посты каналов: push всем участникам (кроме автора и тех, кто уже получил упоминание/ответ); общие чаты и отделы — только по упоминанию, иначе шторка завалена
    if ((c.kind === 'group' || c.kind === 'channel') && !threadId) {
      const skip = new Set<number>([u.id, ...mentions, ...(replyOwner ? [replyOwner] : [])]);
      const to = (await q('SELECT user_id FROM chat_members WHERE channel=$1 AND left_at IS NULL', [ch])).rows.map((r) => r.user_id as number).filter((x) => !skip.has(x));
      alert(to, 'chat');
      void pushTo(to, { title: pushTitle, body: preview, url: `/${link}`, silent, reply: { channel: ch, id } }, { kind: 'chat', channel: ch });
    }
    // чаты заявок: в чате региона push — его менеджеру, в общем чате — всем участникам; остальным хватает счётчика
    if (c.kind === 'region' && !threadId) {
      const skip = new Set<number>([u.id, ...mentions, ...(replyOwner ? [replyOwner] : [])]);
      const to = region.filter((m) => (m.own || ch === RM_CHAT) && !skip.has(m.id)).map((m) => m.id);
      alert(to, 'chat');
      void pushTo(to, { title: pushTitle, body: preview, url: `/${link}`, silent, reply: { channel: ch, id } }, { kind: 'chat', channel: ch });
    }
    // ответ на чужой комментарий и «@» в комментарии попадают в «Ответы» адресата, как в Telegram
    if (threadId) for (const id of new Set([...mentions, ...(replyOwner ? [replyOwner] : [])])) if (id !== u.id) chatBus.emit('replies', { userId: id });
    if (threadId) await emitMsg('edit_msg', ch, threadId);   // у поста вырос счётчик комментариев
    else chatChanged(ch, 'msg');
    await emitMsg('new_msg', ch, id, { client_id: typeof fields.client_id === 'string' ? fields.client_id.slice(0, 40) : undefined });
    return { ok: true, id };
  }
  app.post('/api/chat/:ch', auth, async (req, reply) => {
    const b = (req.body ?? {}) as { body?: string; reply_to?: number; reply_quote?: string; mentions?: number[]; sticker?: any; client_id?: string; thread_id?: number; silent?: boolean; send_at?: string; ariza?: string; via?: string };
    const ch = (req.params as any).ch;
    // делиться заявкой могут те, кто видит её в «Заявках»; дальше карточку можно переслать, но в ней только короткие сведения
    if (b.ariza != null) {
      if (!ARIZA_VIEW.includes(req.user!.arizalar_role ?? '')) return err(reply, 403, 'forbidden');
      if (!/^\d{1,15}$/.test(String(b.ariza)) || !(await shortCard(arizaPool(), String(b.ariza)))) return err(reply, 404, 'not_found');
    } else if (b.send_at) return schedule(req, reply, ch, b);
    // из карточки ИИ: связь могла оборваться после отправки, и человек нажмёт ещё раз — второе такое же сообщение не создаём
    if (await aiSent(req, 'message', b)) return { ok: true, dup: true };
    const sent = await post(req, reply, ch, { ariza: b.ariza != null ? String(b.ariza) : undefined, body: String(b.body ?? ''), reply_to: b.reply_to, reply_quote: b.reply_quote, mentions: b.mentions, sticker: b.sticker, client_id: b.client_id, thread_id: b.thread_id, silent: !!b.silent });
    if (reply.statusCode < 400) await aiMark(req, 'message', b, { channel: ch });
    return sent;
  });

  /* ----- отложенные сообщения: проверяются при постановке, уходят в назначенное время (проверка раз в 15 с) ----- */
  async function schedule(req: any, reply: any, ch: string, b: { body?: string; reply_to?: number; reply_quote?: string; mentions?: number[]; silent?: boolean; send_at?: string }) {
    const u = req.user as AuthUser, c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    if (c.archived) return err(reply, 409, 'archived');
    if (!canPost(u, c)) return err(reply, 403, 'channel_readonly');
    const at = new Date(String(b.send_at));
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 30_000 || at.getTime() > Date.now() + 366 * 86400_000) return err(reply, 400, 'bad_time');
    const body = String(b.body ?? '').trim().slice(0, 4096);
    if (!body) return err(reply, 400, 'empty');
    if (c.kind !== 'saved' && (await moderationError(reply, body))) return;
    if ((await q('SELECT count(*)::int n FROM chat_scheduled WHERE user_id=$1', [u.id])).rows[0].n >= 100) return err(reply, 409, 'too_many');
    const mentions = Array.isArray(b.mentions) ? b.mentions.map(Number).filter(Boolean).slice(0, 10) : [];
    const r = await q('INSERT INTO chat_scheduled(user_id,channel,body,reply_to,mentions,silent,send_at,reply_quote) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,send_at',
      [u.id, ch, body, Number(b.reply_to) || null, mentions, !!b.silent, at, b.reply_quote ? String(b.reply_quote).slice(0, 300) : null]);
    return { ok: true, scheduled: true, id: Number(r.rows[0].id), send_at: r.rows[0].send_at };
  }
  app.get('/api/chat/:ch/scheduled', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    return { items: (await q('SELECT id,body,reply_to,silent,send_at FROM chat_scheduled WHERE user_id=$1 AND channel=$2 ORDER BY send_at', [req.user!.id, ch])).rows.map((r) => ({ ...r, id: Number(r.id) })) };
  });
  app.delete('/api/chat/scheduled/:id', auth, async (req) => {
    await q('DELETE FROM chat_scheduled WHERE id=$1 AND user_id=$2', [Number((req.params as any).id), req.user!.id]);
    return { ok: true };
  });
  app.patch('/api/chat/scheduled/:id', auth, async (req, reply) => {
    const at = new Date(String((req.body as any)?.send_at));
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 30_000) return err(reply, 400, 'bad_time');
    const r = await q('UPDATE chat_scheduled SET send_at=$3 WHERE id=$1 AND user_id=$2', [Number((req.params as any).id), req.user!.id, at]);
    return r.rowCount ? { ok: true } : err(reply, 404, 'not_found');
  });
  app.post('/api/chat/scheduled/:id/send', auth, async (req, reply) => {
    const r = (await q('DELETE FROM chat_scheduled WHERE id=$1 AND user_id=$2 RETURNING *', [Number((req.params as any).id), req.user!.id])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    return post(req, reply, r.channel, { body: r.body, reply_to: r.reply_to ? Number(r.reply_to) : undefined, reply_quote: r.reply_quote ?? undefined, mentions: r.mentions, silent: r.silent, moderated: true });
  });
  /** Отправить всё, чему пришло время. Человек мог потерять доступ (уволен, вышел из группы) — такое сообщение просто пропадает. */
  async function dispatchScheduled() {
    for (;;) {
      const r = (await q(`DELETE FROM chat_scheduled WHERE id = (SELECT id FROM chat_scheduled WHERE send_at <= now() ORDER BY send_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`)).rows[0];
      if (!r) return;
      const user = await loadUserById(r.user_id);
      if (!user) continue;
      const fake = { user }, sink = { code: () => sink, send: () => sink };
      await post(fake, sink, r.channel, { body: r.body, reply_to: r.reply_to ? Number(r.reply_to) : undefined, reply_quote: r.reply_quote ?? undefined, mentions: r.mentions, silent: r.silent, moderated: true }).catch((e) => console.error('[chat-scheduled]', e));
    }
  }
  dispatchScheduledRef = dispatchScheduled;
  every('chat-scheduled', 15_000, dispatchScheduled, 5_000);

  /* ----- опросы (как в Telegram): анонимный или открытый, один или несколько ответов, викторина ----- */
  app.post('/api/chat/:ch/poll', auth, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const question = String(b.question ?? '').trim().slice(0, 300);
    const options = (Array.isArray(b.options) ? b.options : []).map((x: unknown) => String(x ?? '').trim().slice(0, 100)).filter(Boolean).slice(0, 10);
    if (!question || options.length < 2 || new Set(options).size !== options.length) return err(reply, 400, 'invalid');
    const quiz = b.correct != null && b.correct !== '';
    const correct = quiz ? Number(b.correct) : null;
    if (quiz && !(Number.isInteger(correct) && correct! >= 0 && correct! < options.length)) return err(reply, 400, 'invalid');
    return post(req, reply, (req.params as any).ch, { body: question, client_id: b.client_id, silent: !!b.silent, thread_id: b.thread_id,
      poll: { question, options, multiple: !quiz && !!b.multiple, anonymous: b.anonymous !== false, correct } });
  });
  async function pollMsg(req: any, reply: any) {
    const id = Number((req.params as any).id), u = req.user as AuthUser;
    const m = (await q('SELECT m.channel,m.user_id,p.* FROM chat_polls p JOIN chat_messages m ON m.id=p.message_id WHERE p.message_id=$1', [id])).rows[0];
    if (!m) { err(reply, 404, 'not_found'); return null; }
    const c = await chatAccess(u, m.channel);
    if (!c) { err(reply, 403, 'forbidden'); return null; }
    return { id, m, c, u };
  }
  // голос: options = выбранные варианты; пустой список — отозвать голос (в викторине нельзя)
  app.post('/api/chat/message/:id/vote', auth, async (req, reply) => {
    const x = await pollMsg(req, reply); if (!x) return;
    const { id, m, u } = x;
    if (m.closed) return err(reply, 409, 'closed');
    const n = (m.options as string[]).length;
    const picked = [...new Set(((req.body as any)?.options ?? []).map(Number))].filter((o: any) => Number.isInteger(o) && o >= 0 && o < n) as number[];
    if (!m.multiple && picked.length > 1) return err(reply, 400, 'invalid');
    const had = (await q('SELECT 1 FROM chat_poll_votes WHERE message_id=$1 AND user_id=$2', [id, u.id])).rowCount;
    if (m.correct != null && had) return err(reply, 409, 'already_voted');
    await tx(async (cl) => {
      await cl.query('DELETE FROM chat_poll_votes WHERE message_id=$1 AND user_id=$2', [id, u.id]);
      for (const o of picked) await cl.query('INSERT INTO chat_poll_votes(message_id,user_id,option) VALUES($1,$2,$3)', [id, u.id, o]);
      await cl.query('UPDATE chat_messages SET touched_at=now() WHERE id=$1', [id]);
    });
    await emitMsg('poll', m.channel, id);
    return { ok: true, message: await oneMessage(id, u.id) };
  });
  app.post('/api/chat/message/:id/poll-close', auth, async (req, reply) => {
    const x = await pollMsg(req, reply); if (!x) return;
    const { id, m, c, u } = x;
    if (m.user_id !== u.id && !canModerate(u, c)) return err(reply, 403, 'forbidden');
    await q('UPDATE chat_polls SET closed=true WHERE message_id=$1', [id]);
    await q('UPDATE chat_messages SET touched_at=now() WHERE id=$1', [id]);
    await emitMsg('poll', m.channel, id);
    return { ok: true, message: await oneMessage(id, u.id) };
  });
  // голоса открытого опроса: кто за что
  const oneMessage = async (id: number, uid: number) => { const r = (await q(`${MSG_SELECT} WHERE m.id=$1`, [id])).rows[0]; return r ? shape(r, uid) : null; };
  app.get('/api/chat/message/:id', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const ch = (await q('SELECT channel FROM chat_messages WHERE id=$1', [id])).rows[0]?.channel;
    if (!ch || !(await chatAccess(u, ch))) return err(reply, 404, 'not_found');
    if ((await q('SELECT 1 FROM chat_hidden WHERE user_id=$1 AND message_id=$2', [u.id, id])).rowCount) return err(reply, 404, 'not_found');
    return { message: await oneMessage(id, u.id) };
  });

  /* ----- комментарии к посту канала ----- */
  app.get('/api/chat/message/:id/comments', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const ch = (await q('SELECT channel FROM chat_messages WHERE id=$1 AND thread_id IS NULL', [id])).rows[0]?.channel;
    const c = ch ? await chatAccess(u, ch) : null;
    if (!c) return err(reply, 404, 'not_found');
    const rows = (await q(`SELECT * FROM (${MSG_SELECT} WHERE m.thread_id=$1 AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2) ORDER BY m.id DESC LIMIT 300) x ORDER BY id`, [id, u.id])).rows;
    // открыл обсуждение — прочитал чужие комментарии: у авторов галочка становится двойной
    const fresh = (await q(`INSERT INTO chat_message_reads(message_id,user_id,read_at)
        SELECT m.id,$2,now() FROM chat_messages m WHERE m.thread_id=$1 AND m.user_id IS DISTINCT FROM $2
        ON CONFLICT(message_id,user_id) DO NOTHING RETURNING message_id`, [id, u.id])).rowCount;
    if (fresh) { emitChat(ch, { type: 'read', channel: ch, thread_id: id, userId: u.id }); chatBus.emit('replies', { userId: u.id }); }   // и счётчик «Ответов»
    const mineIds = rows.filter((m) => m.user_id === u.id).map((m) => m.id);
    const seen = new Set(mineIds.length ? (await q('SELECT DISTINCT message_id FROM chat_message_reads WHERE message_id = ANY($1::bigint[]) AND user_id<>$2', [mineIds, u.id])).rows.map((r) => Number(r.message_id)) : []);
    return { post: await oneMessage(id, u.id), comments: rows.map((m) => ({ ...shape(m, u.id), ...(m.user_id === u.id ? { seen: seen.has(Number(m.id)) } : {}) })), can_moderate: canModerate(u, c) };
  });

  /* ----- «Ответы», как в Telegram: чужие ответы на мои комментарии к постам каналов и упоминания меня в комментариях ----- */
  const repliesState = async (u: AuthUser) => {
    const list = (await channelsFor(u)).filter((c) => c.kind === 'channel');
    const me = (await q('SELECT chat_replies_read,chat_replies_muted FROM users WHERE id=$1', [u.id])).rows[0];
    return { list, ids: list.map((c) => c.id), seenUpTo: Number(me?.chat_replies_read ?? 0), muted: !!me?.chat_replies_muted };
  };
  app.get('/api/chat/replies', auth, async (req) => {
    const u = req.user!, before = Number((req.query as any).before) || 0, limit = Math.min(Number((req.query as any).limit) || 40, 100);
    const { list, ids, seenUpTo, muted } = await repliesState(u);
    if (!ids.length) return { messages: [], unread: 0, last_read: seenUpTo, has_more: false, muted };
    const rows = (await q(`SELECT * FROM (${MSG_SELECT} WHERE ${repliesWhere} AND ($3::bigint = 0 OR m.id < $3) ORDER BY m.id DESC LIMIT $4) x ORDER BY id`, [u.id, ids, before, limit + 1])).rows;
    const more = rows.length > limit;
    if (more) rows.shift();
    const unread = await repliesUnread(u.id, ids);
    const chats = new Map(list.map((c) => [c.id, { id: c.id, kind: c.kind, name_ru: c.name_ru, name_uz: c.name_uz, photo_v: c.photo_v }]));
    return { messages: rows.map((m) => ({ ...shape(m, u.id), chat: chats.get(m.channel) ?? null })), unread, last_read: seenUpTo, has_more: more, muted };
  });
  app.put('/api/chat/replies/mute', auth, async (req) => {
    const muted = (req.body as any)?.muted !== false;
    await q('UPDATE users SET chat_replies_muted=$2 WHERE id=$1', [req.user!.id, muted]);
    chatBus.emit('replies', { userId: req.user!.id });
    return { ok: true, muted };
  });
  // «Общие медиа» в «Ответах», как в Telegram: счётчики и список выбранного вида только по ответам на мои комментарии
  app.get('/api/chat/replies/media', auth, async (req) => {
    const u = req.user!, type = String((req.query as any).type ?? 'photo');
    const { ids } = await repliesState(u);
    const empty = { photos: 0, videos: 0, files: 0, audio: 0, voice: 0, links: 0 };
    if (!ids.length) return { media: empty, items: [] };
    const media = (await q(`SELECT
        count(f.id) FILTER (WHERE f.mime LIKE 'image/%' AND NOT f.as_doc)::int AS photos,
        count(f.id) FILTER (WHERE f.mime LIKE 'video/%' AND NOT f.as_doc)::int AS videos,
        count(f.id) FILTER (WHERE (f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%' AND f.mime NOT LIKE 'audio/%') OR (f.as_doc AND NOT f.voice))::int AS files,
        count(f.id) FILTER (WHERE f.mime LIKE 'audio/%' AND NOT f.voice AND NOT f.as_doc)::int AS audio,
        count(f.id) FILTER (WHERE f.voice)::int AS voice,
        count(DISTINCT m.id) FILTER (WHERE m.body ~* '(https?://|www\\.)')::int AS links
      FROM chat_messages m LEFT JOIN chat_files f ON f.message_id=m.id WHERE ${repliesWhere}`, [u.id, ids])).rows[0] ?? empty;
    const cond: Record<string, string> = {
      photo: `f.mime LIKE 'image/%' AND NOT f.as_doc`, video: `f.mime LIKE 'video/%' AND NOT f.as_doc`, voice: 'f.voice',
      audio: `f.mime LIKE 'audio/%' AND NOT f.voice AND NOT f.as_doc`,
      file: `((f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%' AND f.mime NOT LIKE 'audio/%') OR (f.as_doc AND NOT f.voice))`
    };
    const items = type === 'link'
      ? (await q(`SELECT m.id AS message_id,m.channel,m.thread_id,m.body,m.created_at,COALESCE(us.name,${DELETED_SQL}) AS author FROM chat_messages m LEFT JOIN users us ON us.id=m.user_id
          WHERE ${repliesWhere} AND m.body ~* '(https?://|www\\.)' ORDER BY m.id DESC LIMIT 100`, [u.id, ids])).rows
      : cond[type] ? (await q(`SELECT f.id,f.name,f.mime,f.size,f.spoiler,m.id AS message_id,m.channel,m.thread_id,m.created_at,COALESCE(us.name,${DELETED_SQL}) AS author
          FROM chat_messages m JOIN chat_files f ON f.message_id=m.id LEFT JOIN users us ON us.id=m.user_id
          WHERE ${repliesWhere} AND ${cond[type]} ORDER BY m.id DESC, f.id LIMIT 100`, [u.id, ids])).rows : [];
    return { media, items };
  });
  app.post('/api/chat/replies/read', auth, async (req) => {
    const u = req.user!, upTo = Number((req.body as any)?.last_id) || 0;
    await q('UPDATE users SET chat_replies_read=GREATEST(chat_replies_read,$2) WHERE id=$1', [u.id, upTo]);
    chatBus.emit('replies', { userId: u.id });
    return { ok: true };
  });

  /* ----- закреплённые чаты (до 5, свой порядок) и папки ----- */
  app.put('/api/chat/:ch/pin-chat', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    if (!(await chatAccess(u, ch))) return err(reply, 403, 'forbidden');
    if ((req.body as any)?.pinned === false) { await q('DELETE FROM chat_pinned_chats WHERE user_id=$1 AND channel=$2', [u.id, ch]); return { ok: true, pinned: false }; }
    const n = (await q('SELECT count(*)::int n FROM chat_pinned_chats WHERE user_id=$1 AND channel<>$2', [u.id, ch])).rows[0].n;
    if (n >= 5) return err(reply, 409, 'pin_limit');
    await q(`INSERT INTO chat_pinned_chats(user_id,channel,pos) VALUES($1,$2,(SELECT COALESCE(min(pos),1)-1 FROM chat_pinned_chats WHERE user_id=$1)) ON CONFLICT DO NOTHING`, [u.id, ch]);
    return { ok: true, pinned: true };
  });
  app.put('/api/chat/pinned-order', auth, async (req) => {
    const list = (Array.isArray((req.body as any)?.channels) ? (req.body as any).channels : []).map(String).slice(0, 5);
    for (const [i, ch] of list.entries()) await q('UPDATE chat_pinned_chats SET pos=$3 WHERE user_id=$1 AND channel=$2', [req.user!.id, ch, i]);
    return { ok: true };
  });
  const FOLDER_KINDS = new Set(['dm', 'group', 'channel', 'company']);
  const folderIn = (b: any) => ({
    name: String(b?.name ?? '').trim().slice(0, 24),
    kinds: (Array.isArray(b?.kinds) ? b.kinds : []).map(String).filter((k: string) => FOLDER_KINDS.has(k)),
    channels: (Array.isArray(b?.channels) ? b.channels : []).map(String).slice(0, 200),
    exclude_muted: !!b?.exclude_muted, exclude_read: !!b?.exclude_read
  });
  /* Стандартные папки, как в Telegram, создаются каждому один раз: «Личные», «Группы», «Каналы», «Непрочитанные».
     Потом это обычные папки пользователя — их можно переименовать, переставить и удалить. */
  const PRESETS: { preset: string; name: string; kinds: string[]; exclude_read: boolean }[] = [
    { preset: 'dm', name: 'Личные', kinds: ['dm'], exclude_read: false },
    { preset: 'group', name: 'Группы', kinds: ['group', 'company'], exclude_read: false },
    { preset: 'channel', name: 'Каналы', kinds: ['channel'], exclude_read: false },
    { preset: 'unread', name: 'Непрочитанные', kinds: ['dm', 'group', 'channel', 'company'], exclude_read: true },
  ];
  async function seedFolders(uid: number) {
    const done = (await q('UPDATE users SET chat_folders_seeded=true WHERE id=$1 AND NOT chat_folders_seeded RETURNING id', [uid])).rowCount;
    if (!done) return;
    const have = (await q('SELECT lower(name) AS n FROM chat_folders WHERE user_id=$1', [uid])).rows.map((r) => r.n as string);
    let room = 10 - have.length;
    for (const p of PRESETS) {
      if (room <= 0 || have.includes(p.name.toLowerCase())) continue;
      await q(`INSERT INTO chat_folders(user_id,name,pos,kinds,channels,exclude_read,preset)
               VALUES($1,$2,(SELECT COALESCE(max(pos),0)+1 FROM chat_folders WHERE user_id=$1),$3,'{}',$4,$5)`, [uid, p.name, p.kinds, p.exclude_read, p.preset]);
      room--;
    }
  }
  app.get('/api/chat/folders', auth, async (req) => {
    await seedFolders(req.user!.id);
    return { folders: (await q('SELECT id,name,pos,kinds,channels,exclude_muted,exclude_read,preset FROM chat_folders WHERE user_id=$1 ORDER BY pos,id', [req.user!.id])).rows };
  });
  app.post('/api/chat/folders', auth, async (req, reply) => {
    const f = folderIn(req.body);
    if (!f.name || (!f.kinds.length && !f.channels.length)) return err(reply, 400, 'invalid');
    if ((await q('SELECT count(*)::int n FROM chat_folders WHERE user_id=$1', [req.user!.id])).rows[0].n >= 10) return err(reply, 409, 'too_many');
    const r = await q(`INSERT INTO chat_folders(user_id,name,pos,kinds,channels,exclude_muted,exclude_read)
                       VALUES($1,$2,(SELECT COALESCE(max(pos),0)+1 FROM chat_folders WHERE user_id=$1),$3,$4,$5,$6) RETURNING id`,
      [req.user!.id, f.name, f.kinds, f.channels, f.exclude_muted, f.exclude_read]);
    return { ok: true, id: r.rows[0].id };
  });
  app.put('/api/chat/folders/:id', auth, async (req, reply) => {
    const f = folderIn(req.body);
    if (!f.name || (!f.kinds.length && !f.channels.length)) return err(reply, 400, 'invalid');
    const r = await q(`UPDATE chat_folders SET name=$3,kinds=$4,channels=$5,exclude_muted=$6,exclude_read=$7,preset=CASE WHEN name=$3 THEN preset END WHERE id=$1 AND user_id=$2`,
      [Number((req.params as any).id), req.user!.id, f.name, f.kinds, f.channels, f.exclude_muted, f.exclude_read]);
    return r.rowCount ? { ok: true } : err(reply, 404, 'not_found');
  });
  app.delete('/api/chat/folders/:id', auth, async (req) => {
    await q('DELETE FROM chat_folders WHERE id=$1 AND user_id=$2', [Number((req.params as any).id), req.user!.id]);
    return { ok: true };
  });
  app.put('/api/chat/folders-order', auth, async (req) => {
    const ids = (Array.isArray((req.body as any)?.ids) ? (req.body as any).ids : []).map(Number).filter(Boolean).slice(0, 10);
    for (const [i, id] of ids.entries()) await q('UPDATE chat_folders SET pos=$3 WHERE id=$1 AND user_id=$2', [id, req.user!.id, i]);
    return { ok: true };
  });

  /* SSE поток для мгновенного получения сообщений (Real-Time) */
  app.get('/api/chat/:ch/stream', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    const c = await chatAccess(req.user!, ch);
    if (!c) return err(reply, 403, 'forbidden');
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.write(': ping\n\n');

    const listener = (event: any) => {
      reply.raw.write(`data: ${JSON.stringify(eventFor(event, req.user!.id))}\n\n`);
    };
    chatBus.on(`chat:${ch}`, listener);
    req.raw.on('close', () => {
      chatBus.off(`chat:${ch}`, listener);
    });
  });

  /* Редактирование своего сообщения */
  app.route({ method: 'PATCH', url: '/api/chat/message/:id', ...auth, handler: editMessage });
  app.route({ method: 'PATCH', url: '/api/chat/messages/:id', ...auth, handler: editMessage });
  async function editMessage(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) {
    const id = Number((req.params as any).id), u = req.user!;
    const m = (await q('SELECT user_id,channel,created_at,sticker FROM chat_messages WHERE id=$1', [id])).rows[0];
    if (!m) return err(reply, 404, 'not_found');
    if (m.user_id !== u.id) return err(reply, 403, 'forbidden');
    if (!(await chatAccess(u, m.channel))) return err(reply, 403, 'forbidden');
    if (m.sticker) return err(reply, 400, 'invalid');
    if (Date.now() - new Date(m.created_at).getTime() > 86_400_000) return err(reply, 409, 'expired');
    const newBody = String((req.body as any)?.body ?? (req.body as any)?.text ?? '').trim().slice(0, 4096);
    if (!newBody) return err(reply, 400, 'empty');
    const blocked = await moderationError(reply, newBody);
    if (blocked) return;
    await q('UPDATE chat_messages SET body=$2, edited_at=now(), touched_at=now() WHERE id=$1', [id, newBody]);
    await emitMsg('edit_msg', m.channel, id);
    return { ok: true };
  }

  /* Реакции эмодзи (👍, ❤️, 🔥, 😂, 👏, 🫡) */
  app.route({ method: ['POST', 'PUT'], url: '/api/chat/message/:id/react', ...auth, handler: reactMessage });
  app.route({ method: 'POST', url: '/api/chat/messages/:id/react', ...auth, handler: reactMessage });
  async function reactMessage(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) {
    const id = Number((req.params as any).id), u = req.user!;
    const emoji = String((req.body as any)?.emoji ?? '').trim();
    if (!REACTION_SET.has(emoji)) return err(reply, 400, 'invalid_emoji');
    const m = (await q('SELECT channel,user_id,system IS NOT NULL AS sys FROM chat_messages WHERE id=$1', [id])).rows[0];
    if (!m) return err(reply, 404, 'not_found');
    const c = await chatAccess(u, m.channel);
    if (!c) return err(reply, 403, 'forbidden');
    // в канале владелец может выключить реакции; снять свою старую реакцию можно всегда
    if (c.kind === 'channel' && c.reactions === false && !(await q('SELECT 1 FROM chat_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3', [id, u.id, emoji])).rowCount) return err(reply, 403, 'reactions_off');

    // автору — уведомление и ♥, если он ещё в этом чате; у постов каналов — нет, как в Telegram
    const author = Number(m.user_id) || 0;
    const tell = !!author && author !== u.id && !m.sys && c.kind !== 'channel' && (c.kind === 'dm' ? c.peer?.id === author : (await audience(c)).includes(author));
    const on = await tx(async (client) => {
      await client.query('SELECT id FROM chat_messages WHERE id=$1 FOR UPDATE', [id]);
      const removed = await client.query('DELETE FROM chat_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3', [id, u.id, emoji]);
      if (!removed.rowCount) {
        await client.query('INSERT INTO chat_reactions(message_id,user_id,emoji,seen) VALUES($1,$2,$3,$4)', [id, u.id, emoji, !tell]);
      }
      await client.query('UPDATE chat_messages SET touched_at=now() WHERE id=$1', [id]);
      return !removed.rowCount;
    });
    await emitMsg('reaction', m.channel, id);
    if (tell) await tellReaction(u, c, id, author, on ? emoji : null).catch((e) => req.log.warn(e, 'reaction alert'));   // реакция уже стоит: сбой уведомления её не отменяет
    return { ok: true, active: on, on };
  }
  /** Одно обновляемое уведомление на сообщение («Имя и ещё 9»). Тот же человек в течение минуты второй раз не тревожит: переключает реакции. */
  const rxTold = new Map<string, number>();
  async function tellReaction(u: AuthUser, c: Channel, id: number, author: number, emoji: string | null) {
    const people = (await q('SELECT DISTINCT user_id FROM chat_reactions WHERE message_id=$1 AND NOT seen', [id])).rows.map((r) => Number(r.user_id));
    chatBus.emit('rx', author, { channel: c.id, messageId: id, n: people.length });
    if (!emoji) return;
    const key = `${id}:${u.id}`, now = Date.now();
    if (now - (rxTold.get(key) ?? 0) < 60_000) return;
    if (rxTold.size > 1000) for (const [k, t] of rxTold) if (now - t >= 60_000) rxTold.delete(k);
    rxTold.set(key, now);
    const x = (await q(`SELECT m.body, m.sticker, (SELECT question FROM chat_polls WHERE message_id=m.id) AS poll, f.name, f.mime, f.voice
        FROM chat_messages m LEFT JOIN LATERAL (SELECT name,mime,voice FROM chat_files WHERE message_id=m.id ORDER BY id LIMIT 1) f ON true WHERE m.id=$1`, [id])).rows[0];
    if (!x) return;
    // скрытый текст в уведомлении не раскрываем
    const text = String(x.body ?? '').replace(/\|\|[\s\S]+?\|\|/g, '▒▒▒').replace(/\s+/g, ' ').trim();
    const what = x.poll ? `📊 ${x.poll}` : text ? `«${text.length > 100 ? `${text.slice(0, 100)}…` : text}»` : x.voice ? '🎤' : x.sticker ? readSticker(x.sticker)?.emoji ?? '' : String(x.mime ?? '').startsWith('image/') ? '🖼' : x.name ? `📎 ${x.name}` : '';
    const body = what ? `${emoji} ${what}` : emoji, link = `#/chat/${encodeURIComponent(c.id)}?message=${id}`, more = people.filter((p) => p !== u.id).length;
    const o = { kind: 'reaction', channel: c.id }, dm = c.kind === 'dm';
    void alertTo([author], { channel: c.id, id, name_ru: dm ? '' : c.name_ru, name_uz: dm ? '' : c.name_uz, author: { id: u.id, name: u.name, avatar_v: u.avatar_v }, body, link, rx: { ev: `${id}-${u.id}-${now}`, more } }, o);
    void pushTo([author], { title: `${u.name}${more ? ` +${more}` : ''}${dm ? '' : ` · ${c.name_ru}`}`, body, url: `/${link}`, tag: `rx${id}`, silent: more > 0 }, o);
  }
  /** Автор увидел реакции на экране — ♥ гаснет во всех его вкладках. */
  app.post('/api/chat/:ch/reactions-seen', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!, raw = (req.body as any)?.ids;
    const ids = (Array.isArray(raw) ? raw : []).map(Number).filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, 500);
    if (!(await chatAccess(u, ch))) return err(reply, 403, 'forbidden');
    const rows = (await q(`UPDATE chat_reactions r SET seen=true FROM chat_messages m WHERE m.id=r.message_id AND NOT r.seen AND m.user_id=$1 AND m.channel=$2 AND m.id = ANY($3::bigint[]) RETURNING m.id`, [u.id, ch, ids])).rows;
    for (const id of new Set(rows.map((r) => Number(r.id)))) chatBus.emit('rx', u.id, { channel: ch, messageId: id, n: 0 });
    return { ok: true };
  });

  /* Пересылка: одно или несколько сообщений (текст, стикер, файл) в другой доступный чат; порядок сохраняется */
  async function forward(req: any, reply: any, ids: number[], to: string, hide = false) {
    const u = req.user as AuthUser;
    ids = [...new Set(ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 100);
    if (!ids.length || !to) return err(reply, 400, 'invalid');
    const rows = (await q(`SELECT m.id,m.channel,m.user_id,m.body,m.sticker,m.ariza_id::text AS ariza,m.fwd_from,m.fwd_channel,m.fwd_msg_id,m.fwd_user_id,COALESCE(u.name,${DELETED_SQL}) AS author,c.kind AS src_kind,c.name AS src_name
                             FROM chat_messages m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN chats c ON c.channel=m.channel
                            WHERE m.id = ANY($1::bigint[]) AND m.system IS NULL ORDER BY m.id`, [ids])).rows;
    const filesOf = new Map<number, FileRec[]>();
    for (const f of (await q(`SELECT message_id,name,mime,size,path,data,voice,duration_ms,waveform,as_doc,spoiler,w,h,mini FROM chat_files WHERE message_id = ANY($1::bigint[]) ORDER BY id`, [ids])).rows)
      filesOf.set(Number(f.message_id), [...(filesOf.get(Number(f.message_id)) ?? []), f]);
    if (rows.length !== ids.length) return err(reply, 404, 'not_found');
    for (const ch of new Set(rows.map((r) => r.channel as string))) if (!(await chatAccess(u, ch))) return err(reply, 404, 'not_found');
    const target = await chatAccess(u, to);
    if (!target) return err(reply, 403, 'forbidden');
    const out: number[] = [];
    for (const m of rows) {
      const file = filesOf.get(Number(m.id));
      // у стикера-сообщения тело служебное («[Стикер]»): пересылаем сам стикер
      // откуда переслано: у уже пересланного — его исходник; пост канала подписан именем канала, как в Telegram
      const origin = m.fwd_from ? (m.fwd_channel ? { channel: m.fwd_channel, msg: Number(m.fwd_msg_id), user: m.fwd_user_id } : undefined)
        : { channel: m.channel as string, msg: Number(m.id), user: m.src_kind === 'channel' ? null : m.user_id as number };
      const from = m.fwd_from ?? (m.src_kind === 'channel' && m.src_name ? m.src_name : m.author);
      const r = await post(req, reply, to, { body: m.sticker ? '' : m.body ?? '', sticker: readSticker(m.sticker) ?? undefined, ariza: m.ariza ?? undefined, fwd_from: hide ? undefined : from, fwd: hide ? undefined : origin }, file);
      if (reply.sent) return r;
      out.push(r.id);
    }
    return { ok: true, ids: out, channel: to };
  }
  app.post('/api/chat/message/:id/forward', auth, async (req, reply) =>
    forward(req, reply, [Number((req.params as any).id)], String((req.body as any)?.to ?? '')));
  app.post('/api/chat/forward', auth, async (req, reply) => {
    const b = (req.body ?? {}) as { ids?: number[]; to?: string; hide_sender?: boolean };
    return forward(req, reply, Array.isArray(b.ids) ? b.ids : [], String(b.to ?? ''), !!b.hide_sender);
  });
  app.post('/api/chat/:ch/typing', auth, async (req, reply) => {
    const ch = (req.params as any).ch, user = req.user!;
    if (!(await chatAccess(user, ch))) return err(reply, 403, 'forbidden');
    const users = typing.get(ch) ?? new Map<number, ReturnType<typeof setTimeout>>();
    clearTimeout(users.get(user.id));
    users.set(user.id, setTimeout(() => {
      users.delete(user.id);
      if (!users.size) typing.delete(ch);
    }, 5000).unref());
    typing.set(ch, users);
    // в поток чата — сразу, без опроса: собеседник видит «печатает…» мгновенно
    emitChat(ch, { type: 'typing', channel: ch, userId: user.id, name: user.name });
    // и в общий поток списка чатов — «печатает…» видно в превью, даже когда чат не открыт
    chatBus.emit('typing', { channel: ch, userId: user.id, name: user.name });
    return { ok: true };
  });

  app.get('/api/chat/stream', auth, (req, reply) => {
    const u = req.user!;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n\n');
    const onChange = async (ch: string) => { if (res.writableEnded) return; if (await chatAccess(u, ch).catch(() => null)) res.write(`data: ${JSON.stringify({ channel: ch })}\n\n`); };
    chatBus.on('change', onChange);
    const onTyping = async (ev: { channel: string; userId: number; name: string }) => {
      if (res.writableEnded || ev.userId === u.id) return;
      if (await chatAccess(u, ev.channel).catch(() => null)) res.write(`data: ${JSON.stringify({ type: 'typing', ...ev })}\n\n`);
    };
    chatBus.on('typing', onTyping);
    const onReplies = (ev: { userId: number }) => { if (!res.writableEnded && ev.userId === u.id) res.write(`data: ${JSON.stringify({ type: 'replies' })}\n\n`); };
    chatBus.on('replies', onReplies);
    const beat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25_000);
    res.on('close', () => { clearInterval(beat); chatBus.off('change', onChange); chatBus.off('typing', onTyping); chatBus.off('replies', onReplies); });
  });

  // файлы в чат: до 10 файлов по 10 МБ (вместе не больше 40 МБ) одним сообщением — так получается альбом;
  // голосовое — поле voice=1 с длительностью и формой волны. Только безопасные типы; отдаётся лишь участникам переписки
  app.post('/api/chat/:ch/upload', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    if (strictChatModeration()) return err(reply, 415, 'moderation_attachment');
    if (!req.isMultipart()) return err(reply, 400, 'no_file');
    const fields: Record<string, string> = {};
    const got: { filename: string; ext: string; buf: Buffer }[] = [];
    let total = 0, bad: string | null = null;
    try {
      for await (const part of req.parts({ limits: { files: 10, fileSize: 10 * 1024 * 1024 + 1 } })) {
        if (part.type === 'field') { fields[part.fieldname] = String(part.value ?? '').slice(0, 4096); continue; }
        const ext = (part.filename.split('.').pop() ?? '').toLowerCase();
        const buf = await part.toBuffer();
        if (!ALLOWED_EXT.has(ext)) { bad ??= 'bad_type'; continue; }
        if (buf.length > 10 * 1024 * 1024) { bad ??= 'too_big'; continue; }
        total += buf.length;
        got.push({ filename: part.filename, ext, buf });
      }
    } catch (e: any) {
      if (e?.code === 'FST_FILES_LIMIT' || e?.code === 'FST_REQ_FILE_TOO_LARGE') return err(reply, 413, 'too_big');
      if (e?.code === 'FST_PARTS_LIMIT') return err(reply, 413, 'too_many');
      throw e;
    }
    if (bad === 'bad_type') return err(reply, 415, 'bad_type');
    if (bad === 'too_big' || total > 40 * 1024 * 1024) return err(reply, 413, 'too_big');
    if (!got.length) return err(reply, 400, 'no_file');
    const voice = fields.voice === '1' && got.length === 1 && VOICE_EXT.has(got[0].ext);
    const duration = voice ? Math.max(0, Math.min(Number(fields.duration_ms) || 0, 60 * 60 * 1000)) : null;
    const wave = voice && /^\d{1,2}(,\d{1,2}){0,99}$/.test(fields.waveform ?? '') ? fields.waveform! : null;
    // audio_ms — длительности песен по порядку файлов: показываются в плеере до первого нажатия
    const songMs = (fields.audio_ms ?? '').split(',').map((x) => (/^\d{1,8}$/.test(x) && Number(x) > 0 ? Number(x) : null));
    // spoiler — номера файлов (с нуля, через запятую), скрытых под спойлер; действует только на фото и видео, показанные в ленте
    const hidden = new Set((fields.spoiler ?? '').split(',').filter((x) => /^\d$/.test(x)).map(Number));
    const useObjectStorage = storageKind() === 's3';
    const recs: FileRec[] = [];
    try {
      for (const [i, g] of got.entries()) {
        const rel = `chat/${crypto.randomUUID()}.${g.ext}`;
        await putFile(rel, g.buf, MIME[g.ext] ?? 'application/octet-stream');
        const dims = IMAGE.test(MIME[g.ext] ?? '') ? await photoMeta(g.buf) : null;
        recs.push({ ...dims, name: voice ? `voice.${g.ext}` : g.filename.slice(0, 120), mime: MIME[g.ext] ?? 'application/octet-stream', size: g.buf.length, path: rel, data: useObjectStorage ? null : g.buf, voice, duration_ms: voice ? duration : /^audio\//.test(MIME[g.ext] ?? '') ? songMs[i] ?? null : null, waveform: wave, as_doc: !voice && fields.as_doc === '1',
          spoiler: hidden.has(i) && fields.as_doc !== '1' && /^(image|video)\//.test(MIME[g.ext] ?? '') });
      }
    } catch (e) { req.log.error(e); for (const r of recs) await deleteFile(r.path).catch(() => {}); return err(reply, 502, 'storage'); }
    const res: any = await post(req, reply, ch, { body: voice ? '' : fields.body ?? '', reply_to: Number(fields.reply_to) || undefined, reply_quote: fields.reply_quote, thread_id: Number(fields.thread_id) || undefined }, recs);
    if (!res?.ok) for (const r of recs) await deleteFile(r.path).catch(() => {});
    return res;
  });
  app.get('/api/chat/file/:id', auth, async (req, reply) => {
    const f = (await q(`SELECT f.*,m.channel FROM chat_files f JOIN chat_messages m ON m.id=f.message_id WHERE f.id=$1`, [Number((req.params as any).id)])).rows[0];
    if (!f || !(await chatAccess(req.user!, f.channel))) return err(reply, 404, 'not_found');
    const original = async () => (f.data ? Buffer.from(f.data) : await getFile(f.path).catch(() => null));
    // ?s=b — размытое пятно вместо фото под спойлером: сам снимок уходит в браузер только после нажатия
    // ?s=s|m — уменьшенная копия; анимация GIF в копии пропала бы, поэтому в переписке он идёт как есть
    const size = (req.query as any).s;
    if ((size === 's' || size === 'm' || size === 'b') && IMAGE.test(f.mime) && !(size === 'm' && f.mime === 'image/gif')) {
      const small = await thumb(f.id, f.data ? null : f.path, size, original);
      // фото отправлено до появления размеров — запоминаем при первом показе (в копии «m» пропорции те же)
      if (f.w == null && size === 'm') void (async () => {
        const src = small ?? await original(), d = src && await photoMeta(src);
        if (d) await q('UPDATE chat_files SET w=$2,h=$3,mini=$4 WHERE id=$1 AND w IS NULL', [f.id, d.w, d.h, d.mini]);
      })().catch(() => {});
      if (!small && size === 'b') return err(reply, 404, 'not_found');
      if (small) return reply.header('content-type', 'image/webp').header('x-content-type-options', 'nosniff').header('cache-control', 'private, max-age=604800, immutable').send(small);
    }
    const buf = await original();
    if (!buf) return err(reply, 404, 'not_found');
    const inline = IMAGE.test(f.mime);
    reply.header('content-type', f.mime).header('x-content-type-options', 'nosniff').header('cache-control', 'private, max-age=3600')
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
      .header('accept-ranges', 'bytes');
    // перемотка голосовых и видео: браузер просит кусок файла
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range && (range[1] || range[2])) {
      const size = buf.length;
      let start = range[1] ? Number(range[1]) : size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : size - 1;
      start = Math.max(0, start); end = Math.min(size - 1, end);
      if (start > end) return reply.code(416).header('content-range', `bytes */${size}`).send();
      return reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`).send(buf.subarray(start, end + 1));
    }
    return reply.send(buf);
  });

  // чужое удаляют владелец/админ группы; в общих каналах — только HR и админ (руководитель лишь закрепляет)
  const canDeleteAll = (u: AuthUser, m: { user_id: number | null }, c: Channel | null) =>
    !!c && (m.user_id === u.id || c.kind === 'dm' || (isRoom(c) && canModerate(u, c)) || (isStaff(u) && (c.kind === 'company' || c.kind === 'dept' || c.kind === 'ext' || c.kind === 'region')));
  async function removeMessages(req: any, ids: number[]) {
    // вместе с постом база удаляет и комментарии к нему — их файлы тоже
    const files = (await q(`SELECT DISTINCT path FROM chat_files WHERE message_id IN (SELECT id FROM chat_messages WHERE id = ANY($1::bigint[]) OR thread_id = ANY($1::bigint[]))`, [ids])).rows.map((r) => r.path as string);
    const gone = (await q(`DELETE FROM chat_messages WHERE id = ANY($1::bigint[]) RETURNING id,channel`, [ids])).rows;
    // пересланная копия ссылается на тот же файл — удаляем его из хранилища, только когда ссылок не осталось
    for (const path of files) if (!(await q('SELECT 1 FROM chat_files WHERE path=$1 LIMIT 1', [path])).rowCount) await deleteChatFile(path);
    for (const m of gone) {
      await audit(req, 'chat_delete', String(m.id));
      emitChat(m.channel, { type: 'del_msg', channel: m.channel, messageId: Number(m.id) });
    }
    for (const ch of new Set(gone.map((m) => m.channel as string))) chatChanged(ch);
  }
  app.delete('/api/chat/message/:id', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!;
    const m = (await q('SELECT user_id,channel FROM chat_messages WHERE id=$1', [id])).rows[0];
    if (!m) return err(reply, 404, 'not_found');
    if (!canDeleteAll(u, m, await chatAccess(u, m.channel))) return err(reply, 403, 'forbidden');
    await removeMessages(req, [id]);
    return { ok: true };
  });
  /* Удаление пачкой: scope=all — у всех (по тем же правам), scope=me — только у себя (любое сообщение доступного чата) */
  app.post('/api/chat/messages/delete', auth, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as { ids?: number[]; scope?: string };
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 100);
    const scope = b.scope === 'all' ? 'all' : b.scope === 'me' ? 'me' : null;
    if (!ids.length || !scope) return err(reply, 400, 'invalid');
    const rows = (await q('SELECT id,user_id,channel FROM chat_messages WHERE id = ANY($1::bigint[])', [ids])).rows;
    if (rows.length !== ids.length) return err(reply, 404, 'not_found');
    const access = new Map<string, Channel | null>();
    for (const ch of new Set(rows.map((r) => r.channel as string))) access.set(ch, await chatAccess(u, ch));
    if (rows.some((r) => !access.get(r.channel))) return err(reply, 404, 'not_found');
    if (scope === 'all') {
      if (rows.some((r) => !canDeleteAll(u, r, access.get(r.channel)!))) return err(reply, 403, 'forbidden');
      await removeMessages(req, ids);
    } else {
      await q(`INSERT INTO chat_hidden(user_id,message_id) SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING`, [u.id, ids]);
    }
    return { ok: true, scope };
  });

  /* ----- закреплённое и поиск по истории ----- */
  /* Закреплённое: scope=all — для всех (в личке — любой из двоих, в группе и каналах — с правом модерации), scope=me — только для себя */
  const canPinAll = (u: AuthUser, c: Channel) => c.kind === 'dm' || canModerate(u, c) || (c.kind === 'group' && may(u, c, 'pin_messages'));
  /** Все, кто состоит в общем чате: для группы — участники, для чатов компании — состав по структуре */
  const audience = async (c: Channel): Promise<number[]> => {
    const ids = async (sql: string, p: unknown[] = []) => (await q(sql, p)).rows.map((r) => Number(r.id));
    if (isRoom(c)) return ids('SELECT user_id AS id FROM chat_members WHERE channel=$1 AND left_at IS NULL', [c.id]);
    if (c.kind === 'region') return (await arizaChatMembers(c.id)).map((m) => m.id);
    if (c.kind === 'company') return ids(`SELECT id FROM users WHERE active AND node_id NOT IN (SELECT id FROM org_nodes WHERE kind='external')`);
    if (c.kind === 'dept') return ids(`SELECT u.id FROM users u JOIN departments d ON d.id=u.dept_id WHERE u.active AND 'dept:'||d.code=$1`, [c.id]);
    if (c.kind === 'ext') return ids('SELECT id FROM users WHERE active AND node_id = ANY($1::int[])', [subtreeIds(await orgNodes(), Number(c.id.split(':')[1]))]);
    return [];
  };
  /** «Имя закрепил(а) сообщение» в ленте, как в Telegram; notify — ещё и push всем участникам */
  async function announcePin(u: AuthUser, c: Channel, id: number, notifyAll: boolean) {
    const sys = Number((await sysMsg(c.id, u.id, { type: 'pinned', actor: u.name, msg: id })).rows[0].id);
    await markRead(u.id, c.id, sys);
    chatChanged(c.id, 'msg');
    await emitMsg('new_msg', c.id, sys);
    if (!notifyAll) return;
    const m = (await q('SELECT body,sticker FROM chat_messages WHERE id=$1', [id])).rows[0];
    const text = m?.sticker ? '' : String(m?.body ?? '').trim();
    void pushTo((await audience(c)).filter((x) => x !== u.id), { title: `${c.name_ru} · ${u.name}`, body: text ? `📌 ${text}` : '📌 Закреплённое сообщение', url: `/#/chat/${encodeURIComponent(c.id)}?message=${id}` }, { kind: 'chat', channel: c.id });
  }
  app.post('/api/chat/message/:id/pin', auth, async (req, reply) => {
    const id = Number((req.params as any).id), u = req.user!, b = (req.body ?? {}) as { pinned?: boolean; scope?: string; notify?: boolean };
    const m = (await q('SELECT channel,pinned_at FROM chat_messages WHERE id=$1 AND system IS NULL', [id])).rows[0];
    if (!m) return err(reply, 404, 'not_found');
    const c = await chatAccess(u, m.channel);
    if (!c) return err(reply, 403, 'forbidden');
    const mineRow = (await q('SELECT 1 FROM chat_user_pins WHERE user_id=$1 AND message_id=$2', [u.id, id])).rowCount;
    // без scope — как раньше: переключить «для всех»; снять — то закрепление, что есть (своё снимается всегда)
    const scope = b.scope === 'me' ? 'me' : b.scope === 'all' ? 'all' : (b.pinned === false && mineRow && !m.pinned_at ? 'me' : 'all');
    if (scope === 'me') {
      const pin = b.pinned ?? !mineRow;
      if (pin) await q('INSERT INTO chat_user_pins(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [u.id, id]);
      else await q('DELETE FROM chat_user_pins WHERE user_id=$1 AND message_id=$2', [u.id, id]);
      return { ok: true, pinned: !!pin, scope };
    }
    if (!canPinAll(u, c)) return err(reply, 403, 'forbidden');
    const pin = b.pinned ?? !m.pinned_at;
    await q('UPDATE chat_messages SET pinned_at=$2, pinned_by=$3, touched_at=now() WHERE id=$1', [id, pin ? new Date() : null, pin ? u.id : null]);
    if (pin) await q('DELETE FROM chat_user_pins WHERE user_id=$1 AND message_id=$2', [u.id, id]);
    await emitMsg('pin', m.channel, id);
    if (pin && !m.pinned_at && !['dm', 'saved', 'channel'].includes(c.kind)) await announcePin(u, c, id, b.notify === true);
    return { ok: true, pinned: !!pin, scope };
  });
  app.get('/api/chat/:ch/pins', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    const c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    const rows = (await q(`SELECT x.*, up.pinned_at AS my_pinned_at FROM (${MSG_SELECT} WHERE m.channel=$1
                              AND (m.pinned_at IS NOT NULL OR EXISTS (SELECT 1 FROM chat_user_pins p WHERE p.message_id=m.id AND p.user_id=$2))
                              AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2)) x
                            LEFT JOIN chat_user_pins up ON up.message_id=x.id AND up.user_id=$2
                           ORDER BY GREATEST(x.pinned_at_ts, up.pinned_at) DESC NULLS LAST LIMIT 100`, [ch, u.id])).rows;
    return { messages: rows.map((m) => ({ ...shape(m, u.id), scope: m.pinned ? 'all' : 'me' })), can_pin_all: canPinAll(u, c) };
  });
  app.post('/api/chat/:ch/pins/clear', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    const c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    await q(`DELETE FROM chat_user_pins p USING chat_messages m WHERE m.id=p.message_id AND p.user_id=$1 AND m.channel=$2`, [u.id, ch]);
    if (canPinAll(u, c)) await q(`UPDATE chat_messages SET pinned_at=NULL, pinned_by=NULL, touched_at=now() WHERE channel=$1 AND pinned_at IS NOT NULL`, [ch]);
    emitChat(ch, { type: 'pins', channel: ch });
    return { ok: true };
  });
  /* Прочитано до сообщения — клиент шлёт сам, когда новое пришло потоком, без перезапроса истории */
  app.post('/api/chat/:ch/read', auth, async (req, reply) => {
    const ch = (req.params as any).ch, id = Number((req.body as any)?.last_id) || 0;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    const max = Number((await q('SELECT max(id) AS id FROM chat_messages WHERE channel=$1', [ch])).rows[0]?.id ?? 0);
    if (id > 0) await markRead(req.user!.id, ch, Math.min(id, max));
    await q('UPDATE chat_reads SET marked=false WHERE user_id=$1 AND channel=$2 AND marked', [req.user!.id, ch]);
    return { ok: true };
  });
  // «Пометить как непрочитанное»: чат получает метку в списке, пока его снова не откроют
  /* «Избранное», как в Telegram: от кого сохранены сообщения («Мои заметки» — свои, без пересылки), с последним сообщением */
  app.get('/api/chat/:ch/saved-sources', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    const c = await chatAccess(u, ch);
    if (!c || c.kind !== 'saved') return err(reply, 404, 'not_found');
    // группа: канал (пост канала), человек (исходный автор), старые пересылки без источника — по имени, «Мои заметки» — своё
    const r = await q(`SELECT x.key, x.n, x.at, x.body, x.who, x.fwd_from, x.fwd_channel, x.fwd_user_id,
                              fu.name AS user_name, fu.avatar_v, fc.name AS chat_name, fc.photo_v, fc.kind AS chat_kind FROM (
        SELECT k.key, count(*)::int AS n, max(m.created_at) AS at,
               (array_agg(COALESCE(NULLIF(m.body,''), f.name, '') ORDER BY m.id DESC))[1] AS body,
               (array_agg(m.fwd_from ORDER BY m.id DESC))[1] AS who,
               (array_agg(m.fwd_from ORDER BY m.id DESC))[1] AS fwd_from,
               (array_agg(m.fwd_channel ORDER BY m.id DESC))[1] AS fwd_channel,
               (array_agg(m.fwd_user_id ORDER BY m.id DESC))[1] AS fwd_user_id
          FROM chat_messages m
          LEFT JOIN chats oc ON oc.channel=m.fwd_channel
          CROSS JOIN LATERAL (SELECT CASE WHEN oc.kind='channel' THEN 'c:'||m.fwd_channel WHEN m.fwd_user_id IS NOT NULL THEN 'u:'||m.fwd_user_id
                                          WHEN m.fwd_from IS NOT NULL THEN 'n:'||m.fwd_from ELSE '' END AS key) k
          LEFT JOIN LATERAL (SELECT name FROM chat_files cf WHERE cf.message_id=m.id ORDER BY cf.id LIMIT 1) f ON true
         WHERE m.channel=$1 AND m.system IS NULL AND m.thread_id IS NULL AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2)
         GROUP BY k.key) x
      LEFT JOIN users fu ON x.key LIKE 'u:%' AND fu.id=x.fwd_user_id
      LEFT JOIN chats fc ON x.key LIKE 'c:%' AND fc.channel=x.fwd_channel
      ORDER BY (x.key='') DESC, x.at DESC LIMIT 200`, [ch, u.id]);
    return { sources: r.rows.map((x) => ({
      key: x.key, n: x.n, at: x.at, body: String(x.body ?? '').slice(0, 140),
      kind: x.key === '' ? 'notes' : x.key.startsWith('c:') ? 'chat' : 'user',
      label: x.key.startsWith('c:') ? (x.chat_name ?? x.fwd_from) : x.key.startsWith('u:') ? (x.user_name ?? x.fwd_from) : x.fwd_from ?? '',
      who: x.who ?? null, user_id: x.key.startsWith('u:') ? x.fwd_user_id : null, avatar_v: x.avatar_v ?? 0,
      chat: x.key.startsWith('c:') ? { id: x.fwd_channel, kind: x.chat_kind ?? 'channel', name_ru: x.chat_name ?? x.fwd_from, photo_v: x.photo_v ?? 0 } : null
    })) };
  });
  app.post('/api/chat/:ch/archive-me', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    if (!(await chatAccess(u, ch))) return err(reply, 403, 'forbidden');
    const on = (req.body as any)?.archived !== false;
    if (on) {
      await q('INSERT INTO chat_user_archive(user_id,channel) VALUES($1,$2) ON CONFLICT (user_id,channel) DO UPDATE SET at=now()', [u.id, ch]);
      // в архиве чат не закреплён в основном списке
      await q('DELETE FROM chat_pinned_chats WHERE user_id=$1 AND channel=$2', [u.id, ch]);
    } else await q('DELETE FROM chat_user_archive WHERE user_id=$1 AND channel=$2', [u.id, ch]);
    return { ok: true, archived: on };
  });
  app.post('/api/chat/:ch/unread', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    const on = (req.body as any)?.unread !== false;
    await q(`INSERT INTO chat_reads(user_id,channel,last_id,marked) VALUES($1,$2,(SELECT COALESCE(max(id),0) FROM chat_messages WHERE channel=$2),$3)
             ON CONFLICT (user_id,channel) DO UPDATE SET marked=$3`, [req.user!.id, ch, on]);
    return { ok: true };
  });
  /* Удалить личный чат, как в Telegram: у себя (история скрыта, чат уходит из списка) или у обоих (переписка удаляется) */
  app.post('/api/chat/:ch/delete-chat', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!, c = await chatAccess(u, ch);
    if (!c) return err(reply, 403, 'forbidden');
    if (c.kind !== 'dm' && c.kind !== 'saved') return err(reply, 400, 'not_dm');
    const all = (req.body as any)?.for_all === true && c.kind === 'dm';
    if (all) {
      const ids = (await q('SELECT id FROM chat_messages WHERE channel=$1 ORDER BY id', [ch])).rows.map((r) => Number(r.id));
      for (let i = 0; i < ids.length; i += 500) await removeMessages(req, ids.slice(i, i + 500));
      await q('DELETE FROM chat_pinned_chats WHERE channel=$1', [ch]);
      emitChat(ch, { type: 'cleared', channel: ch });
    } else {
      await q(`INSERT INTO chat_hidden(user_id,message_id) SELECT $1,id FROM chat_messages WHERE channel=$2 ON CONFLICT DO NOTHING`, [u.id, ch]);
      await q(`DELETE FROM chat_user_pins p USING chat_messages m WHERE m.id=p.message_id AND p.user_id=$1 AND m.channel=$2`, [u.id, ch]);
      await q('DELETE FROM chat_pinned_chats WHERE channel=$1 AND user_id=$2', [ch, u.id]);
    }
    await q(`UPDATE chat_folders SET channels=array_remove(channels,$2) WHERE user_id=$1`, [u.id, ch]);
    chatChanged(ch);
    return { ok: true, for_all: all };
  });

  /* Очистить историю у себя (как в Telegram «Clear history» без галочки «у всех») */
  app.post('/api/chat/:ch/clear', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    if (!(await chatAccess(u, ch))) return err(reply, 403, 'forbidden');
    const r = await q(`INSERT INTO chat_hidden(user_id,message_id) SELECT $1,id FROM chat_messages WHERE channel=$2 ON CONFLICT DO NOTHING`, [u.id, ch]);
    await q(`DELETE FROM chat_user_pins p USING chat_messages m WHERE m.id=p.message_id AND p.user_id=$1 AND m.channel=$2`, [u.id, ch]);
    return { ok: true, hidden: r.rowCount };
  });

  /* Медиа, файлы, голосовые и ссылки чата — для раздела «Информация» (как вкладки в Telegram); по 60, листание по before */
  /** Сколько в чате фото, видео, файлов, голосовых, музыки и ссылок — вкладки «Медиа» показывают только непустые */
  const mediaCounts = async (ch: string, uid: number) => (await q(`SELECT
        count(*) FILTER (WHERE f.mime LIKE 'image/%')::int AS photos,
        count(*) FILTER (WHERE f.mime LIKE 'video/%')::int AS videos,
        count(*) FILTER (WHERE f.id IS NOT NULL AND f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%' AND f.mime NOT LIKE 'audio/%')::int AS files,
        count(*) FILTER (WHERE f.mime LIKE 'audio/%' AND NOT f.voice)::int AS audio,
        count(*) FILTER (WHERE f.voice)::int AS voice,
        count(DISTINCT m.id) FILTER (WHERE m.body ~* '(https?://|www\\.)')::int AS links,
        count(*) FILTER (WHERE m.sticker IS NOT NULL)::int AS stickers
        FROM chat_messages m LEFT JOIN chat_files f ON f.message_id=m.id
        WHERE m.channel=$1 AND m.system IS NULL AND m.thread_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2)`, [ch, uid])).rows[0];
  app.get('/api/chat/:ch/media-counts', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    return { media: await mediaCounts(ch, req.user!.id) };
  });
  app.get('/api/chat/:ch/media', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!, qs = req.query as any;
    if (!(await chatAccess(u, ch))) return err(reply, 403, 'forbidden');
    const type = String(qs.type ?? 'photo'), before = Number(qs.before) || 0;
    const visible = `m.channel=$1 AND m.system IS NULL AND m.thread_id IS NULL AND ($2::bigint = 0 OR m.id < $2) AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$3)`;
    if (type === 'link') {
      const rows = (await q(`SELECT m.id AS message_id,m.body,m.created_at,COALESCE(u.name,${DELETED_SQL}) AS author FROM chat_messages m LEFT JOIN users u ON u.id=m.user_id
                              WHERE ${visible} AND m.body ~* '(https?://|www\.)' ORDER BY m.id DESC LIMIT 60`, [ch, before, u.id])).rows;
      const items = rows.flatMap((r) => [...String(r.body).matchAll(/(?:https?:\/\/|www\.)[^\s<>"|`]*[^\s<>".,;:!?)\]'»*_~|`]/gi)]
        .map((x) => ({ message_id: r.message_id, created_at: r.created_at, author: r.author, url: /^www\./i.test(x[0]) ? `https://${x[0]}` : x[0] })));
      return { items, next: rows.length === 60 ? rows.at(-1)!.message_id : null };
    }
    const cond: Record<string, string> = {
      photo: `f.mime LIKE 'image/%'`, video: `f.mime LIKE 'video/%'`, voice: `f.voice`, audio: `f.mime LIKE 'audio/%' AND NOT f.voice`,
      file: `f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%' AND f.mime NOT LIKE 'audio/%'`
    };
    if (!cond[type]) return err(reply, 400, 'invalid');
    const rows = (await q(`SELECT m.id AS message_id,m.created_at,COALESCE(u.name,${DELETED_SQL}) AS author,
                                  json_build_object('id',f.id,'name',f.name,'mime',f.mime,'size',f.size,'voice',f.voice,'duration_ms',f.duration_ms,'waveform',f.waveform,'spoiler',f.spoiler) AS file
                             FROM chat_files f JOIN chat_messages m ON m.id=f.message_id LEFT JOIN users u ON u.id=m.user_id
                            WHERE ${visible} AND ${cond[type]} ORDER BY m.id DESC, f.id LIMIT 120`, [ch, before, u.id])).rows;
    return { items: rows, next: rows.length === 120 ? rows.at(-1)!.message_id : null };
  });

  /* Превью ссылки: из кэша (сутки; отказ — час), иначе сервер сам открывает страницу с защитой от SSRF */
  app.get('/api/chat/link-preview', auth, async (req, reply) => {
    const raw = String((req.query as any).url ?? '').slice(0, 1000);
    if (!allowedUrl(raw)) return err(reply, 400, 'invalid');
    const hit = (await q(`SELECT data, fetched_at > now() - (CASE WHEN data IS NULL THEN interval '1 hour' ELSE interval '1 day' END) AS fresh FROM chat_link_previews WHERE url=$1`, [raw])).rows[0];
    if (hit?.fresh) return { preview: hit.data };
    const data = await fetchPreview(raw).catch(() => null);
    await q(`INSERT INTO chat_link_previews(url,data,fetched_at) VALUES($1,$2,now()) ON CONFLICT (url) DO UPDATE SET data=EXCLUDED.data, fetched_at=now()`, [raw, data]);
    return { preview: data };
  });

  app.get('/api/chat/:ch/search', auth, async (req, reply) => {
    const ch = (req.params as any).ch, text = String((req.query as any).q ?? '').trim().slice(0, 100);
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    if (text.length < 2) return { messages: [], total: 0, more: false };
    const pat = `%${text.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const before = Math.min(Number((req.query as any).before) || 2147483647, 2147483647);
    // комментарии к постам живут в обсуждении: в ленте чата перейти к ним нельзя
    const where = `m.channel=$1 AND m.system IS NULL AND m.thread_id IS NULL AND (m.body ILIKE $2 OR m.ariza_id::text ILIKE $2 OR EXISTS (SELECT 1 FROM chat_files sf WHERE sf.message_id=m.id AND sf.name ILIKE $2)) AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$3)`;
    const args = [ch, pat, req.user!.id];
    const rows = (await q(`${MSG_SELECT} WHERE ${where} AND m.id < $4 ORDER BY m.id DESC LIMIT 50`, [...args, before])).rows;
    const total = (await q(`SELECT count(*)::int n FROM chat_messages m WHERE ${where}`, args)).rows[0].n;
    return { messages: rows.map((m) => shape(m, req.user!.id)), total, more: rows.length === 50 };
  });

  /* Глобальный поиск по всем чатам пользователя (как в Telegram): текст и имена файлов, фильтр по чату и датам */
  app.get('/api/chat/search', auth, async (req) => {
    const u = req.user!, qs = req.query as any;
    const text = String(qs.q ?? '').trim().slice(0, 100);
    // вкладки поиска, как в Telegram: фото, видео, файлы, ссылки, голосовые — по всем чатам, можно без текста
    const TYPES: Record<string, string> = {
      photo: `EXISTS (SELECT 1 FROM chat_files tf WHERE tf.message_id=m.id AND tf.mime LIKE 'image/%' AND NOT tf.as_doc)`,
      video: `EXISTS (SELECT 1 FROM chat_files tf WHERE tf.message_id=m.id AND tf.mime LIKE 'video/%' AND NOT tf.as_doc)`,
      file: `EXISTS (SELECT 1 FROM chat_files tf WHERE tf.message_id=m.id AND NOT tf.voice AND (tf.as_doc OR (tf.mime NOT LIKE 'image/%' AND tf.mime NOT LIKE 'video/%')))`,
      voice: `EXISTS (SELECT 1 FROM chat_files tf WHERE tf.message_id=m.id AND tf.voice)`,
      link: `m.body ~* '(https?://|www\\.)'`
    };
    const typeSql = TYPES[String(qs.type ?? '')] ?? null;
    if (text.length < 2 && !typeSql) return { messages: [] };
    const chans = (await channelsFor(u));
    const byId = new Map(chans.map((c) => [c.id, c]));
    const only = qs.chat && byId.has(String(qs.chat)) ? [String(qs.chat)] : [...byId.keys()];
    const pat = `%${text.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const fromD = /^\d{4}-\d{2}-\d{2}$/.test(String(qs.from ?? '')) ? String(qs.from) : null;
    const toD = /^\d{4}-\d{2}-\d{2}$/.test(String(qs.to ?? '')) ? String(qs.to) : null;
    const before = Number(qs.before) || 2147483647;
    const rows = (await q(`${MSG_SELECT} WHERE m.channel = ANY($1::text[]) AND m.system IS NULL AND m.thread_id IS NULL AND m.id < $6
        AND ($7::boolean OR m.body ILIKE $2 OR EXISTS (SELECT 1 FROM chat_files sf WHERE sf.message_id=m.id AND sf.name ILIKE $2))${typeSql ? ` AND ${typeSql}` : ''}
        AND ($4::date IS NULL OR m.created_at >= ($4::date::timestamp AT TIME ZONE 'Asia/Tashkent'))
        AND ($5::date IS NULL OR m.created_at < (($5::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent'))
        AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$3)
        ORDER BY m.id DESC LIMIT 40`, [only, pat, u.id, fromD, toD, before, text.length < 2])).rows;
    return {
      messages: rows.map((m) => {
        const c = byId.get(m.channel)!;
        return { ...shape(m, u.id), chat: { id: c.id, kind: c.kind, name_ru: c.name_ru, name_uz: c.name_uz, peer: c.peer, photo_v: c.photo_v } };
      }),
      more: rows.length === 40,
    };
  });
  // «Собеседники» в поиске, как в Telegram: с кем я чаще всего переписывался лично за последние 60 дней
  app.get('/api/chat/frequent', auth, async (req) => {
    const u = req.user!, ids = (await channelsFor(u)).filter((c) => c.kind === 'dm' && c.peer).map((c) => c.id);
    const rows = (await q(`SELECT channel,count(*)::int n FROM chat_messages WHERE user_id=$1 AND channel = ANY($2::text[]) AND system IS NULL
        AND created_at > now() - interval '60 days' GROUP BY channel ORDER BY n DESC, max(id) DESC LIMIT 20`, [u.id, ids])).rows;
    return { channels: rows.map((r) => r.channel as string) };
  });
  // переход к дате: первое сообщение этого дня или позже (иначе последнее перед ним)
  app.get('/api/chat/:ch/date', auth, async (req, reply) => {
    const ch = (req.params as any).ch, d = String((req.query as any).d ?? '');
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return err(reply, 400, 'invalid');
    const base = `FROM chat_messages m WHERE m.channel=$1 AND m.thread_id IS NULL AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$3)`;
    const at = `($2::date::timestamp AT TIME ZONE 'Asia/Tashkent')`;
    const r = (await q(`SELECT m.id ${base} AND m.created_at >= ${at} ORDER BY m.id LIMIT 1`, [ch, d, req.user!.id])).rows[0]
      ?? (await q(`SELECT m.id ${base} AND m.created_at < ${at} ORDER BY m.id DESC LIMIT 1`, [ch, d, req.user!.id])).rows[0];
    return { id: r ? Number(r.id) : null };
  });

  // календарь чата: в какие дни писали и по одному фото на день
  app.get('/api/chat/:ch/calendar', auth, async (req, reply) => {
    const ch = (req.params as any).ch, { from, to } = req.query as any, ok = (d: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !Number.isNaN(Date.parse(d));
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    if (!ok(from) || !ok(to) || Date.parse(to) - Date.parse(from) > 62 * 864e5) return err(reply, 400, 'invalid');
    const base = `FROM chat_messages m WHERE m.channel=$1 AND m.thread_id IS NULL AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$2)`;
    const day = `to_char(m.created_at AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD')`;
    const [first, days] = await Promise.all([
      q(`SELECT to_char(min(m.created_at) AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') AS d ${base}`, [ch, req.user!.id]),
      q(`SELECT ${day} AS d, max((SELECT max(f.id) FROM chat_files f WHERE f.message_id=m.id AND f.mime LIKE 'image/%' AND NOT f.as_doc AND NOT f.spoiler)) AS photo ${base}
           AND m.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Tashkent') AND m.created_at < (($4::date + 1)::timestamp AT TIME ZONE 'Asia/Tashkent') GROUP BY 1 ORDER BY 1`, [ch, req.user!.id, from, to]),
    ]);
    return { first: first.rows[0]?.d ?? null, days: days.rows.map((r) => ({ d: r.d, photo: r.photo ? Number(r.photo) : null })) };
  });

  /* ----- Пригласительные ссылки и заявки на вступление ----- */
  const inviteOk = (i: any) => i && !i.revoked && !i.archived && (!i.expires_at || new Date(i.expires_at) > new Date()) && (!i.usage_limit || i.uses < i.usage_limit);
  const loadInvite = async (code: string) => (await q(`SELECT i.*, c.kind, c.name, c.about, c.photo_v, c.archived,
      (SELECT count(*)::int FROM chat_members m JOIN users uu ON uu.id=m.user_id AND uu.active WHERE m.channel=i.channel AND m.left_at IS NULL) AS count
      FROM chat_invites i JOIN chats c ON c.channel=i.channel WHERE i.code=$1 AND c.kind IN ('group','channel')`, [code])).rows[0];
  async function joinRoom(ch: string, ids: number[], actor: AuthUser | null, invite: string | null) {
    const fresh: number[] = [];
    for (const id of ids) {
      const ex = (await q('SELECT left_at FROM chat_members WHERE channel=$1 AND user_id=$2', [ch, id])).rows[0];
      if (ex && !ex.left_at) continue;
      await q(`INSERT INTO chat_members(channel,user_id) VALUES($1,$2) ON CONFLICT (channel,user_id) DO UPDATE SET left_at=NULL, role='member', joined_at=now()`, [ch, id]);
      fresh.push(id);
    }
    await q('DELETE FROM chat_join_requests WHERE channel=$1 AND user_id = ANY($2::int[])', [ch, ids]);
    if (!fresh.length) return 0;
    const last = await maxId(ch);
    await q(`INSERT INTO chat_reads(user_id,channel,last_id) SELECT x,$2,$3 FROM unnest($1::int[]) x ON CONFLICT (user_id,channel) DO UPDATE SET last_id=$3`, [fresh, ch, last]);
    if (invite) await q('UPDATE chat_invites SET uses=uses+$2 WHERE code=$1', [invite, fresh.length]);
    const names = await nameOf(fresh);
    if (actor) await sysMsg(ch, actor.id, { type: 'added', actor: actor.name, names });
    else await sysMsg(ch, fresh[0], { type: 'joined', names });
    chatChanged(ch);
    return fresh.length;
  }
  const roomAdmin = async (req: any, reply: any) => {
    const c = await groupOf(req, reply); if (!c) return null;
    if (!canModerate(req.user!, c)) { err(reply, 403, 'forbidden'); return null; }
    return c;
  };
  app.get('/api/chat/:ch/invites', auth, async (req, reply) => {
    const c = await roomAdmin(req, reply); if (!c) return;
    const invites = (await q(`SELECT i.code,i.title,i.approval,i.expires_at,i.usage_limit,i.uses,i.revoked,i.created_at,u.name AS author,
        (SELECT count(*)::int FROM chat_join_requests r WHERE r.invite=i.code) AS pending
        FROM chat_invites i LEFT JOIN users u ON u.id=i.created_by WHERE i.channel=$1 ORDER BY i.revoked, i.created_at DESC LIMIT 50`, [c.id])).rows;
    const requests = (await q(`SELECT r.user_id AS id,u.name,u.position,u.avatar_v,r.created_at FROM chat_join_requests r JOIN users u ON u.id=r.user_id AND u.active
        WHERE r.channel=$1 ORDER BY r.created_at`, [c.id])).rows;
    return { invites: invites.map((i) => ({ ...i, active: inviteOk({ ...i, archived: c.archived }) })), requests };
  });
  app.post('/api/chat/:ch/invites', auth, async (req, reply) => {
    const c = await roomAdmin(req, reply); if (!c) return;
    if (c.archived) return err(reply, 409, 'archived');
    const b = (req.body ?? {}) as any;
    const ttl = Number(b.expires_in) || 0, limit = Number(b.usage_limit) || 0;
    if (ttl < 0 || ttl > 366 * 86400 || limit < 0 || limit > 100000) return err(reply, 400, 'invalid');
    const count = (await q('SELECT count(*)::int AS n FROM chat_invites WHERE channel=$1 AND NOT revoked', [c.id])).rows[0].n;
    if (count >= 30) return err(reply, 409, 'invite_limit');
    const code = crypto.randomBytes(9).toString('base64url');
    await q(`INSERT INTO chat_invites(code,channel,created_by,title,approval,expires_at,usage_limit) VALUES($1,$2,$3,$4,$5,CASE WHEN $6::int>0 THEN now()+make_interval(secs=>$6) END,NULLIF($7,0))`,
      [code, c.id, req.user!.id, String(b.title ?? '').trim().slice(0, 40) || null, !!b.approval, ttl, limit]);
    return { code };
  });
  app.delete('/api/chat/invites/:code', auth, async (req, reply) => {
    const i = await loadInvite(String((req.params as any).code));
    const c = i ? await chatAccess(req.user!, i.channel) : null;
    if (!i || !c || !canModerate(req.user!, c)) return err(reply, 404, 'not_found');
    await q('UPDATE chat_invites SET revoked=true WHERE code=$1', [i.code]);
    return { ok: true };
  });
  // предпросмотр по ссылке: название, описание, число участников; состоит ли уже, отправлена ли заявка
  app.get('/api/chat/join/:code', auth, async (req, reply) => {
    const u = req.user!, i = await loadInvite(String((req.params as any).code));
    if (!inviteOk(i) || u.external) return err(reply, 404, 'invite_invalid');
    const member = (await q('SELECT 1 FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [i.channel, u.id])).rows.length > 0;
    const requested = (await q('SELECT 1 FROM chat_join_requests WHERE channel=$1 AND user_id=$2', [i.channel, u.id])).rows.length > 0;
    return { invite: { channel: i.channel, kind: i.kind, name: i.name, about: i.about, photo_v: i.photo_v, count: i.count, approval: i.approval, member, requested } };
  });
  app.post('/api/chat/join/:code', auth, async (req, reply) => {
    const u = req.user!, i = await loadInvite(String((req.params as any).code));
    if (!inviteOk(i) || u.external) return err(reply, 404, 'invite_invalid');
    if ((await q('SELECT 1 FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [i.channel, u.id])).rows.length) return { channel: i.channel, joined: true };
    if (i.approval) {
      await q(`INSERT INTO chat_join_requests(channel,user_id,invite) VALUES($1,$2,$3) ON CONFLICT (channel,user_id) DO UPDATE SET invite=$3, created_at=now()`, [i.channel, u.id, i.code]);
      const admins = (await q(`SELECT user_id FROM chat_members WHERE channel=$1 AND left_at IS NULL AND role IN ('owner','admin')`, [i.channel])).rows.map((r) => r.user_id as number);
      await notify(admins, 'chat', `${i.name}`, `${u.name}: заявка на вступление`, `#/chat/${encodeURIComponent(i.channel)}`);
      emitChat(i.channel, { type: 'requests', channel: i.channel });
      return { channel: i.channel, requested: true };
    }
    await joinRoom(i.channel, [u.id], null, i.code);
    return { channel: i.channel, joined: true };
  });
  app.delete('/api/chat/join/:code', auth, async (req, reply) => {
    const i = await loadInvite(String((req.params as any).code));
    if (!i) return err(reply, 404, 'not_found');
    await q('DELETE FROM chat_join_requests WHERE channel=$1 AND user_id=$2', [i.channel, req.user!.id]);
    return { ok: true };
  });
  app.post('/api/chat/:ch/requests/:uid', auth, async (req, reply) => {
    const c = await roomAdmin(req, reply); if (!c) return;
    const uid = Number((req.params as any).uid);
    const r = (await q('SELECT invite FROM chat_join_requests WHERE channel=$1 AND user_id=$2', [c.id, uid])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    if ((req.body as any)?.approve) {
      if (c.archived) return err(reply, 409, 'archived');
      if (!(await q('SELECT 1 FROM users WHERE id=$1 AND active', [uid])).rows.length) return err(reply, 404, 'not_found');
      await joinRoom(c.id, [uid], req.user!, r.invite);
      await notify([uid], 'chat', c.name_ru, 'Заявка одобрена', `#/chat/${encodeURIComponent(c.id)}`);
    } else await q('DELETE FROM chat_join_requests WHERE channel=$1 AND user_id=$2', [c.id, uid]);
    return { ok: true };
  });

  /* ----- личные чаты и группы ----- */
  app.post('/api/chat/dm', auth, async (req, reply) => {
    const u = req.user!, peer = Number((req.body as any)?.user_id);
    if (!peer || peer === u.id) return err(reply, 400, 'invalid');
    if (!(await reachable(u, [peer])).length) return err(reply, 404, 'not_found');
    const ch = dmChannel(u.id, peer);
    if (!(await q('SELECT 1 FROM chats WHERE channel=$1', [ch])).rows.length) {
      await q(`INSERT INTO chats(channel,kind,owner_id) VALUES($1,'dm',$2)`, [ch, u.id]);
      await q(`INSERT INTO chat_members(channel,user_id) VALUES($1,$2),($1,$3)`, [ch, u.id, peer]);
      await q(`INSERT INTO chat_reads(user_id,channel,last_id) VALUES($1,$3,0),($2,$3,0) ON CONFLICT DO NOTHING`, [u.id, peer, ch]);
    } else await q(`INSERT INTO chat_members(channel,user_id) VALUES($1,$2),($1,$3) ON CONFLICT (channel,user_id) DO UPDATE SET left_at=NULL`, [ch, u.id, peer]);
    chatChanged(ch);
    return { channel: ch };
  });

  app.post('/api/chat/groups', auth, async (req, reply) => {
    const u = req.user!, b = (req.body ?? {}) as { name?: string; member_ids?: number[]; kind?: string; about?: string };
    const name = String(b.name ?? '').trim().slice(0, 60), kind = b.kind === 'channel' ? 'channel' : 'group';
    if (u.external) return err(reply, 403, 'forbidden');
    if (!name) return err(reply, 400, 'invalid');
    const ids = await reachable(u, Array.isArray(b.member_ids) ? b.member_ids.map(Number).filter(Boolean).slice(0, kind === 'channel' ? 2000 : 100) : []);
    if (!ids.length) return err(reply, 400, 'no_members');
    const ch = `${kind === 'channel' ? 'c' : 'g'}:${(await q(`SELECT nextval('chat_group_seq') AS n`)).rows[0].n}`;
    await q(`INSERT INTO chats(channel,kind,name,owner_id,creator_id,about) VALUES($1,$2,$3,$4,$4,$5)`, [ch, kind, name, u.id, String(b.about ?? '').trim().slice(0, 255)]);
    await q(`INSERT INTO chat_members(channel,user_id,role) VALUES($1,$2,'owner')`, [ch, u.id]);
    for (const id of ids) await q(`INSERT INTO chat_members(channel,user_id) VALUES($1,$2)`, [ch, id]);
    await q(`INSERT INTO chat_reads(user_id,channel,last_id) SELECT x,$2,0 FROM unnest($1::int[]) x ON CONFLICT DO NOTHING`, [[u.id, ...ids], ch]);
    await sysMsg(ch, u.id, { type: kind === 'channel' ? 'created_channel' : 'created', actor: u.name, name });
    await notify(ids, 'chat', `👥 ${name}`, `${u.name}`, `#/chat/${encodeURIComponent(ch)}`);
    await audit(req, 'chat_group_create', ch, { name, members: ids.length });
    chatChanged(ch);
    return { channel: ch };
  });

  const groupOf = async (req: any, reply: any, need: 'member' | 'admin' | 'owner' = 'member') => {
    const ch = (req.params as any).ch, c = await chatAccess(req.user, ch);
    if (!c || !isRoom(c)) { err(reply, c ? 400 : 403, c ? 'not_group' : 'forbidden'); return null; }
    const rank = { member: 0, admin: 1, owner: 2 } as const;
    if (rank[c.role ?? 'member'] < rank[need]) { err(reply, 403, 'forbidden'); return null; }
    return c;
  };

  app.get('/api/chat/:ch/members', auth, async (req, reply) => {
    const ch = (req.params as any).ch, c = await chatAccess(req.user!, ch);
    if (!c) return err(reply, 403, 'forbidden');
    if (c.kind === 'dm' || isRoom(c)) {
      const r = await q(`SELECT u.id,u.name,u.position,u.avatar_v,NOT u.active AS former,m.role,
                                (u.show_presence AND u.activity_at > now() - interval '2 minutes') AS online,
                                NOT u.show_presence AS recently,
                                CASE WHEN u.show_presence THEN date_trunc('minute',COALESCE(u.last_active_at,u.activity_at)) END AS last_active_at
                           FROM chat_members m JOIN users u ON u.id=m.user_id
                          WHERE m.channel=$1 AND m.left_at IS NULL ORDER BY (m.role='owner') DESC,(m.role='admin') DESC,u.name`, [ch]);
      const media = await mediaCounts(ch, req.user!.id);
      const about = isRoom(c) ? (await q('SELECT about FROM chats WHERE channel=$1', [ch])).rows[0]?.about ?? '' : '';
      const admin = canModerate(req.user!, c);
      // в канале список подписчиков видят только администраторы (как в Telegram), остальным — только админы канала
      const shown = c.kind === 'channel' && !admin ? r.rows.filter((m) => m.role !== 'member') : r.rows;
      const settings = isRoom(c) ? { perms: c.perms, slow_mode: c.slow_mode, sign_posts: c.sign_posts, comments: c.comments, reactions: c.reactions !== false, photo_v: c.photo_v } : null;
      const requests = admin && isRoom(c) ? Number((await q('SELECT count(*)::int AS n FROM chat_join_requests WHERE channel=$1', [c.id])).rows[0].n) : 0;
      return { virtual: false, about, role: c.role, can_manage: admin, requests, count: r.rows.length, online: r.rows.filter((m) => m.online).length, members: shown, media, settings };
    }
    if (c.kind === 'saved') return { virtual: false, count: 1, members: [], media: null };
    // состав чатов компании и заявок не хранится: его задают структура и роли. Полный список — только окну сведений (list=1), шапке хватает чисел.
    const roles = c.kind === 'region' ? new Map((await arizaChatMembers(ch)).map((m) => [m.id, m.role])) : null;
    const rows = (await q(`SELECT u.id,u.name,u.position,u.avatar_v,'member' AS role,
                                  (u.show_presence AND u.activity_at > now() - interval '2 minutes') AS online,
                                  NOT u.show_presence AS recently,
                                  CASE WHEN u.show_presence THEN date_trunc('minute',COALESCE(u.last_active_at,u.activity_at)) END AS last_active_at
                             FROM users u WHERE u.id = ANY($1::int[]) AND NOT ${SYSTEM_USER_SQL} ORDER BY u.name`, [roles ? [...roles.keys()] : await audience(c)])).rows;
    const online = rows.filter((m) => m.online).length;
    if (!roles) return { virtual: true, count: rows.length, online, members: (req.query as any).list === '1' ? rows : [] };
    // чат заявок: сверху тот, кто отвечает за регион
    const order = ['manager', 'senior', 'supervisor', 'admin'], members = rows.map((m) => ({ ...m, ariza: roles.get(m.id)! }));
    members.sort((a, b) => order.indexOf(a.ariza) - order.indexOf(b.ariza));
    return { virtual: true, count: rows.length, online, members };
  });

  app.post('/api/chat/:ch/members', auth, async (req, reply) => {
    const c = await groupOf(req, reply); if (!c) return;
    if (!canModerate(req.user!, c) && !(c.kind === 'group' && c.perms?.add_members)) return err(reply, 403, 'forbidden');
    if (c.archived) return err(reply, 409, 'archived');
    const u = req.user!, ch = c.id;
    const ids = await reachable(u, Array.isArray((req.body as any)?.user_ids) ? (req.body as any).user_ids.map(Number).filter(Boolean).slice(0, 100) : []);
    if (!ids.length) return err(reply, 400, 'no_members');
    const fresh: number[] = [];
    for (const id of ids) {
      const ex = (await q('SELECT left_at FROM chat_members WHERE channel=$1 AND user_id=$2', [ch, id])).rows[0];
      if (ex && !ex.left_at) continue;
      await q(`INSERT INTO chat_members(channel,user_id) VALUES($1,$2) ON CONFLICT (channel,user_id) DO UPDATE SET left_at=NULL, role='member', joined_at=now()`, [ch, id]);
      fresh.push(id);
    }
    if (fresh.length) {
      const last = await maxId(ch);
      await q(`INSERT INTO chat_reads(user_id,channel,last_id) SELECT x,$2,$3 FROM unnest($1::int[]) x ON CONFLICT (user_id,channel) DO UPDATE SET last_id=$3`, [fresh, ch, last]);
      await sysMsg(ch, u.id, { type: 'added', actor: u.name, names: await nameOf(fresh) });
      await notify(fresh, 'chat', `👥 ${c.name_ru}`, u.name, `#/chat/${encodeURIComponent(ch)}`);
    }
    return { ok: true, added: fresh.length };
  });

  /** Выход из группы (сам, исключение, увольнение): владелец передаёт группу, пустая группа архивируется. */
  async function leaveGroup(ch: string, userId: number, actor: number | null, kind: 'left' | 'removed') {
    const m = (await q('SELECT role FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [ch, userId])).rows[0];
    if (!m) return;
    await q('UPDATE chat_members SET left_at=now() WHERE channel=$1 AND user_id=$2', [ch, userId]);
    const [name] = await nameOf([userId]);
    await sysMsg(ch, actor ?? userId, { type: kind, actor: actor ? (await nameOf([actor]))[0] : name, names: [name] });
    if (m.role === 'owner') {
      const next = (await q(`SELECT user_id FROM chat_members WHERE channel=$1 AND left_at IS NULL AND user_id IN (SELECT id FROM users WHERE active) ORDER BY (role='admin') DESC, joined_at LIMIT 1`, [ch])).rows[0];
      if (next) { await q(`UPDATE chat_members SET role='owner' WHERE channel=$1 AND user_id=$2`, [ch, next.user_id]); await q('UPDATE chats SET owner_id=$2 WHERE channel=$1', [ch, next.user_id]); }
      else await q('UPDATE chats SET archived=true WHERE channel=$1', [ch]);
    }
    if (!(await q('SELECT 1 FROM chat_members m JOIN users u ON u.id=m.user_id AND u.active WHERE m.channel=$1 AND m.left_at IS NULL', [ch])).rows.length)
      await q('UPDATE chats SET archived=true WHERE channel=$1', [ch]);
  }
  app.delete('/api/chat/:ch/members/:uid', auth, async (req, reply) => {
    const c = await groupOf(req, reply, 'admin'); if (!c) return;
    const uid = Number((req.params as any).uid);
    const t = (await q('SELECT role FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [c.id, uid])).rows[0];
    if (!t || uid === req.user!.id) return err(reply, 404, 'not_found');
    if (t.role === 'owner' || (t.role === 'admin' && c.role !== 'owner')) return err(reply, 403, 'forbidden');
    await leaveGroup(c.id, uid, req.user!.id, 'removed');
    return { ok: true };
  });
  app.post('/api/chat/:ch/leave', auth, async (req, reply) => {
    const c = await groupOf(req, reply); if (!c) return;
    await leaveGroup(c.id, req.user!.id, null, 'left');
    await q('DELETE FROM chat_pinned_chats WHERE channel=$1 AND user_id=$2', [c.id, req.user!.id]);
    await q(`UPDATE chat_folders SET channels=array_remove(channels,$2) WHERE user_id=$1`, [req.user!.id, c.id]);
    chatChanged(c.id);
    const creator = (await q('SELECT creator_id FROM chats WHERE channel=$1', [c.id])).rows[0]?.creator_id === req.user!.id;
    return { ok: true, can_return: creator };
  });
  /* Создатель, вышедший из своей группы или канала (по ошибке), может вернуться: снова владелец, временный владелец становится админом */
  app.get('/api/chat/left', auth, async (req) => {
    const rows = (await q(`SELECT c.channel AS id,c.kind,c.name,c.photo_v,m.left_at FROM chats c
                             JOIN chat_members m ON m.channel=c.channel AND m.user_id=$1 AND m.left_at IS NOT NULL
                            WHERE c.creator_id=$1 AND c.deleted_at IS NULL AND c.kind IN ('group','channel') ORDER BY m.left_at DESC LIMIT 30`, [req.user!.id])).rows;
    return { chats: rows };
  });
  app.post('/api/chat/:ch/return', auth, async (req, reply) => {
    const u = req.user!, ch = (req.params as any).ch;
    const c = (await q(`SELECT c.channel,c.creator_id,c.owner_id,c.deleted_at FROM chats c WHERE c.channel=$1 AND c.kind IN ('group','channel')`, [ch])).rows[0];
    if (!c || c.creator_id !== u.id || c.deleted_at) return err(reply, 404, 'not_found');
    if ((await q('SELECT 1 FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [ch, u.id])).rowCount) return { ok: true, channel: ch };
    await tx(async (cl) => {
      await cl.query(`UPDATE chat_members SET role='admin' WHERE channel=$1 AND role='owner' AND left_at IS NULL`, [ch]);
      await cl.query(`INSERT INTO chat_members(channel,user_id,role) VALUES($1,$2,'owner') ON CONFLICT (channel,user_id) DO UPDATE SET left_at=NULL, role='owner', joined_at=now()`, [ch, u.id]);
      await cl.query('UPDATE chats SET owner_id=$2, archived=false WHERE channel=$1', [ch, u.id]);
    });
    const last = await maxId(ch);
    await q(`INSERT INTO chat_reads(user_id,channel,last_id) VALUES($1,$2,$3) ON CONFLICT (user_id,channel) DO UPDATE SET last_id=$3`, [u.id, ch, last]);
    await sysMsg(ch, u.id, { type: 'returned', names: [u.name] });
    chatChanged(ch);
    return { ok: true, channel: ch };
  });
  app.post('/api/chat/:ch/role', auth, async (req, reply) => {
    const c = await groupOf(req, reply, 'owner'); if (!c) return;
    const b = (req.body ?? {}) as { user_id?: number; role?: string };
    if (!['admin', 'member'].includes(String(b.role)) || b.user_id === req.user!.id) return err(reply, 400, 'invalid');
    const r = await q(`UPDATE chat_members SET role=$3 WHERE channel=$1 AND user_id=$2 AND left_at IS NULL AND role<>'owner' RETURNING user_id`, [c.id, Number(b.user_id), b.role]);
    return r.rows.length ? { ok: true } : err(reply, 404, 'not_found');
  });
  /* Настройки группы и канала: название и описание (админы или участники с правом), права, медленный режим, подпись и комментарии (админы) */
  const SLOW = [0, 10, 30, 60, 300, 900, 3600];
  app.patch('/api/chat/:ch', auth, async (req, reply) => {
    const c = await groupOf(req, reply); if (!c) return;
    const u = req.user!, b = (req.body ?? {}) as any, admin = canModerate(u, c);
    if (!admin && !(c.kind === 'group' && c.perms?.change_info)) return err(reply, 403, 'forbidden');
    const adminOnly = ['perms', 'slow_mode', 'sign_posts', 'comments', 'reactions'].some((k) => k in b);
    if (adminOnly && !admin) return err(reply, 403, 'forbidden');
    if ('name' in b) {
      const name = String(b.name ?? '').trim().slice(0, 60);
      if (!name) return err(reply, 400, 'invalid');
      if (name !== c.name_ru) {
        await q('UPDATE chats SET name=$2 WHERE channel=$1', [c.id, name]);
        await sysMsg(c.id, u.id, { type: 'renamed', actor: u.name, name });
      }
    }
    if (typeof b.about === 'string') await q('UPDATE chats SET about=$2 WHERE channel=$1', [c.id, b.about.trim().slice(0, 255)]);
    if (b.perms && typeof b.perms === 'object') {
      const p: ChatPerms = { ...(c.perms ?? DEFAULT_PERMS) };
      for (const k of Object.keys(DEFAULT_PERMS) as (keyof ChatPerms)[]) if (typeof b.perms[k] === 'boolean') p[k] = b.perms[k];
      await q('UPDATE chats SET perms=$2 WHERE channel=$1', [c.id, JSON.stringify(p)]);
    }
    if ('slow_mode' in b) {
      if (!SLOW.includes(Number(b.slow_mode))) return err(reply, 400, 'invalid');
      await q('UPDATE chats SET slow_mode=$2 WHERE channel=$1', [c.id, Number(b.slow_mode)]);
    }
    if (typeof b.sign_posts === 'boolean') await q('UPDATE chats SET sign_posts=$2 WHERE channel=$1', [c.id, b.sign_posts]);
    if (typeof b.comments === 'boolean') await q('UPDATE chats SET comments=$2 WHERE channel=$1', [c.id, b.comments]);
    if (typeof b.reactions === 'boolean') await q('UPDATE chats SET reactions=$2 WHERE channel=$1', [c.id, b.reactions]);
    chatChanged(c.id);
    emitChat(c.id, { type: 'settings', channel: c.id });
    return { ok: true };
  });
  // фото группы или канала: картинка до 2 МБ
  app.post('/api/chat/:ch/photo', auth, async (req, reply) => {
    const c = await groupOf(req, reply); if (!c) return;
    if (!canModerate(req.user!, c) && !(c.kind === 'group' && c.perms?.change_info)) return err(reply, 403, 'forbidden');
    if (!req.isMultipart()) return err(reply, 400, 'no_file');
    const f = await req.file({ limits: { fileSize: 2 * 1024 * 1024 + 1 } });
    if (!f) return err(reply, 400, 'no_file');
    const buf = await f.toBuffer();
    if (!IMAGE.test(f.mimetype) || buf.length > 2 * 1024 * 1024) return err(reply, 400, 'bad_type');
    await q(`INSERT INTO chat_photos(channel,mime,data) VALUES($1,$2,$3) ON CONFLICT (channel) DO UPDATE SET mime=$2,data=$3`, [c.id, f.mimetype, buf]);
    const v = (await q('UPDATE chats SET photo_v=photo_v+1 WHERE channel=$1 RETURNING photo_v', [c.id])).rows[0].photo_v;
    await sysMsg(c.id, req.user!.id, { type: 'photo', actor: req.user!.name });
    chatChanged(c.id);
    return { ok: true, photo_v: v };
  });
  app.delete('/api/chat/:ch/photo', auth, async (req, reply) => {
    const c = await groupOf(req, reply); if (!c) return;
    if (!canModerate(req.user!, c) && !(c.kind === 'group' && c.perms?.change_info)) return err(reply, 403, 'forbidden');
    await q('DELETE FROM chat_photos WHERE channel=$1', [c.id]);
    await q('UPDATE chats SET photo_v=0 WHERE channel=$1', [c.id]);
    chatChanged(c.id);
    return { ok: true };
  });
  app.get('/api/chat/:ch/photo', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 404, 'not_found');
    const r = (await q('SELECT mime,data FROM chat_photos WHERE channel=$1', [ch])).rows[0];
    if (!r) return err(reply, 404, 'not_found');
    reply.header('content-type', r.mime).header('cache-control', 'private, max-age=86400');
    return reply.send(r.data);
  });
  // передать владение: бывший владелец становится администратором
  app.post('/api/chat/:ch/transfer', auth, async (req, reply) => {
    const c = await groupOf(req, reply, 'owner'); if (!c) return;
    const to = Number((req.body as any)?.user_id);
    const t = (await q(`SELECT 1 FROM chat_members m JOIN users u ON u.id=m.user_id AND u.active WHERE m.channel=$1 AND m.user_id=$2 AND m.left_at IS NULL`, [c.id, to])).rowCount;
    if (!t || to === req.user!.id) return err(reply, 400, 'invalid');
    await tx(async (cl) => {
      await cl.query(`UPDATE chat_members SET role='admin' WHERE channel=$1 AND user_id=$2`, [c.id, req.user!.id]);
      await cl.query(`UPDATE chat_members SET role='owner' WHERE channel=$1 AND user_id=$2`, [c.id, to]);
      await cl.query('UPDATE chats SET owner_id=$2 WHERE channel=$1', [c.id, to]);
    });
    await sysMsg(c.id, req.user!.id, { type: 'owner', actor: req.user!.name, names: await nameOf([to]) });
    chatChanged(c.id);
    return { ok: true };
  });
  // удалить группу или канал у всех (только владелец): участники выходят, переписка уходит в архив и больше никому не видна
  app.delete('/api/chat/:ch', auth, async (req, reply) => {
    const c = await groupOf(req, reply, 'owner'); if (!c) return;
    await q('UPDATE chat_members SET left_at=now() WHERE channel=$1 AND left_at IS NULL', [c.id]);
    await q('UPDATE chats SET archived=true, deleted_at=now() WHERE channel=$1', [c.id]);
    await q('DELETE FROM chat_pinned_chats WHERE channel=$1', [c.id]);
    await q('DELETE FROM chat_invites WHERE channel=$1', [c.id]);
    await audit(req, 'chat_delete', c.id);
    chatChanged(c.id);
    return { ok: true };
  });

  /* Карточка человека для чата (как профиль в Telegram): должность, отдел, телефон, день рождения, общие группы */
  app.get('/api/chat/user/:id', auth, async (req, reply) => {
    const u = req.user!, id = Number((req.params as any).id);
    if (!Number.isInteger(id) || id < 1) return err(reply, 404, 'not_found');
    if (id !== u.id && !(await reachable(u, [id])).length) return err(reply, 404, 'not_found');
    const p = (await q(`SELECT u.id,u.name,u.position,u.phone,u.status,u.avatar_v,to_char(u.birthday,'DD.MM') AS birthday,
                               d.name_ru AS dept_ru,d.name_uz AS dept_uz,
                               (u.show_presence AND u.activity_at > now() - interval '2 minutes') AS online,
                               NOT u.show_presence AS recently,
                               CASE WHEN u.show_presence THEN date_trunc('minute',COALESCE(u.last_active_at,u.activity_at)) END AS last_active_at
                          FROM users u LEFT JOIN departments d ON d.id=u.dept_id WHERE u.id=$1 AND u.active`, [id])).rows[0];
    if (!p) return err(reply, 404, 'not_found');
    const common = (await q(`SELECT c.channel AS id,c.kind,c.name,c.photo_v FROM chats c
                               JOIN chat_members a ON a.channel=c.channel AND a.user_id=$1 AND a.left_at IS NULL
                               JOIN chat_members b ON b.channel=c.channel AND b.user_id=$2 AND b.left_at IS NULL
                              WHERE c.kind = 'group' AND NOT c.archived ORDER BY c.name LIMIT 50`, [u.id, id])).rows;
    const dm = id === u.id ? null : dmChannel(u.id, id);
    const hasDm = dm ? (await q('SELECT 1 FROM chat_members WHERE channel=$1 AND user_id=$2 AND left_at IS NULL', [dm, u.id])).rowCount! > 0 : false;
    return { user: p, common, dm: hasDm ? dm : null };
  });
  // архив: владелец группы; админ портала может архивировать группу как модератор, не читая её
  app.post('/api/chat/:ch/archive', auth, async (req, reply) => {
    const ch = (req.params as any).ch, u = req.user!;
    const c = await chatAccess(u, ch);
    const grp = (await q(`SELECT 1 FROM chats WHERE channel=$1 AND kind IN ('group','channel')`, [ch])).rows.length > 0;
    if (!grp || !((c?.role === 'owner') || hasRole(u, 'admin'))) return err(reply, grp ? 403 : 404, grp ? 'forbidden' : 'not_found');
    const archived = (req.body as any)?.archived !== false;
    await q('UPDATE chats SET archived=$2 WHERE channel=$1', [ch, archived]);
    await audit(req, archived ? 'chat_archive' : 'chat_unarchive', ch);
    return { ok: true, archived };
  });

  /* ----- уведомления: отключить чат, настройки и тихие часы ----- */
  app.put('/api/chat/:ch/mute', auth, async (req, reply) => {
    const ch = (req.params as any).ch;
    if (!(await chatAccess(req.user!, ch))) return err(reply, 403, 'forbidden');
    const mute = (req.body as any)?.muted !== false;
    // for_sec — на время (час, 8 часов, сутки, неделя…), без него — навсегда
    const sec = Number((req.body as any)?.for_sec) || 0;
    const until = mute && sec > 0 ? new Date(Date.now() + Math.min(sec, 366 * 86400) * 1000).toISOString() : null;
    await q(`INSERT INTO notify_prefs(user_id,muted,mute_until) VALUES($1,$3::text[], CASE WHEN $5::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($2::text,$5::text) END)
             ON CONFLICT (user_id) DO UPDATE SET
               muted = CASE WHEN $4 THEN (SELECT array_agg(DISTINCT x) FROM unnest(array_append(notify_prefs.muted,$2)) x) ELSE array_remove(notify_prefs.muted,$2) END,
               mute_until = CASE WHEN $5::text IS NULL THEN notify_prefs.mute_until - $2::text ELSE notify_prefs.mute_until || jsonb_build_object($2::text,$5::text) END`,
      [req.user!.id, ch, mute ? [ch] : [], mute, until]);
    return { ok: true, muted: mute, until };
  });
  const PREFS = `SELECT chat,mentions,news,reactions,to_char(quiet_from,'HH24:MI') AS quiet_from,to_char(quiet_to,'HH24:MI') AS quiet_to,muted FROM notify_prefs WHERE user_id=$1`;
  const DEFAULT_PREFS = { chat: true, mentions: true, news: true, reactions: true, quiet_from: null, quiet_to: null, muted: [] as string[] };
  app.get('/api/me/notify-prefs', auth, async (req) => ({ prefs: (await q(PREFS, [req.user!.id])).rows[0] ?? DEFAULT_PREFS }));
  app.put('/api/me/notify-prefs', auth, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const t = (v: unknown) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? '')) ? String(v) : null);
    const from = t(b.quiet_from), to = t(b.quiet_to);
    if ((from === null) !== (to === null)) return err(reply, 400, 'invalid');
    await q(`INSERT INTO notify_prefs(user_id,chat,mentions,news,quiet_from,quiet_to,reactions) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7,true))
             ON CONFLICT (user_id) DO UPDATE SET chat=$2,mentions=$3,news=$4,quiet_from=$5,quiet_to=$6,reactions=COALESCE($7,notify_prefs.reactions)`,
      [req.user!.id, b.chat !== false, b.mentions !== false, b.news !== false, from, to, typeof b.reactions === 'boolean' ? b.reactions : null]);
    return { prefs: (await q(PREFS, [req.user!.id])).rows[0] };
  });

  // увольнение и перевод: из групп выходит уволенный (его старые сообщения остаются, автор помечен «бывший сотрудник»); отдел и внешнее подразделение обновляются деревом
  if (!hooked) {
    hooked = true;
    orgHooks.membership.push(async (userId) => {
      const u = (await q('SELECT active FROM users WHERE id=$1', [userId])).rows[0];
      if (u && u.active) return;
      for (const m of (await q(`SELECT m.channel FROM chat_members m JOIN chats c ON c.channel=m.channel AND c.kind IN ('group','channel') WHERE m.user_id=$1 AND m.left_at IS NULL`, [userId])).rows)
        await leaveGroup(m.channel, userId, null, 'left');
    });
  }
}
