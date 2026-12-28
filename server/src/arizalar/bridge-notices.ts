// Сообщения о том, что сделали в дашборде: те же уведомления, что и о действиях в портале (тексты — в notices.ts).
import { NOT_OPEN } from './data.js';
import { hearers, PRIOR } from './eta.js';
import { aktNotice, answeredNotice, askedNotice, changed, commentNotice, fixedNotice, movedNotice, remindNotice, unhappyAnswered, unhappyNotice } from './notices.js';
import { opinionsById } from './opinions.js';
import { arizaPool } from './pool.js';

export interface BridgeEvent { kind: 'asked' | 'answered' | 'remind' | 'comment' | 'akt' | 'fix' | 'eta' | 'parts' | 'photo' | 'unphoto' | 'unhappy' | 'unhappy_reply' | 'opinion'; refs: number[]; file?: string }

const PLACE = `JOIN LATERAL (SELECT h.filial,h.status FROM history h WHERE h.request_id=x.request_id ORDER BY h.day DESC LIMIT 1) n ON true JOIN filials f ON f.name=n.filial LEFT JOIN regions r ON r.id=f.region_id AND r.active`;
const etas = async (ids: number[]) => (await arizaPool().query(`SELECT x.id,x.request_id::text AS request,x.category,x.promised_date::text AS date,x.reply_note AS note,name_of(x.requested_by) AS by,${PRIOR('x')} AS prior,n.filial,n.status<>ALL($2) AS open,r.id AS "regionId" FROM eta_requests x ${PLACE} WHERE x.id=ANY($1::int[])`, [ids, NOT_OPEN])).rows;
const parts = async (ids: number[]) => (await arizaPool().query(`SELECT x.id,x.request_id::text AS request,x.name,x.akt_status AS status,x.akt_reason AS reason,r.id AS "regionId" FROM request_parts x ${PLACE} WHERE x.id=ANY($1::int[]) ORDER BY x.id`, [ids])).rows;

export async function fromBridge(events: BridgeEvent[]): Promise<void> {
  for (const e of events) {
    if (e.kind === 'comment') {
      const k = (await arizaPool().query('SELECT eta_id,COALESCE(name_of(login),author) AS author,body AS text,role_of(login) AS role FROM eta_comments WHERE id=$1', [e.refs[0]])).rows[0], x = k && (await etas([k.eta_id]))[0];
      if (x?.open) await commentNotice({ ...x, author: k.author, text: k.text, byManager: k.role === 'manager', to: k.role === 'manager' ? await hearers(arizaPool(), x.id) : [] });
    } else if (e.kind === 'asked' || e.kind === 'remind' || e.kind === 'answered') {
      for (const x of await etas(e.refs)) {
        if (!x.open) await changed('eta', x.regionId);
        else if (e.kind === 'asked') await askedNotice(x); else if (e.kind === 'remind') await remindNotice(x); else { await answeredNotice({ ...x, to: await hearers(arizaPool(), x.id) }); await movedNotice([x.id]); }
      }
    } else if (e.kind === 'unhappy' || e.kind === 'unhappy_reply' || e.kind === 'opinion') {
      for (const o of await opinionsById(arizaPool(), e.refs)) {
        if (e.kind === 'unhappy' && o.waiting) await unhappyNotice(o); else if (e.kind === 'unhappy_reply' && o.reply) await unhappyAnswered(o); else await changed('eta', o.regionId);
      }
    } else if (e.kind === 'eta') for (const region of new Set((await etas(e.refs)).map((x) => x.regionId))) await changed('eta', region);
    else if (e.kind === 'akt') await aktNotice(await parts(e.refs));
    else if (e.kind === 'fix') for (const x of await parts(e.refs)) await fixedNotice(x);
    else if (e.kind === 'parts') for (const region of new Set((await parts(e.refs)).map((x) => x.regionId))) await changed('akt', region);
  }
}
