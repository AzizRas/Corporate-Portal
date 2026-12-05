// Личный архив чатов и пересылка без имени отправителя (Telegram).
// Запуск: npx tsx --test test/chat-settings.test.ts (БД portal_test_chatarch пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatarch`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatarch WITH (FORCE)');
  await createDb(admin, 'portal_test_chatarch');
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

test('Личный архив: только у себя; новое сообщение возвращает незаглушённый чат, заглушённый остаётся', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'привет' });
  const find = async (who: any) => (await get(who, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm);
  assert.equal((await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}/archive-me`, { archived: true })).statusCode, 200);
  assert.equal((await find(op1)).in_archive, true);
  assert.equal((await find(op2)).in_archive, false, 'у собеседника чат не в архиве');
  // своё сообщение не достаёт чат из архива
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'моё' });
  assert.equal((await find(op1)).in_archive, true);
  await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'новое' });
  assert.equal((await find(op1)).in_archive, false, 'новое сообщение вернуло чат');
  // заглушённый — остаётся в архиве
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}/archive-me`, { archived: true });
  await send(op1, 'PUT', `/api/chat/${encodeURIComponent(dm)}/mute`, { muted: true });
  await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'ещё' });
  assert.equal((await find(op1)).in_archive, true);
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}/archive-me`, { archived: false });
  assert.equal((await find(op1)).in_archive, false);
});

test('Пересылка: со скрытым именем отправителя подписи «Переслано от» нет', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const id = (await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'исходное' })).json().id;
  const saved = (await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.kind === 'saved').id;
  const a = (await send(op1, 'POST', '/api/chat/forward', { ids: [id], to: saved })).json().ids[0];
  const b = (await send(op1, 'POST', '/api/chat/forward', { ids: [id], to: saved, hide_sender: true })).json().ids[0];
  const msgs = (await get(op1, `/api/chat/${encodeURIComponent(saved)}`)).json().messages;
  assert.ok(msgs.find((m: any) => m.id === a).fwd_from);
  assert.equal(msgs.find((m: any) => m.id === b).fwd_from ?? null, null);
  assert.equal(msgs.find((m: any) => m.id === b).body, 'исходное');
});

test('«Избранное»: источники — «Мои заметки» первыми, затем авторы пересланного; чужим и не-избранному нельзя', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const saved = (await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.kind === 'saved').id;
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(saved)}`, { body: 'своя заметка' });
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const id = (await send(op2, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'для сохранения' })).json().id;
  await send(op1, 'POST', '/api/chat/forward', { ids: [id], to: saved });
  const r = await get(op1, `/api/chat/${encodeURIComponent(saved)}/saved-sources`);
  assert.equal(r.statusCode, 200);
  const src = r.json().sources;
  assert.equal(src[0].key, '', 'свои заметки первыми'); assert.equal(src[0].kind, 'notes');
  const fromOp2 = src.find((x: any) => x.kind === 'user' && x.body === 'для сохранения');
  assert.ok(fromOp2 && fromOp2.user_id === await uid('op2'));
  // у пересланного запомнен оригинал: чат и сообщение (кнопка «→» в «Избранном»)
  const last = (await get(op1, `/api/chat/${encodeURIComponent(saved)}`)).json().messages.filter((m: any) => m.fwd_from).pop();
  assert.equal(last.fwd_channel, dm); assert.equal(Number(last.fwd_msg_id), id); assert.equal(last.fwd_user_id, await uid('op2'));
  // пересылка пересланного сохраняет исходник
  const again = (await send(op1, 'POST', '/api/chat/forward', { ids: [last.id], to: saved })).json().ids[0];
  const m2 = (await get(op1, `/api/chat/${encodeURIComponent(saved)}`)).json().messages.find((m: any) => m.id === again);
  assert.equal(Number(m2.fwd_msg_id), id);
  assert.equal((await get(op2, `/api/chat/${encodeURIComponent(saved)}/saved-sources`)).statusCode, 404);
  assert.equal((await get(op1, `/api/chat/${encodeURIComponent(dm)}/saved-sources`)).statusCode, 404);
});

test('Пост канала, пересланный в «Избранное», подписан каналом и группируется по каналу', async () => {
  const hr = await login('hr');
  const ch = (await send(hr, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Новости теста', member_ids: [await uid('op1')] })).json().channel;
  const id = (await send(hr, 'POST', `/api/chat/${encodeURIComponent(ch)}`, { body: 'пост' })).json().id;
  const op1 = await login('op1');
  const saved = (await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.kind === 'saved').id;
  await send(op1, 'POST', '/api/chat/forward', { ids: [id], to: saved });
  const m = (await get(op1, `/api/chat/${encodeURIComponent(saved)}`)).json().messages.filter((x: any) => x.fwd_from).pop();
  assert.equal(m.fwd_from, 'Новости теста'); assert.equal(m.fwd_chat.kind, 'channel');
  const src = (await get(op1, `/api/chat/${encodeURIComponent(saved)}/saved-sources`)).json().sources.find((x: any) => x.kind === 'chat');
  assert.equal(src.key, `c:${ch}`); assert.equal(src.label, 'Новости теста'); assert.equal(src.chat.id, ch);
});
