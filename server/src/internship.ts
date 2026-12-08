// Стажировка: единая точка входа. Стажёр (employment='intern') с момента оформления идёт по одной цепочке:
//   оформлен → обучение (план курса, отсчёт с даты выхода) → рекомендация → допуск на линию → испытательный срок → штат.
// Наставник стажёра — супервайзер (роль manager, не руководитель отдела), во главе группы которого стажёр стоит в оргструктуре: тот же человек, что и руководитель.
// Любой путь появления стажёра (найм, карточка в админке, импорт из Excel, восстановление, первый вход) зовёт startInternship — она идемпотентна.
import { q } from './db.js';
import { chainOf, orgNodes, subtreeIds, type OrgNode } from './org-core.js';
import { notify } from './notify.js';
import { tzDate } from './settings.js';
import { hasMeetings } from './training-stages.js';

const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;   // 1 = пн … 7 = вс
/** Супервайзер: роль manager без роли head. */
const SUPERVISOR_SQL = (id: string) => `EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=${id} AND r.role='manager') AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=${id} AND r.role='head')`;
const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Выходные стажёра для плана: из его графика; если график не задан — воскресенье (план «7 рабочих дней»). */
const offDays = (daysOff: number[] | null | undefined) => (daysOff?.length ? daysOff : [7]);

/** Дата n-го рабочего дня плана (n = 1 — день выхода или ближайший рабочий после него). */
export function planDate(start: string, n: number, daysOff?: number[] | null): string {
  const off = offDays(daysOff);
  let d = start, k = 0;
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) if (!off.includes(isoDow(d)) && ++k === n) return d;
  return d;
}
/** Какой по счёту рабочий день плана сегодня (0 — обучение ещё не началось). */
export function planDayOn(start: string, today: string, daysOff?: number[] | null): number {
  if (today < start) return 0;
  const off = offDays(daysOff);
  let k = 0;
  for (let d = start, i = 0; d <= today && i < 400; d = addDays(d, 1), i++) if (!off.includes(isoDow(d))) k++;
  return Math.max(k, 1);
}

/** Активные супервайзеры среди глав узлов: роль manager без роли head (руководитель отдела — не супервайзер). */
async function supervisorHeads(all: OrgNode[]): Promise<Set<number>> {
  const heads = [...new Set(all.filter((n) => !n.archived && n.head_user_id).map((n) => n.head_user_id!))];
  if (!heads.length) return new Set();
  const r = await q(`SELECT u.id FROM users u WHERE u.active AND u.id=ANY($1::int[]) AND ${SUPERVISOR_SQL('u.id')}`, [heads]);
  return new Set(r.rows.map((x) => x.id as number));
}

export interface SupervisorGroup { node_id: number; supervisor_id: number; supervisor: string; name_ru: string; name_uz: string; interns: number; members: number }
/** Группы супервайзеров в ветке узла (или сам узел, если это группа) с нагрузкой: сколько в группе стажёров и всего людей. */
export async function supervisorGroups(nodeId: number | null): Promise<SupervisorGroup[]> {
  const all = await orgNodes();
  const node = all.find((n) => n.id === nodeId && !n.archived);
  if (!node) return [];
  const sv = await supervisorHeads(all);
  // узел внутри группы супервайзера (или сама группа) — выбора нет
  const own = [...chainOf(all, node.id)].reverse().find((n) => (n.kind === 'group' || n.kind === 'subdept') && n.head_user_id && sv.has(n.head_user_id));
  const cand = own ? [own] : subtreeIds(all, node.id).map((id) => all.find((n) => n.id === id)!)
    .filter((n) => !n.archived && n.kind === 'group' && n.head_user_id && sv.has(n.head_user_id));
  if (!cand.length) return [];
  const load = (await q(
    `SELECT n.id, u.name AS supervisor,
            (SELECT count(*) FROM users x WHERE x.node_id=n.id AND x.active AND x.employment='intern')::int AS interns,
            (SELECT count(*) FROM users x WHERE x.node_id=n.id AND x.active)::int AS members
       FROM org_nodes n JOIN users u ON u.id=n.head_user_id WHERE n.id=ANY($1::int[])`, [cand.map((n) => n.id)])).rows;
  const by = new Map(load.map((x) => [x.id as number, x]));
  return cand.map((n) => ({ node_id: n.id, supervisor_id: n.head_user_id!, supervisor: by.get(n.id)?.supervisor ?? '', name_ru: n.name_ru, name_uz: n.name_uz,
    interns: by.get(n.id)?.interns ?? 0, members: by.get(n.id)?.members ?? 0 }))
    .sort((a, b) => a.interns - b.interns || a.members - b.members || a.node_id - b.node_id);
}
/** Куда поставить стажёра, выбранного в узел: в группу наименее загруженного супервайзера ветки; нет супервайзеров — в сам узел. */
export async function internNode(nodeId: number): Promise<number> {
  return (await supervisorGroups(nodeId))[0]?.node_id ?? nodeId;
}

