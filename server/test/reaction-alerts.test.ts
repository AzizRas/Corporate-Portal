// Реакции на мои сообщения: ♥ до просмотра, одно обновляемое уведомление, настройка, заглушённый чат, каналы и свои реакции — без уведомлений.
// Запуск: npx tsx --test test/reaction-alerts.test.ts (БД portal_test_rx пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_rx`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let push: typeof import('../src/push.js');
const sent: { endpoint: string; payload: any }[] = [];

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_rx WITH (FORCE)');
  await createDb(admin, 'portal_test_rx');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  push = await import('../src/push.js');
  push.setPushSender(async (sub, payload) => { sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); });
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { push.setPushSender(null); await app.close(); await pool.end(); });

async function login(l: string) {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const send = (who: any, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query(`SELECT id FROM users WHERE login=$1`, [l])).rows[0].id as number;
const wait = () => new Promise((r) => setTimeout(r, 120));
const sub = (n: string) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } });

const cards: { ids: number[]; a: any }[] = [], rx: { id: number; ev: any }[] = [];
let A: any, B: any, C: any, a = 0, b = 0, c = 0, ch = '', mid = 0;
const react = (who: any, id: number, emoji = '👍') => send(who, 'POST', `/api/chat/message/${id}/react`, { emoji });
const post = async (who: any, where: string, body: string) => {
  const r = await send(who, 'POST', `/api/chat/${encodeURIComponent(where)}`, { body });
  assert.equal(r.statusCode, 200, r.body);
  return Number((await pool.query('SELECT max(id) AS id FROM chat_messages WHERE channel=$1', [where])).rows[0].id);
};
const hearts = async (who: any, where = ch) => (await app.inject({ method: 'GET', url: '/api/notify', ...who })).json().chat[where]?.rx ?? 0;
const clear = async () => { await wait(); sent.length = cards.length = rx.length = 0; };

test('подготовка: группа из трёх человек, у автора подключён push', async () => {
  const { liveBus } = await import('../src/live.js');
  const { chatBus } = await import('../src/modules/chat.js');
  liveBus.on('alert', (ids: number[], x: any) => { if (x.kind === 'reaction') cards.push({ ids, a: x }); });
  chatBus.on('rx', (id: number, ev: any) => rx.push({ id, ev }));
  [A, B, C] = [await login('op1'), await login('op2'), null];
  [a, b] = [await uid('op1'), await uid('op2')];
  const third = (await pool.query(`SELECT login,id FROM users WHERE active AND login NOT IN ('op1','op2','admin') AND login IS NOT NULL ORDER BY (login LIKE 'op%') DESC, id LIMIT 1`)).rows[0];
  C = await login(third.login); c = third.id;
  assert.equal((await send(A, 'POST', '/api/push/subscribe', sub('rx'))).statusCode, 200);
  ch = 'g:990001';
  await pool.query(`INSERT INTO chats(channel,kind,name) VALUES($1,'group','Колл-центр')`, [ch]);
  await pool.query(`INSERT INTO chat_members(channel,user_id,role) VALUES($1,$2,'owner'),($1,$3,'member'),($1,$4,'member')`, [ch, a, b, c]);
  mid = await post(A, ch, 'верно ||секрет||');
  await clear();
});

test('автору: карточка, push и ♥; скрытый текст не раскрыт; остальным ничего', async () => {
  assert.equal((await react(B, mid)).statusCode, 200);
  await wait();
  assert.equal(cards.length, 1); assert.deepEqual(cards[0].ids, [a]);
  assert.equal(cards[0].a.rx.more, 0);
  assert.equal(cards[0].a.body, '👍 «верно ▒▒▒»');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.tag, `rx${mid}`); assert.equal(sent[0].payload.silent, false);
  assert.match(sent[0].payload.url, new RegExp(`message=${mid}$`));
  assert.deepEqual(rx.map((x) => [x.id, x.ev.n]), [[a, 1]]);
  assert.equal(await hearts(A), 1); assert.equal(await hearts(B), 0);
  assert.equal(Number((await pool.query(`SELECT count(*) AS n FROM notifications WHERE body LIKE '%верно%' AND user_id=$1`, [a])).rows[0].n), 0, 'в колокольчик и Telegram не идёт');
});

