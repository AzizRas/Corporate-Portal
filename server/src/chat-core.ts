// Чат: какие переписки доступны сотруднику. Общий канал, отделы и внешние подразделения «виртуальные» (состав берётся из дерева —
// переводы и увольнения обновляют его сами), личные чаты и группы хранятся в chats / chat_members.
import { arizaChatsOf } from './arizalar-access.js';
import { q } from './db.js';
import { externalRootOf, orgNodes } from './org-core.js';

export type ChatKind = 'company' | 'dept' | 'ext' | 'region' | 'dm' | 'group' | 'channel' | 'saved';
export interface Channel {
  id: string; kind: ChatKind; name_ru: string; name_uz: string; archived: boolean;
  role?: 'owner' | 'admin' | 'member'; peer?: { /** null — аккаунт удалён */ id: number | null; name: string; avatar_v: number; active: boolean }; muted: boolean; muted_until?: string | null;
  perms?: ChatPerms; slow_mode?: number; sign_posts?: boolean; comments?: boolean; reactions?: boolean; photo_v?: number;
  own?: boolean;   // чат заявок (region): свой — всегда в списке, остальные — с первым сообщением
}
/** Права участников группы (как в Telegram); администраторы и владелец могут всё */
export interface ChatPerms { send_messages: boolean; send_media: boolean; send_stickers: boolean; send_polls: boolean; add_members: boolean; pin_messages: boolean; change_info: boolean }
export const DEFAULT_PERMS: ChatPerms = { send_messages: true, send_media: true, send_stickers: true, send_polls: true, add_members: false, pin_messages: false, change_info: false };
export interface ChatUser { id: number; dept_id: number | null; node_id?: number | null; roles: string[]; external?: string[] | null }

/** Имя вместо удалённого сотрудника; веб узнаёт его по этой строке и переводит (web/src/lib/deleted.ts) */
export const DELETED_NAME = 'Удалённый аккаунт';
const DELETED_NAME_UZ = 'O‘chirilgan hisob';
export const DELETED_SQL = `'${DELETED_NAME}'`;

export const dmChannel = (a: number, b: number) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;

/** Чат отключён: в списке muted и (нет срока или срок ещё не прошёл). Срок хранится в mute_until по каналу. */
export function isMuted(prefs: { muted?: string[] | null; mute_until?: Record<string, string> | null } | null | undefined, ch: string): boolean {
  if (!prefs?.muted?.includes(ch)) return false;
  const until = prefs.mute_until?.[ch];
  return !until || new Date(until).getTime() > Date.now();
}
export const mutedUntil = (prefs: { muted?: string[] | null; mute_until?: Record<string, string> | null } | null | undefined, ch: string): string | null =>
  isMuted(prefs, ch) ? prefs?.mute_until?.[ch] ?? null : null;

export async function channelsFor(u: ChatUser): Promise<Channel[]> {
  const out: Channel[] = [];
  const staff = u.roles.includes('admin');
  const prefs = (await q('SELECT muted,mute_until FROM notify_prefs WHERE user_id=$1', [u.id])).rows[0];
  const push = (c: Omit<Channel, 'muted'>) => out.push({ ...c, muted: isMuted(prefs, c.id), muted_until: mutedUntil(prefs, c.id) });
  // «Избранное» (Saved Messages): личная заметка-чат, есть у каждого
  push(savedOf(u.id));
  if (!u.external) {
    push({ id: 'general', kind: 'company', name_ru: 'Общий', name_uz: 'Umumiy', archived: false });
    for (const d of (await q('SELECT id,code,name_ru,name_uz FROM departments ORDER BY id')).rows)
      if (staff || d.id === u.dept_id) push({ id: `dept:${d.code}`, kind: 'dept', name_ru: d.name_ru, name_uz: d.name_uz, archived: false });
    for (const c of await arizaChatsOf(u.id, staff)) push({ ...c, kind: 'region', archived: false });
  }
  const all = await orgNodes();
  if (u.external) {
    const ext = externalRootOf(all, u.node_id ?? null);
    if (ext) push({ id: `ext:${ext.id}`, kind: 'ext', name_ru: ext.name_ru, name_uz: ext.name_uz || ext.name_ru, archived: false });
  } else if (staff) {
    for (const n of all) if (n.kind === 'external' && !n.archived) push({ id: `ext:${n.id}`, kind: 'ext', name_ru: n.name_ru, name_uz: n.name_uz || n.name_ru, archived: false });
  }
  const rows = (await q(
    `SELECT c.channel,c.kind,c.name,c.archived,m.role,c.perms,c.slow_mode,c.sign_posts,c.comments,c.reactions,c.photo_v,
            p.id AS peer_id,p.name AS peer_name,p.avatar_v AS peer_av,p.active AS peer_active
       FROM chat_members m JOIN chats c ON c.channel=m.channel
       LEFT JOIN chat_members pm ON c.kind='dm' AND pm.channel=c.channel AND pm.user_id<>m.user_id
       LEFT JOIN users p ON p.id=pm.user_id
      WHERE m.user_id=$1 AND m.left_at IS NULL ORDER BY c.created_at DESC`, [u.id])).rows;
  for (const r of rows) {
    if (r.kind === 'dm') push({ id: r.channel, kind: 'dm', name_ru: r.peer_name ?? DELETED_NAME, name_uz: r.peer_name ?? DELETED_NAME_UZ, archived: false, role: 'member', peer: { id: r.peer_id, name: r.peer_name ?? DELETED_NAME, avatar_v: r.peer_av ?? 0, active: !!r.peer_active } });
    else push(roomOf(r));
  }
  return out;
}

