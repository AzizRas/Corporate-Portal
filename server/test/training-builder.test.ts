// Запуск: cd server && npx tsx --test test/training-builder.test.ts (нужен PostgreSQL; БД portal_test_tbuilder пересоздаётся)
// Конструктор курса: черновик → публикация, «для кого», ветка руководителя, автоназначение, каталог, срок и напоминания.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_tbuilder`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-tbuilder';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let A: typeof import('../src/training-assign.js');
let createUser: typeof import('../src/seed.js').createUser;
let tzDate: () => string;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_tbuilder WITH (FORCE)');
  await createDb(admin, 'portal_test_tbuilder');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  createUser = seed.createUser;
  A = await import('../src/training-assign.js');
  tzDate = (await import('../src/settings.js')).tzDate;
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const get = (who: any, url: string) => app.inject({ method: 'GET', url, ...who });
const send = (who: any, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query(`SELECT id FROM users WHERE login=$1`, [l])).rows[0].id as number;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const B = '/api/admin/training/builder';

test('права: курс создают администратор и руководитель отдела; руководитель видит только свою ветку', async () => {
  const hr = await login('hr'), op1 = await login('op1'), head = await login('head'), adm = await login('admin', 'admin-test-1');
  assert.equal((await get(hr, `${B}/options`)).statusCode, 403, 'HR курсы не создаёт');
  assert.equal((await get(op1, `${B}/options`)).statusCode, 403);
  assert.equal((await send(hr, 'POST', `${B}/courses`, { title_ru: 'x' })).statusCode, 403);
  const ho = (await get(head, `${B}/options`)).json(), ao = (await get(adm, `${B}/options`)).json();
  assert.equal(ho.admin, false); assert.equal(ao.admin, true);
  assert.ok(ho.people.some((p: any) => p.id === 0) === false);
  const hrId = await uid('hr');
  assert.ok(!ho.people.some((p: any) => p.id === hrId), 'HR из другого отдела — не в ветке руководителя');
  assert.ok(ao.people.some((p: any) => p.id === hrId));
  assert.ok(ho.nodes.length < ao.nodes.length);
  assert.ok(ho.positions.includes('Старший оператор'));
});

