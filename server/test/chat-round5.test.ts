// Чат, раунд 5: общие группы без каналов, «был(а) недавно» при скрытой активности, «Ответы» — медиа и выключение уведомлений.
// Запуск: npx tsx --test test/chat-round5.test.ts (БД portal_test_chatr5 пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatr5`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatr5 WITH (FORCE)');
  await createDb(admin, 'portal_test_chatr5');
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

test('Карточка человека: общие только группы; скрытая активность — «недавно»', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const g = (await send(op1, 'POST', '/api/chat/groups', { kind: 'group', name: 'Общая группа', member_ids: [await uid('op2')] })).json().channel;
  const c = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Канал', member_ids: [await uid('op2')] })).json().channel;
  const card = (await get(op1, `/api/chat/user/${await uid('op2')}`)).json();
  assert.ok(card.common.some((x: any) => x.id === g), 'группа есть');
  assert.ok(!card.common.some((x: any) => x.id === c), 'канала нет — там подписчики друг друга не видят');
  await send(op2, 'PUT', '/api/me/presence', { visible: false });
  const u = (await get(op1, `/api/chat/user/${await uid('op2')}`)).json().user;
  assert.equal(u.recently, true); assert.equal(u.last_active_at, null); assert.equal(u.online, false);
  await send(op2, 'PUT', '/api/me/presence', { visible: true });
});

test('«Ответы»: общие медиа и выключение уведомлений', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const ch = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Медиа ответов', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const post = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'пост' })).json().id;
  const mine = (await send(op2, 'POST', `/api/chat/${ch}`, { body: 'мой', thread_id: post })).json().id;
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'смотри https://example.com/a', thread_id: post, reply_to: mine });
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'не ответ https://example.com/b', thread_id: post });
  const m = (await get(op2, '/api/chat/replies/media?type=link')).json();
  assert.equal(m.media.links, 1); assert.equal(m.media.photos, 0);
  assert.equal(m.items.length, 1); assert.equal(m.items[0].thread_id, post); assert.equal(m.items[0].channel, ch);
  assert.equal((await get(op2, '/api/chat/replies')).json().muted, false);
  const before = Number((await pool.query(`SELECT count(*) n FROM notifications WHERE user_id=$1`, [await uid('op2')])).rows[0].n);
  assert.equal((await send(op2, 'PUT', '/api/chat/replies/mute', { muted: true })).json().muted, true);
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'ещё ответ', thread_id: post, reply_to: mine });
  const after = Number((await pool.query(`SELECT count(*) n FROM notifications WHERE user_id=$1`, [await uid('op2')])).rows[0].n);
  assert.equal(after, before, 'заглушено — без уведомления');
  const r = (await get(op2, '/api/chat/replies')).json();
  assert.equal(r.muted, true); assert.equal(r.messages.length, 2, 'в «Ответы» всё равно попадает');
});