test('второй человек обновляет то же уведомление без звука; повтор за минуту молчит', async () => {
  await clear();
  await react(C, mid, '🔥'); await wait();
  assert.equal(cards[0].a.rx.more, 1);
  assert.equal(sent[0].payload.tag, `rx${mid}`); assert.equal(sent[0].payload.silent, true); assert.match(sent[0].payload.title, / \+1 /);
  await clear();
  await react(C, mid, '🔥'); await react(C, mid, '🔥'); await wait();   // снял и снова поставил
  assert.equal(cards.length, 0); assert.equal(sent.length, 0);
  assert.equal(await hearts(A), 1);
});

test('снятые реакции гасят ♥; увиденные — тоже, и чужой человек погасить не может', async () => {
  await react(B, mid); await react(C, mid, '🔥');
  assert.equal(await hearts(A), 0);
  assert.equal(rx.at(-1)!.ev.n, 0);
  await react(B, mid);
  const url = `/api/chat/${encodeURIComponent(ch)}`;
  await send(B, 'POST', `${url}/reactions-seen`, { ids: [mid] });
  assert.equal(await hearts(A), 1);
  assert.deepEqual((await app.inject({ method: 'GET', url, ...A })).json().reaction_ids, [mid]);
  assert.deepEqual((await app.inject({ method: 'GET', url, ...B })).json().reaction_ids, []);
  assert.equal((await send(A, 'POST', `${url}/reactions-seen`, { ids: [mid, 'x', -1] })).statusCode, 200);
  assert.equal(await hearts(A), 0); assert.equal(rx.at(-1)!.ev.n, 0);
});

test('без уведомления: своя реакция, заглушённый чат и выключенная настройка (♥ при этом есть)', async () => {
  await clear();
  await react(A, mid, '🎉'); await wait();
  assert.equal(cards.length + sent.length + rx.length, 0); assert.equal(await hearts(A), 0);
  await pool.query(`INSERT INTO notify_prefs(user_id,muted) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET muted=$2`, [a, [ch]]);
  const m2 = await post(A, ch, 'второе'); await clear();
  await react(B, m2); await wait();
  assert.equal(cards.length + sent.length, 0); assert.equal(await hearts(A), 1);
  await pool.query(`UPDATE notify_prefs SET muted='{}' WHERE user_id=$1`, [a]);
  const off = await send(A, 'PUT', '/api/me/notify-prefs', { chat: true, mentions: true, news: true, reactions: false });
  assert.equal(off.json().prefs.reactions, false);
  // старая вкладка не присылает новое поле — выбор человека не сбрасывается
  assert.equal((await send(A, 'PUT', '/api/me/notify-prefs', { chat: true, mentions: true, news: true })).json().prefs.reactions, false);
  const m3 = await post(A, ch, 'третье'); await clear();
  await react(B, m3); await wait();
  assert.equal(cards.length + sent.length, 0); assert.equal(await hearts(A), 2);
  await send(A, 'PUT', '/api/me/notify-prefs', { chat: true, mentions: true, news: true, reactions: true });
});

test('каналы и вышедший из группы автор — без уведомлений', async () => {
  await pool.query(`INSERT INTO chats(channel,kind,name) VALUES('c:990002','channel','Новости')`);
  await pool.query(`INSERT INTO chat_members(channel,user_id,role) VALUES('c:990002',$1,'owner'),('c:990002',$2,'member')`, [a, b]);
  const p = await post(A, 'c:990002', 'пост'), m4 = await post(A, ch, 'четвёртое'); await clear();
  assert.equal((await react(B, p)).statusCode, 200); await wait();
  assert.equal(cards.length + sent.length + rx.length, 0); assert.equal(await hearts(A, 'c:990002'), 0);
  await pool.query('UPDATE chat_members SET left_at=now() WHERE channel=$1 AND user_id=$2', [ch, a]);
  assert.equal((await react(B, m4)).statusCode, 200); await wait();
  assert.equal(cards.length + sent.length + rx.length, 0);
});
