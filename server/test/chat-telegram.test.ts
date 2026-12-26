// Чат в стиле мессенджера: правка, реакции, пересылка, стикеры, «печатает…», «в сети», превью в списке.
// Запуск: npx tsx --test test/chat-telegram.test.ts (БД portal_test_chattg пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_chattg`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_chattg WITH (FORCE)');
  await createDb(admin, 'portal_test_chattg');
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

let ch = '', op1: any, op2: any, msgId = 0;

test('Правка: только автор, помечается «изм.», изменение подтягивается опросом', async () => {
  op1 = await login('op1'); op2 = await login('op2');
  ch = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
  msgId = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'Привет, опечатка' })).json().id;
  const first = (await get(op2, `/api/chat/${ch}`)).json();
  assert.equal(first.messages.at(-1).edited_at, null);
  assert.equal((await send(op2, 'PATCH', `/api/chat/message/${msgId}`, { body: 'взлом' })).statusCode, 403, 'чужое править нельзя');
  assert.equal((await send(op1, 'PATCH', `/api/chat/message/${msgId}`, { body: '  ' })).statusCode, 400, 'пустое нельзя');
  assert.equal((await send(op1, 'PATCH', `/api/chat/message/${msgId}`, { body: 'Привет, исправлено' })).statusCode, 200);
  const poll = (await get(op2, `/api/chat/${ch}?after=${msgId}&since=${first.now - 5000}`)).json();
  assert.equal(poll.messages.length, 0);
  assert.equal(poll.updated[0].body, 'Привет, исправлено');
  assert.ok(poll.updated[0].edited_at, 'есть пометка правки');
});

test('Реакции: включение/выключение, счёт, «моя», только разрешённые', async () => {
  assert.equal((await send(op2, 'PUT', `/api/chat/message/${msgId}/react`, { emoji: '👍' })).json().on, true);
  assert.equal((await send(op1, 'PUT', `/api/chat/message/${msgId}/react`, { emoji: '👍' })).json().on, true);
  assert.equal((await send(op1, 'PUT', `/api/chat/message/${msgId}/react`, { emoji: '🦖' })).statusCode, 400, 'эмодзи из набора');
  const m1 = (await get(op1, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === msgId);
  assert.deepEqual(m1.reactions.map(({ emoji, count, has_mine }: any) => ({ emoji, count, has_mine })), [{ emoji: '👍', count: 2, has_mine: true }]);
  await send(op1, 'PUT', `/api/chat/message/${msgId}/react`, { emoji: '👍' });   // снять свою
  const m2 = (await get(op1, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === msgId);
  assert.deepEqual(m2.reactions.map(({ emoji, count, has_mine }: any) => ({ emoji, count, has_mine })), [{ emoji: '👍', count: 1, has_mine: false }]);
  const outsider = await login('dilnoza');
  assert.equal((await send(outsider, 'PUT', `/api/chat/message/${msgId}/react`, { emoji: '👍' })).statusCode, 403, 'чужая переписка закрыта');
});

test('Кто отреагировал: в переписке видно всем участникам, посторонним и в канале — нет', async () => {
  const id = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'оцените' })).json().id;
  await send(op2, 'PUT', `/api/chat/message/${id}/react`, { emoji: '👍' });
  await send(op1, 'PUT', `/api/chat/message/${id}/react`, { emoji: '🔥' });
  const r = await get(op1, `/api/chat/message/${id}/reactions`);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().people.map((p: any) => [p.user_id, p.emoji]).sort(), [[await uid('op1'), '🔥'], [await uid('op2'), '👍']].sort());
  const m = (await get(op1, `/api/chat/${ch}`)).json().messages.find((x: any) => x.id === id);
  assert.deepEqual(m.reactions.find((x: any) => x.emoji === '👍').people.map((p: any) => p.id), [await uid('op2')], 'лица рядом с реакцией');
  assert.equal((await get(await login('dilnoza'), `/api/chat/message/${id}/reactions`)).statusCode, 404, 'чужая переписка закрыта');

  // канал: только число — ни в ленте, ни в событии, ни списком
  const { eventFor } = await import('../src/modules/chat.js');
  const ev = { type: 'reaction', channel: 'c:1', message: { reactions: [{ emoji: '👍', count: 1, users: [7], names: ['A'], people: [{ id: 7 }] }] } };
  assert.deepEqual(eventFor(ev, 7).message.reactions, [{ emoji: '👍', count: 1, has_mine: true }]);
  assert.deepEqual(eventFor(ev, 8).message.reactions, [{ emoji: '👍', count: 1, has_mine: false }]);
  const made = (await send(op1, 'POST', '/api/chat/groups', { kind: 'channel', name: 'Канал реакций', member_ids: [await uid('op2')] })).json();
  assert.ok(made.channel?.startsWith('c:'), JSON.stringify(made));
  const post = (await send(op1, 'POST', `/api/chat/${made.channel}`, { body: 'пост' })).json().id;
  await send(op1, 'PUT', `/api/chat/message/${post}/react`, { emoji: '👍' });
  assert.equal((await get(op1, `/api/chat/message/${post}/reactions`)).statusCode, 403);
  const cm = (await get(op1, `/api/chat/${made.channel}`)).json().messages.find((x: any) => x.id === post);
  assert.deepEqual(cm.reactions, [{ emoji: '👍', count: 1, has_mine: true }]);
});

