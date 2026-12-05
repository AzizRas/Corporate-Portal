// Чат, этап 4: «Избранное», каналы с комментариями, тихие и отложенные сообщения, опросы, закреплённые чаты, папки.
// Запуск: npx tsx --test test/chat-phase4.test.ts (БД portal_test_chat4 пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chat4`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chat4 WITH (FORCE)');
  await createDb(admin, 'portal_test_chat4');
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

let op1: any, op2: any, op3: any;

test('«Избранное»: свой чат у каждого, чужое закрыто, пересылка туда работает', async () => {
  op1 = await login('op1'); op2 = await login('op2'); op3 = await login('op3');
  const me = await uid('op1'), saved = `saved:${me}`;
  const list = (await get(op1, '/api/chat/channels')).json().channels;
  assert.ok(list.some((c: any) => c.id === saved && c.kind === 'saved'));
  const id = (await send(op1, 'POST', `/api/chat/${saved}`, { body: 'заметка себе' })).json().id;
  assert.ok(id);
  assert.equal((await get(op2, `/api/chat/${saved}`)).statusCode, 403, 'чужое «Избранное» закрыто');
  assert.equal((await send(op2, 'POST', `/api/chat/${saved}`, { body: 'x' })).statusCode, 403);
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const mid = (await send(op2, 'POST', `/api/chat/${dm}`, { body: 'важное' })).json().id;
  assert.equal((await send(op1, 'POST', '/api/chat/forward', { ids: [mid], to: saved })).statusCode, 200);
  assert.ok((await get(op1, `/api/chat/${saved}`)).json().messages.some((m: any) => m.body === 'важное' && m.fwd_from));
});

test('Канал: пишут владелец и админы, подписчики комментируют; комментарии не в ленте; посторонний не видит', async () => {
  const ch = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Новости смены', about: 'Объявления', member_ids: [await uid('op2')] })).json().channel;
  assert.match(ch, /^c:/);
  const c2 = (await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch);
  assert.equal(c2.kind, 'channel'); assert.equal(c2.role, 'member');
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}`, { body: 'я тоже напишу' })).json().error, 'channel_readonly');
  const h = (await get(op2, `/api/chat/${ch}`)).json();
  assert.equal(h.can_post, false); assert.equal((await get(op1, `/api/chat/${ch}`)).json().can_post, true);
  const post = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'Смена в 9:00' })).json().id;
  const cm = await send(op2, 'POST', `/api/chat/${ch}`, { body: 'Понял', thread_id: post });
  assert.equal(cm.statusCode, 200);
  const feed = (await get(op2, `/api/chat/${ch}`)).json().messages;
  assert.ok(!feed.some((m: any) => m.body === 'Понял'), 'комментарий не в ленте');
  assert.equal(feed.find((m: any) => m.id === post).comments, 1);
  const th = (await get(op1, `/api/chat/message/${post}/comments`)).json();
  assert.deepEqual(th.comments.map((m: any) => m.body), ['Понял']); assert.equal(th.post.id, post);
  // комментарий к комментарию — нельзя, в группе — тоже
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}`, { body: 'x', thread_id: cm.json().id })).statusCode, 400);
  assert.equal((await get(op3, `/api/chat/${ch}`)).statusCode, 403, 'не подписан — не видит');
  assert.equal((await get(op3, `/api/chat/message/${post}/comments`)).statusCode, 404);
  // в списке чатов последнее — пост, а не комментарий
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch).last_body, 'Смена в 9:00');
  assert.equal((await get(op2, `/api/chat/${ch}/members`)).json().about, 'Объявления');
});

test('Без звука: сообщение помечено; отложенное уходит в срок, его можно отправить сразу или отменить', async () => {
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op3') })).json().channel;
  const sid = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'тихо', silent: true })).json().id;
  const r3 = (await get(op3, `/api/chat/${dm}`)); assert.equal(r3.statusCode, 200, r3.body);
  assert.equal(r3.json().messages.find((m: any) => m.id === sid).silent, true);
  assert.equal((await send(op1, 'POST', `/api/chat/${dm}`, { body: 'вчера', send_at: new Date(Date.now() - 1000).toISOString() })).statusCode, 400);
  const at = new Date(Date.now() + 3600_000).toISOString();
  const s1 = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'по расписанию', send_at: at })).json();
  assert.equal(s1.scheduled, true);
  const s2 = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'отменю', send_at: at })).json();
  const s3 = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'сейчас же', send_at: at })).json();
  assert.equal((await get(op1, `/api/chat/${dm}/scheduled`)).json().items.length, 3);
  assert.equal((await get(op3, `/api/chat/${dm}/scheduled`)).json().items.length, 0, 'чужие отложенные не видны');
  assert.ok(!(await get(op3, `/api/chat/${dm}`)).json().messages.some((m: any) => m.body === 'по расписанию'));
  await send(op1, 'DELETE', `/api/chat/scheduled/${s2.id}`);
  assert.equal((await send(op1, 'POST', `/api/chat/scheduled/${s3.id}/send`)).statusCode, 200);
  await pool.query(`UPDATE chat_scheduled SET send_at=now() - interval '1 second' WHERE id=$1`, [s1.id]);
  await (await import('../src/modules/chat.js')).dispatchScheduledChat();
  const msgs = (await get(op3, `/api/chat/${dm}`)).json().messages.map((m: any) => m.body);
  assert.ok(msgs.includes('по расписанию') && msgs.includes('сейчас же') && !msgs.includes('отменю'));
  assert.equal((await get(op1, `/api/chat/${dm}/scheduled`)).json().items.length, 0);
});

