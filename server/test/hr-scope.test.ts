// Запуск: cd server && npx tsx --test test/hr-scope.test.ts (нужен PostgreSQL; БД portal_test_hrscope пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_hrscope`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-hrscope';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_hrscope WITH (FORCE)');
  await createDb(admin, 'portal_test_hrscope');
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


const ymd = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const adm = () => login('admin', 'admin-test-1');

/* HR занимается только наймом: «Управление», жизненный цикл, отпуска, испытательный срок, графики, тесты, развитие — руководителям и админу. */

test('HR: весь режим «Управление» и чужие данные закрыты, найм — открыт', async () => {
  const hr = await login('hr');
  const closed = ['/api/admin/users', '/api/admin/requests', '/api/admin/wellness/tips',
    '/api/org/archive', '/api/org/log', '/api/org/export.xlsx', '/api/hr/probations', '/api/leaves/calendar', '/api/panel', '/api/panel/units',
    '/api/path/team', '/api/tests/team', '/api/growth/settings', '/api/growth/reserve', '/api/questions/queue', '/api/training/team'];
  // (кабинеты контента — тесты, стикеры — открыты роли editor, а не HR; у демо-HR она есть, поэтому здесь не проверяются)
  for (const u of closed) assert.equal((await get(hr, u)).statusCode, 403, u);
  assert.equal((await send(hr, 'PUT', '/api/schedule/policy', { start: '09:00', end: '19:00' })).statusCode, 403);
  assert.equal((await send(hr, 'POST', '/api/reviews/cycles', { name: 'x', starts_on: '2026-10-01', ends_on: '2026-10-31' })).statusCode, 403);
  assert.equal((await send(hr, 'POST', `/api/org/users/${await uid('op1')}/dismiss`, { reason: 'x' })).statusCode, 403);
  assert.equal((await send(hr, 'POST', `/api/org/users/${await uid('op1')}/transfer`, { node_id: 1 })).statusCode, 403);
  // найм — по-прежнему его
  for (const u of ['/api/hire/vacancies', '/api/hire/applicants', '/api/hr/analytics']) assert.equal((await get(hr, u)).statusCode, 200, u);
});

