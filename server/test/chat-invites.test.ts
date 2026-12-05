// Пригласительные ссылки, заявки на вступление, глобальный поиск и переход к дате.
// Запуск: npx tsx --test test/chat-settings.test.ts (БД portal_test_chatinv пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatinv`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatinv WITH (FORCE)');
  await createDb(admin, 'portal_test_chatinv');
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

test('Пригласительная ссылка: вход сразу, лимит, отзыв; только админы создают', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Ссылки', member_ids: [await uid('op2')] })).json().channel;
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/invites`, {})).statusCode, 403, 'участник не создаёт ссылку');
  const code = (await send(op1, 'POST', `/api/chat/${g}/invites`, { usage_limit: 1 })).json().code;
  assert.ok(code);
  const pv = (await get(op3, `/api/chat/join/${code}`)).json().invite;
  assert.equal(pv.name, 'Ссылки'); assert.equal(pv.member, false); assert.equal(pv.count, 2);
  const j = (await send(op3, 'POST', `/api/chat/join/${code}`)).json();
  assert.equal(j.joined, true); assert.equal(j.channel, g);
  assert.ok((await get(op3, '/api/chat/channels')).json().channels.some((c: any) => c.id === g));
  assert.ok((await get(op1, `/api/chat/${g}`)).json().messages.some((m: any) => m.system?.type === 'joined'));
  // лимит исчерпан
  assert.equal((await get(await login('op4'), `/api/chat/join/${code}`)).statusCode, 404);
  // отзыв
  const code2 = (await send(op1, 'POST', `/api/chat/${g}/invites`, { expires_in: 3600 })).json().code;
  assert.equal((await send(op2, 'DELETE', `/api/chat/invites/${code2}`)).statusCode, 404, 'отзывает только админ');
  assert.equal((await send(op1, 'DELETE', `/api/chat/invites/${code2}`)).statusCode, 200);
  assert.equal((await send(await login('op4'), 'POST', `/api/chat/join/${code2}`)).statusCode, 404);
  const list = (await get(op1, `/api/chat/${g}/invites`)).json().invites;
  assert.equal(list.length, 2); assert.ok(list.every((i: any) => !i.active));
  assert.equal((await get(op1, '/api/chat/join/nope')).statusCode, 404);
});

test('Ссылка с одобрением: заявка, одобрение и отклонение админом', async () => {
  const op1 = await login('op1'), op3 = await login('op3'), op4 = await login('op4');
  const c = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Закрытый канал', member_ids: [await uid('op2')] })).json().channel;
  const code = (await send(op1, 'POST', `/api/chat/${c}/invites`, { approval: true })).json().code;
  assert.equal((await send(op3, 'POST', `/api/chat/join/${code}`)).json().requested, true);
  assert.equal((await get(op3, `/api/chat/join/${code}`)).json().invite.requested, true);
  assert.equal((await send(op4, 'POST', `/api/chat/join/${code}`)).json().requested, true);
  assert.ok(!(await get(op3, '/api/chat/channels')).json().channels.some((x: any) => x.id === c), 'до одобрения не участник');
  const reqs = (await get(op1, `/api/chat/${c}/invites`)).json().requests;
  assert.equal(reqs.length, 2);
  assert.equal((await send(op3, 'POST', `/api/chat/${c}/requests/${await uid('op4')}`, { approve: true })).statusCode, 403);
  await send(op1, 'POST', `/api/chat/${c}/requests/${await uid('op3')}`, { approve: true });
  await send(op1, 'POST', `/api/chat/${c}/requests/${await uid('op4')}`, { approve: false });
  assert.ok((await get(op3, '/api/chat/channels')).json().channels.some((x: any) => x.id === c));
  assert.ok(!(await get(op4, '/api/chat/channels')).json().channels.some((x: any) => x.id === c));
  assert.equal((await get(op1, `/api/chat/${c}/invites`)).json().requests.length, 0);
});

test('Глобальный поиск: только доступные чаты, фильтр по чату и дате; переход к дате', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Секрет', member_ids: [await uid('op2')] })).json().channel;
  await send(op1, 'POST', `/api/chat/${g}`, { body: 'Пароль от склада зебра42' });
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  await send(op1, 'POST', `/api/chat/${dm}`, { body: 'зебра42 в личке' });
  const r = (await get(op2, `/api/chat/search?q=${encodeURIComponent('зебра42')}`)).json().messages;
  assert.equal(r.length, 2); assert.ok(r.every((m: any) => m.chat?.id));
  assert.equal((await get(op3, `/api/chat/search?q=${encodeURIComponent('зебра42')}`)).json().messages.length, 0, 'чужие чаты не ищутся');
  assert.equal((await get(op2, `/api/chat/search?q=${encodeURIComponent('зебра42')}&chat=${encodeURIComponent(g)}`)).json().messages.length, 1);
  assert.equal((await get(op2, `/api/chat/search?q=${encodeURIComponent('зебра42')}&to=2020-01-01`)).json().messages.length, 0);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  assert.equal((await get(op2, `/api/chat/search?q=${encodeURIComponent('зебра42')}&from=${today}&to=${today}`)).json().messages.length, 2);
  // дата: сегодняшний день — первое сообщение группы (системное «создал»), будущее — последнее
  const all = (await get(op1, `/api/chat/${g}`)).json().messages;
  assert.equal((await get(op1, `/api/chat/${g}/date?d=${today}`)).json().id, all[0].id);
  assert.equal((await get(op1, `/api/chat/${g}/date?d=2099-01-01`)).json().id, all[all.length - 1].id);
  assert.equal((await get(op1, `/api/chat/${g}/date?d=bad`)).statusCode, 400);
  // догрузка до сообщения: before + from
  const page = (await get(op1, `/api/chat/${g}?before=${all[all.length - 1].id}&from=${all[0].id}`)).json();
  assert.equal(page.messages[0].id, all[0].id); assert.equal(page.has_more, false);
});

test('Счётчики медиа: только непустые вкладки, скрытые у себя не считаются', async () => {
  const op1 = await login('op1');
  const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op3') })).json().channel;
  const id = (await send(op1, 'POST', `/api/chat/${dm}`, { body: 'см. https://example.com и www.example.org' })).json().id;
  let m = (await get(op1, `/api/chat/${dm}/media-counts`)).json().media;
  assert.equal(m.links, 1, 'сообщение с двумя ссылками — одна строка'); assert.equal(m.voice, 0); assert.equal(m.photos, 0);
  await send(op1, 'POST', '/api/chat/messages/delete', { ids: [id], scope: 'me' });
  m = (await get(op1, `/api/chat/${dm}/media-counts`)).json().media;
  assert.equal(m.links, 0, 'удалённое у себя не считается');
  assert.equal((await get(await login('op4'), `/api/chat/${dm}/media-counts`)).statusCode, 403);
});
