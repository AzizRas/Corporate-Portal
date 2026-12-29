// Временный пароль: сброс администратором → вход, даже если из офиса (один IP) уже исчерпан лимит неверных попыток
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_login_temp`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_login_temp WITH (FORCE)');
  await createDb(admin, 'portal_test_login_temp');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const { ensureBase, seedDemo } = await import('../src/seed.js');
  await migrate(false); await ensureBase(); await seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

const enter = (login: string, password: string) => app.inject({ method: 'POST', url: '/api/login', payload: { login, password } });

test('временный пароль действует при исчерпанном лимите IP, обычный вход — нет; пауза учётной записи остаётся', async () => {
  const { ipReset, IP_MAX } = await import('../src/login-guard.js');
  ipReset();
  const adm = await enter('admin', 'admin-test-1');
  assert.equal(adm.statusCode, 200);
  const cookies = { [adm.cookies[0].name]: adm.cookies[0].value };
  const id = (await pool.query(`SELECT id FROM users WHERE login='op2'`)).rows[0].id;
  const reset = async () => (await app.inject({ method: 'POST', url: `/api/admin/users/${id}/reset-password`, payload: {}, cookies })).json().password as string;
  const password = await reset();

  for (let i = 0; i < IP_MAX; i++) assert.equal((await enter(`nobody${i}`, 'x')).statusCode, 401);
  assert.equal((await enter('op3', 'demo12345')).json().error, 'too_many', 'обычная учётная запись ждёт');
  assert.equal((await enter('nobody', 'x')).statusCode, 429);
  assert.equal((await enter('op2', ` ${password} `)).statusCode, 200, 'временный пароль принят, пробелы по краям не мешают');

  for (let i = 0; i < 5; i++) assert.equal((await enter('op2', 'bad')).statusCode, 401);
  assert.equal((await enter('op2', password)).json().error, 'locked', 'подбор временного пароля сдерживает пауза учётной записи');
  assert.equal((await enter('op2', await reset())).statusCode, 200, 'новый сброс снимает паузу');
  ipReset();
});