test('Стикеры: только из набора; в списке чатов — превью последнего сообщения', async () => {
  assert.equal((await send(op1, 'POST', `/api/chat/${ch}`, { sticker: 'not-real' })).statusCode, 400);
  assert.equal((await send(op1, 'POST', `/api/chat/${ch}`, { sticker: 'party' })).statusCode, 200);
  const m = (await get(op2, `/api/chat/${ch}`)).json().messages.at(-1);
  assert.equal(m.sticker, 'party');
  const list = (await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch);
  assert.equal(list.last_body, '🖼 Стикер');
  assert.equal(list.last_user_id, await uid('op1'));
  assert.equal((await send(op1, 'PATCH', `/api/chat/message/${m.id}`, { body: 'x' })).statusCode, 400, 'стикер не правится');
});

test('Пересылка: в другой доступный чат с именем автора оригинала', async () => {
  const to = (await send(op2, 'POST', '/api/chat/dm', { user_id: await uid('op3') })).json().channel;
  const r = await send(op2, 'POST', `/api/chat/message/${msgId}/forward`, { to });
  assert.equal(r.statusCode, 200);
  const op3 = await login('op3');
  const m = (await get(op3, `/api/chat/${to}`)).json().messages.at(-1);
  assert.equal(m.body, 'Привет, исправлено');
  assert.ok(m.fwd_from, 'видно, откуда переслано');
  assert.equal((await send(op2, 'POST', `/api/chat/message/${msgId}/forward`, { to: ch.replace(/\d+$/, '99999') })).statusCode, 403, 'в закрытый чат нельзя');
});

test('«Печатает…» и «в сети» для собеседника', async () => {
  assert.equal((await send(op1, 'POST', `/api/chat/${ch}/typing`)).statusCode, 200);
  const r = (await get(op2, `/api/chat/${ch}`)).json();
  assert.equal(r.typing.length, 1, 'op2 видит, что op1 печатает');
  assert.equal(r.peer.online, true, 'op1 только что был активен');
  const own = (await get(op1, `/api/chat/${ch}`)).json();
  assert.equal(own.typing.length, 0, 'себя не показываем');
  assert.equal((await send(await login('dilnoza'), 'POST', `/api/chat/${ch}/typing`)).statusCode, 403);
});

