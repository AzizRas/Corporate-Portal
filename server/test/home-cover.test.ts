// Главная: личный фон шапки (загрузка, замена, удаление, приватность) и имя в приветствии.
// Запуск: npx tsx --test test/home-cover.test.ts (БД portal_test_homecover пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';
import { firstName } from '../../web/src/lib/person-name.ts';
import { firstName as serverFirstName } from '../src/person-name.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_homecover`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_homecover WITH (FORCE)');
  await createDb(admin, 'portal_test_homecover');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false); await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string) {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  assert.equal(r.statusCode, 200);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const call = (who: any, method: 'GET' | 'POST' | 'DELETE', payload?: any) => app.inject({ method, url: '/api/me/cover', payload, ...who });
const coverV = async (who: any) => (await app.inject({ method: 'GET', url: '/api/me', ...who })).json().user.cover_v;
const img = (b: Buffer) => ({ data: `data:image/jpeg;base64,${b.toString('base64')}` });

test('Фон шапки: загрузка, замена и удаление; чужой фон не виден', async () => {
  const a = await login('op1'), b = await login('op2');
  assert.equal(await coverV(a), 0);
  assert.equal((await call(a, 'GET')).statusCode, 404);
  assert.equal((await call(a, 'POST', img(Buffer.from('one')))).statusCode, 200);
  const v1 = await coverV(a); assert.ok(v1 > 0);
  const r = await call(a, 'GET'); assert.equal(r.body, 'one'); assert.equal(r.headers['content-type'], 'image/jpeg');
  assert.equal((await call(a, 'POST', img(Buffer.from('two')))).statusCode, 200);
  assert.ok(await coverV(a) > v1, 'версия меняется, кэш не мешает'); assert.equal((await call(a, 'GET')).body, 'two');
  assert.equal(await coverV(b), 0); assert.equal((await call(b, 'GET')).statusCode, 404, 'у другого сотрудника свой фон');
  assert.equal((await call(a, 'DELETE')).statusCode, 200);
  assert.equal(await coverV(a), 0); assert.equal((await call(a, 'GET')).statusCode, 404);
});

test('Фон шапки: не картинка, слишком большой файл и вход без сессии отклоняются', async () => {
  const a = await login('op1');
  assert.equal((await call(a, 'POST', { data: 'data:image/svg+xml;base64,PHN2Zy8+' })).statusCode, 400);
  assert.equal((await call(a, 'POST', img(Buffer.alloc(700_001)))).statusCode, 413);
  assert.equal((await call(a, 'POST', img(Buffer.alloc(675_000)))).statusCode, 200, 'предел клиента (900 000 знаков) проходит');
  assert.equal((await call({}, 'GET')).statusCode, 401);
});

test('Приветствие: имя, а не фамилия', () => {
  for (const [full, want] of [
    ['KARIMOV DAVRON', 'Davron'], ['Karimov Davron Akmalovich', 'Davron'], ['Каримова Нафиса Рустам кизи', 'Нафиса'],
    ['Рустам Каримов', 'Рустам'], ['Рустам А.', 'Рустам'], ['Малика (HR)', 'Малика'], ['Рустам Акмалович Каримов', 'Рустам'],
    ['Администратор', 'Администратор'], ['  Yusupov   Ali ', 'Ali'], ['', ''],
  ]) { assert.equal(firstName(full), want, full); assert.equal(serverFirstName(full), want, `сервер: ${full}`); }
});
