// Запуск: cd server && npx tsx --test test/create-employee.test.ts (нужен PostgreSQL; БД portal_test_employee пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_employee`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-employee';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_employee WITH (FORCE)');
  await createDb(admin, 'portal_test_employee');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  createUser = seed.createUser;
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


const adm = () => login('admin', 'admin-test-1');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
const plusMonths = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const log = async (id: number) => (await pool.query(`SELECT event, data FROM employment_log WHERE user_id=$1 ORDER BY id`, [id])).rows;
const grp = async () => (await pool.query(`SELECT id FROM org_nodes WHERE head_user_id=(SELECT id FROM users WHERE login='rustam')`)).rows[0].id as number;
const tasksOf = async (to: number, name: string) => (await pool.query(`SELECT title FROM tasks WHERE user_id=$1 AND (title LIKE '%' || $2 || '%' OR note LIKE $2 || '%') ORDER BY id`, [to, name])).rows.map((r) => r.title);
const notes = async (to: number, name: string) => (await pool.query(`SELECT title FROM notifications WHERE user_id=$1 AND title LIKE '%' || $2 || '%'`, [to, name])).rows.map((r) => r.title);

/* B2: один путь создания сотрудника — найм, «Новый сотрудник» у админа и оба импорта дают одинаковый результат */

test('«Новый сотрудник» у админа: та же форма, что из найма; штат — «Принят», 3 мес. испытательного, задачи и уведомление руководителю; HR — нет', async () => {
  const a = await adm(), hr = await login('hr');
  assert.equal((await get(hr, '/api/admin/onboard')).statusCode, 403);
  assert.equal((await send(hr, 'POST', '/api/admin/onboard', {})).statusCode, 403);
  const meta = (await get(a, '/api/admin/onboard')).json();
  assert.equal(meta.prefill.employment, 'staff'); assert.equal(meta.prefill.probation_end, plusMonths(meta.prefill.start_date, 3));
  assert.ok(meta.nodes.length && meta.positions.length && Array.isArray(meta.groups));
  const node = await grp(), start = today();
  assert.equal((await send(a, 'POST', '/api/admin/onboard', { name: 'Х', login: 'x', node_id: node })).statusCode, 400);
  const r = await send(a, 'POST', '/api/admin/onboard', { name: 'Новый Штатный', login: 'new.staff', position: 'Оператор', position_code: 'op', node_id: node,
    employment: 'staff', start_date: start, probation_end: plusMonths(start, 3), salary: 5000000 });
  assert.equal(r.statusCode, 200, r.body);
  const res = r.json(), id = res.user_id;
  assert.match(res.password, /^\d{6}$/); assert.ok(res.qr.startsWith('data:image/png')); assert.equal(res.login, 'new.staff');
  assert.equal((await send(a, 'POST', '/api/admin/onboard', { name: 'Дубль', login: 'new.staff', node_id: node })).statusCode, 409);
  const u = (await pool.query(`SELECT employment, manager_id, node_id, must_change_password, to_char(hired_at,'YYYY-MM-DD') h FROM users WHERE id=$1`, [id])).rows[0];
  assert.deepEqual([u.employment, u.manager_id, u.node_id, u.must_change_password, u.h], ['staff', await uid('rustam'), node, true, start]);
  assert.deepEqual((await log(id)).map((x) => [x.event, x.data.via]), [['hired', 'admin']]);
  assert.equal((await pool.query(`SELECT to_char(ends_on,'YYYY-MM-DD') e FROM probations WHERE user_id=$1`, [id])).rows[0].e, plusMonths(start, 3));
  assert.equal(Number((await pool.query(`SELECT base_salary FROM employee_compensation WHERE user_id=$1`, [id])).rows[0].base_salary), 5000000);
  const t = await tasksOf(await uid('rustam'), 'Новый Штатный');
  for (const want of ['Встретить нового сотрудника', 'Беседа 1:1 через неделю', 'Испытательный срок, 30 дней', 'Итог испытательного срока']) assert.ok(t.some((x) => x.startsWith(want)), want);
  assert.deepEqual(await notes(await uid('rustam'), 'Новый Штатный'), ['Новый сотрудник: Новый Штатный']);
  assert.ok((await get(a, '/api/admin/users')).json().users.some((x: any) => x.id === id && x.roles.includes('employee')));
});

