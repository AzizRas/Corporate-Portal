// Постоянный график по датам: какой график действовал или будет действовать в конкретный день (миграция 116).
import type pg from 'pg';
import { q } from './db.js';
import { tzDate } from './settings.js';

export interface Pattern { days_off: number[]; shift_start: string; shift_end: string }
export interface DatedPattern extends Pattern { from: string }

/** История графика людей, от новых к старым. Кого нет в ответе — у того график не меняли. */
export async function patternsFor(ids: number[]): Promise<Map<number, DatedPattern[]>> {
  const out = new Map<number, DatedPattern[]>();
  if (!ids.length) return out;
  const r = await q(`SELECT user_id, to_char(from_date,'YYYY-MM-DD') AS "from", days_off, to_char(shift_start,'HH24:MI') AS shift_start, to_char(shift_end,'HH24:MI') AS shift_end
                       FROM schedule_patterns WHERE user_id = ANY($1::int[]) ORDER BY user_id, from_date DESC`, [ids]);
  for (const { user_id, ...p } of r.rows) out.set(user_id, [...(out.get(user_id) ?? []), p as DatedPattern]);
  return out;
}

/** График на день; now — график из users, если история пуста. */
export const patternOn = (hist: DatedPattern[] | undefined, day: string, now: Pattern): Pattern => hist?.find((p) => p.from <= day) ?? now;

/** Поставить график с даты: всё, что было назначено на эту дату и позже, заменяется. */
export async function setPattern(c: pg.PoolClient, id: number, from: string, p: Pattern, by: number): Promise<void> {
  await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [id]);
  await c.query(`INSERT INTO schedule_patterns(user_id,from_date,days_off,shift_start,shift_end)
                 SELECT id,'1970-01-01',days_off,shift_start,shift_end FROM users WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM schedule_patterns WHERE user_id=$1)`, [id]);
  await c.query('DELETE FROM schedule_patterns WHERE user_id=$1 AND from_date >= $2::date', [id, from]);
  await c.query('INSERT INTO schedule_patterns(user_id,from_date,days_off,shift_start,shift_end,set_by) VALUES($1,$2,$3,$4,$5,$6)', [id, from, p.days_off, p.shift_start, p.shift_end, by]);
  if (from <= tzDate()) await c.query('UPDATE users SET days_off=$2,shift_start=$3,shift_end=$4 WHERE id=$1', [id, p.days_off, p.shift_start, p.shift_end]);
}

/** Назначенный на сегодня график вступает в силу: переносится в users. */
export async function applyDuePatterns(): Promise<number> {
  const r = await q(
    `UPDATE users u SET days_off=p.days_off, shift_start=p.shift_start, shift_end=p.shift_end
       FROM (SELECT DISTINCT ON (user_id) * FROM schedule_patterns WHERE from_date <= $1::date ORDER BY user_id, from_date DESC) p
      WHERE p.user_id=u.id AND (u.days_off,u.shift_start,u.shift_end) IS DISTINCT FROM (p.days_off,p.shift_start,p.shift_end)`, [tzDate()]);
  return r.rowCount ?? 0;
}
