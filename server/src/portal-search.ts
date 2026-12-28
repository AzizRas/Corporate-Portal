// Общий поиск (Ctrl+K): что ищется кроме базы знаний и чатов. Правило одно — человек находит только то, что и так может открыть в разделе.
// Зарплаты, оценки 360°, встречи 1:1, отпуска и больничные других людей в поиск намеренно не входят.
import type { AuthUser } from './auth.js';
import { hasRole, isLead } from './auth.js';
import { urlAllowed } from './access.js';
import { estimateByPhone, FINISHED } from './arizalar/data.js';
import { listDrafts } from './arizalar/drafts.js';
import { brandsOf } from './arizalar/parts.js';
import { phones } from './arizalar/phone.js';
import { arizaPool } from './arizalar/pool.js';
import { UserError } from './arizalar/errors.js';
import { q } from './db.js';
import { queueScopeSql } from './modules/questions.js';
import { hmVacIds } from './modules/hire.js';
import { catalogFor } from './training-assign.js';

const esc = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
/** Каждое слово запроса должно встретиться, порядок не важен: «Жахонгир Абдуллаев» находит «АБДУЛЛАЕВ ЖАХОНГИР». cols — выражение SQL, from — номер первого параметра. */
export const wordsOf = (query: string): string[] => query.split(/\s+/).filter(Boolean).slice(0, 6).map(esc);
export const allWords = (cols: string, words: string[], from: number) => words.map((_, i) => `(${cols}) ILIKE $${i + from}`).join(' AND ') || 'false';

