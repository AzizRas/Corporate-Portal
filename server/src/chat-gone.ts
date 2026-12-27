import { q } from './db.js';
import { deleteChatFile } from './thumbs.js';
import { DELETED_NAME, savedChannel } from './chat-core.js';

/** Удаление сотрудника глазами чата. prepare — до удаления строки users, finish — после.
 *  Сообщения остаются без автора; стирается только то, что больше некому открыть: «Избранное» и личные чаты без второго участника. */
export async function chatUserGone(id: number) {
  const chats = (await q('SELECT channel FROM chat_members WHERE user_id=$1 AND left_at IS NULL', [id])).rows.map((r) => r.channel as string);
  const dms = (await q(`SELECT m.channel FROM chat_members m JOIN chats c ON c.channel=m.channel AND c.kind='dm' WHERE m.user_id=$1`, [id])).rows.map((r) => r.channel as string);
  // в пересланных копиях имя записано текстом
  await q('UPDATE chat_messages SET fwd_from=$2 WHERE fwd_user_id=$1', [id, DELETED_NAME]);
  // в его служебных записях («покинул группу», «создал канал») — тоже
  await q(`UPDATE chat_messages m SET system=replace(m.system::text, to_jsonb(u.name)::text, to_jsonb($2::text)::text)::jsonb
    FROM users u WHERE u.id=$1 AND m.user_id=u.id AND m.system IS NOT NULL`, [id, DELETED_NAME]);
  return async function finish() {
    const dead = [savedChannel(id), ...(dms.length ? (await q(`SELECT c.channel FROM chats c WHERE c.channel = ANY($1::text[])
      AND NOT EXISTS (SELECT 1 FROM chat_members m WHERE m.channel=c.channel)`, [dms])).rows.map((r) => r.channel as string) : [])];
    const files = (await q(`SELECT DISTINCT f.path FROM chat_files f JOIN chat_messages m ON m.id=f.message_id WHERE m.channel = ANY($1::text[]) AND f.path IS NOT NULL`, [dead])).rows.map((r) => r.path as string);
    await q('DELETE FROM chat_messages WHERE channel = ANY($1::text[])', [dead]);
    await q(`DELETE FROM chats WHERE channel = ANY($1::text[])`, [dead]);
    // пересланная копия ссылается на тот же файл — стираем его, только когда ссылок не осталось
    for (const p of files) if (!(await q('SELECT 1 FROM chat_files WHERE path=$1 LIMIT 1', [p])).rowCount) await deleteChatFile(p).catch(() => {});
    return chats.filter((c) => !dead.includes(c));
  };
}
