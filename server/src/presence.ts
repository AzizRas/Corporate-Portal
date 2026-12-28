// «На работе или нет»: решают сегодняшняя запись контролёра в «Посещаемости» и отметки самого сотрудника, более позднее событие главнее. Отмечаться можно только в офисе: из его сети, в радиусе точки или по QR с экрана у входа.
import { q } from './db.js';
import { getSetting, tzDate } from './settings.js';

/** in — на работе, out — ушёл, no — сегодня ещё не отмечался; at — время последней отметки. */
export interface Presence { state: 'in' | 'out' | 'no'; at: Date | null }

export const officeIps = () => getSetting<string[]>('attendance_wifi_ips', []);
export const inOfficeNet = async (ip: string) => (await officeIps()).includes(ip);
/** Задан ли офис вообще. Пока нет — отметиться нельзя никому, поэтому и перерывы от отметки не зависят. */
export async function officeReady(): Promise<boolean> {
  if ((await officeIps()).length) return true;
  return (await q(`SELECT 1 FROM attendance_points p, attendance_settings s WHERE p.active AND ((s.geo AND p.lat IS NOT NULL AND p.lng IS NOT NULL) OR s.qr) LIMIT 1`)).rows.length > 0;
}

/** Кто сейчас на работе. Человека нет в ответе — офис не задан и о нём ничего не известно: перерывы идут без привязки к приходу. */
export async function presenceOf(ids: number[], run: { query: (t: string, p?: any[]) => Promise<any> } = { query: q as any }): Promise<Map<number, Presence>> {
  const out = new Map<number, Presence>((await officeReady()) ? ids.map((id) => [id, { state: 'no', at: null }]) : []), day = tzDate();
  const r = await run.query(
    `SELECT DISTINCT ON (user_id) user_id, kind, at FROM attendance_marks
      WHERE user_id=ANY($1::int[]) AND work_date=$2::date AND status<>'rejected' ORDER BY user_id, at DESC, id DESC`, [ids, day]);
  for (const m of r.rows) out.set(m.user_id, { state: m.kind, at: m.at });
  for (const e of (await run.query('SELECT user_id, status, at FROM attendance_days WHERE user_id=ANY($1::int[]) AND day=$2::date', [ids, day])).rows) {
    const m = out.get(e.user_id);
    if (e.status !== 'in') out.set(e.user_id, { state: 'no', at: null });
    else if (!m?.at || m.at <= e.at) out.set(e.user_id, { state: 'in', at: e.at });
    else if (m.state === 'in') out.set(e.user_id, { state: 'in', at: e.at });   // приход внёс контролёр, отметка сотрудника позже: время — из журнала
  }
  return out;
}
