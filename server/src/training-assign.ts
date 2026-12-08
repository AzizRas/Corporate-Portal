// Конструктор курса, шаг «Для кого»: кто получает курс, назначение после публикации и автоназначение новым, напоминания о сроке.
// Аудитория — ИЛИ условий (курс получает каждый, кто подходит хотя бы под одно). Курс руководителя отдела — только внутри его ветки (scope_nodes).
// Программу стажёра (курс по умолчанию) сюда не берём: её запись со стартовой датой и наставником делает internship.ts.
import { q } from './db.js';
import { notify } from './notify.js';
import { tzDate } from './settings.js';
import { ALL_ROLES } from './auth.js';

export interface Audience { all?: boolean; interns?: boolean; nodes?: number[]; positions?: string[]; roles?: string[]; users?: number[] }

const ints = (v: unknown, n = 300) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, n) : []);
const texts = (v: unknown, n = 100) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x ?? '').trim().slice(0, 200)).filter(Boolean))].slice(0, n) : []);

/** Нормализует аудиторию из запроса: только известные ключи, роли — из справочника. */
export function cleanAudience(v: unknown): Required<Audience> {
  const a = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    all: a.all === true, interns: a.interns === true, nodes: ints(a.nodes), positions: texts(a.positions),
    roles: texts(a.roles).filter((r) => (ALL_ROLES as string[]).includes(r)), users: ints(a.users, 2000),
  };
}
export const audienceEmpty = (a: Audience) => !a.all && !a.interns && !a.nodes?.length && !a.positions?.length && !a.roles?.length && !a.users?.length;