test('черновик → публикация: проверка, «для кого», назначение со сроком и уведомление', async () => {
  const head = await login('head'), op1 = await login('op1'), dilW = await login('dilnoza');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Защита данных', icon: 'lock', color: 'red' })).json().course;
  assert.equal(c.status, 'draft'); assert.equal(c.icon, 'lock');
  // черновик не виден сотрудникам
  assert.equal((await get(op1, `/api/training/courses/${c.id}`)).statusCode, 404);
  assert.equal((await get(head, `/api/training/courses/${c.id}`)).json().preview, true, 'автор смотрит «как увидит сотрудник»');
  // нечего публиковать
  const p0 = await send(head, 'POST', `${B}/courses/${c.id}/publish`);
  assert.equal(p0.statusCode, 409);
  assert.deepEqual(p0.json().problems.sort(), ['audience', 'lessons']);
  // «Все сотрудники» — только администратор
  assert.equal((await send(head, 'PUT', `${B}/courses/${c.id}`, { audience: { all: true } })).statusCode, 400);
  // старшие операторы + роль hr: HR вне ветки руководителя — не получит
  const r = await send(head, 'PUT', `${B}/courses/${c.id}`, { audience: { positions: ['Старший оператор'], roles: ['hr', 'nope'] }, required: true, due_days: 14, auto_assign: true });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().course.audience.roles, ['hr'], 'неизвестная роль отброшена');
  assert.equal(r.json().added, 0, 'черновик никому не назначается');
  const prev = (await send(head, 'POST', `${B}/audience`, { audience: { positions: ['Старший оператор'], roles: ['hr'] } })).json();
  assert.deepEqual(prev.people.map((p: any) => p.id), [await uid('dilnoza')]);
  const self = (await send(head, 'POST', `${B}/audience`, { audience: { positions: ['Руководитель отдела'] } })).json();
  assert.equal(self.count, 0, 'автор курса сам его не получает');
  // урок и пустой тест
  const les = (await send(head, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { day: 1, kind: 'read', title_ru: 'Что такое ПДн', body_ru: 'Текст' })).json().lesson;
  const qz = (await send(head, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { day: 1, kind: 'quiz', title_ru: 'Тест', ask: 1 })).json().lesson;
  assert.deepEqual((await send(head, 'POST', `${B}/courses/${c.id}/publish`)).json().problems, ['empty_test']);
  await send(head, 'PATCH', `/api/admin/training/lessons/${qz.id}`, { quiz: [{ q_ru: 'Можно?', o_ru: ['да', 'нет'], a: 1 }, { q_ru: 'А так?', o_ru: ['да', 'нет'], a: 0 }], ask: 1 });
  assert.equal((await pool.query('SELECT ask FROM lessons WHERE id=$1', [qz.id])).rows[0].ask, 1, 'вопросов в попытке сохраняется');
  const chk = (await get(head, `${B}/courses/${c.id}/check`)).json();
  assert.deepEqual(chk.problems, []); assert.equal(chk.audience, 1); assert.equal(chk.lessons, 2); assert.equal(chk.questions, 2);
  // публикация: Дилноза записана со сроком через 14 дней и уведомлена
  const pub = await send(head, 'POST', `${B}/courses/${c.id}/publish`);
  assert.equal(pub.statusCode, 200); assert.equal(pub.json().added, 1);
  const dil = await uid('dilnoza');
  const en = (await pool.query(`SELECT to_char(due_on,'YYYY-MM-DD') due,source FROM enrollments WHERE user_id=$1 AND course_id=$2`, [dil, c.id])).rows[0];
  assert.equal(en.due, addDays(tzDate(), 14)); assert.equal(en.source, 'auto');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND link=$2`, [dil, `#/training/course/${c.id}`])).rows[0].n, 1);
  // сотрудник: курс в «Обязательно пройти», страница курса с днями; урок открывается
  const my = (await get(dilW, '/api/training/courses')).json();
  const req = my.required.find((x: any) => x.id === c.id);
  assert.ok(req); assert.equal(req.due_on, en.due); assert.equal(req.total, 2); assert.equal(req.has_test, true);
  assert.equal((await get(dilW, '/api/training/me')).json().enrolled, false, 'назначенный курс — не план стажёра');
  const page = (await get(dilW, `/api/training/courses/${c.id}`)).json();
  assert.equal(page.enrolled, true); assert.equal(page.days.length, 1); assert.equal(page.next.id, les.id);
  assert.equal((await get(dilW, `/api/training/lessons/${les.id}`)).statusCode, 200);
  // другой сотрудник курс не видит; HR не может править курс руководителя
  assert.equal((await get(op1, `/api/training/courses/${c.id}`)).statusCode, 404);
  // повторная публикация никого не дублирует
  assert.equal((await send(head, 'POST', `${B}/courses/${c.id}/publish`)).json().added, 0);
  // снятие с публикации прячет курс, запись сохраняется
  // чужой курс руководитель не выключает и не удаляет; свой — может
  const def = (await pool.query('SELECT id FROM courses WHERE is_default')).rows[0].id;
  assert.equal((await send(head, 'PATCH', `/api/admin/training/courses/${def}`, { active: false })).statusCode, 403);
  assert.equal((await send(head, 'DELETE', `/api/admin/training/courses/${def}`)).statusCode, 403);
  assert.equal((await send(head, 'PATCH', `/api/admin/training/courses/${c.id}`, { title_uz: 'Ma’lumotlarni himoya qilish' })).statusCode, 200);
  assert.equal((await send(head, 'PATCH', `/api/admin/training/courses/${c.id}`, { is_default: true })).statusCode, 403, 'программу стажёра меняет HR/админ');
  assert.equal((await send(head, 'POST', `${B}/courses/${c.id}/unpublish`)).statusCode, 200);
  assert.ok(!(await get(dilW, '/api/training/courses')).json().required.some((x: any) => x.id === c.id));
  assert.equal((await get(dilW, `/api/training/lessons/${les.id}`)).statusCode, 404, 'урок черновика сотруднику не открыт');
  await send(head, 'POST', `${B}/courses/${c.id}/publish`);
});

test('автоназначение: новый подходящий сотрудник получает курс сам; без флага — нет', async () => {
  const adm = await login('admin', 'admin-test-1');
  const auto = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Для кладовщиков' })).json().course;
  const once = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Разовый для кладовщиков' })).json().course;
  for (const c of [auto, once]) {
    await send(adm, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { day: 1, title_ru: 'Урок' });
    await send(adm, 'PUT', `${B}/courses/${c.id}`, { audience: { positions: ['Кладовщик'] }, due_date: addDays(tzDate(), 30), auto_assign: c === auto });
    assert.equal((await send(adm, 'POST', `${B}/courses/${c.id}/publish`)).json().added, 0, 'кладовщиков пока нет');
  }
  const wid = await createUser({ login: 'wh9', name: 'Новый Кладовщик', roles: ['employee'], password: 'demo12345', dept: 'warehouse', position: 'Кладовщик' });
  await get(await login('wh9'), '/api/training/courses');   // первый заход
  const got = (await pool.query(`SELECT course_id, to_char(due_on,'YYYY-MM-DD') due FROM enrollments WHERE user_id=$1`, [wid])).rows;
  assert.deepEqual(got.map((x) => x.course_id), [auto.id]);
  assert.equal(got[0].due, addDays(tzDate(), 30), 'срок «до даты»');
  assert.equal(await A.syncAssignments(), 0, 'повтор ничего не делает');
});