test('отпуск: заявка — прямому руководителю, решают руководители; у кого руководителей нет — админ', async () => {
  // оператор: решает руководитель (и вышестоящий), не HR и не админ
  const dil = await login('dilnoza');
  const r = (await send(dil, 'POST', '/api/leaves/request', { from: ymd(40), to: ymd(42) })).json().id;
  for (const [who, code] of [[await login('hr'), 403], [await adm(), 403], [await login('op1'), 403]] as const) assert.equal((await send(who, 'POST', `/api/leaves/${r}/decide`, { approve: true })).statusCode, code);
  assert.equal((await send(await login('head'), 'POST', `/api/leaves/${r}/decide`, { approve: true })).statusCode, 200, 'вышестоящий руководитель тоже решает');
  // руководитель отдела без руководителя над ним: заявку получает и решает админ
  const head = await login('head');
  assert.equal((await pool.query(`SELECT manager_id FROM users WHERE login='head'`)).rows[0].manager_id, null, 'над руководителем отдела никого нет');
  const r2 = (await send(head, 'POST', '/api/leaves/request', { from: ymd(50), to: ymd(52) })).json().id;
  const admins = (await pool.query(`SELECT u.id FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='admin' WHERE u.active`)).rows.map((x) => x.id);
  assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=ANY($1::int[]) AND title='Заявка на отпуск' AND body LIKE '%' || $2 || '%'`, [admins, (await pool.query(`SELECT name FROM users WHERE login='head'`)).rows[0].name])).rows.length, 'заявка пришла админу');
  assert.equal((await send(await login('hr'), 'POST', `/api/leaves/${r2}/decide`, { approve: true })).statusCode, 403);
  assert.equal((await send(await adm(), 'POST', `/api/leaves/${r2}/decide`, { approve: true })).statusCode, 200);
});

test('увольнение: руководитель — своих (с выходным интервью), чужих — нет; кнопки по правам; самого себя — нельзя', async () => {
  const seed = await import('../src/seed.js');
  const mine = await seed.createUser({ login: 'quit1', name: 'Уходит Сам', roles: ['employee'], dept: 'call', password: 'demo12345', manager: await uid('rustam') });
  await pool.query(`UPDATE users SET node_id=(SELECT node_id FROM users WHERE login='op1') WHERE id=$1`, [mine]);
  const sv = await login('rustam');
  const grp = (await pool.query(`SELECT node_id FROM users WHERE id=$1`, [mine])).rows[0].node_id;
  const ppl = (await get(sv, `/api/org/nodes/${grp}/people`)).json().people;
  assert.equal(ppl.find((p: any) => p.id === mine).can_dismiss, true); assert.equal(ppl.find((p: any) => p.id === mine).can_leave, true);
  const rid = await uid('rustam'), self = ppl.find((p: any) => p.id === rid);
  if (self) assert.equal(self.can_dismiss, false, 'себя — нет');
  const wh = (await pool.query(`SELECT id FROM users WHERE login='wh1'`)).rows[0]?.id;
  if (wh) assert.equal((await send(sv, 'POST', `/api/org/users/${wh}/dismiss`, { reason: 'x' })).statusCode, 403, 'чужой отдел — нельзя');
  assert.equal((await send(sv, 'POST', `/api/org/users/${mine}/dismiss`, { reason: 'Переезд', exit: { q2: 'Переезд в другой город', q4: 'Да' } })).statusCode, 200);
  const arch = (await get(await adm(), '/api/org/archive')).json().people.find((p: any) => p.id === mine);
  assert.equal(arch.exit.answers.q2, 'Переезд в другой город'); assert.equal(arch.exit.by_name, 'Рустам А.');
  assert.equal((await get(sv, '/api/org/archive')).statusCode, 403, 'архив — админу');
});

test('испытательный срок: напоминание — руководителю, не HR; у кого руководителя нет — админу', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const op3 = await uid('op3'), head = await uid('head');
  await pool.query(`DELETE FROM probations`);
  await pool.query(`INSERT INTO probations(user_id,starts_on,ends_on) VALUES($1,$3::date-80,$3::date+3),($2,$3::date-80,$3::date+3)`, [op3, head, today]);
  const { probationReminders } = await import('../src/modules/hire-onboard.js');
  assert.equal(await probationReminders(), 2);
  const to = async (title: string) => (await pool.query(`SELECT DISTINCT n.user_id FROM notifications n WHERE n.title=$1`, [title])).rows.map((r) => r.user_id);
  const mgr = (await pool.query(`SELECT manager_id FROM users WHERE id=$1`, [op3])).rows[0].manager_id;
  assert.deepEqual(await to(`Испытательный срок заканчивается: ${(await pool.query('SELECT name FROM users WHERE id=$1', [op3])).rows[0].name}`), [mgr]);
  const headTo = await to(`Испытательный срок заканчивается: ${(await pool.query('SELECT name FROM users WHERE id=$1', [head])).rows[0].name}`);
  const roles = (await pool.query(`SELECT DISTINCT role FROM user_roles WHERE user_id=ANY($1::int[])`, [headTo])).rows.map((r) => r.role);
  assert.ok(headTo.length && roles.includes('admin') && !headTo.includes(await uid('hr')), 'руководителю отдела без руководителя — админу');
  // решение — у руководителя; HR — нет
  assert.equal((await send(await login('hr'), 'POST', `/api/hr/probations/${op3}/decide`, { status: 'passed' })).statusCode, 403);
  assert.equal((await send(await adm(), 'POST', `/api/hr/probations/${head}/decide`, { status: 'passed' })).statusCode, 200, 'за руководителя отдела решает админ');
});
