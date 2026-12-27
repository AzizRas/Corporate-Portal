// Поиск в чате, как в Telegram: вкладки по типу медиа, «Собеседники», подписи в списке.
// Запуск: npx tsx --test test/chat-search.test.ts (БД portal_test_chatsrch пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatsrch`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatsrch WITH (FORCE)');
  await createDb(admin, 'portal_test_chatsrch');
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

test('Поиск: ссылки по всем чатам без текста, «Собеседники» — только личные', async () => {
  const op1 = await login('op1');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  const g = (await send(op1, 'POST', '/api/chat/groups', { kind: 'group', name: 'Поисковая', member_ids: [await uid('op3')] })).json().channel;
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'см. https://example.com/x' });
  await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'привет' });
  await send(op1, 'POST', `/api/chat/${g}`, { body: 'в группе' });
  const links = (await get(op1, '/api/chat/search?type=link')).json().messages;
  assert.ok(links.length >= 1 && links.every((m: any) => /https?:\/\//.test(m.body)), 'только сообщения со ссылками');
  assert.equal((await get(op1, '/api/chat/search?q=')).json().messages.length, 0, 'без текста и вкладки — пусто');
  const fr = (await get(op1, '/api/chat/frequent')).json().channels;
  assert.ok(fr.includes(dm), 'собеседник есть'); assert.ok(!fr.includes(g), 'группы нет — только личные');
  const list = (await get(op1, '/api/chat/channels')).json().channels;
  assert.equal(list.find((c: any) => c.id === g).members_n, 2);
  assert.ok('recently' in list.find((c: any) => c.id === dm).peer);
});

test('Поиск в одном чате: всего найдено, следующая порция, комментарии к постам не попадают', async () => {
  const op1 = await login('op1');
  const g = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Счётный', member_ids: [await uid('op3')] })).json().channel;
  const me = await uid('op1');
  await pool.query(`INSERT INTO chat_messages(channel,user_id,body) SELECT $1,$2,'накладная '||n FROM generate_series(1,60) n`, [g, me]);
  const first = (await pool.query(`SELECT min(id) id FROM chat_messages WHERE channel=$1 AND system IS NULL`, [g])).rows[0].id;
  await pool.query(`INSERT INTO chat_messages(channel,user_id,body,thread_id) VALUES($1,$2,'накладная в комментарии',$3)`, [g, me, first]);
  const url = `/api/chat/${encodeURIComponent(g)}/search?q=${encodeURIComponent('НАКЛАДНАЯ')}`;
  const a = (await get(op1, url)).json(), b = (await get(op1, `${url}&before=${a.messages[49].id}`)).json();
  assert.deepEqual([a.messages.length, a.total, a.more, b.messages.length, b.total, b.more], [50, 60, true, 10, 60, false]);
  assert.equal(new Set([...a.messages, ...b.messages].map((m: any) => m.id)).size, 60, 'порции не пересекаются');
  assert.deepEqual((await get(op1, `/api/chat/${encodeURIComponent(g)}/search?q=н`)).json(), { messages: [], total: 0, more: false });
});

test('Календарь чата: дни с сообщениями по Ташкенту, фото дня, чужим закрыто', async () => {
  const op1 = await login('op1'), me = await uid('op1');
  const g = (await send(op1, 'POST', '/api/chat/groups', { kind: 'group', name: 'Календарная', member_ids: [await uid('op3')] })).json().channel;
  await pool.query(`DELETE FROM chat_messages WHERE channel=$1`, [g]);
  const add = async (at: string) => (await pool.query(`INSERT INTO chat_messages(channel,user_id,body,created_at) VALUES($1,$2,'x',$3) RETURNING id`, [g, me, at])).rows[0].id;
  const file = async (m: number, mime: string, size: number, doc = false) => (await pool.query(`INSERT INTO chat_files(message_id,name,mime,size,path,as_doc) VALUES($1,'f',$2,$3,'x',$4) RETURNING id`, [m, mime, size, doc])).rows[0].id;
  await add('2026-10-05T10:00:00Z');
  const a = await add('2026-11-30T20:00:00Z');                       // в Ташкенте уже 1 декабря
  const photo = await file(a, 'image/jpeg', 1000); await file(a, 'image/jpeg', 9_000_000); await file(a, 'image/png', 10, true);
  await file(await add('2026-12-03T10:00:00Z'), 'application/pdf', 10);
  const url = (f: string, t: string) => `/api/chat/${encodeURIComponent(g)}/calendar?from=${f}&to=${t}`;
  assert.deepEqual((await get(op1, url('2026-11-30', '2027-01-10'))).json(), { first: '2026-10-05', days: [{ d: '2026-12-01', photo }, { d: '2026-12-03', photo: null }] });
  assert.equal((await get(await login('op2'), url('2026-11-30', '2027-01-10'))).statusCode, 403);
  for (const [f, t] of [['2026-01-01', '2026-12-31'], ['x', '2026-12-31'], ['2026-13-45', '2026-12-31']]) assert.equal((await get(op1, url(f, t))).statusCode, 400, f);
});
