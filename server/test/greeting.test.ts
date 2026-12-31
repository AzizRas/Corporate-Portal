// Новогоднее поздравление: сроки по Ташкенту и показ один раз. Запуск: npx tsx --test test/greeting.test.ts (БД portal_test_greeting пересоздаётся)
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_greeting`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_greeting WITH (FORCE)');
  await createDb(admin, 'portal_test_greeting');
  await admin.end();
  const seed = await import('../src/seed.js');
  await (await import('../src/migrate.js')).migrate(false); await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { mock.timers.reset(); await app.close(); await pool.end(); });

const at = (iso: string) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: new Date(iso) }); };
async function login(l: string) {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  assert.equal(r.statusCode, 200);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const call = (who: any, method: 'GET' | 'POST') => app.inject({ method, url: '/api/me/greeting', ...who });

test('Поздравление: с полуночи 1 января по 15 января включительно по Ташкенту', async () => {
  const { greetingOn } = await import('../src/modules/greeting.js');
  assert.equal(greetingOn(new Date('2026-12-31T23:59:59+05:00')), false);
  assert.equal(greetingOn(new Date('2027-01-01T00:00:00+05:00')), true);
  assert.equal(greetingOn(new Date('2027-01-15T23:59:59+05:00')), true);
  assert.equal(greetingOn(new Date('2027-01-16T00:00:00+05:00')), false);
});

test('Поздравление: каждому один раз, до срока закрыть нельзя', async () => {
  assert.equal((await call({}, 'GET')).statusCode, 401);
  const a = await login('op1'), b = await login('op2');
  at('2026-12-31T12:00:00+05:00');
  assert.equal((await call(a, 'GET')).json().key, null);
  await call(a, 'POST');                       // ранний вызов не лишает поздравления
  at('2027-01-01T09:00:00+05:00');
  assert.equal((await call(a, 'GET')).json().key, 'ny2027');
  assert.equal((await call(a, 'POST')).statusCode, 200);
  assert.equal((await call(a, 'POST')).statusCode, 200);
  assert.equal((await call(a, 'GET')).json().key, null);
  assert.equal((await call(b, 'GET')).json().key, 'ny2027');
});