/** Номер из запроса: «12345», «№ 12345», «заявка 12345», «+998 90 111-22-33»; null — в запросе не только номер. */
export function numberIn(query: string): string | null {
  const s = query.trim().replace(/^(?:№|#|id|заявк\p{L}*|ariza\p{L}*)[\s:№#]*/iu, '');
  return /^\+?[\d\s()-]+$/.test(s) ? s.replace(/\D/g, '') || null : null;
}

export interface FoundRequest { id: string; status: string; brand: string; product: string; filial: string }
const DETAILS = ['admin', 'senior', 'supervisor', 'operator', 'manager'];   // те же роли, что у GET /api/ariza/requests/:id
/** Заявки по номеру (целиком или по первым цифрам) и по телефону клиента. Бренд-менеджер находит только открытые заявки своих брендов. */
async function requests(u: AuthUser, query: string): Promise<FoundRequest[]> {
  const role = u.arizalar_role, no = numberIn(query), full = !!role && DETAILS.includes(role);
  if (!no || no.length < 3 || no.length > 15 || !(full || role === 'brand')) return [];
  const pool = arizaPool();
  // первые цифры номера → диапазоны чисел: поиск идёт по первичному ключу, а не перебором всей истории
  const from: string[] = [], to: string[] = [];
  if (!no.startsWith('0')) for (let k = 0; no.length + k <= 10; k++) { const p = 10n ** BigInt(k), a = BigInt(no) * p; from.push(String(a)); to.push(String(a + p - 1n)); }
  if (!from.length && !no.startsWith('0')) { from.push(no); to.push(no); }
  const rows: FoundRequest[] = !from.length ? [] : (await pool.query(
    `SELECT x.id, x.status, x.brand, x.product, x.filial FROM (
       SELECT DISTINCT ON (h.request_id) h.request_id, h.request_id::text AS id, h.status, h.brand_id, b.name AS brand, b.active, h.product, h.filial
         FROM unnest($1::bigint[], $2::bigint[]) r(a, z) JOIN history h ON h.request_id BETWEEN r.a AND r.z JOIN brands b ON b.id=h.brand_id
        ORDER BY h.request_id, h.day DESC) x
      WHERE $3::int[] IS NULL OR (x.brand_id = ANY($3) AND x.active AND x.status <> ALL($4))
      ORDER BY length(x.id), x.request_id DESC LIMIT 6`, [from, to, full ? null : await brandsOf(pool, { id: u.id, role }), FINISHED])).rows;
  if (full && phones(no).length && (no.length === 9 || (no.length === 12 && no.startsWith('998')))) {
    // «не найдено» и «поиск по телефону не настроен» — не ошибка поиска
    const r = await estimateByPhone(pool, no).catch((e: unknown) => { if (e instanceof UserError) return { rows: [] }; throw e; });
    for (const x of r.rows as FoundRequest[]) if (!rows.some((y) => y.id === x.id)) rows.push({ id: x.id, status: x.status, brand: x.brand, product: x.product, filial: x.filial });
  }
  return rows;
}
/** «Запросы в работе» DCRM: те же роли и тот же поиск, что на странице «В процессе». */
async function drafts(u: AuthUser, query: string) {
  if (!['admin', 'senior'].includes(u.arizalar_role ?? '') || query.length < 3) return [];
  return (await listDrafts(arizaPool(), { q: numberIn(query) ?? query })).rows.slice(0, 5).map((d) => ({ id: String(d.id), status: d.status, brand: d.brand, model: d.model, group: d.group }));
}

const vacancies = async (u: AuthUser, w: string[]) => {
  if (!isLead(u) && !hasRole(u, 'hr', 'recruiter')) return [];
  const ids = hasRole(u, 'hr', 'recruiter') ? null : await hmVacIds(u);
  return (await q(`SELECT id,title,state FROM hire_vacancies WHERE ($1::int[] IS NULL OR id = ANY($1)) AND ${allWords('title', w, 2)} ORDER BY (state='closed'), id DESC LIMIT 5`, [ids, ...w])).rows;
};
async function courses(u: AuthUser, w: string[]) {
  const cat = await catalogFor(u.id);
  return (await q(
    `SELECT c.id,c.title_ru,c.title_uz FROM courses c WHERE c.active AND c.status='published'
        AND (c.id = ANY($2::int[]) OR EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=$1))
        AND ${allWords("c.title_ru||' '||c.title_uz||' '||c.descr_ru||' '||c.descr_uz", w, 3)} ORDER BY c.id DESC LIMIT 5`, [u.id, cat, ...w])).rows;
}
/** Вопросы: свои — каждому, очередь ветки — руководителю, все — администратору. Автор анонимного вопроса не показывается. */
async function questions(u: AuthUser, w: string[]) {
  const s = isLead(u) || hasRole(u, 'admin') ? queueScopeSql(u) : { sql: 'FALSE', params: [] as unknown[] }, n = s.params.length;
  return (await q(
    `SELECT o.id::int AS id,left(o.body,140) AS body,o.status,(${s.sql}) AS queue FROM open_questions o
      WHERE (${s.sql} OR o.user_id=$${n + 1}) AND ${allWords("o.body||' '||COALESCE(o.answer,'')", w, n + 2)} ORDER BY o.id DESC LIMIT 5`, [...s.params, u.id, ...w])).rows;
}

/** Разделы портала, которых не было в прежнем поиске. */
export async function searchMore(u: AuthUser, query: string) {
  const w = wordsOf(query), may = (url: string) => urlAllowed(url, u.sections, u.roles), none = Promise.resolve([] as any[]);
  const lesson = may('/api/training/lessons');
  const [ariza, draft, tasks, posts, nodes, crs, lessons, vac, qs] = await Promise.all([
    requests(u, query), drafts(u, query),
    !may('/api/tasks') ? none : q(`SELECT id,title,to_char(due,'YYYY-MM-DD') AS due,done_at FROM tasks WHERE user_id=$1 AND (done_at IS NULL OR done_at > now() - interval '14 days') AND ${allWords("title||' '||note", w, 2)} ORDER BY (done_at IS NOT NULL), id DESC LIMIT 5`, [u.id, ...w]).then((r) => r.rows),
    !may('/api/feed') ? none : q(`SELECT p.id,left(p.body,140) AS body,p.created_at,a.name AS author FROM posts p JOIN users a ON a.id=p.user_id WHERE ${allWords('p.body', w, 1)} ORDER BY p.id DESC LIMIT 5`, w).then((r) => r.rows),
    q(`SELECT n.id,n.name_ru,n.name_uz,h.name AS head FROM org_nodes n LEFT JOIN users h ON h.id=n.head_user_id WHERE NOT n.archived AND (n.kind<>'external' OR $1::boolean) AND ${allWords("n.name_ru||' '||n.name_uz", w, 2)} ORDER BY n.sort,n.id LIMIT 5`, [u.roles.includes('admin'), ...w]).then((r) => r.rows),
    lesson ? courses(u, w) : none,
    !lesson ? none : q(
      `SELECT l.id,l.title_ru,l.title_uz,c.title_ru AS c_ru,c.title_uz AS c_uz FROM lessons l JOIN courses c ON c.id=l.course_id AND c.active AND c.status='published' JOIN enrollments e ON e.course_id=c.id AND e.user_id=$1
        WHERE l.active AND ${allWords("l.title_ru||' '||l.title_uz||' '||l.body_ru||' '||l.body_uz", w, 2)} ORDER BY l.day,l.sort,l.id LIMIT 5`, [u.id, ...w]).then((r) => r.rows),
    vacancies(u, w), questions(u, w),
  ]);
  return { ariza, drafts: draft, tasks, posts, nodes, courses: crs, lessons, vacancies: vac, questions: qs };
}