test('админ оформляет стажёра: группа супервайзера, стажировка с наставником, журнал; «без испытательного» — срока нет', async () => {
  const a = await adm(), node = await grp();
  const r = (await send(a, 'POST', '/api/admin/onboard', { name: 'Новый Стажёр', login: 'new.intern', position: 'Оператор', position_code: 'op', node_id: node,
    employment: 'intern', start_date: today(), probation_end: null })).json();
  assert.equal(r.mentor.id, await uid('rustam'));
  assert.deepEqual((await log(r.user_id)).map((x) => x.event), ['hired', 'internship_start']);
  assert.equal((await pool.query(`SELECT 1 FROM probations WHERE user_id=$1`, [r.user_id])).rows.length, 0, 'без испытательного');
  assert.deepEqual((await pool.query(`SELECT role FROM user_roles WHERE user_id=$1 ORDER BY role`, [r.user_id])).rows.map((x) => x.role), ['newbie']);
  assert.equal((await pool.query(`SELECT mentor_id FROM enrollments WHERE user_id=$1`, [r.user_id])).rows[0].mentor_id, await uid('rustam'));
});

test('POST /api/admin/users идёт тем же путём; служебная запись — без журнала и испытательного', async () => {
  const a = await adm();
  const r = (await send(a, 'POST', '/api/admin/users', { name: 'Через API', login: 'via.api', position: 'Оператор', node_id: await grp() })).json();
  assert.deepEqual((await log(r.id)).map((x) => [x.event, x.data.via]), [['hired', 'admin']]);
  assert.equal((await pool.query(`SELECT 1 FROM probations WHERE user_id=$1`, [r.id])).rows.length, 1, 'штат — 3 месяца по умолчанию');
  const n = (await send(a, 'POST', '/api/admin/users', { name: 'Без срока', login: 'no.prob', node_id: await grp(), no_probation: true })).json();
  assert.equal((await pool.query(`SELECT 1 FROM probations WHERE user_id=$1`, [n.id])).rows.length, 0);
  const s = (await send(a, 'POST', '/api/admin/users', { name: 'Бот', login: 'bot1', is_system: true, roles: [] })).json();
  assert.deepEqual(await log(s.id), []);
  assert.equal((await pool.query(`SELECT is_system FROM users WHERE id=$1`, [s.id])).rows[0].is_system, true);
});

test('импорт сотрудников из Excel — «тихий»: «Принят» в журнале и узел, но без уведомлений, задач и испытательного; в статистику найма не входит', async () => {
  const a = await adm();
  const before = (await get(a, '/api/hr/analytics')).json().flow.reduce((s: number, f: any) => s + f.hired, 0);
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Лист1');
  ws.addRow(['ФИО', 'Должность', 'Дата приёма']); ws.addRow(['Импортов Тихий', 'Оператор', new Date('2026-03-02')]); ws.addRow(['Импортов Безданных', 'Оператор', null]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer()), b = '----e';
  const body = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="commit"\r\n\r\n1\r\n--${b}\r\nContent-Disposition: form-data; name="dept_id"\r\n\r\n1\r\n--${b}\r\nContent-Disposition: form-data; name="file"; filename="e.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]);
  const res = await app.inject({ method: 'POST', url: '/api/admin/users/import', body, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, ...a });
  assert.equal(res.statusCode, 200, res.body);
  const rows = (await pool.query(`SELECT id, node_id, to_char(hired_at,'YYYY-MM-DD') h FROM users WHERE name LIKE 'Импортов %' ORDER BY name`)).rows;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.h), [null, '2026-03-02'], 'дата приёма неизвестна — не выдумываем');
  for (const r of rows) {
    assert.ok(r.node_id, 'размещён в структуре');
    assert.deepEqual((await log(r.id)).map((x) => [x.event, x.data.via]), [['hired', 'import']]);
    assert.equal((await pool.query(`SELECT 1 FROM probations WHERE user_id=$1`, [r.id])).rows.length, 0);
  }
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE title LIKE '%Импортов%'`)).rows[0].n, 0, 'без уведомлений');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM tasks WHERE title LIKE '%Импортов%' OR note LIKE 'Импортов%'`)).rows[0].n, 0, 'без задач');
  assert.equal((await get(a, '/api/hr/analytics')).json().flow.reduce((s: number, f: any) => s + f.hired, 0), before, 'импорт — не найм');
});

