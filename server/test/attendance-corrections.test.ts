// Запросы на исправление отметок: кто просит, кто решает, что получается после подтверждения.
// Запуск: npx tsx --test test/attendance-corrections.test.ts (БД portal_test_attfix пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_attfix`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let seed: typeof import('../src/seed.js');
let core: typeof import('../src/org-core.js');

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_attfix WITH (FORCE)');
  await createDb(admin, 'portal_test_attfix');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  core = await import('../src/org-core.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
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
const post = (who: any, url: string, payload?: unknown) => app.inject({ method: 'POST', url, payload: payload as any, ...who });

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(Date.parse(`${d}T00:00:00Z`) + n * 864e5);
const today = iso(Date.now());
const d3 = add(today, -3), d10 = add(today, -10), tomorrow = add(today, 1);

let boss = 0, worker = 0, other = 0, topper = 0;
test('Подготовка: руководитель, сотрудник, чужой, человек без руководителя', async () => {
  boss = await seed.createUser({ login: 'fxboss', name: 'Руководитель Исправлений', roles: ['employee'], dept: 'call', password: 'demo12345' });
  const node = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES((SELECT id FROM org_nodes WHERE kind='root'),'dept','Отдел Исправлений','Tuzatish',$1) RETURNING id`, [boss])).rows[0].id;
  worker = await seed.createUser({ login: 'fxw', name: 'Сотрудник Исправлений', roles: ['employee'], dept: 'call', password: 'demo12345' });
  other = await seed.createUser({ login: 'fxo', name: 'Чужой Исправлений', roles: ['employee'], dept: 'call', password: 'demo12345' });
  topper = await seed.createUser({ login: 'fxtop', name: 'Без Руководителя', roles: ['employee'], dept: 'call', password: 'demo12345' });
  await pool.query(`UPDATE users SET node_id=$2, hired_at='2020-01-01', days_off='{}', shift_start='09:00', shift_end='18:00' WHERE id=$1`, [worker, node]);
  await pool.query(`UPDATE users SET manager_id=NULL, node_id=NULL WHERE id=ANY($1)`, [[topper, other]]);
  core.invalidateOrg();
  await core.syncManager(worker);
  // у сотрудника за d3 есть приход, ухода нет
  await pool.query(`INSERT INTO attendance_marks(user_id,kind,at,work_date,status) VALUES($1,'in',$2,$3,'ok')`, [worker, `${d3}T04:02:00Z`, d3]);
});

test('Проверки запроса: окно 7 дней, будущее, время, причина, дубль', async () => {
  const w = await login('fxw');
  const ok = { date: d3, kind: 'out', time: '18:05', reason: 'Забыл отметиться' };
  assert.equal((await post(w, '/api/attendance/corrections', { ...ok, date: d10 })).statusCode, 400, 'старше 7 дней');
  assert.equal((await post(w, '/api/attendance/corrections', { ...ok, date: tomorrow })).statusCode, 400, 'будущее');
  assert.equal((await post(w, '/api/attendance/corrections', { ...ok, time: '25:99' })).statusCode, 400, 'время');
  assert.equal((await post(w, '/api/attendance/corrections', { ...ok, reason: '  ' })).statusCode, 400, 'причина');
  assert.equal((await post(w, '/api/attendance/corrections', { ...ok, kind: 'lunch' })).statusCode, 400, 'вид');
  assert.equal((await post(w, '/api/attendance/corrections', ok)).statusCode, 200);
  assert.equal((await post(w, '/api/attendance/corrections', ok)).statusCode, 409, 'второй такой же — нельзя');
  assert.equal((await get(w, '/api/attendance/corrections/mine')).json().items.length, 1);
});

test('Руководитель получает уведомление и видит запрос; чужой руководитель, сотрудник и HR — нет', async () => {
  const n = (await pool.query(`SELECT title FROM notifications WHERE user_id=$1 AND kind='attendance'`, [boss])).rows;
  assert.equal(n.length, 1, 'уведомление только прямому руководителю');
  const lead = await login('fxboss');
  const q1 = (await get(lead, '/api/attendance/corrections/team')).json().items;
  assert.equal(q1.length, 1);
  assert.equal(q1[0].user_id, worker);
  assert.equal((await get(await login('fxw'), '/api/attendance/corrections/team')).statusCode, 403);
  assert.equal((await get(await login('hr'), '/api/attendance/corrections/team')).statusCode, 403);
  const id = q1[0].id;
  assert.equal((await post(await login('fxw'), `/api/attendance/corrections/${id}/decide`, { approve: true })).statusCode, 403, 'сам себе — нельзя');
  assert.equal((await post(await login('hr'), `/api/attendance/corrections/${id}/decide`, { approve: true })).statusCode, 403, 'HR не решает');
  assert.equal((await post(await login('rustam'), `/api/attendance/corrections/${id}/decide`, { approve: true })).statusCode, 403, 'чужая ветка');
});

test('Подтверждение добавляет отметку, день пересчитывается; повторно решить нельзя', async () => {
  const lead = await login('fxboss');
  const id = (await get(lead, '/api/attendance/corrections/team')).json().items[0].id;
  assert.equal((await post(lead, `/api/attendance/corrections/${id}/decide`, { approve: true, note: 'ок' })).statusCode, 200);
  assert.equal((await post(lead, `/api/attendance/corrections/${id}/decide`, { approve: false })).statusCode, 409);
  const m = (await pool.query(`SELECT kind, methods, status, decided_by, to_char(at AT TIME ZONE 'Asia/Tashkent','HH24:MI') AS t FROM attendance_marks WHERE user_id=$1 AND kind='out'`, [worker])).rows[0];
  assert.deepEqual([m.kind, m.status, m.decided_by, m.t], ['out', 'approved', boss, '18:05']);
  assert.deepEqual(m.methods, ['manual']);
  const day = (await get(await login('fxw'), `/api/attendance/month?month=${d3.slice(0, 7)}`)).json().days.find((d: any) => d.day === d3);
  assert.equal(day.kind, 'present');
  assert.equal(day.minutes, 543, '09:02–18:05 = 9 ч 03 м');
  assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='Исправление подтверждено'`, [worker])).rows.length, 'сотруднику пришёл ответ');
  assert.equal((await get(lead, '/api/attendance/corrections/team')).json().items.length, 0);
});

