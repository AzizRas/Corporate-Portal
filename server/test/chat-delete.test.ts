// Удаление и выход из чатов, возврат создателя, «непрочитанное», стандартные папки.
// Запуск: npx tsx --test test/chat-settings.test.ts (БД portal_test_chatdel пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatdel`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatdel WITH (FORCE)');
  await createDb(admin, 'portal_test_chatdel');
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

test('Стандартные папки создаются каждому один раз, удалённые не возвращаются', async () => {
  const op3 = await login('op3');
  const fs = (await get(op3, '/api/chat/folders')).json().folders;
  assert.deepEqual(fs.map((f: any) => f.preset), ['dm', 'group', 'channel', 'unread']);
  assert.equal(fs[3].exclude_read, true);
  assert.deepEqual([fs[1].kinds, fs[2].kinds], [['group', 'company'], ['channel']], '«Общий» и отделы — группы: пишут все');
  await send(op3, 'DELETE', `/api/chat/folders/${fs[0].id}`);
  assert.equal((await get(op3, '/api/chat/folders')).json().folders.length, 3, 'не пересоздаётся');
  await send(op3, 'PUT', `/api/chat/folders/${fs[1].id}`, { name: 'Мои группы', kinds: ['group'] });
  assert.equal((await get(op3, '/api/chat/folders')).json().folders.find((f: any) => f.id === fs[1].id).preset, null, 'переименованная — своя');
});

test('Личный чат: удалить у себя или у обоих', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  await send(op1, 'POST', `/api/chat/${dm}`, { body: 'раз' }); await send(op2, 'POST', `/api/chat/${dm}`, { body: 'два' });
  assert.equal((await send(op1, 'POST', `/api/chat/${dm}/delete-chat`, {})).json().for_all, false);
  assert.equal((await get(op1, `/api/chat/${dm}`)).json().messages.length, 0, 'у меня пусто');
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === dm).last_at, null, 'и чат уходит из списка');
  assert.equal((await get(op2, `/api/chat/${dm}`)).json().messages.length, 2, 'у собеседника осталось');
  await send(op2, 'POST', `/api/chat/${dm}`, { body: 'три' });
  assert.equal((await get(op1, `/api/chat/${dm}`)).json().messages.length, 1, 'новое сообщение возвращает чат');
  assert.equal((await send(op2, 'POST', `/api/chat/${dm}/delete-chat`, { for_all: true })).json().for_all, true);
  assert.equal((await get(op1, `/api/chat/${dm}`)).json().messages.length, 0);
  assert.equal((await get(op2, `/api/chat/${dm}`)).json().messages.length, 0);
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Не личка', member_ids: [await uid('op2')] })).json().channel;
  assert.equal((await send(op1, 'POST', `/api/chat/${g}/delete-chat`, {})).statusCode, 400);
});

test('Выход создателя по ошибке: «покинул», возврат с правами владельца; удалённую вернуть нельзя', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const g = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Мой канал', member_ids: [await uid('op2')] })).json().channel;
  const r = (await send(op1, 'POST', `/api/chat/${g}/leave`)).json();
  assert.equal(r.can_return, true);
  assert.ok((await get(op2, `/api/chat/${g}`)).json().messages.some((m: any) => m.system?.type === 'left'));
  assert.ok((await get(op1, '/api/chat/left')).json().chats.some((c: any) => c.id === g));
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/return`)).statusCode, 404, 'вернуться может только создатель');
  assert.equal((await send(op1, 'POST', `/api/chat/${g}/return`)).statusCode, 200);
  const ch = (await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === g);
  assert.equal(ch.role, 'owner');
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === g).role, 'admin', 'временный владелец стал админом');
  assert.ok(!(await get(op1, '/api/chat/left')).json().chats.some((c: any) => c.id === g));
  await send(op1, 'DELETE', `/api/chat/${g}`);
  assert.ok(!(await get(op1, '/api/chat/left')).json().chats.some((c: any) => c.id === g));
  assert.equal((await send(op1, 'POST', `/api/chat/${g}/return`)).statusCode, 404);
});

test('Пометить как непрочитанное: метка до открытия чата', async () => {
  const op1 = await login('op1');
  assert.equal((await send(op1, 'POST', '/api/chat/general/unread', {})).statusCode, 200);
  assert.equal((await get(op1, '/api/notify')).json().chat.general?.marked, true);
  await get(op1, '/api/chat/general');
  assert.ok(!(await get(op1, '/api/notify')).json().chat.general?.marked);
});
