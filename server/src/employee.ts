/**
 * Один путь создания сотрудника: оформление из найма, «Новый сотрудник» у админа и оба импорта из Excel.
 * Везде одинаково: учётная запись и роли, узел структуры, отдел и руководитель, чат-группы, запись «Принят» в журнале,
 * испытательный срок, стажировка (стажёр) или курс (штат). Разница только в том, что импорт — «тихий»:
 * без уведомлений и задач (люди уже работают), но журнал и стажировка — как у всех.
 */
import type { PoolClient } from 'pg';
import { q, tx } from './db.js';
import { hashPasswordAsync } from './security.js';
import { simplePassword } from './modules/users.js';
import { schedulePolicy } from './modules/schedule.js';
import { tzDate } from './settings.js';
import { dropPanelCache } from './panel-cache.js';
import { logEmployment, membershipChanged, placeUser, syncManager, syncUserDept } from './org-core.js';
import { savePassport, type Passport } from './passport.js';
import { startInternship, type InternshipResult } from './internship.js';
import { notify } from './notify.js';

const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
/** Дата рождения: существующий день с 1900 года по сегодня — год 2222 или 31 февраля не принимаем. */
export const isBirthday = (s: unknown): s is string => isDay(s) && new Date(s).toISOString().slice(0, 10) === s && s >= '1900-01-01' && s <= tzDate();
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const addMonths = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

export type NewEmployee = {
  login: string;
  name: string;
  password?: string;            // нет — сгенерируем простой временный
  pass_hash?: string;           // посчитан заранее (пачка импорта)
  position?: string;
  position_code?: string;
  node_id?: number | null;
  dept_id?: number | null;
  manager_id?: number | null;   // только подсказка для размещения без узла: руководитель всё равно берётся из структуры
  employment?: 'intern' | 'staff';
  roles: string[];
  lang?: string;
  phone?: string | null;
  tab_number?: string | null;
  hired_at?: string | null;     // дата выхода; не задана — сегодня; null — неизвестна (импорт уже работающих)
  birthday?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  /** конец испытательного срока: не задан — 3 месяца от выхода (у штатного), null — без испытательного */
  probation_end?: string | null;
  salary?: number | null;
  salary_note?: string;
  course_id?: number | null;
  passport?: Passport;
};

export type CreateOpts = {
  by: number | null;
  via: 'hire' | 'admin' | 'import' | 'org_import';
  /** импорт: без уведомлений и задач; журнал и стажировка остаются */
  silent?: boolean;
  log?: Record<string, unknown>;
  /** дополнительные шаги в той же транзакции (найм: карточка кандидата) */
  inTx?: (c: PoolClient, id: number) => Promise<void>;
  /** внешняя транзакция (пачка импорта): постобработку вызывающий делает сам через afterCreate */
  client?: PoolClient;
};

export type Created = { id: number; password: string | null; start: string; probation_end: string | null };
export type Finished = Created & { manager_id: number | null; internship: InternshipResult | null };

/** Запись в базу (в транзакции). Отдельно от afterCreate, чтобы пачка импорта шла одной транзакцией. */
export async function insertEmployee(c: PoolClient, e: NewEmployee, o: CreateOpts, pol?: { start: string; end: string }): Promise<Created> {
  const intern = e.employment === 'intern';
  const start = isDay(e.hired_at) ? e.hired_at! : tzDate(), hired = e.hired_at === null ? null : start;
  // испытательный срок — у штатного по умолчанию 3 месяца; у стажёра своя проверка (допуск на линию), срок — только если задан явно
  const probEnd = e.probation_end === null ? null : isDay(e.probation_end) ? e.probation_end! : intern ? null : addMonths(start, 3);
  const password = e.pass_hash ? null : e.password || simplePassword();
  const hash = e.pass_hash ?? (await hashPasswordAsync(password!));
  const p = pol ?? (await schedulePolicy());
  const id = (await c.query(
    `INSERT INTO users(tab_number,login,pass_hash,name,position,position_code,dept_id,manager_id,node_id,employment,lang,phone,hired_at,birthday,
                       shift_start,shift_end,days_off,must_change_password)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15::time,$17::time),COALESCE($16::time,$18::time),'{}',true) RETURNING id`,
    [e.tab_number || null, e.login, hash, e.name.slice(0, 120), (e.position ?? '').slice(0, 120), e.position_code || 'op', e.dept_id || null,
     e.manager_id || null, e.node_id || null, intern ? 'intern' : 'staff', e.lang === 'uz' ? 'uz' : 'ru', e.phone || null, hired,
     isDay(e.birthday) ? e.birthday : null, e.shift_start || null, e.shift_end || null, p.start, p.end])).rows[0].id as number;
  for (const r of new Set(e.roles)) await c.query('INSERT INTO user_roles VALUES($1,$2) ON CONFLICT DO NOTHING', [id, r]);
  if (e.salary != null) await c.query('INSERT INTO employee_compensation(user_id,base_salary,effective_from,note,created_by) VALUES($1,$2,$3,$4,$5)', [id, e.salary, start, e.salary_note ?? '', o.by]);
  if (probEnd) await c.query('INSERT INTO probations(user_id,starts_on,ends_on) VALUES($1,$2,$3)', [id, start, probEnd]);
  if (e.passport) await savePassport(c, id, e.passport, o.by);
  if (o.inTx) await o.inTx(c, id);
  return { id, password, start, probation_end: probEnd };
}

