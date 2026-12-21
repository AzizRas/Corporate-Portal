// Библиотека: статистика и уровни в GET /api/library (баллы из статусов «Изучено»).
// Запуск: npx tsx --test test/learn-grow.test.ts (БД portal_test_library пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_library`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-library';
delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENROUTER_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_library WITH (FORCE)');
  await createDb(admin, 'portal_test_library');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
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
const send = (who: any, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });

test('GET /api/library: stats считает баллы по типам «Изучено» и обновляется после смены статуса', async () => {
  const who = await login('op1');
  const mk = async (kind: string) => (await pool.query(`INSERT INTO library_items(kind,title) VALUES($1,$2) RETURNING id`, [kind, `T ${kind} ${Math.random()}`])).rows[0].id as number;
  const b1 = await mk('book'), b2 = await mk('book'), v = await mk('video');
  const stats = async () => (await get(who, '/api/library')).json().stats;
  const before = await stats();
  for (const id of [b1, b2, v]) assert.equal((await send(who, 'PUT', `/api/library/${id}/progress`, { status: 'done' })).statusCode, 200);
  const after = await stats();
  assert.equal(after.points - before.points, 2.25);
  assert.equal(after.by_kind.book - (before.by_kind.book ?? 0), 2);
  assert.deepEqual(after.levels, [3, 6, 12, 24]);
  assert.equal(after.weight.course, 3);
  await send(who, 'PUT', `/api/library/${v}/progress`, { status: 'reading' });
  assert.equal((await stats()).points - before.points, 2);
});

test('Три балла «Изучено» выдают значок «Читатель» один раз; повторная отметка нового значка не даёт', async () => {
  const who = await login('op2');
  const ids: number[] = [];
  for (let i = 0; i < 3; i++) ids.push((await pool.query(`INSERT INTO library_items(kind,title) VALUES('book',$1) RETURNING id`, [`Книга значок ${i}`])).rows[0].id);
  const res = [];
  for (const id of ids) res.push((await send(who, 'PUT', `/api/library/${id}/progress`, { status: 'done' })).json());
  assert.deepEqual(res[0].new_badges, []); assert.deepEqual(res[1].new_badges, []);
  assert.deepEqual(res[2].new_badges.map((b: any) => b.id), ['lib1']);
  const again = (await send(who, 'PUT', `/api/library/${ids[0]}/progress`, { status: 'reading' })).json();
  assert.deepEqual(again.new_badges, []);
  const have = (await get(who, '/api/path/me')).json().badges.find((b: any) => b.id === 'lib1');
  assert.equal(have.have, true);
});

test('Мини-тест: «Изучено» вручную закрыто, после прохождения — ставится; ответы не раскрываются; 3 попытки в сутки', async () => {
  const who = await login('op1'), ed = await login('editor');
  const id = (await pool.query(`INSERT INTO library_items(kind,title) VALUES('book','Книга с тестом') RETURNING id`)).rows[0].id as number;
  const qs = [0, 1, 0, 1, 0].map((a, i) => ({ q_ru: `Вопрос ${i}?`, o_ru: ['Да', 'Нет'], a }));
  assert.equal((await send(who, 'PUT', `/api/library/${id}/quiz`, { questions: qs })).statusCode, 403, 'сотрудник тест не правит');
  assert.equal((await send(ed, 'PUT', `/api/library/${id}/quiz`, { questions: qs.slice(0, 2) })).statusCode, 400, 'меньше 3 вопросов');
  assert.equal((await send(ed, 'PUT', `/api/library/${id}/quiz`, { questions: qs })).statusCode, 200);
  assert.equal((await send(who, 'PUT', `/api/library/${id}/progress`, { status: 'done' })).statusCode, 409, 'вручную нельзя');
  assert.equal((await send(who, 'PUT', `/api/library/${id}/progress`, { status: 'reading' })).statusCode, 200);
  const view = (await get(who, `/api/library/${id}/quiz`)).json();
  assert.equal(view.questions.length, 5); assert.ok(!('a' in view.questions[0]), 'верные ответы не отдаются'); assert.equal(view.pass, 4);
  assert.equal((await get(who, `/api/library/${id}/quiz/edit`)).statusCode, 403);
  const bad = (await send(who, 'POST', `/api/library/${id}/quiz/submit`, { answers: [1, 1, 1, 1, 1] })).json();
  assert.equal(bad.passed, false); assert.equal(bad.tries_left, 2);
  assert.equal((await send(who, 'POST', `/api/library/${id}/quiz/submit`, { answers: [0, 1] })).statusCode, 400);
  const ok = (await send(who, 'POST', `/api/library/${id}/quiz/submit`, { answers: [0, 1, 0, 1, 1] })).json();
  assert.equal(ok.passed, true); assert.equal(ok.score, 4);
  const mine = (await get(who, '/api/library')).json().items.find((x: any) => x.id === id);
  assert.equal(mine.my.status, 'done'); assert.equal(mine.has_quiz, true);
  // лимит попыток
  const id2 = (await pool.query(`INSERT INTO library_items(kind,title) VALUES('book','Книга 2 с тестом') RETURNING id`)).rows[0].id as number;
  await send(ed, 'PUT', `/api/library/${id2}/quiz`, { questions: qs });
  for (let i = 0; i < 3; i++) assert.equal((await send(who, 'POST', `/api/library/${id2}/quiz/submit`, { answers: [1, 1, 1, 1, 1] })).statusCode, 200);
  assert.equal((await send(who, 'POST', `/api/library/${id2}/quiz/submit`, { answers: [0, 1, 0, 1, 0] })).statusCode, 429);
  // снять тест — снова можно отметить вручную
  assert.equal((await send(ed, 'PUT', `/api/library/${id2}/quiz`, { questions: [] })).statusCode, 200);
  assert.equal((await send(who, 'PUT', `/api/library/${id2}/progress`, { status: 'done' })).statusCode, 200);
});
