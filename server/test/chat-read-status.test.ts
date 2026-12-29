// Статус прочтения последнего сообщения в списке чатов и время прочтения в личном чате.
// Запуск: npx tsx --test test/chat-read-status.test.ts (БД portal_test_chatseen пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatseen`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatseen WITH (FORCE)');
  await createDb(admin, 'portal_test_chatseen');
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
  assert.equal(r.statusCode, 200);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const get = (who: any, url: string) => app.inject({ method: 'GET', url, ...who });
const send = (who: any, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query(`SELECT id FROM users WHERE login=$1`, [l])).rows[0].id as number;

test('Список чатов: last_seen меняется после прочтения; время прочтения доступно в личном чате', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const msg = (await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'салом' })).json();
  const id = (msg.message ?? msg).id as number;
  const find = async () => (await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm);
  let c = await find();
  assert.equal(c.last_id, id);
  assert.equal(c.last_seen, false);
  assert.equal((await get(op1, `/api/chat/message/${id}/readers`)).json().readers.length, 0);
  await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}/read`, { last_id: id });
  c = await find();
  assert.equal(c.last_seen, true);
  const r = (await get(op1, `/api/chat/message/${id}/readers`)).json().readers;
  assert.equal(r.length, 1);
  assert.ok(r[0].read_at);
  // чужое сообщение — нельзя
  assert.equal((await get(op2, `/api/chat/message/${id}/readers`)).statusCode, 403);
});

test('Быстрый просмотр (peek) не отмечает чат прочитанным и не снимает метку, обычное открытие — отмечает', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = encodeURIComponent((await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel);
  await get(op2, `/api/chat/${dm}`);
  assert.equal((await send(op1, 'POST', `/api/chat/${dm}`, { body: 'посмотри' })).statusCode, 200);
  const state = async () => (await pool.query('SELECT last_id::int AS last_id, marked FROM chat_reads WHERE user_id=$1 AND channel=$2', [await uid('op2'), decodeURIComponent(dm)])).rows[0];
  await send(op2, 'POST', `/api/chat/${dm}/unread`, { unread: true });
  const was = await state(), r = (await get(op2, `/api/chat/${dm}?peek=1&limit=30`)).json();
  assert.equal(r.messages.at(-1).body, 'посмотри'); assert.equal(r.last_read, was.last_id); assert.equal(was.marked, true);
  await get(op2, `/api/chat/${dm}?peek=1&before=${r.messages.at(-1).id}`);
  assert.deepEqual(await state(), was);
  await get(op2, `/api/chat/${dm}`);
  assert.deepEqual(await state(), { last_id: r.messages.at(-1).id, marked: false });
  assert.equal((await get(await login('head'), `/api/chat/${dm}?peek=1`)).statusCode, 403);
});