test('каталог: курс по желанию виден подходящим, запись по кнопке; программа стажёра остаётся главной', async () => {
  const adm = await login('admin', 'admin-test-1'), op1 = await login('op1'), hr = await login('hr');
  const c = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Продажи доп. гарантии' })).json().course;
  await send(adm, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { day: 1, title_ru: 'Урок' });
  await send(adm, 'PUT', `${B}/courses/${c.id}`, { audience: { all: true }, required: false });
  assert.equal((await send(adm, 'POST', `${B}/courses/${c.id}/publish`)).json().added, 0, 'по желанию — не назначается');
  const before = (await get(op1, '/api/training/courses')).json();
  assert.ok(before.catalog.some((x: any) => x.id === c.id));
  assert.equal((await send(op1, 'POST', `/api/training/courses/${c.id}/enroll`)).statusCode, 200);
  assert.equal((await send(op1, 'POST', `/api/training/courses/${c.id}/enroll`)).statusCode, 404, 'уже записан — не в каталоге');
  const after = (await get(op1, '/api/training/courses')).json();
  assert.ok(after.mine.some((x: any) => x.id === c.id)); assert.ok(!after.catalog.some((x: any) => x.id === c.id));
  // «Мой старт» стажёра — по-прежнему программа стажёра, хотя запись на новый курс свежее
  const me = (await get(op1, '/api/training/me')).json();
  assert.equal(me.course.id, (await pool.query('SELECT id FROM courses WHERE is_default')).rows[0].id);
  // HR: обычный сотрудник, тоже видит каталог
  assert.ok((await get(hr, '/api/training/courses')).json().catalog.some((x: any) => x.id === c.id));
});

test('напоминания о сроке: за 3 дня, в день срока, после — и руководителю; без повторов', async () => {
  const today = tzDate();
  const dil = await uid('dilnoza');
  const cid = (await pool.query(`SELECT id FROM courses WHERE title_ru='Защита данных'`)).rows[0].id;
  const cnt = async (u: number) => (await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND kind='training' AND (title ILIKE '%срок%' OR title ILIKE '%muddat%')`, [u])).rows[0].n;
  const mgr = (await pool.query('SELECT manager_id FROM users WHERE id=$1', [dil])).rows[0].manager_id;
  await pool.query('UPDATE enrollments SET due_on=$3, reminded=NULL WHERE user_id=$1 AND course_id=$2', [dil, cid, addDays(today, 3)]);
  const n0 = await cnt(dil);
  assert.ok((await A.dueReminders(today)) >= 1);
  assert.equal(await cnt(dil), n0 + 1);
  await A.dueReminders(today);
  assert.equal(await cnt(dil), n0 + 1, 'без повтора');
  await A.dueReminders(addDays(today, 3));
  assert.equal(await cnt(dil), n0 + 2, 'в день срока');
  const m0 = mgr ? await cnt(mgr) : 0;
  await A.dueReminders(addDays(today, 5));
  assert.equal(await cnt(dil), n0 + 3, 'срок прошёл');
  if (mgr) assert.equal(await cnt(mgr), m0 + 1, 'руководителю — о просрочке');
  await A.dueReminders(addDays(today, 6));
  assert.equal(await cnt(dil), n0 + 3);
});

test('руководитель отдела по структуре (без роли head) создаёт курсы; супервайзер группы — нет', async () => {
  const buh = await uid('buh');
  const node = (await pool.query(`SELECT id FROM org_nodes WHERE kind='dept' AND NOT archived ORDER BY id DESC LIMIT 1`)).rows[0].id;
  await pool.query('UPDATE org_nodes SET head_user_id=$2 WHERE id=$1', [node, buh]);
  (await import('../src/org-core.js')).invalidateOrg();
  const who = await login('buh');
  assert.equal((await get(who, '/api/me')).json().user.dept_head, true);
  assert.equal((await get(who, `${B}/options`)).statusCode, 200);
  const c = (await send(who, 'POST', `${B}/courses`, { title_ru: 'Курс отдела' })).json().course;
  assert.deepEqual(c.scope_nodes.includes(node), true, 'курс ограничен веткой отдела');
  const rustam = await login('rustam');
  assert.equal((await get(rustam, '/api/me')).json().user.dept_head, false);
  assert.equal((await get(rustam, `${B}/options`)).statusCode, 403, 'супервайзер группы курсы не создаёт');
});
