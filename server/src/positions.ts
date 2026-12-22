// Названия должностей. Название — свободный текст (users.position), код — ступень из справочника POSITIONS (компетенции, оценка, путь).
// По тексту названия ещё и назначаются курсы (courses.audience.positions), поэтому переименование меняет людей и курсы вместе.
import { POSITIONS } from './model.js';
import { q, tx } from './db.js';

export const tidyPosition = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
export const positionKey = (s: unknown) => tidyPosition(s).toLowerCase();
const CATALOG = new Map(Object.entries(POSITIONS).map(([code, p]) => [positionKey(p.ru), { code, ru: p.ru }]));
/** Код по точному названию из справочника («региональный менеджер» → rm); null — название своё, код по нему не определить. */
export const catalogCode = (s: unknown): string | null => CATALOG.get(positionKey(s))?.code ?? null;

/** Названия, которые уже есть у работающих, с числом людей: список для выбора в формах. */
export async function positionNames(): Promise<{ name: string; n: number }[]> {
  return (await q(`SELECT position AS name, count(*)::int AS n FROM users WHERE active AND NOT is_system AND btrim(position)<>'' GROUP BY position ORDER BY n DESC, position`)).rows;
}
/** Приводит название к уже принятому написанию (регистр, пробелы): из справочника или самому частому. Опечатки не трогает. */
export async function canonicalizer(): Promise<(s: unknown) => string> {
  const used = new Map<string, string>();
  for (const x of await positionNames()) if (!used.has(positionKey(x.name))) used.set(positionKey(x.name), tidyPosition(x.name));
  return (s) => CATALOG.get(positionKey(s))?.ru ?? used.get(positionKey(s)) ?? tidyPosition(s);
}

/** Меняет название у всех (и у уволенных: восстановленный не вернёт опечатку) и в аудиториях курсов — одной транзакцией. code=null — код не менять. */
export async function renamePosition(from: string, to: string, code: string | null): Promise<{ users: number; courses: number }> {
  const key = positionKey(from);
  return tx(async (c) => {
    // сравниваем в JS: lower() в PostgreSQL для кириллицы зависит от локали базы
    const exact = (await c.query('SELECT DISTINCT position FROM users WHERE NOT is_system')).rows.map((r) => r.position as string).filter((p) => positionKey(p) === key);
    const users = (await c.query(
      `UPDATE users SET position=$2, position_code=COALESCE($3,position_code) WHERE NOT is_system AND position = ANY($1::text[])
          AND (position<>$2 OR ($3::text IS NOT NULL AND position_code IS DISTINCT FROM $3))`, [exact, to, code])).rowCount ?? 0;
    let courses = 0;
    for (const r of (await c.query(`SELECT id, audience->'positions' AS p FROM courses WHERE jsonb_typeof(audience->'positions')='array' FOR UPDATE`)).rows) {
      const was = r.p as string[], now = [...new Set(was.map((p) => (positionKey(p) === key ? to : p)))];
      if (JSON.stringify(was) === JSON.stringify(now)) continue;
      await c.query(`UPDATE courses SET audience=jsonb_set(audience,'{positions}',$2::jsonb) WHERE id=$1`, [r.id, JSON.stringify(now)]);
      courses++;
    }
    return { users, courses };
  });
}
