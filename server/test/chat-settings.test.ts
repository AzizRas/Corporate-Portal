// Настройки групп и каналов: права участников, медленный режим, комментарии, фото, передача и удаление; карточка человека.
// Запуск: npx tsx --test test/chat-settings.test.ts (БД portal_test_chatset пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chatset`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chatset WITH (FORCE)');
  await createDb(admin, 'portal_test_chatset');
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

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function multipart(name: string, filename: string, mime: string, buf: Buffer) {
  const b = '----x' + Date.now();
  const body = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]);
  return { payload: body, headers: { 'content-type': `multipart/form-data; boundary=${b}` } };
}

test('Группа: права участников, медленный режим, кто меняет название, фото, передача владения, удаление', async () => {
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Смена', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const info = (await get(op2, `/api/chat/${g}/members`)).json();
  assert.equal(info.settings.perms.send_messages, true); assert.equal(info.can_manage, false);
  // участник не меняет права
  assert.equal((await send(op2, 'PATCH', `/api/chat/${g}`, { perms: { send_messages: false } })).statusCode, 403);
  assert.equal((await send(op2, 'PATCH', `/api/chat/${g}`, { name: 'Взлом' })).statusCode, 403, 'менять сведения — по праву');
  // запретить писать — участник молчит, админ пишет
  assert.equal((await send(op1, 'PATCH', `/api/chat/${g}`, { perms: { send_messages: false, change_info: true } })).statusCode, 200);
  assert.equal((await send(op2, 'POST', `/api/chat/${g}`, { body: 'можно?' })).json().error, 'no_rights');
  assert.equal((await send(op1, 'POST', `/api/chat/${g}`, { body: 'админ пишет' })).statusCode, 200);
  assert.equal((await send(op2, 'PATCH', `/api/chat/${g}`, { name: 'Смена №2' })).statusCode, 200, 'с правом change_info участник меняет название');
  // запрет опросов
  await send(op1, 'PATCH', `/api/chat/${g}`, { perms: { send_messages: true, send_polls: false } });
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/poll`, { question: 'Q', options: ['a', 'b'] })).json().error, 'no_rights_polls');
  // добавлять участников — по праву
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/members`, { user_ids: [await uid('op4')] })).statusCode, 403);
  await send(op1, 'PATCH', `/api/chat/${g}`, { perms: { add_members: true } });
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/members`, { user_ids: [await uid('op4')] })).statusCode, 200);
  // медленный режим
  assert.equal((await send(op1, 'PATCH', `/api/chat/${g}`, { slow_mode: 7 })).statusCode, 400, 'только из списка');
  await send(op1, 'PATCH', `/api/chat/${g}`, { slow_mode: 60 });
  assert.equal((await send(op2, 'POST', `/api/chat/${g}`, { body: 'раз' })).statusCode, 200);
  const slow = await send(op2, 'POST', `/api/chat/${g}`, { body: 'два' });
  assert.equal(slow.statusCode, 429); assert.ok(slow.json().wait > 0 && slow.json().wait <= 60);
  assert.equal((await send(op1, 'POST', `/api/chat/${g}`, { body: 'админам можно' })).statusCode, 200);
  // фото
  assert.equal((await app.inject({ method: 'POST', url: `/api/chat/${g}/photo`, ...op1, ...multipart('file', 'a.txt', 'text/plain', Buffer.from('x')) })).statusCode, 400);
  const ph = await app.inject({ method: 'POST', url: `/api/chat/${g}/photo`, ...op1, ...multipart('file', 'a.png', 'image/png', PNG) });
  assert.equal(ph.statusCode, 200, ph.body);
  assert.equal((await get(op3, `/api/chat/${g}/photo`)).headers['content-type'], 'image/png');
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === g).photo_v, 1);
  // передача владения
  assert.equal((await send(op2, 'POST', `/api/chat/${g}/transfer`, { user_id: await uid('op3') })).statusCode, 403);
  assert.equal((await send(op1, 'POST', `/api/chat/${g}/transfer`, { user_id: await uid('op2') })).statusCode, 200);
  const roles = (await get(op1, `/api/chat/${g}/members`)).json().members.map((m: any) => [m.name, m.role]);
  assert.ok(roles.some((r: any) => r[1] === 'owner'));
  assert.equal((await get(op1, '/api/chat/channels')).json().channels.find((c: any) => c.id === g).role, 'admin');
  // удалить может только владелец
  assert.equal((await send(op1, 'DELETE', `/api/chat/${g}`)).statusCode, 403);
  assert.equal((await send(op2, 'DELETE', `/api/chat/${g}`)).statusCode, 200);
  assert.ok(!(await get(op3, '/api/chat/channels')).json().channels.some((c: any) => c.id === g), 'у всех пропала');
});

test('Канал: подписчики не видят список подписчиков; комментарии можно выключить', async () => {
  const op1 = await login('op1'), op2 = await login('op2');
  const c = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Объявления', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const sub = (await get(op2, `/api/chat/${c}/members`)).json();
  assert.equal(sub.count, 3); assert.deepEqual(sub.members.map((m: any) => m.role), ['owner'], 'подписчик видит только администраторов');
  assert.equal((await get(op1, `/api/chat/${c}/members`)).json().members.length, 3);
  const post = (await send(op1, 'POST', `/api/chat/${c}`, { body: 'Пост' })).json().id;
  await send(op1, 'PATCH', `/api/chat/${c}`, { comments: false, sign_posts: true });
  assert.equal((await send(op2, 'POST', `/api/chat/${c}`, { body: 'коммент', thread_id: post })).json().error, 'comments_off');
  const ch = (await get(op2, '/api/chat/channels')).json().channels.find((x: any) => x.id === c);
  assert.equal(ch.comments, false); assert.equal(ch.sign_posts, true);
});

test('Карточка человека: сведения, общие группы, личный чат', async () => {
  const op1 = await login('op1');
  const r = (await get(op1, `/api/chat/user/${await uid('op2')}`)).json();
  assert.ok(r.user.name); assert.ok('position' in r.user && 'phone' in r.user);
  // как в Telegram: каналы в «общих группах» не показываем — подписчики канала друг друга не видят
  assert.ok(!r.common.some((g: any) => g.name === 'Объявления'));
  assert.ok(r.common.every((g: any) => g.kind === 'group'));
  assert.equal((await get(op1, '/api/chat/user/99999999')).statusCode, 404);
});