const COURSE_SQL = 'SELECT id FROM courses WHERE is_default AND active ORDER BY id LIMIT 1';

export interface InternshipResult { enrollment_id: number; course_id: number; mentor_id: number | null; mentor: string | null; supervisor: boolean; starts_on: string; created: boolean }
/**
 * Начинает стажировку: запись на курс (выбранный или курс по умолчанию) с отсчётом от даты выхода, наставник — супервайзер (руководитель по структуре).
 * Уже записан — запись не дублируется, только подставляется недостающий наставник.
 * silent: без уведомлений и задач (импорт; перенос старых данных при запуске сервера). log: журнал и при silent (импорт).
 */
export async function startInternship(userId: number, o: { courseId?: number | null; start?: string | null; by?: number | null; silent?: boolean; log?: boolean } = {}): Promise<InternshipResult | null> {
  const u = (await q(`SELECT id,name,lang,manager_id,employment,active,to_char(hired_at,'YYYY-MM-DD') AS hired FROM users WHERE id=$1`, [userId])).rows[0];
  if (!u?.active || u.employment !== 'intern') return null;
  const courseId = (o.courseId && (await q('SELECT id FROM courses WHERE id=$1 AND active', [o.courseId])).rows[0]?.id) || (await q(COURSE_SQL)).rows[0]?.id;
  if (!courseId) return null;
  const start = isDay(o.start) ? o.start : u.hired || tzDate();
  const mgr = u.manager_id as number | null;
  const supervisor = !!mgr && (await q(`SELECT 1 WHERE ${SUPERVISOR_SQL('$1::int')}`, [mgr])).rows.length > 0;

  const ins = await q(
    `INSERT INTO enrollments(user_id,course_id,mentor_id,started_at) VALUES($1,$2,$3,($4::date)::timestamptz)
     ON CONFLICT (user_id,course_id) DO NOTHING RETURNING id`, [userId, courseId, mgr, start]);
  // снова стажёр (после перевода в штат или увольнения): прежняя стажировка закрыта — начинается заново с новой даты,
  // прежний допуск снимается; пройденные уроки остаются пройденными
  const reopened = !ins.rows.length && (await q(
    `UPDATE enrollments SET closed_at=NULL, cleared_at=NULL, cleared_by=NULL, clearance_reason=NULL, ready_at=NULL, recommended_at=NULL, recommended_by=NULL,
            started_at=($4::date)::timestamptz, mentor_id=$3
      WHERE user_id=$1 AND course_id=$2 AND closed_at IS NOT NULL RETURNING id`, [userId, courseId, mgr, start])).rows.length > 0;
  if (reopened) await q('DELETE FROM course_event_log WHERE enrollment_id=(SELECT id FROM enrollments WHERE user_id=$1 AND course_id=$2)', [userId, courseId]);
  const created = ins.rows.length > 0 || reopened;
  if (!created) await q(`UPDATE enrollments SET mentor_id=$3 WHERE user_id=$1 AND course_id=$2 AND mentor_id IS NULL AND cleared_at IS NULL`, [userId, courseId, mgr]);
  const en = (await q(`SELECT e.id,e.mentor_id,m.name AS mentor,to_char(e.started_at,'YYYY-MM-DD') AS starts_on FROM enrollments e LEFT JOIN users m ON m.id=e.mentor_id
                        WHERE e.user_id=$1 AND e.course_id=$2`, [userId, courseId])).rows[0];
  const res: InternshipResult = { enrollment_id: en.id, course_id: courseId, mentor_id: en.mentor_id, mentor: en.mentor, supervisor, starts_on: en.starts_on, created };
  if (!created) return res;
  // журнал пишется всегда, кроме переноса старых данных (silent без log); уведомления и задачи — только не «тихо»
  if (!o.silent || o.log) await q('INSERT INTO employment_log(user_id,event,data,by_user) VALUES($1,$2,$3,$4)',
    [userId, 'internship_start', JSON.stringify({ course_id: courseId, mentor_id: mgr, starts_on: start }), o.by ?? null]);
  if (o.silent) return res;
  const task = (to: number, title: string, due: string) => q('INSERT INTO tasks(user_id,title,note,due,created_by) VALUES($1,$2,$3,$4,$5)', [to, title, 'Стажировка', due, o.by ?? null]);
  if (mgr && supervisor && (await hasMeetings(courseId))) {
    // встречи 1:1 ставит сопровождение курса (training-stages) в свой день
    await notify([mgr], 'training', `Новый стажёр: ${u.name}`, `Вы наставник. Обучение начинается ${ddmm(start)}.`, '#/team/newbies');
  } else if (mgr && supervisor) {
    await task(mgr, `Стажёр ${u.name}: знакомство и первый день`, start);
    // дни — по длине программы: середина и последний день
    const last = Number((await q('SELECT max(day) AS d FROM lessons WHERE course_id=$1', [courseId])).rows[0]?.d) || 7, mid = Math.ceil(last / 2);
    await task(mgr, `Стажёр ${u.name}: промежуточная проверка (${mid}-й день)`, planDate(start, mid));
    await task(mgr, `Стажёр ${u.name}: решение о допуске на линию`, planDate(start, last));
    await notify([mgr], 'training', `Новый стажёр: ${u.name}`, `Вы наставник. Обучение начинается ${ddmm(start)}.`, '#/team/newbies');
  } else if (mgr) {
    // в ветке нет супервайзера: пока наставник — руководитель, ему задача найти супервайзера
    await task(mgr, `Назначьте супервайзера стажёру: ${u.name}`, start);
    await notify([mgr], 'training', `Стажёру ${u.name} нужен супервайзер`, 'В подразделении нет супервайзера — пока наставник вы.', '#/team/newbies');
  }
  await notify([userId], 'training', u.lang === 'uz' ? 'Xush kelibsiz! Stajirovka boshlandi' : 'Добро пожаловать! Стажировка началась',
    u.lang === 'uz' ? `O‘qish ${ddmm(start)} kuni boshlanadi.${en.mentor ? ` Murabbiyingiz: ${en.mentor}.` : ''}` : `Обучение начинается ${ddmm(start)}.${en.mentor ? ` Ваш наставник: ${en.mentor}.` : ''}`, '#/training');
  return res;
}

/** При запуске: стажёры без записи на курс записываются (отсчёт — с даты приёма), без наставника — получают руководителя. Тихо, без уведомлений. */
export async function backfillInternships(): Promise<number> {
  const r = await q(`SELECT u.id FROM users u WHERE u.active AND u.employment='intern' AND NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.user_id=u.id)`);
  let n = 0;
  for (const x of r.rows) if ((await startInternship(x.id, { silent: true }))?.created) n++;
  await q(`UPDATE enrollments e SET mentor_id=u.manager_id FROM users u
            WHERE u.id=e.user_id AND u.active AND u.employment='intern' AND e.cleared_at IS NULL AND e.mentor_id IS NULL AND u.manager_id IS NOT NULL`);
  return n;
}
