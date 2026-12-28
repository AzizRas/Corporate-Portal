// Единый поток событий /api/live: сообщения своих чатов приходят с содержимым, чужие — нет; колокольчик — без опроса.
// Запуск: npx tsx --test test/live.test.ts (БД portal_test_live пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_live`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_live WITH (FORCE)');
  await createDb(admin, 'portal_test_live');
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

// читаем SSE по-настоящему: сервер слушает порт, события копятся в массив
async function stream(who: any, base: string) {
  const ctl = new AbortController(), events: any[] = [];
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(`${base}/api/live`, { headers: { cookie }, signal: ctl.signal });
  assert.equal(res.status, 200);
  const rd = res.body!.getReader(), dec = new TextDecoder();
  let buf = '', over = false;
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const d = chunk.split('\n').find((l) => l.startsWith('data: ')); if (d) events.push(JSON.parse(d.slice(6))); }
      }
    } catch { /* закрыли */ }
    over = true;
  })();
  return { events, ended: () => over, close: () => ctl.abort() };
}
const until = async (fn: () => boolean, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await new Promise((r) => setTimeout(r, 30)); } return true; };

test('/api/live: свои чаты — с сообщением, чужие — нет; новое уведомление', async () => {
  const addr = await app.listen({ port: 0, host: '127.0.0.1' });
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3');
  const s2 = await stream(op2, addr), s3 = await stream(op3, addr);
  try {
    assert.ok(await until(() => s2.events.some((e) => e.type === 'hello') && s3.events.some((e) => e.type === 'hello')), 'поток открылся');
    const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: await uid('op2') })).json().channel;
    // создание лички само шлёт событие списка — дожидаемся его и считаем только то, что придёт после сообщения
    await until(() => s2.events.some((e) => e.type === 'list' && e.channel === dm), 1000);
    const listBefore = s2.events.filter((e) => e.type === 'list' && e.channel === dm).length;
    const id = (await send(op1, 'POST', `/api/chat/${encodeURIComponent(dm)}`, { body: 'привет по потоку', mentions: [await uid('op2')] })).json().id;
    assert.ok(await until(() => s2.events.some((e) => e.type === 'new_msg' && e.message?.id === id)), 'op2 получил сообщение с содержимым');
    const ev = s2.events.find((e) => e.type === 'new_msg' && e.message?.id === id);
    assert.equal(ev.scope, 'chat'); assert.equal(ev.channel, dm); assert.equal(ev.message.body, 'привет по потоку');
    assert.ok(await until(() => s2.events.some((e) => e.scope === 'notify')), 'упоминание — событие колокольчика');
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!s3.events.some((e) => e.channel === dm), 'чужая личка op3 не приходит');
    assert.equal(s2.events.filter((e) => e.type === 'list' && e.channel === dm).length, listBefore, 'новое сообщение не дублируется событием списка');
  } finally { s2.close(); s3.close(); }
});

test('/api/live: карточка нового сообщения (alert) — тем же, кому push: собеседнику и участникам группы; в «Общем» — только по «@»; настройки учитываются', async () => {
  const addr = `http://127.0.0.1:${(app.server.address() as any).port}`;
  const op1 = await login('op1'), op2 = await login('op2'), op3 = await login('op3'), id2 = await uid('op2');
  const s1 = await stream(op1, addr), s2 = await stream(op2, addr), s3 = await stream(op3, addr);
  const alerts = (s: { events: any[] }) => s.events.filter((e) => e.scope === 'alert');
  // «ничего не пришло» проверяем не по времени: следом шлём сообщение, которое точно придёт
  try {
    assert.ok(await until(() => [s1, s2, s3].every((s) => s.events.some((e) => e.type === 'hello'))));
    const dm = (await send(op1, 'POST', '/api/chat/dm', { user_id: id2 })).json().channel;
    await send(op1, 'POST', `/api/chat/${dm}`, { body: 'раз' });
    assert.ok(await until(() => alerts(s2).length === 1), 'собеседник получил карточку');
    const a = alerts(s2)[0];
    assert.deepEqual([a.channel, a.body, a.kind, a.name_ru, a.author.id], [dm, 'раз', 'chat', '', await uid('op1')]);
    await pool.query(`INSERT INTO notify_prefs(user_id,muted) VALUES($1,ARRAY[$2]) ON CONFLICT (user_id) DO UPDATE SET muted=ARRAY[$2]`, [id2, dm]);
    await send(op1, 'POST', `/api/chat/${dm}`, { body: 'заглушён' });
    await new Promise((r) => setTimeout(r, 200));   // карточка решается после ответа: настройки не меняем раньше
    await pool.query(`UPDATE notify_prefs SET muted='{}' WHERE user_id=$1`, [id2]);
    const common = 'general';
    assert.equal((await send(op1, 'POST', `/api/chat/${common}`, { body: 'всем привет' })).statusCode, 200);
    assert.equal((await send(op1, 'POST', `/api/chat/${common}`, { body: 'вопрос', mentions: [id2] })).statusCode, 200);
    assert.ok(await until(() => alerts(s2).length >= 2));
    assert.deepEqual(alerts(s2).map((e) => e.body), ['раз', 'вопрос'], 'заглушённый чат и обычное сообщение «Общего» карточки не дают');
    assert.equal(alerts(s2)[1].kind, 'mention');
    assert.equal(alerts(s1).length, 0, 'автору карточка не нужна');
    assert.equal(alerts(s3).length, 0, 'чужая личка и чужое упоминание не видны');
  } finally { s1.close(); s2.close(); s3.close(); }
});

test('/api/live: выход закрывает поток этого сеанса, поток другого человека и другого сеанса живёт', async () => {
  const addr = `http://127.0.0.1:${(app.server.address() as any).port}`;
  const a = await login('op1'), other = await login('op1'), b = await login('op2');
  const sa = await stream(a, addr), so = await stream(other, addr), sb = await stream(b, addr);
  try {
    assert.ok(await until(() => [sa, so, sb].every((s) => s.events.some((e) => e.type === 'hello'))));
    assert.equal((await send(a, 'POST', '/api/logout')).statusCode, 200);
    assert.ok(await until(() => sa.ended()), 'поток закрытого сеанса завершён');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(so.ended(), false, 'другой сеанс того же человека не тронут');
    assert.equal(sb.ended(), false, 'другой человек не тронут');
  } finally { sa.close(); so.close(); sb.close(); }
});
