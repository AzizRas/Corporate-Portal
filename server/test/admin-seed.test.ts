// Встроенный администратор при запуске: удалённый не возвращается, но портал не остаётся без администратора. БД portal_test_admin_seed пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_admin_seed`;
process.env.ADMIN_LOGIN = 'admin';
process.env.ADMIN_PASSWORD = 'admin-test-1';

let pool: pg.Pool;
let seed: typeof import('../src/seed.js');
before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_admin_seed WITH (FORCE)');
  await createDb(admin, 'portal_test_admin_seed');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  pool = (await import('../src/db.js')).pool;
  await migrate(false);
  await seed.ensureBase();
});
after(async () => { await pool.end(); });
const row = async () => (await pool.query(`SELECT id,active,pass_hash FROM users WHERE login='admin'`)).rows[0];

test('Действующей записи пароль из ADMIN_PASSWORD применяется при каждом запуске', async () => {
  await pool.query(`UPDATE users SET pass_hash='x' WHERE login='admin'`);
  await seed.ensureBase();
  assert.notEqual((await row()).pass_hash, 'x');
});

test('Есть другой администратор — удалённая и отключённая запись не возвращается', async () => {
  await seed.createUser({ login: 'boss', name: 'Другой', roles: ['admin'], password: 'demo12345' });
  await pool.query(`UPDATE users SET active=false WHERE login='admin'`);
  await seed.ensureBase();
  assert.equal((await row()).active, false);
  await pool.query(`DELETE FROM users WHERE login='admin'`);
  await seed.ensureBase();
  assert.equal(await row(), undefined);
});

test('Действующих администраторов не осталось — запись создаётся, чтобы войти было можно', async () => {
  await pool.query(`UPDATE users SET active=false WHERE login='boss'`);
  await seed.ensureBase();
  assert.equal((await row()).active, true);
});