test('Отклонение отметку не создаёт; отмена своего запроса', async () => {
  const w = await login('fxw'), lead = await login('fxboss');
  const before = (await pool.query(`SELECT count(*)::int n FROM attendance_marks WHERE user_id=$1`, [worker])).rows[0].n;
  await post(w, '/api/attendance/corrections', { date: add(today, -2), kind: 'in', time: '09:00', reason: 'Не отметился' });
  const id = (await get(lead, '/api/attendance/corrections/team')).json().items[0].id;
  assert.equal((await post(lead, `/api/attendance/corrections/${id}/decide`, { approve: false, note: 'не было вас' })).statusCode, 200);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM attendance_marks WHERE user_id=$1`, [worker])).rows[0].n, before);
  await post(w, '/api/attendance/corrections', { date: add(today, -1), kind: 'in', time: '09:00', reason: 'Не отметился' });
  const mine = (await get(w, '/api/attendance/corrections/mine')).json().items;
  const open = mine.find((x: any) => x.status === 'pending');
  assert.equal((await post(w, `/api/attendance/corrections/${open.id}/cancel`)).statusCode, 200);
  assert.equal((await post(w, `/api/attendance/corrections/${open.id}/cancel`)).statusCode, 404);
});

test('Без руководителя решает администратор', async () => {
  const t = await login('fxtop');
  assert.equal((await post(t, '/api/attendance/corrections', { date: d3, kind: 'in', time: '09:00', reason: 'Нет сети' })).statusCode, 200);
  const admin = await login('admin', 'admin-test-1');
  const items = (await get(admin, '/api/attendance/corrections/team')).json().items;
  assert.ok(items.some((x: any) => x.user_id === topper), 'админ видит запрос человека без руководителя');
  assert.ok(!items.some((x: any) => x.user_id === worker), 'за подчинённых руководителя админ не решает');
  assert.equal((await post(admin, `/api/attendance/corrections/${items.find((x: any) => x.user_id === topper).id}/decide`, { approve: true })).statusCode, 200);
});
