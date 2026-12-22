// Названия должностей: подсказка про опечатки (web/src/lib/positions.ts) и исправление сразу у всех вместе с аудиториями курсов. БД portal_test_positions пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_positions`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let seed: typeof import('../src/seed.js');

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_positions WITH (FORCE)');
  await createDb(admin, 'portal_test_positions');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, password = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const rename = (who: object, payload: object) => app.inject({ method: 'POST', url: '/api/admin/positions/rename', ...who, payload });

test('Подсказка: опечатка, другой алфавит, регистр; разные должности не склеиваются', async () => {
  const { positionIndex, distance } = await import('../../web/src/lib/positions.ts');
  assert.deepEqual([distance('abc', 'acb'), distance('abc', 'abc'), distance('abc', 'xyzw')], [1, 0, 3]);
  const cat = [{ code: 'op', ru: 'Оператор', uz: 'Operator' }, { code: 'rm', ru: 'Региональный менеджер', uz: 'Hududiy menejer' }];
  const p = positionIndex([{ name: 'Оператор', n: 40 }, { name: 'Ркгиональный менеджер', n: 3 }, { name: 'Operator', n: 2 }, { name: 'оператор', n: 1 }, { name: 'Кассир 1', n: 5 }, { name: 'Кассир 2', n: 2 }, { name: 'Бухгалтер', n: 4 }, { name: 'Бухалтер', n: 1 }], cat);
  assert.equal(p.suggest('Ркгиональный менеджер'), 'Региональный менеджер'); assert.equal(p.suggest('Operator'), 'Оператор'); assert.equal(p.suggest('оператор'), 'Оператор');
  assert.equal(p.suggest('Бухалтер'), 'Бухгалтер'); assert.equal(p.suggest('Бухгалтер'), null, 'частое не предлагают менять на редкое');
  for (const ok of ['Оператор', 'Кассир 2', 'Водитель', '', null]) assert.equal(p.suggest(ok), null, String(ok));
  assert.deepEqual(p.options, ['Бухгалтер', 'Кассир 1', 'Кассир 2', 'Оператор', 'Региональный менеджер'], 'опечатки не предлагаются к выбору');
  assert.equal(p.code('региональный  менеджер'), 'rm'); assert.equal(p.code('Кассир 1'), null);
});

test('Переименование: все написания, уволенные и аудитории курсов; служебные не трогает', async () => {
  const mk = (l: string, position: string, dept = 'call') => seed.createUser({ login: l, name: l, roles: ['employee'], dept, password: 'demo12345', position });
  await mk('p1', 'Ркгиональный менеджер'); await mk('p2', 'ркгиональный  Менеджер'); await mk('p3', 'Ркгиональный менеджер'); await mk('p4', 'Кассир'); await mk('sys', 'Ркгиональный менеджер');
  await pool.query(`UPDATE users SET active=false WHERE login='p3'`); await pool.query(`UPDATE users SET is_system=true WHERE login='sys'`);
  const course = async (positions: string[]) => (await pool.query(`INSERT INTO courses(code,title_ru,audience) VALUES('t'||floor(random()*1e9)::text,'К',$1) RETURNING id`, [{ positions, roles: ['hr'] }])).rows[0].id;
  const c1 = await course(['Ркгиональный менеджер', 'Региональный менеджер', 'Кассир']), c2 = await course(['Кассир']);
  const adm = await login('admin', 'admin-test-1'), emp = await login('p4');
  const body = { from: 'Ркгиональный менеджер', to: ' Региональный  менеджер ', code: 'rm' };
  assert.equal((await rename(emp, body)).statusCode, 403);
  for (const bad of [{ ...body, to: ' ' }, { ...body, from: '' }, { ...body, code: 'zz' }, { ...body, code: 'constructor' }]) assert.equal((await rename(adm, bad)).statusCode, 400);
  const r = await rename(adm, body);
  assert.deepEqual([r.statusCode, r.json()], [200, { users: 3, courses: 1 }], r.body);
  const got = Object.fromEntries((await pool.query(`SELECT login,position,position_code FROM users WHERE login = ANY($1)`, [['p1', 'p2', 'p3', 'p4', 'sys']])).rows.map((x) => [x.login, `${x.position}/${x.position_code}`]));
  for (const l of ['p1', 'p2', 'p3']) assert.equal(got[l], 'Региональный менеджер/rm', l);
  assert.match(got.p4, /^Кассир/); assert.match(got.sys, /^Ркг/);
  const aud = async (id: number) => (await pool.query('SELECT audience FROM courses WHERE id=$1', [id])).rows[0].audience;
  assert.deepEqual(await aud(c1), { positions: ['Региональный менеджер', 'Кассир'], roles: ['hr'] }); assert.deepEqual((await aud(c2)).positions, ['Кассир']);
  assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action='position_rename' AND meta->>'to'='Региональный менеджер'`)).rows.length);
  assert.deepEqual((await rename(adm, { ...body, code: null })).json(), { users: 0, courses: 0 }, 'повтор ничего не меняет');
});

test('Только ступень: название то же, код исправляется; код не указан — остаётся', async () => {
  const adm = await login('admin', 'admin-test-1');
  await pool.query(`UPDATE users SET position_code='op' WHERE login='p1'`);
  assert.equal((await rename(adm, { from: 'Региональный менеджер', to: 'Региональный менеджер', code: 'rm' })).json().users, 1);
  assert.equal((await rename(adm, { from: 'Кассир', to: 'Старший кассир' })).json().users, 1);
  const names = (await app.inject({ method: 'GET', url: '/api/admin/onboard', ...adm })).json().position_names;
  assert.ok(names.some((x: any) => x.name === 'Старший кассир' && x.n === 1)); assert.ok(!names.some((x: any) => x.name === 'Кассир'));
});

test('Импорт: ступень и написание берутся из справочника', async () => {
  const { positionInfo } = await import('../src/modules/users.js'), { canonicalizer } = await import('../src/positions.js');
  assert.deepEqual(positionInfo('Региональный менеджер'), { code: 'rm', roles: ['employee'] }); assert.equal(positionInfo('Водитель').code, 'op'); assert.equal(positionInfo('Старший оператор').code, 'sr');
  const canon = await canonicalizer();
  assert.equal(canon('РЕГИОНАЛЬНЫЙ  менеджер'), 'Региональный менеджер'); assert.equal(canon('старший КАССИР'), 'Старший кассир'); assert.equal(canon(' Новая  должность '), 'Новая должность');
});