export const savedChannel = (uid: number) => `saved:${uid}`;
const savedOf = (uid: number): Omit<Channel, 'muted'> => ({ id: savedChannel(uid), kind: 'saved', name_ru: 'Избранное', name_uz: 'Saqlangan xabarlar', archived: false, role: 'owner' });
const roomOf = (r: any): Omit<Channel, 'muted'> => ({ id: r.channel, kind: r.kind === 'channel' ? 'channel' : 'group', name_ru: r.name, name_uz: r.name, archived: r.archived, role: r.role,
  perms: { ...DEFAULT_PERMS, ...(r.perms ?? {}) }, slow_mode: Number(r.slow_mode ?? 0), sign_posts: !!r.sign_posts, comments: r.comments !== false, reactions: r.reactions !== false, photo_v: Number(r.photo_v ?? 0) });
/** Группа или канал: состав хранится в chat_members */
export const isRoom = (c: { kind: ChatKind } | null | undefined) => !!c && (c.kind === 'group' || c.kind === 'channel');

/** Доступ к переписке: сведения о ней или null. Личные чаты, группы и каналы — только участникам (админ их не читает).
 *  Личные, группы, каналы и «Избранное» проверяются одним запросом; общие каналы и отделы — по дереву компании. */
export async function chatAccess(u: ChatUser, ch: string): Promise<Channel | null> {
  if (ch.startsWith('saved:')) {
    if (ch !== savedChannel(u.id)) return null;
    const prefs = (await q('SELECT muted,mute_until FROM notify_prefs WHERE user_id=$1', [u.id])).rows[0];
    return { ...savedOf(u.id), muted: isMuted(prefs, ch), muted_until: mutedUntil(prefs, ch) };
  }
  if (ch.startsWith('dm:') || ch.startsWith('g:') || ch.startsWith('c:')) {
    const r = (await q(
      `SELECT c.channel,c.kind,c.name,c.archived,m.role,c.perms,c.slow_mode,c.sign_posts,c.comments,c.reactions,c.photo_v,
              p.id AS peer_id,p.name AS peer_name,p.avatar_v AS peer_av,p.active AS peer_active,
              n.muted AS pref_muted, n.mute_until AS pref_until
         FROM chat_members m JOIN chats c ON c.channel=m.channel
         LEFT JOIN chat_members pm ON c.kind='dm' AND pm.channel=c.channel AND pm.user_id<>m.user_id
         LEFT JOIN users p ON p.id=pm.user_id
         LEFT JOIN notify_prefs n ON n.user_id=m.user_id
        WHERE m.user_id=$1 AND m.channel=$2 AND m.left_at IS NULL`, [u.id, ch])).rows[0];
    if (!r) return null;
    const prefs = { muted: r.pref_muted, mute_until: r.pref_until };
    const base: Omit<Channel, 'muted'> = r.kind === 'dm'
      ? { id: r.channel, kind: 'dm', name_ru: r.peer_name ?? DELETED_NAME, name_uz: r.peer_name ?? DELETED_NAME_UZ, archived: false, role: 'member', peer: { id: r.peer_id, name: r.peer_name ?? DELETED_NAME, avatar_v: r.peer_av ?? 0, active: !!r.peer_active } }
      : roomOf(r);
    return { ...base, muted: isMuted(prefs, ch), muted_until: mutedUntil(prefs, ch) };
  }
  return (await channelsFor(u)).find((c) => c.id === ch) ?? null;
}

/** «Ответы»: комментарии к постам каналов, где ответили мне или отметили меня. $1 — я, $2 — мои каналы. */
export const repliesWhere = `m.thread_id IS NOT NULL AND m.user_id IS DISTINCT FROM $1 AND m.channel = ANY($2::text[])
      AND ($1 = ANY(m.mentions) OR EXISTS (SELECT 1 FROM chat_messages t WHERE t.id=m.reply_to AND t.user_id=$1))
      AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$1)`;
/** Непрочитанные «Ответы»: ни лента «Ответов», ни само обсуждение после них не открывались. */
export async function repliesUnread(uid: number, channels: string[]): Promise<number> {
  if (!channels.length) return 0;
  return (await q(`SELECT count(*)::int AS n FROM chat_messages m WHERE ${repliesWhere} AND m.id > (SELECT chat_replies_read FROM users WHERE id=$1)
      AND NOT EXISTS (SELECT 1 FROM chat_message_reads r WHERE r.message_id=m.id AND r.user_id=$1)`, [uid, channels])).rows[0].n;
}

/** Мои сообщения с реакциями, которых я ещё не видел (кнопка и значок ♥). */
export async function unseenReactions(uid: number, channels: string[]): Promise<{ id: number; channel: string }[]> {
  return (await q(`SELECT DISTINCT m.id, m.channel FROM chat_reactions r JOIN chat_messages m ON m.id=r.message_id
      WHERE NOT r.seen AND m.user_id=$1 AND m.channel = ANY($2::text[])
        AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.message_id=m.id AND h.user_id=$1) ORDER BY m.id LIMIT 500`, [uid, channels])).rows.map((r) => ({ id: Number(r.id), channel: r.channel as string }));
}