/** Сотрудники в штате (не уволенные, не служебные, не из внешнего подразделения), подходящие под аудиторию. */
export async function audienceIds(aud: Audience, scope: number[] | null = null): Promise<number[]> {
  const a = cleanAudience(aud);
  if (audienceEmpty(a)) return [];
  const r = await q(
    `WITH RECURSIVE sub AS (SELECT id FROM org_nodes WHERE id = ANY($2::int[]) UNION SELECT n.id FROM org_nodes n JOIN sub s ON n.parent_id=s.id)
     SELECT u.id FROM users u LEFT JOIN org_nodes un ON un.id=u.node_id
      WHERE u.active AND NOT u.is_system AND u.employment<>'dismissed' AND un.kind IS DISTINCT FROM 'external'
        AND ($1 OR ($3 AND u.employment='intern') OR u.node_id IN (SELECT id FROM sub) OR u.position = ANY($4::text[])
             OR EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role = ANY($5::text[])) OR u.id = ANY($6::int[]))
        AND ($7::int[] IS NULL OR u.node_id = ANY($7::int[]))
      ORDER BY u.id`,
    [a.all, a.nodes, a.interns, a.positions, a.roles, a.users, scope]);
  return r.rows.map((x) => x.id);
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Срок для назначенного сегодня: до даты курса или через N дней. */
export const dueOn = (c: { due_date?: string | Date | null; due_days?: number | null }, today = tzDate()): string | null =>
  c.due_date ? (typeof c.due_date === 'string' ? c.due_date.slice(0, 10) : tzDate(c.due_date)) : c.due_days ? addDays(today, c.due_days) : null;

const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

async function notifyEach(ids: number[], build: (l: 'ru' | 'uz') => [string, string], link: string) {
  if (!ids.length) return;
  const rows = (await q('SELECT id,lang FROM users WHERE id=ANY($1::int[]) AND active', [ids])).rows;
  for (const l of ['ru', 'uz'] as const) {
    const to = rows.filter((x) => (x.lang === 'uz' ? 'uz' : 'ru') === l).map((x) => x.id);
    if (to.length) { const [t, b] = build(l); await notify(to, 'training', t, b, link); }
  }
}

/** Записывает на обязательный опубликованный курс всех, кто подходит (или одного onlyUser), и уведомляет новых.
 *  Курс «по желанию» не назначается — он в каталоге. Возвращает id новых участников. */
export async function assignCourse(courseId: number, onlyUser: number | null = null): Promise<number[]> {
  const c = (await q('SELECT * FROM courses WHERE id=$1', [courseId])).rows[0];
  if (!c || c.status !== 'published' || !c.active || !c.required || c.is_default) return [];
  let ids = (await audienceIds(c.audience, c.scope_nodes)).filter((x) => x !== c.created_by);   // автор курса сам его не получает
  if (onlyUser) ids = ids.filter((x) => x === onlyUser);
  if (!ids.length) return [];
  const due = dueOn(c);
  const added = (await q(
    `INSERT INTO enrollments(user_id,course_id,due_on,source) SELECT x,$2,$3::date,'auto' FROM unnest($1::int[]) x
     ON CONFLICT (user_id,course_id) DO NOTHING RETURNING user_id`, [ids, courseId, due])).rows.map((x) => x.user_id as number);
  await notifyEach(added, (l) => [
    l === 'uz' ? `Sizga kurs tayinlandi: «${c.title_uz || c.title_ru}»` : `Вам назначен курс «${c.title_ru}»`,
    due ? (l === 'uz' ? `Muddat — ${ddmm(due)} gacha.` : `Пройти до ${ddmm(due)}.`) : (l === 'uz' ? 'Kurs «O‘qish» bo‘limida.' : 'Курс — в разделе «Обучение».'),
  ], `#/training/course/${courseId}`);
  return added;
}

/** Автоназначение: опубликованные обязательные курсы с флагом «назначать новым» — всем подходящим (или одному сотруднику). */
export async function syncAssignments(onlyUser: number | null = null): Promise<number> {
  const cs = (await q(`SELECT id FROM courses WHERE status='published' AND active AND required AND auto_assign AND NOT is_default ORDER BY id`)).rows;
  let n = 0;
  for (const c of cs) n += (await assignCourse(c.id, onlyUser)).length;
  return n;
}

/** Курсы «по желанию», доступные сотруднику в каталоге (подходит под аудиторию и ещё не записан). */
export async function catalogFor(userId: number): Promise<number[]> {
  const cs = (await q(
    `SELECT c.id,c.audience,c.scope_nodes FROM courses c WHERE c.status='published' AND c.active AND NOT c.required AND NOT c.is_default
        AND NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=$1) ORDER BY c.published_at DESC NULLS LAST, c.id DESC`, [userId])).rows;
  const out: number[] = [];
  for (const c of cs) if ((await audienceIds(c.audience, c.scope_nodes)).includes(userId)) out.push(c.id);
  return out;
}

/** Напоминания о сроке обязательного курса: за 3 дня, в день срока и после (сотруднику и его руководителю). Раз на каждый шаг. */
export async function dueReminders(today = tzDate()): Promise<number> {
  const rows = (await q(
    `SELECT e.id,e.user_id,e.course_id,to_char(e.due_on,'YYYY-MM-DD') AS due,e.reminded,c.title_ru,c.title_uz,u.manager_id,u.name
       FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.status='published' AND c.active AND NOT c.is_default
       JOIN users u ON u.id=e.user_id AND u.active
      WHERE e.due_on IS NOT NULL AND e.due_on <= $1::date + 3 AND e.reminded IS DISTINCT FROM 'late'
        AND (SELECT count(*) FROM lessons l WHERE l.course_id=e.course_id AND l.active) >
            (SELECT count(*) FROM lesson_progress p JOIN lessons l ON l.id=p.lesson_id AND l.active WHERE p.user_id=e.user_id AND l.course_id=e.course_id AND p.status='done')`, [today])).rows;
  let n = 0;
  for (const r of rows) {
    const step = r.due < today ? 'late' : r.due === today ? 'today' : 'soon';
    if (r.reminded === step || (step === 'soon' && r.reminded)) continue;
    await q('UPDATE enrollments SET reminded=$2 WHERE id=$1', [r.id, step]);
    const link = `#/training/course/${r.course_id}`;
    await notifyEach([r.user_id], (l) => {
      const t = l === 'uz' ? (r.title_uz || r.title_ru) : r.title_ru;
      if (step === 'late') return [l === 'uz' ? `Kurs muddati o‘tdi: «${t}»` : `Срок курса прошёл: «${t}»`, l === 'uz' ? `Muddat ${ddmm(r.due)} edi. Kursni tugating.` : `Срок был ${ddmm(r.due)}. Завершите курс.`];
      if (step === 'today') return [l === 'uz' ? `Bugun kurs muddati: «${t}»` : `Сегодня срок курса «${t}»`, l === 'uz' ? 'Kursni bugun tugating.' : 'Завершите курс сегодня.'];
      return [l === 'uz' ? `Kurs muddati yaqin: «${t}»` : `Скоро срок курса «${t}»`, l === 'uz' ? `${ddmm(r.due)} gacha tugating.` : `Завершите до ${ddmm(r.due)}.`];
    }, link);
    if (step === 'late' && r.manager_id && r.manager_id !== r.user_id)
      await notifyEach([r.manager_id], (l) => [l === 'uz' ? `${r.name}: kurs muddati o‘tdi` : `${r.name}: срок курса прошёл`, l === 'uz' ? `«${r.title_uz || r.title_ru}» — ${ddmm(r.due)} gacha edi.` : `«${r.title_ru}» — до ${ddmm(r.due)}.`], `#/training/team/${r.user_id}`);
    n++;
  }
  return n;
}