/** После записи: структура, руководитель, чаты, журнал, обучение; не «тихо» — задачи руководителю и уведомление. */
export async function afterCreate(cr: Created, e: NewEmployee, o: CreateOpts): Promise<Finished> {
  const { id, start } = cr, intern = e.employment === 'intern';
  await placeUser(id); await syncUserDept(id); await syncManager(id); await membershipChanged(id);
  await logEmployment(id, 'hired', { via: o.via, intern, ...(o.log ?? {}) }, o.by);
  const course = Number(e.course_id) || null;
  const internship = intern ? await startInternship(id, { courseId: course, start, by: o.by, silent: o.silent, log: true }) : null;
  if (!intern && course) await q(`INSERT INTO enrollments(user_id,course_id,started_at) VALUES($1,$2,($3::date)::timestamptz) ON CONFLICT (user_id,course_id) DO NOTHING`, [id, course, start]);
  const mgr = ((await q('SELECT manager_id FROM users WHERE id=$1', [id])).rows[0]?.manager_id ?? null) as number | null;
  if (!o.silent && mgr) {
    const note = `${e.name} — ${e.position ?? ''}`;
    const t = (title: string, due: string) => q('INSERT INTO tasks(user_id,title,note,due,created_by) VALUES($1,$2,$3,$4,$5)', [mgr, title, note, due, o.by]);
    if (!internship?.created) await t(`Встретить нового сотрудника: ${e.name}`, start);   // у стажёра первый день — в задачах стажировки
    await t(`Беседа 1:1 через неделю: ${e.name}`, addDays(start, 7));
    if (cr.probation_end) { await t(`Испытательный срок, 30 дней: ${e.name}`, addDays(start, 30)); await t(`Итог испытательного срока: ${e.name}`, addDays(cr.probation_end, -7)); }
    // наставник стажёра уже получил своё «Новый стажёр» (internship.ts)
    if (mgr !== o.by && !(internship?.created && internship.mentor_id === mgr))
      await notify([mgr], 'org', `Новый сотрудник: ${e.name}`, `${e.position ?? ''}, выход ${ddmmyyyy(start)}`, `#/team/${id}`);
    dropPanelCache();
  }
  return { ...cr, manager_id: mgr, internship };
}

/** Создать одного сотрудника целиком. */
export async function createEmployee(e: NewEmployee, o: CreateOpts): Promise<Finished> {
  const cr = o.client ? await insertEmployee(o.client, e, o) : await tx((c) => insertEmployee(c, e, o));
  return afterCreate(cr, e, o);
}

/** Стажёр допущен на линию или переведён в штат: руководителю — договориться о еженедельном выходном (один раз). */
export async function dayOffTask(userId: number, by: number | null): Promise<void> {
  const u = (await q('SELECT name, manager_id FROM users WHERE id=$1 AND active', [userId])).rows[0];
  if (!u?.manager_id) return;
  const title = `Согласуйте с ${u.name} еженедельный выходной`;
  if ((await q('SELECT 1 FROM tasks WHERE user_id=$1 AND title=$2', [u.manager_id, title])).rows.length) return;
  await q('INSERT INTO tasks(user_id,title,note,due,created_by) VALUES($1,$2,$3,$4,$5)', [u.manager_id, title, 'Один выходной в неделю — по договорённости с сотрудником; отметьте его в графике.', addDays(tzDate(), 3), by]);
}