test('Правка: через сутки нельзя; ТЗ-маршруты /messages/:id работают и принимают text', async () => {
  const id = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'старое' })).json().id;
  assert.equal((await send(op1, 'PATCH', `/api/chat/messages/${id}`, { text: 'новое' })).statusCode, 200);
  assert.equal((await send(op2, 'POST', `/api/chat/messages/${id}/react`, { emoji: '👏' })).json().on, true);
  await pool.query(`UPDATE chat_messages SET created_at = now() - interval '25 hours' WHERE id=$1`, [id]);
  assert.equal((await send(op1, 'PATCH', `/api/chat/messages/${id}`, { text: 'поздно' })).statusCode, 409);
  const m = (await get(op1, `/api/chat/${ch}`)).json().messages.find((x: any) => x.id === id);
  assert.equal(m.body, 'новое');
});

test('SSE: подписчик получает событие о новом сообщении, посторонний — нет', async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as any).port;
  const cookie = (who: any) => Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const open = async (who: any) => {
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/chat/stream`, { headers: { cookie: cookie(who) }, signal: ctl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body!.getReader(), dec = new TextDecoder();
    let buf = '';
    const next = async (ms: number) => {
      const t = setTimeout(() => ctl.abort(), ms);
      try { for (;;) { const { value, done } = await reader.read(); if (done) return buf; buf += dec.decode(value); if (/"channel"/.test(buf)) return buf; } }
      catch { return buf; } finally { clearTimeout(t); }
    };
    return { next, close: () => ctl.abort() };
  };
  const mine = await open(op2), stranger = await open(await login('dilnoza'));
  await new Promise((r) => setTimeout(r, 150));
  await send(op1, 'POST', `/api/chat/${ch}`, { body: 'по SSE' });
  const got = await mine.next(2000);
  assert.ok(got.includes(JSON.stringify({ channel: ch })), 'участник получил событие');
  const other = await stranger.next(600);
  assert.ok(!other.includes('"channel"'), 'чужой личный чат не светится');
  mine.close(); stranger.close();
});


test('Профиль коллеги показывает рабочие данные и скрывает отключённую активность', async () => {
  const viewer = await login('op1'), peer = await login('op2');
  const peerId = await uid('op2');
  assert.equal((await send(peer, 'POST', '/api/me/presence', {})).statusCode, 204);
  const url = `/api/people/${peerId}/profile`;
  const visible = (await get(viewer, url)).json().person;
  assert.equal(visible.id, peerId);
  assert.ok(visible.last_active_at);
  for (const field of ['phone', 'pass_hash', 'salary', 'roles']) assert.ok(!(field in visible));
  assert.equal((await get(viewer, `/api/people/${await uid('admin')}/profile`)).statusCode, 404);
  const hidden = await app.inject({ method: 'PUT', url: '/api/me/presence', payload: { visible: false }, ...peer });
  assert.equal(hidden.statusCode, 200, hidden.body);
  await send(peer, 'POST', '/api/me/presence', {});
  assert.equal((await get(viewer, url)).json().person.last_active_at, null);
});

test('Список чатов и первая загрузка: вид последнего сообщения, черта «Непрочитанные», «печатает…» в поток', async () => {
  const { chatBus } = await import('../src/modules/chat.js');
  const uid1 = await uid('op1');
  const list1 = (await get(op2, '/api/chat/channels')).json().channels.find((c: any) => c.id === ch);
  assert.equal(list1.last_kind, 'text');
  // op2 дочитал до последнего; op1 пишет ещё два — при открытии op2 получает прежнюю отметку
  await get(op2, `/api/chat/${ch}`);
  const seen = (await get(op2, `/api/chat/${ch}`)).json();
  const mark = seen.messages.at(-1).id;
  assert.equal(seen.last_read, mark, 'всё уже прочитано');
  await send(op1, 'POST', `/api/chat/${ch}`, { body: 'раз' });
  await send(op1, 'POST', `/api/chat/${ch}`, { body: 'два' });
  const open = (await get(op2, `/api/chat/${ch}`)).json();
  assert.equal(open.last_read, mark, 'черта — после последнего прочитанного');
  assert.equal((await get(op2, `/api/chat/${ch}`)).json().last_read, open.messages.at(-1).id, 'после открытия прочитано всё');
  assert.equal((await get(op2, `/api/chat/${ch}?after=${mark}`)).json().last_read, null, 'дозагрузка черту не трогает');
  const events: any[] = [];
  const on = (e: any) => events.push(e);
  chatBus.on(`chat:${ch}`, on);
  await send(op1, 'POST', `/api/chat/${ch}/typing`);
  chatBus.off(`chat:${ch}`, on);
  assert.ok(events.some((e) => e.type === 'typing' && e.userId === uid1 && e.name), 'событие с именем');
});

test('Пересылка пачкой, удаление у себя и у всех, расширенные реакции, длинные сообщения', async () => {
  const op3 = await login('op3');
  const g = (await send(op1, 'POST', '/api/chat/groups', { name: 'Пачка', member_ids: [await uid('op2'), await uid('op3')] })).json().channel;
  const a = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'первое' })).json().id;
  const b = (await send(op2, 'POST', `/api/chat/${ch}`, { sticker: 'party' })).json().id;
  // порядок пересылки — по времени, даже если выбрали наоборот
  const fw = await send(op2, 'POST', '/api/chat/forward', { ids: [b, a], to: g });
  assert.equal(fw.statusCode, 200, fw.body);
  const got = (await get(op3, `/api/chat/${g}`)).json().messages.filter((m: any) => !m.system);
  assert.deepEqual(got.map((m: any) => [m.body === 'первое', m.sticker]), [[true, null], [false, 'party']]);
  assert.ok(got.every((m: any) => m.fwd_from), 'видно, откуда переслано');
  assert.equal((await send(op3, 'POST', '/api/chat/forward', { ids: [a], to: g })).statusCode, 404, 'из чужого чата не переслать');
  // у себя: скрыто только у op2
  const c = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'скрою у себя' })).json().id;
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [c], scope: 'me' })).statusCode, 200);
  assert.ok(!(await get(op2, `/api/chat/${ch}`)).json().messages.some((m: any) => m.id === c), 'у op2 скрыто');
  assert.ok((await get(op1, `/api/chat/${ch}`)).json().messages.some((m: any) => m.id === c), 'у op1 осталось');
  assert.notEqual((await get(op2, '/api/chat/channels')).json().channels.find((x: any) => x.id === ch).last_body, 'скрою у себя', 'превью без скрытого');
  // у всех: своё — можно; в группе чужое без прав — нет, и тогда пачка не трогается целиком
  const g3 = (await send(op3, 'POST', `/api/chat/${g}`, { body: 'от op3' })).json().id;
  const g2 = (await send(op2, 'POST', `/api/chat/${g}`, { body: 'от op2' })).json().id;
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [g2, g3], scope: 'all' })).statusCode, 403);
  assert.ok((await get(op2, `/api/chat/${g}`)).json().messages.some((m: any) => m.id === g2), 'ничего не удалено');
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [b], scope: 'all' })).statusCode, 200);
  assert.ok(!(await get(op1, `/api/chat/${ch}`)).json().messages.some((m: any) => m.id === b));
  // в личке, как в Telegram, можно удалить у обоих и сообщение собеседника
  const d = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'удалит собеседник' })).json().id;
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [d], scope: 'all' })).statusCode, 200);
  assert.ok(!(await get(op1, `/api/chat/${ch}`)).json().messages.some((m: any) => m.id === d), 'у автора тоже исчезло');
  assert.equal((await send(op2, 'POST', '/api/chat/messages/delete', { ids: [a], scope: 'x' })).statusCode, 400);
  // реакции из набора Telegram; длинный текст до 4096
  assert.equal((await send(op2, 'POST', `/api/chat/message/${a}/react`, { emoji: '🤝' })).statusCode, 200);
  const long = 'я'.repeat(5000);
  const lid = (await send(op1, 'POST', `/api/chat/${ch}`, { body: long })).json().id;
  assert.equal((await get(op1, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === lid).body.length, 4096);
});

test('Быстрый чат: события несут сообщение, закрепить «для себя», выключить на время, очистить историю, прочитано без перезапроса', async () => {
  const { chatBus } = await import('../src/modules/chat.js');
  const events: any[] = []; const on = (e: any) => events.push(e);
  chatBus.on(`chat:${ch}`, on);
  const id = (await send(op1, 'POST', `/api/chat/${ch}`, { body: 'быстро', client_id: 'tmp-1' })).json().id;
  await send(op2, 'POST', `/api/chat/message/${id}/react`, { emoji: '👍' });
  chatBus.off(`chat:${ch}`, on);
  const nm = events.find((e) => e.type === 'new_msg' && e.messageId === id);
  assert.equal(nm.message.body, 'быстро'); assert.equal(nm.client_id, 'tmp-1', 'отправитель узнаёт своё сообщение');
  const rx = events.find((e) => e.type === 'reaction' && e.messageId === id);
  assert.deepEqual(rx.message.reactions.map((r: any) => [r.emoji, r.users.length]), [['👍', 1]]);
  // прочитано
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}/read`, { last_id: id })).statusCode, 200);
  // закрепить для себя: видно только мне; «для всех» в личке — обоим
  assert.equal((await send(op2, 'POST', `/api/chat/message/${id}/pin`, { pinned: true, scope: 'me' })).json().scope, 'me');
  const p2 = (await get(op2, `/api/chat/${ch}/pins`)).json();
  assert.ok(p2.messages.some((m: any) => m.id === id && m.scope === 'me'));
  assert.ok(!(await get(op1, `/api/chat/${ch}/pins`)).json().messages.some((m: any) => m.id === id), 'у собеседника не закреплено');
  assert.ok((await get(op2, `/api/chat/${ch}`)).json().messages.find((m: any) => m.id === id).pinned_me);
  await send(op2, 'POST', `/api/chat/message/${id}/pin`, { pinned: false, scope: 'me' });
  assert.ok(!(await get(op2, `/api/chat/${ch}/pins`)).json().messages.some((m: any) => m.id === id));
  // на время
  const r = (await send(op2, 'PUT', `/api/chat/${ch}/mute`, { muted: true, for_sec: 3600 })).json();
  assert.ok(r.until);
  let c = (await get(op2, '/api/chat/channels')).json().channels.find((x: any) => x.id === ch);
  assert.equal(c.muted, true); assert.ok(c.muted_until);
  await pool.query(`UPDATE notify_prefs SET mute_until = jsonb_build_object($2::text, (now() - interval '1 minute')::text) WHERE user_id=$1`, [await uid('op2'), ch]);
  c = (await get(op2, '/api/chat/channels')).json().channels.find((x: any) => x.id === ch);
  assert.equal(c.muted, false, 'срок вышел — уведомления снова включены');
  await send(op2, 'PUT', `/api/chat/${ch}/mute`, { muted: true });
  assert.equal((await get(op2, '/api/chat/channels')).json().channels.find((x: any) => x.id === ch).muted_until, null, 'навсегда');
  await send(op2, 'PUT', `/api/chat/${ch}/mute`, { muted: false });
  // очистить у себя
  assert.equal((await send(op2, 'POST', `/api/chat/${ch}/clear`)).statusCode, 200);
  assert.equal((await get(op2, `/api/chat/${ch}`)).json().messages.length, 0);
  assert.ok((await get(op1, `/api/chat/${ch}`)).json().messages.length > 0, 'у собеседника история на месте');
});