test('миграция 080: «hire»/«hire_intern» → «hired», у кого записи о приёме нет — дописывается (via=backfill)', async () => {
  const lone = await createUser({ login: 'lone1', name: 'Без Записи', roles: ['employee'], dept: 'call', password: 'demo12345' });
  const old = await createUser({ login: 'old1', name: 'Старый Импорт', roles: ['employee'], dept: 'call', password: 'demo12345' });
  await pool.query(`DELETE FROM employment_log WHERE user_id = ANY($1::int[])`, [[lone, old]]);
  await pool.query(`INSERT INTO employment_log(user_id,event,data) VALUES($1,'hire_intern','{"via":"import"}')`, [old]);
  await pool.query(readFileSync(new URL('../migrations/080_employment_hired.sql', import.meta.url), 'utf8'));
  assert.deepEqual((await log(old)).map((x) => [x.event, x.data.intern]), [['hired', true]]);
  assert.deepEqual((await log(lone)).map((x) => [x.event, x.data.via]), [['hired', 'backfill']]);
  const sys = (await pool.query(`SELECT count(*)::int n FROM employment_log l JOIN users u ON u.id=l.user_id WHERE u.is_system`)).rows[0].n;
  assert.equal(sys, 0, 'служебным записям — нет');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM users u WHERE NOT u.is_system AND NOT EXISTS(SELECT 1 FROM employment_log l WHERE l.user_id=u.id AND l.event='hired')`)).rows[0].n, 0);
});

test('«Обучение команды»: стажёр без наставника — сигнал no_mentor (фильтр «Без наставника»)', async () => {
  const r = (await send(await adm(), 'POST', '/api/admin/onboard', { name: 'Одинокий Стажёр', login: 'lonely.intern', position_code: 'op', node_id: await grp(), employment: 'intern', start_date: today() })).json();
  await pool.query(`UPDATE enrollments SET mentor_id=NULL WHERE user_id=$1`, [r.user_id]);
  const ov = (await get(await login('rustam'), '/api/training/team/overview')).json();
  const me = ov.attention.find((x: any) => x.user.id === r.user_id);
  assert.ok(me?.signals.some((s: any) => s.k === 'no_mentor'));
});

test('B3 карточка сотрудника: место в структуре и увольнение — только действиями; данные для карточки; служебной — можно напрямую', async () => {
  const a = await adm(), id = await uid('op4'), other = (await pool.query(`SELECT id FROM org_nodes WHERE kind='dept' LIMIT 1`)).rows[0].id;
  const cur = (await pool.query(`SELECT node_id FROM users WHERE id=$1`, [id])).rows[0].node_id;
  assert.deepEqual([(await send(a, 'PATCH', `/api/admin/users/${id}`, { node_id: other })).json().error], ['use_transfer']);
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${id}`, { node_id: cur, name: 'Оператор Четыре' })).statusCode, 200, 'тот же узел — не перевод');
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${id}`, { active: false })).json().error, 'use_dismiss');
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${id}`, { birthday: '1999-02-30x' })).statusCode, 400);
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${id}`, { birthday: '1999-02-03', roles: ['employee', 'manager'] })).statusCode, 200, 'роль руководителя можно выдать вручную');
  const list = (await get(a, '/api/admin/users')).json();
  const me = list.users.find((u: any) => u.id === id);
  assert.equal(me.birthday, '1999-02-03'); assert.ok(me.roles.includes('manager'));
  assert.ok(list.positions.some((p: any) => p.code === 'sr' && p.uz));
  const intern = list.users.find((u: any) => u.login === 'new.intern');
  assert.equal(intern.mentor_name, 'Рустам А.');
  assert.ok(list.users.find((u: any) => u.login === 'new.staff').probation.ends_on);
  // увольнение и восстановление — своими действиями
  assert.equal((await send(a, 'POST', `/api/org/users/${id}/dismiss`, { reason: 'Переезд' })).statusCode, 200);
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${id}`, { active: true })).json().error, 'use_restore');
  assert.match((await send(a, 'POST', `/api/org/users/${id}/restore`)).json().password, /\w{6,}/);
  // служебная: активность — галочкой
  const bot = (await pool.query(`SELECT id FROM users WHERE login='bot1'`)).rows[0].id;
  assert.equal((await send(a, 'PATCH', `/api/admin/users/${bot}`, { active: false })).statusCode, 200);
});

test('«Новый сотрудник» у админа: роли выбираются в форме; «Сотрудник» / «Новичок» — по типу', async () => {
  const a = await adm(), node = await grp();
  const s = (await send(a, 'POST', '/api/admin/onboard', { name: 'С Ролями', login: 'with.roles', node_id: node, employment: 'staff', roles: ['editor', 'manager', 'newbie', 'нет_такой'] })).json();
  assert.deepEqual((await pool.query(`SELECT role FROM user_roles WHERE user_id=$1 ORDER BY role`, [s.user_id])).rows.map((x) => x.role), ['editor', 'employee', 'manager']);
  const i = (await send(a, 'POST', '/api/admin/onboard', { name: 'Стажёр Ролей', login: 'intern.roles', node_id: node, employment: 'intern', roles: ['employee'] })).json();
  assert.deepEqual((await pool.query(`SELECT role FROM user_roles WHERE user_id=$1 ORDER BY role`, [i.user_id])).rows.map((x) => x.role), ['newbie']);
});
