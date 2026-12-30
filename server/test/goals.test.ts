// «Мои цели на 2027»: свои цели, предел, отметка «видит руководитель». Запуск: npx tsx --test test/goals.test.ts (БД portal_test_goals пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { createDb, webSource } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_goals`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-goals';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_goals WITH (FORCE)');
  await createDb(admin, 'portal_test_goals');
  await admin.end();
  fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string) {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const call = (who: any, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: any) => app.inject({ method, url, payload, ...who });
const goal = (o: object = {}) => ({ text: 'Английский до B1', measure: 'сертификат', area: 'learn', quarter: 2, shared: true, ...o });
const mine = async (who: any) => (await call(who, 'GET', '/api/goals')).json().items as any[];

test('Цели на год: добавить, изменить, отметить, удалить; чужие недоступны', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/goals' })).statusCode, 401);
  const op1 = await login('op1'), op2 = await login('op2');
  const { id } = (await call(op1, 'POST', '/api/goals', goal())).json();
  assert.ok(id);
  assert.deepEqual(await mine(op1), [{ id, text: 'Английский до B1', measure: 'сертификат', area: 'learn', quarter: 2, shared: true, done: false }]);
  assert.deepEqual(await mine(op2), []);
  for (const [m, body] of [['PUT', goal()], ['PATCH', { done: true }], ['DELETE', undefined]] as const) assert.equal((await call(op2, m, `/api/goals/${id}`, body)).statusCode, 404, m);
  assert.equal((await call(op1, 'PUT', `/api/goals/${id}`, goal({ text: 'Английский до B2', quarter: 4 }))).statusCode, 200);
  assert.equal((await call(op1, 'PATCH', `/api/goals/${id}`, { done: true })).statusCode, 200);
  const [g] = await mine(op1);
  assert.deepEqual([g.text, g.quarter, g.done], ['Английский до B2', 4, true]);
  assert.deepEqual((await call(op1, 'GET', '/api/growth/personal')).json().items, [], 'в карточку «Личная цель» цели года не попадают');
  assert.equal((await call(op1, 'DELETE', `/api/goals/${id}`)).statusCode, 200);
  assert.deepEqual(await mine(op1), []);
});

test('Цели на год: неверные данные отклоняются', async () => {
  const op1 = await login('op1');
  for (const bad of [{ text: '  ' }, { area: 'x' }, { quarter: 5 }, { shared: 'yes' }]) assert.equal((await call(op1, 'POST', '/api/goals', goal(bad))).statusCode, 400, JSON.stringify(bad));
  assert.equal((await call(op1, 'PATCH', '/api/goals/abc', { done: true })).statusCode, 404);
});

test('Цели на год: не больше пяти, даже если добавлять одновременно', async () => {
  const op2 = await login('op2');
  const codes = (await Promise.all(Array.from({ length: 7 }, (_, i) => call(op2, 'POST', '/api/goals', goal({ text: `Цель ${i}` }))))).map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 409, 409]);
  assert.equal((await mine(op2)).length, 5);
});

test('Цели на год: руководитель отдела видит только открытые ему, остальные — ничего', async () => {
  const op1 = await login('op1'), head = await login('head');
  await call(op1, 'POST', '/api/goals', goal({ text: 'Открытая' }));
  await call(op1, 'POST', '/api/goals', goal({ text: 'Скрытая', area: 'life', shared: false }));
  const id = (await pool.query(`SELECT id FROM users WHERE login='op1'`)).rows[0].id;
  const seen = (await call(head, 'GET', `/api/growth/personal/user/${id}`)).json().items;
  assert.deepEqual(seen.map((g: any) => [g.text, g.year]), [['Открытая', 2027]]);
  for (const who of ['rustam', 'hr', 'op2']) assert.equal((await call(await login(who), 'GET', `/api/growth/personal/user/${id}`)).statusCode, 403, who);
});

test('Цели на год: год в подписи меню совпадает с годом на сервере', async () => {
  const { GOAL_YEAR } = await import('../src/modules/goals.js');
  const w = webSource('lib/w18n.ts');
  assert.ok(w.includes(`i2_goals: 'Мои цели на ${GOAL_YEAR}'`) && w.includes(`i2_goals: '${GOAL_YEAR} maqsadlarim'`));
});
