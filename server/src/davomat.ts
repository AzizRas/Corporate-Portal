// «Посещаемость»: настройки, закрытие месяца и утреннее напоминание контролёрам. Адреса — modules/davomat.ts.
import { davomatSettings, dayTable } from './attendance-days.js';
import { q, tx } from './db.js';
import { notify } from './notify.js';
import { officeReady } from './presence.js';
import { getSetting, setSetting, tzDate, tzMinutes } from './settings.js';

export const PEOPLE = `u.active AND NOT u.is_system AND u.employment<>'dismissed'`;
const lastDay = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** Закрыть месяц: false — уже закрыт. Сохраняем итог по всем, кто был в штате, включая уволенных. */
export async function closeMonth(ym: string, by: number): Promise<boolean> {
  return tx(async (c) => {
    if (!(await c.query('INSERT INTO attendance_months(month,closed_by) VALUES($1::date,$2) ON CONFLICT DO NOTHING RETURNING month', [`${ym}-01`, by])).rows.length) return false;
    const ids = (await c.query('SELECT id FROM users WHERE NOT is_system')).rows.map((r) => r.id as number);
    const rows = [...(await dayTable(ids, `${ym}-01`, lastDay(ym)))].flatMap(([u, days]) => days.filter((d) => d.kind !== 'none').map((d) => ({ u, d })));
    await c.query(`INSERT INTO attendance_frozen(user_id,day,month,data) SELECT (x->>'u')::int, (x->'d'->>'day')::date, $2::date, x->'d' FROM jsonb_array_elements($1::jsonb) x`, [JSON.stringify(rows), `${ym}-01`]);
    return true;
  });
}
export const openMonth = async (ym: string): Promise<boolean> => !!(await q('DELETE FROM attendance_months WHERE month=$1::date', [`${ym}-01`])).rowCount;
/** Что ещё ждёт решения за месяц: после закрытия подтвердить это будет нельзя. */
export const monthPending = async (ym: string): Promise<number> => (await q(
  `SELECT (SELECT count(*) FROM attendance_corrections WHERE status='pending' AND work_date BETWEEN $1::date AND $2::date)::int
        + (SELECT count(*) FROM attendance_early WHERE status='pending' AND left_at IS NOT NULL AND work_date BETWEEN $1::date AND $2::date)::int
        + (SELECT count(*) FROM attendance_marks WHERE status='pending' AND work_date BETWEEN $1::date AND $2::date)::int AS n`, [`${ym}-01`, lastDay(ym)])).rows[0].n;

/** Кто не отмечен через remind минут после начала смены — контролёрам. О каждом сотруднике за день сообщаем один раз. */
export async function davomatReminder(nowMin = tzMinutes()): Promise<number> {
  const { remind } = await davomatSettings(), day = tzDate();
  if (!remind) return 0;
  const ctl = (await q(`SELECT u.id, u.lang FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='break_control' WHERE ${PEOPLE}`)).rows;
  if (!ctl.length) return 0;
  // посещаемость ещё не ведут — не о чем напоминать
  if (!(await officeReady()) && !(await q('SELECT 1 FROM attendance_days WHERE day >= $1::date - 7 LIMIT 1', [day])).rows.length) return 0;
  const people = (await q(`SELECT u.id, u.name FROM users u WHERE ${PEOPLE} ORDER BY u.name`)).rows, t = await dayTable(people.map((p) => p.id), day, day);
  const last = await getSetting<{ day: string; ids: number[] }>('davomat_reminded', { day: '', ids: [] }), told = new Set(last.day === day ? last.ids : []);
  const miss = people.filter((p) => { const d = t.get(p.id)?.[0]; return d?.kind === 'not_yet' && !told.has(p.id) && Number(d.start.slice(0, 2)) * 60 + Number(d.start.slice(3)) + remind <= nowMin; });
  if (!miss.length) return 0;
  await setSetting('davomat_reminded', { day, ids: [...told, ...miss.map((p) => p.id)] });
  for (const uz of [true, false]) {
    const to = ctl.filter((c) => (c.lang === 'uz') === uz).map((c) => c.id as number), more = miss.length - 8;
    const names = miss.slice(0, 8).map((p) => p.name).join(', ') + (more > 0 ? (uz ? ` va yana ${more} kishi` : ` и ещё ${more}`) : '');
    if (to.length) await notify(to, 'attendance', uz ? `Davomat: ${miss.length} xodim belgilanmagan` : `Посещаемость: не отмечены сотрудники (${miss.length})`, names, '#/davomat');
  }
  return miss.length;
}