test('Опросы: анонимный, открытый, несколько ответов, викторина, закрытие', async () => {
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  assert.equal((await send(op1, 'POST', `/api/chat/${dm}/poll`, { question: 'Q', options: ['a'] })).statusCode, 400, 'нужно 2 варианта');
  assert.equal((await send(op1, 'POST', `/api/chat/${dm}/poll`, { question: 'Q', options: ['a', 'a'] })).statusCode, 400, 'одинаковые варианты');
  const p = (await send(op1, 'POST', `/api/chat/${dm}/poll`, { question: 'Обед?', options: ['12:00', '13:00'] })).json().id;
  assert.equal((await send(op2, 'POST', `/api/chat/message/${p}/vote`, { options: [0, 1] })).statusCode, 400, 'один ответ');
  const v = (await send(op2, 'POST', `/api/chat/message/${p}/vote`, { options: [1] })).json().message.poll;
  assert.deepEqual(v.counts, [0, 1]); assert.deepEqual(v.mine, [1]); assert.equal(v.by, null, 'анонимный: кто голосовал не видно');
  const seen = (await get(op1, `/api/chat/${dm}`)).json().messages.find((m: any) => m.id === p).poll;
  assert.deepEqual(seen.mine, []); assert.equal(seen.voters, 1);
  // отозвать голос
  assert.deepEqual((await send(op2, 'POST', `/api/chat/message/${p}/vote`, { options: [] })).json().message.poll.counts, [0, 0]);
  // открытый, несколько ответов
  const o = (await send(op1, 'POST', `/api/chat/${dm}/poll`, { question: 'Что купить?', options: ['чай', 'кофе', 'сахар'], multiple: true, anonymous: false })).json().id;
  const ov = (await send(op2, 'POST', `/api/chat/message/${o}/vote`, { options: [0, 2] })).json().message.poll;
  assert.deepEqual(ov.counts, [1, 0, 1]); assert.deepEqual(ov.by[0], [await uid('op2')]);
  // викторина: ответ виден только после голоса, переголосовать нельзя
  const qz = (await send(op1, 'POST', `/api/chat/${dm}/poll`, { question: '2+2?', options: ['3', '4'], correct: 1 })).json().id;
  assert.equal((await get(op2, `/api/chat/${dm}`)).json().messages.find((m: any) => m.id === qz).poll.correct, null);
  assert.equal((await send(op2, 'POST', `/api/chat/message/${qz}/vote`, { options: [0] })).json().message.poll.correct, 1);
  assert.equal((await send(op2, 'POST', `/api/chat/message/${qz}/vote`, { options: [1] })).statusCode, 409);
  // закрыть может автор
  assert.equal((await send(op2, 'POST', `/api/chat/message/${p}/poll-close`)).statusCode, 403);
  assert.equal((await send(op1, 'POST', `/api/chat/message/${p}/poll-close`)).json().message.poll.closed, true);
  assert.equal((await send(op2, 'POST', `/api/chat/message/${p}/vote`, { options: [0] })).statusCode, 409);
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm).last_kind, 'poll');
});

test('Закреплённые чаты (до 5) и папки', async () => {
  const list = (await get(op1, '/api/chat/channels')).json().channels.map((c: any) => c.id).slice(0, 6);
  assert.equal(list.length, 6);
  for (const ch of list.slice(0, 5)) assert.equal((await send(op1, 'PUT', `/api/chat/${encodeURIComponent(ch)}/pin-chat`, { pinned: true })).statusCode, 200);
  assert.equal((await send(op1, 'PUT', `/api/chat/${encodeURIComponent(list[5])}/pin-chat`, { pinned: true })).json().error, 'pin_limit');
  await send(op1, 'PUT', '/api/chat/pinned-order', { channels: [list[4], list[3], list[2], list[1], list[0]] });
  const after = (await get(op1, '/api/chat/channels')).json().channels;
  assert.equal(after.find((c: any) => c.id === list[4]).pinned_pos, 0);
  assert.equal(after.find((c: any) => c.id === list[5]).pinned_pos, null);
  await send(op1, 'PUT', `/api/chat/${encodeURIComponent(list[0])}/pin-chat`, { pinned: false });
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === list[0]).pinned_pos, null);
  // папки (стандартные папки здесь не нужны — их проверяет chat-delete.test.ts)
  await pool.query(`UPDATE users SET chat_folders_seeded=true WHERE login IN ('op1','op2')`);
  assert.equal((await send(op1, 'POST', '/api/chat/folders', { name: 'Пусто' })).statusCode, 400, 'нужен тип или чат');
  const f = (await send(op1, 'POST', '/api/chat/folders', { name: 'Личные', kinds: ['dm', 'weird'] })).json().id;
  await send(op1, 'POST', '/api/chat/folders', { name: 'Работа', kinds: ['group', 'channel'], channels: ['general'], exclude_muted: true });
  let fs = (await get(op1, '/api/chat/folders')).json().folders;
  assert.deepEqual(fs.map((x: any) => x.name), ['Личные', 'Работа']); assert.deepEqual(fs[0].kinds, ['dm']);
  assert.equal((await send(op2, 'PUT', `/api/chat/folders/${f}`, { name: 'Чужая', kinds: ['dm'] })).statusCode, 404, 'чужую папку не изменить');
  await send(op1, 'PUT', `/api/chat/folders/${f}`, { name: 'Люди', kinds: ['dm'] });
  await send(op1, 'PUT', '/api/chat/folders-order', { ids: [fs[1].id, f] });
  fs = (await get(op1, '/api/chat/folders')).json().folders;
  assert.deepEqual(fs.map((x: any) => x.name), ['Работа', 'Люди']);
  await send(op1, 'DELETE', `/api/chat/folders/${f}`);
  assert.equal((await get(op1, '/api/chat/folders')).json().folders.length, 1);
  assert.equal((await get(op2, '/api/chat/folders')).json().folders.length, 0);
});
