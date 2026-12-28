// Общее для тестов: создание пустой БД.
import { readFileSync } from 'node:fs';
import type pg from 'pg';

/** Создаёт БД для теста. Поиск без учёта регистра (ILIKE, lower) по кириллице зависит от локали кластера: в локали C он не работает, и два теста
 *  падали только из-за настройки локального Postgres. Поэтому по возможности берём ICU-правила регистра (PostgreSQL 15+), иначе — БД по умолчанию. */
export async function createDb(admin: pg.Client, name: string) {
  try { await admin.query(`CREATE DATABASE ${name} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE 'und' LOCALE 'C'`); }
  catch { await admin.query(`CREATE DATABASE ${name}`); }
}

/** Исходник web/src. Словари w18n/s18n/i18n/tr18n разделены на стартовую часть (*-core.ts) и остальное —
    отдаём их одним текстом, как раньше: сначала всё русское, затем всё узбекское, затем функции. */
export function webSource(p: string): string {
  const read = (f: string) => readFileSync(new URL(`../../web/src/${f}`, import.meta.url), 'utf8');
  if (!/(^|\/)(w|s|i|tr)18n\.ts$/.test(p)) return read(p);
  const cut = (s: string) => {
    const a = s.search(/^const ru\b/m), b = s.search(/^const uz\b/m), e = s.indexOf('\n};', b) + 3;
    return { ru: s.slice(s.indexOf('{', s.indexOf('= {', a)) + 1, s.lastIndexOf('\n};', b)), uz: s.slice(s.indexOf('{', s.indexOf('= {', b)) + 1, e - 3), rest: s.slice(0, a) + s.slice(e) };
  };
  const c = cut(read(p.replace('.ts', '-core.ts'))), d = cut(read(p));
  return `const ru = {${c.ru}\n${d.ru}\n};\nconst uz = {${c.uz}\n${d.uz}\n};\n${c.rest}\n${d.rest}`;
}
