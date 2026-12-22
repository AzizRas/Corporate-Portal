// Паспортные данные сотрудника: проверка полей, доступ только HR и администратору, уникальный ПИНФЛ. БД portal_test_passport пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_passport`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
const ids: Record<string, number> = {};

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_passport WITH (FORCE)');
  await createDb(admin, 'portal_test_passport');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  const mk = async (login: string, roles: string[]) => { ids[login] = await seed.createUser({ login, name: login, roles, dept: 'call', password: 'demo12345', position: login }) as unknown as number; };
  await mk('hr1', ['employee', 'hr']);
  await mk('op1', ['employee']);
  await mk('op2', ['employee']);
  await mk('boss', ['employee', 'admin']);
  for (const r of (await pool.query('SELECT id,login FROM users')).rows) ids[r.login] = r.id;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string) {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const url = (l: string) => `/api/admin/users/${ids[l]}/passport`;
const put = (who: any, l: string, payload: object) => app.inject({ method: 'PUT', url: url(l), payload, ...who });
const get = (who: any, l: string) => app.inject({ method: 'GET', url: url(l), ...who });
const full = { number: 'aa 1234567', pinfl: '12345678901234', issued_on: '2020-03-01', expires_on: '2030-02-28', issued_by: 'IIB' };

test('HR сохраняет и читает паспорт; серия приводится к виду AA1234567', async () => {
  const hr = await login('hr1');
  assert.equal((await get(hr, 'op1')).json().passport, null);
  assert.equal((await put(hr, 'op1', full)).statusCode, 200);
  assert.deepEqual((await get(hr, 'op1')).json().passport, { ...full, number: 'AA1234567' });
});

test('Неверные значения не сохраняются', async () => {
  const hr = await login('hr1');
  for (const [body, error] of [[{ number: 'A1234567' }, 'invalid_passport'], [{ pinfl: '123' }, 'invalid_pinfl'],
    [{ issued_on: '2025-02-31' }, 'invalid_passport_date'], [{ issued_on: '2025-01-01', expires_on: '2024-01-01' }, 'invalid_passport_date']] as const) {
    const r = await put(hr, 'op2', body);
    assert.equal(r.statusCode, 400);
    assert.equal(r.json().error, error);
  }
  const taken = await put(hr, 'op2', { pinfl: full.pinfl });
  assert.equal(taken.statusCode, 409);
  assert.equal(taken.json().error, 'pinfl_taken');
});

test('Сотруднику паспорт недоступен, HR не видит паспорт администратора, в списке сотрудников паспорта нет', async () => {
  const op = await login('op2'), hr = await login('hr1'), boss = await login('boss');
  assert.equal((await get(op, 'op1')).statusCode, 403);
  assert.equal((await put(op, 'op2', {})).statusCode, 403);
  assert.equal((await get(hr, 'boss')).statusCode, 403);
  const list = await app.inject({ method: 'GET', url: '/api/admin/users', ...boss });
  assert.ok(!list.body.includes(full.pinfl));
});

test('Пустая форма удаляет запись; значения не попадают в журнал', async () => {
  const hr = await login('hr1');
  assert.equal((await put(hr, 'op1', { number: '', pinfl: '' })).statusCode, 200);
  assert.equal((await get(hr, 'op1')).json().passport, null);
  const log = await pool.query('SELECT meta FROM audit_log');
  assert.ok(!JSON.stringify(log.rows).includes(full.pinfl));
});

test('Новый сотрудник: паспорт сохраняется вместе с учётной записью; занятый ПИНФЛ отменяет создание', async () => {
  const boss = await login('boss');
  const node = (await pool.query(`SELECT id FROM org_nodes WHERE kind<>'root' AND NOT archived ORDER BY id LIMIT 1`)).rows[0].id;
  const make = (login: string) => app.inject({ method: 'POST', url: '/api/admin/onboard', payload: { name: login, login, node_id: node, passport: { pinfl: '99999999999999' } }, ...boss });
  const first = await make('new1');
  assert.equal(first.statusCode, 200, first.body);
  assert.equal((await pool.query('SELECT pinfl FROM employee_passports WHERE user_id=$1', [first.json().user_id])).rows[0].pinfl, '99999999999999');
  const second = await make('new2');
  assert.equal(second.statusCode, 409);
  assert.equal(second.json().error, 'pinfl_taken');
  assert.equal((await pool.query(`SELECT 1 FROM users WHERE login='new2'`)).rows.length, 0);
});
