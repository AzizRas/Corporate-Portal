// Чат, раунд 4 как в Telegram: галочки прочтения у комментариев, «Ответы» на свои комментарии, порядок закреплённых чатов.
// Запуск: npx tsx --test test/chat-round4.test.ts (БД portal_test_chatr4 пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatr4`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatr4 WITH (FORCE)');
  await createDb(admin, 'portal_test_chatr4');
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

test('Комментарии: одна галочка до прочтения, две после; «Ответы» на свой комментарий', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const ch = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Ответы', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const post = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'пост' })).json().id;
  const mine = (await send(op2, 'POST', `/api/chat/${ch}`, { body: 'мой комментарий', thread_id: post })).json().id;
  let cm = (await get(op2, `/api/chat/message/${post}/comments`)).json().comments;
  assert.equal(cm.find((m: any) => m.id === mine).seen, false, 'пока никто не открыл — одна галочка');
  await get(op3, `/api/chat/message/${post}/comments`);
  cm = (await get(op2, `/api/chat/message/${post}/comments`)).json().comments;
  assert.equal(cm.find((m: any) => m.id === mine).seen, true, 'прочитали — две');

  assert.equal((await get(op2, '/api/chat/replies')).json().messages.length, 0, 'ответов ещё нет');
  const ans = (await send(op3, 'POST', `/api/chat/${ch}`, { body: 'ответ тебе', thread_id: post, reply_to: mine })).json().id;
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'просто комментарий', thread_id: post });
  let r = (await get(op2, '/api/chat/replies')).json();
  assert.deepEqual(r.messages.map((m: any) => m.id), [ans], 'только ответ на свой комментарий');
  assert.equal(r.unread, 1);
  assert.equal(r.messages[0].thread_id, post); assert.equal(r.messages[0].reply_body, 'мой комментарий'); assert.equal(r.messages[0].chat.id, ch);
  assert.equal((await get(op3, '/api/chat/replies')).json().messages.length, 0, 'свои ответы себе не попадают');
  await send(op2, 'POST', '/api/chat/replies/read', { last_id: ans });
  r = (await get(op2, '/api/chat/replies')).json();
  assert.equal(r.unread, 0); assert.equal(r.messages.length, 1);
  // вышел из канала — ответы оттуда больше не видны
  await send(op2, 'POST', `/api/chat/${ch}/leave`);
  assert.equal((await get(op2, '/api/chat/replies')).json().messages.length, 0);
});

test('Закреплённые чаты: новый порядок сохраняется', async () => {
  const op1 = await login('op1');
  const a = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const b = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op3') })).json().channel;
  await send(op1, 'PUT', `/api/chat/${encodeURIComponent(a)}/pin-chat`, { pinned: true });
  await send(op1, 'PUT', `/api/chat/${encodeURIComponent(b)}/pin-chat`, { pinned: true });
  const order = async () => (await get(op1, '/api/chat/channels')).json().channels.filter((c: any) => c.pinned_pos != null).sort((x: any, y: any) => x.pinned_pos - y.pinned_pos).map((c: any) => c.id);
  assert.deepEqual(await order(), [b, a], 'новый закреп — сверху');
  assert.equal((await send(op1, 'PUT', '/api/chat/pinned-order', { channels: [a, b] })).statusCode, 200);
  assert.deepEqual(await order(), [a, b], 'перетащили — порядок сохранился');
});

test('Переписка — в счётчике «Чатов», а не в колокольчике: ответы и «@» в комментариях считаются, пока их не прочли', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3'), i2 = await uid('op2');
  const ch = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Счётчик', member_ids: [i2, await uid('op3')] })).json().channel;
  const post = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'пост' })).json().id;
  const mine = (await send(op2, 'POST', `/api/chat/${ch}`, { body: 'вопрос', thread_id: post })).json().id;
  await get(op2, `/api/chat/${ch}`);
  const state = async () => (await get(op2, '/api/notify')).json(), base = (await state()).chat_total;
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'ответ', thread_id: post, reply_to: mine });
  const { chatBus } = await import('../src/modules/chat.js'), told: number[] = [], onReplies = (e: { userId: number }) => { told.push(e.userId); };
  chatBus.on('replies', onReplies);
  await send(op3, 'POST', `/api/chat/${ch}`, { body: '@ смотри', thread_id: post, mentions: [i2] });
  chatBus.off('replies', onReplies);
  assert.deepEqual(told, [i2], 'отмеченному в комментарии «Ответы» обновляются сразу');
  await send(op3, 'POST', `/api/chat/${ch}`, { body: 'не мне', thread_id: post });
  let n = await state();
  assert.equal(n.chat_total, base + 2, 'ответ и упоминание, но не чужой разговор');
  assert.ok(!n.items.some((i: any) => ['reply', 'mention'].includes(i.kind)), 'в колокольчике их нет');
  assert.ok(n.items.some((i: any) => i.kind === 'chat'), 'добавление в канал остаётся в колокольчике');
  assert.deepEqual(n.pings.slice(0, 2).map((i: any) => i.kind), ['mention', 'reply'], 'всплывают подсказкой');
  await send(op2, 'PUT', '/api/chat/replies/mute', { muted: true });
  assert.equal((await state()).chat_total, base, 'заглушённые «Ответы» в счётчик не идут');
  await send(op2, 'PUT', '/api/chat/replies/mute', { muted: false });
  await get(op2, `/api/chat/message/${post}/comments`);
  n = await state();
  assert.equal(n.chat_total, base, 'открыл обсуждение — счётчик погас');
  assert.equal((await get(op2, '/api/chat/replies')).json().unread, 0);
});
