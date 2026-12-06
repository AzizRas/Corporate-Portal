// Чат, раунд 3 как в Telegram: удаление у собеседника, «в сети» в списке, просмотры постов, реакции канала, файлы в комментариях.
// Запуск: npx tsx --test test/chat-round3.test.ts (БД portal_test_chatr3 пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatr3`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatr3 WITH (FORCE)');
  await createDb(admin, 'portal_test_chatr3');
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

test('Личка: «в сети» в списке и удаление сообщения собеседника у обоих', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  await send(op1, 'POST', `/api/chat/${dm}`, { body: 'привет' });
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm).peer.online, false, 'op1 ещё не отметился');
  assert.equal((await send(op1, 'POST', '/api/me/presence')).statusCode, 204);
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm).peer.online, true, 'точка «в сети»');
  await send(op1, 'PUT', '/api/me/presence', { visible: false });
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm).peer.online, false, 'скрытое присутствие не показываем');
  const id = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'удалит op2' })).json().id;
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [id], scope: 'all' })).statusCode, 200);
  assert.ok(!(await get(op1, `/api/chat/${dm}`)).json().messages.some((m: any) => m.id === id));
});

test('Канал: просмотры постов, выключенные реакции, файл в комментарии', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const ch = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Просмотры', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const post = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'пост' })).json().id;
  const v1 = (await get(op2, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === post).views;
  await get(op3, `/api/chat/${ch}`);
  const v2 = (await get(op1, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === post).views;
  assert.ok(v1 >= 1 && v2 > v1 && v2 >= 3, `просмотры растут: ${v1} → ${v2}`);
  // реакции: выключить может только админ канала; поставленные остаются, их можно снять
  assert.equal((await send(op2, 'POST', `/api/chat/message/${post}/react`, { emoji: '👍' })).statusCode, 200);
  assert.equal((await send(op2, 'PATCH', `/api/chat/${ch}`, { reactions: false })).statusCode, 403);
  assert.equal((await send(op1, 'PATCH', `/api/chat/${ch}`, { reactions: false })).statusCode, 200);
  assert.equal((await get(op1, `/api/chat/${ch}/members`)).json().settings.reactions, false);
  assert.equal((await send(op3, 'POST', `/api/chat/message/${post}/react`, { emoji: '👍' })).statusCode, 403, 'новая реакция запрещена');
  assert.equal((await send(op2, 'POST', `/api/chat/message/${post}/react`, { emoji: '👍' })).statusCode, 200, 'свою снять можно');
  await send(op1, 'PATCH', `/api/chat/${ch}`, { reactions: true });
  assert.equal((await send(op3, 'POST', `/api/chat/message/${post}/react`, { emoji: '👍' })).statusCode, 200);
  // файл в комментарии к посту
  const boundary = '----r3';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="thread_id"\r\n\r\n${post}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--${boundary}--\r\n`)
  ]);
  const up = await app.inject({ method: 'POST', url: `/api/chat/${ch}/upload`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, ...op2 });
  assert.equal(up.statusCode, 200, up.body);
  const cm = (await get(op1, `/api/chat/message/${post}/comments`)).json().comments;
  assert.equal(cm.length, 1); assert.equal(cm[0].file?.name, 'a.txt');
  assert.ok(!(await get(op1, `/api/chat/${ch}`)).json().messages.some((m: any) => m.file?.name === 'a.txt'), 'в ленту канала не попал');
});
