// Перерывы: кнопки сотрудника, доска контролёра, перестановка мест, увольнение. Запуск: npx tsx --test test/breaks.test.ts (БД portal_test_breaks пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_breaks`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-breaks';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
const id: Record<string, number> = {};
let admin: any, ctl: any, a: any, b: any;

const login = async (l: string, p = 'demo12345') => {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
};
const get = (who: any, url: string) => app.inject({ method: 'GET', url, ...who });
const send = (who: any, url: string, payload: any = {}, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST') => app.inject({ method, url, payload, ...who });
const board = async () => (await get(ctl, '/api/breaks/board')).json();
const seat = async (room: number, no: number) => (await board()).seats.find((s: any) => s.room === room && s.no === no);
const ok = (r: any, code = 200, error?: string) => { assert.equal(r.statusCode, code, r.body); if (error) assert.equal(r.json().error, error); return r.json(); };

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query('DROP DATABASE IF EXISTS portal_test_breaks WITH (FORCE)');
  await createDb(c, 'portal_test_breaks');
  await c.end();
  fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
  const seed = await import('../src/seed.js');
  await (await import('../src/migrate.js')).migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  for (const l of ['bra', 'brb', 'brctl', 'brout']) await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee'], dept: 'call', password: 'demo12345', position: 'Оператор' });
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  for (const r of (await pool.query(`SELECT id, login FROM users`)).rows) id[r.login] = r.id;
  admin = await login('admin', 'admin-test-1'); ctl = await login('brctl'); a = await login('bra'); b = await login('brb');
  ok(await send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, head_limited: false, max_out: { 1: 3, 2: 2 }, controllers: [id.brctl], depts: [] }, 'PUT'));
});
after(async () => { await app.close(); await pool.end(); });

test('Доступ: доска — контролёру и админу, места и настройки закрыты сотруднику', async () => {
  for (const u of ['/api/breaks/board', '/api/breaks/log', '/api/breaks/settings']) ok(await get(a, u), 403);
  ok(await send(a, '/api/breaks/control/start', { user_id: id.brb, kind: 'tea' }), 403);
  ok(await send(a, '/api/breaks/seats/move', { user_id: id.bra, from: null, to: 1 }), 403);
  ok(await get(ctl, '/api/breaks/settings'), 403); ok(await send(ctl, '/api/breaks/seats/1/closed', { closed: true }), 403);
  const d = await board();
  assert.equal(d.seats.filter((s: any) => s.room === 1).length, 19); assert.equal(d.seats.filter((s: any) => s.room === 2).length, 13);
  assert.equal(d.seats.filter((s: any) => s.is_head).length, 1);
  const brk = async (w: any) => (await get(w, '/api/me')).json().user.breaks;
  assert.deepEqual([await brk(admin), await brk(ctl), await brk(a)], ['control', 'control', null]);
  ok(await send(a, '/api/breaks/start', { kind: 'tea' }), 403);
});

test('Места: посадить, поменять местами, освободить; устаревшая доска получает отказ', async () => {
  const s1 = (await seat(1, 1)).id, s2 = (await seat(1, 2)).id, s3 = (await seat(2, 5)).id;
  const move = (user: string, from: number | null, to: number | null, other: string | null = null) => send(ctl, '/api/breaks/seats/move', { user_id: id[user], from, to, other_id: other && id[other] });
  ok(await move('bra', null, s1)); ok(await move('brb', null, s2));
  assert.equal((await get(a, '/api/me')).json().user.breaks, 'member');
  ok(await move('bra', s1, s2, 'brb'));
  assert.equal((await seat(1, 1)).user_id, id.brb); assert.equal((await seat(1, 2)).user_id, id.bra);
  ok(await move('bra', s1, s3), 409, 'changed'); ok(await move('bra', s2, s1), 409, 'changed'); ok(await move('bra', null, s3), 409, 'changed');
  ok(await move('bra', s2, s3)); assert.equal((await seat(2, 5)).user_id, id.bra); assert.equal((await seat(1, 2)).user_id, null);
  // человек без места на занятое место: прежний уходит в список «без места»
  ok(await move('brout', null, s3, 'bra'));
  assert.ok((await board()).pool.some((p: any) => p.user_id === id.bra));
  ok(await move('brout', s3, null)); ok(await move('bra', null, s1, 'brb')); ok(await move('brb', null, s2));
  // закрытое место
  ok(await send(admin, `/api/breaks/seats/${s1}/closed`, { closed: true }), 409, 'seat_busy');
  ok(await send(admin, `/api/breaks/seats/${s3}/closed`, { closed: true })); ok(await move('bra', s1, s3), 409, 'seat_closed');
  ok(await send(admin, `/api/breaks/seats/${s3}/closed`, { closed: false }));
  assert.ok((await get(ctl, '/api/breaks/log')).json().items.some((l: any) => l.action === 'seat' && l.actor === 'Тест brctl'));
});

test('Перерыв: сотрудник сам, контролёр задним числом; обед и остальное считаются отдельно', async () => {
  ok(await send(a, '/api/breaks/start', { kind: 'нет' }), 400);
  ok(await send(a, '/api/breaks/start', { kind: 'tea' })); ok(await send(a, '/api/breaks/start', { kind: 'wc' }), 423, 'on_break'); ok(await send({ ...a, headers: { 'user-agent': 'Android Mobile' } }, '/api/breaks/start', { kind: 'wc' }), 409, 'already_out');
  assert.equal((await seat(1, 1)).items.at(-1).ended_at, null);
  ok(await send(a, '/api/breaks/pin', { pin: '2580', password: 'demo12345' }));
  ok(await send(a, '/api/breaks/stop', { pin: '2580' })); ok(await send(a, '/api/breaks/stop', { pin: '2580' }), 409, 'not_out');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea', minutes_ago: 10 }), 409, 'overlap');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.brb, kind: 'tea', minutes_ago: 999 }), 400);
  // дальше время задаётся в БД, чтобы проверка не зависела от часа запуска
  const { tzDate } = await import('../src/settings.js');
  const day = tzDate(), at = (m: number) => new Date(Date.parse(`${day}T00:00:00+05:00`) + m * 1000);
  await pool.query('DELETE FROM breaks');
  for (const [k, f, t] of [['lunch', 0, 1800], ['tea', 1800, 2400], ['work', 2400, 9000]] as const) await pool.query('INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,$2,$3,$4,$5)', [id.brb, k, day, at(f), at(t)]);
  const m = (await get(b, '/api/breaks/me')).json();
  assert.deepEqual(m.used, { lunch: 1800, rest: 600 }, '«по работе» не считается'); assert.deepEqual(m.limits, { lunch: 30, rest: 60 });
});

test('Обед сверх лимита сам сотрудник начать не может, контролёр — может', async () => {
  const { tzDate } = await import('../src/settings.js');
  await pool.query('DELETE FROM breaks');
  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'lunch',$2, now() - interval '31 minutes', now())`, [id.brb, tzDate()]);
  ok(await send(b, '/api/breaks/start', { kind: 'lunch' }), 409, 'lunch_used');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.brb, kind: 'lunch' })); 
  assert.equal((await seat(1, 2)).items.at(-1).by_control, true);
  ok(await send(ctl, '/api/breaks/control/stop', { user_id: id.brb, minutes_ago: 60 }), 409, 'before_start');
  ok(await send(ctl, '/api/breaks/control/stop', { user_id: id.brb }));
});

test('Исправление: новое время, запрет наложения, прежнее значение в журнале', async () => {
  await pool.query('DELETE FROM breaks');
  const ins = async (f: string, t: string) => (await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'tea','2026-01-15',$2,$3) RETURNING id::int AS id`, [id.brb, `2026-01-15T${f}:00+05:00`, `2026-01-15T${t}:00+05:00`])).rows[0].id;
  const x = await ins('10:00', '10:10'); await ins('11:00', '11:10');
  ok(await send(ctl, `/api/breaks/${x}`, { kind: 'wc', from: '10:05', to: '11:05' }, 'PATCH'), 409, 'overlap');
  ok(await send(ctl, `/api/breaks/${x}`, { kind: 'wc', from: '10:20', to: '10:05' }, 'PATCH'), 400); ok(await send(b, `/api/breaks/${x}`, { kind: 'wc', from: '10:00', to: '10:05' }, 'PATCH'), 403);
  ok(await send(ctl, `/api/breaks/${x}`, { kind: 'wc', from: '10:00', to: '10:05' }, 'PATCH'));
  const l = (await get(ctl, '/api/breaks/log')).json().items[0];
  assert.equal(l.action, 'edit'); assert.equal(l.meta.was.kind, 'tea'); assert.equal(l.meta.now.kind, 'wc');
});

const PHONE = { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Mobile' } };
const mark = (user: string, m = 0) => send(ctl, '/api/breaks/control/start', { user_id: id[user], kind: 'tea', minutes_ago: m });
const clean = async () => { await pool.query('DELETE FROM breaks'); await pool.query('DELETE FROM break_pins'); };

test('Экран перерыва: сервер не отдаёт данные, на телефоне портал открыт, контролёра не закрывает', async () => {
  await clean();
  ok(await get(a, '/api/feed')); ok(await mark('bra'));
  ok(await get(a, '/api/feed'), 423, 'on_break'); ok(await get(a, '/api/me/telegram'), 423);
  assert.equal(ok(await get(a, '/api/me')).user.on_break, true); ok(await get(a, '/api/breaks/me'));
  ok(await get({ ...a, ...PHONE }, '/api/feed')); assert.equal(ok(await get({ ...a, ...PHONE }, '/api/me')).user.on_break, false);
  ok(await send({ ...a, ...PHONE }, '/api/breaks/stop', { pin: '2580' }), 403, 'phone');
  ok(await send(ctl, '/api/breaks/control/stop', { user_id: id.bra })); ok(await get(a, '/api/feed'));
  const s = (await seat(2, 5)).id;
  ok(await send(ctl, '/api/breaks/seats/move', { user_id: id.brctl, from: null, to: s }));
  ok(await send(ctl, '/api/breaks/start', { kind: 'tea' })); ok(await get(ctl, '/api/breaks/board')); ok(await send(ctl, '/api/breaks/stop'));
  ok(await send(ctl, '/api/breaks/seats/move', { user_id: id.brctl, from: s, to: null }));
});

test('PIN: задаётся с паролем, три ошибки закрывают ввод, сброс — администратором', async () => {
  await clean(); ok(await mark('bra'));
  ok(await send(a, '/api/breaks/stop', { pin: '2580' }), 409, 'no_pin');
  ok(await send(a, '/api/breaks/pin', { pin: '1111', password: 'demo12345' }), 400, 'weak_pin'); ok(await send(a, '/api/breaks/pin', { pin: '25', password: 'demo12345' }), 400, 'bad_pin_format');
  assert.equal(ok(await send(a, '/api/breaks/pin', { pin: '2580', password: 'чужой' }), 403, 'bad_password').left, 2);
  ok(await send(a, '/api/breaks/pin', { pin: '2580', password: 'demo12345' }));
  // одновременные попытки не дают лишних
  const codes = (await Promise.all(['0001', '0002', '0003', '0004', '0005'].map((pin) => send(a, '/api/breaks/stop', { pin })))).map((r) => r.json().error).sort();
  assert.deepEqual(codes, ['bad_pin', 'bad_pin', 'bad_pin', 'pin_locked', 'pin_locked']);
  ok(await send(a, '/api/breaks/stop', { pin: '2580' }), 409, 'pin_locked'); ok(await send(a, '/api/breaks/pin', { pin: '2581', password: 'demo12345' }), 409, 'pin_locked');
  assert.equal((await seat(1, 1)).items.at(-1).pin_locked, true);
  ok(await send(ctl, `/api/breaks/pin/${id.bra}/reset`), 403); ok(await send(admin, `/api/breaks/pin/${id.bra}/reset`));
  ok(await send(a, '/api/breaks/stop', { pin: '2580' }), 409, 'no_pin');
  assert.ok(!JSON.stringify((await get(ctl, '/api/breaks/log')).json()).includes('2580'), 'PIN не попадает в журнал');
});

test('Проверка контролёра: «нет» продолжает перерыв с прежнего начала, «да» подтверждает', async () => {
  await clean(); ok(await send(a, '/api/breaks/pin', { pin: '2580', password: 'demo12345' }));
  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,started_by) VALUES($1,'tea',$2, now() - interval '9 minutes', $3)`, [id.bra, (await import('../src/settings.js')).tzDate(), id.brctl]);
  const from = (await seat(1, 1)).items.at(-1).started_at;
  ok(await send(a, '/api/breaks/stop', { pin: '2580' })); ok(await get(a, '/api/feed'));
  let i = (await seat(1, 1)).items.at(-1); assert.equal(i.check_state, 'pending');
  ok(await send(a, `/api/breaks/${i.id}/check`, { ok: true }), 403);
  ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: false })); ok(await get(a, '/api/feed'), 423);
  i = (await seat(1, 1)).items.at(-1); assert.equal(i.ended_at, null); assert.equal(i.started_at, from);
  ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: false }), 409, 'changed');
  ok(await send(a, '/api/breaks/stop', { pin: '2580' })); ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: true }));
  assert.equal((await seat(1, 1)).items.at(-1).check_state, 'ok');
});

test('«Я не выходил»: контролёр отменяет отметку, время не вычитается', async () => {
  await clean(); ok(await mark('bra')); ok(await send(a, '/api/breaks/object'));
  const i = (await seat(1, 1)).items.at(-1); assert.equal(i.objected, true);
  ok(await send(a, `/api/breaks/${i.id}`, {}, 'DELETE'), 423); ok(await send(b, `/api/breaks/${i.id}`, {}, 'DELETE'), 403);
  ok(await send(ctl, `/api/breaks/${i.id}`, {}, 'DELETE'));
  assert.deepEqual((await get(a, '/api/breaks/me')).json().used, { lunch: 0, rest: 0 }); ok(await get(a, '/api/feed'));
});

test('Только из сети офиса: включается, когда сеть задана', async () => {
  await clean(); ok(await send(a, '/api/breaks/pin', { pin: '2580', password: 'demo12345' }));
  const set = (office_only: boolean) => send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, head_limited: false, max_out: { 1: 3, 2: 2 }, controllers: [id.brctl], depts: [], office_only }, 'PUT');
  ok(await set(true), 400, 'no_office');
  ok(await send(admin, '/api/breaks/settings/office')); ok(await set(true)); ok(await mark('bra'));
  assert.equal((await app.inject({ method: 'POST', url: '/api/breaks/stop', payload: { pin: '2580' }, remoteAddress: '10.9.9.9', ...a })).json().error, 'not_office');
  ok(await send(a, '/api/breaks/stop', { pin: '2580' })); ok(await set(false));
});

test('Забытый со вчера перерыв закрывается с пометкой, место уволенного освобождается', async () => {
  await pool.query('DELETE FROM breaks');
  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at) VALUES($1,'tea','2026-01-15','2026-01-15T17:00:00+05:00')`, [id.bra]);
  ok(await send(a, '/api/breaks/start', { kind: 'tea' }), 409); await board();
  const r = (await pool.query('SELECT auto_closed, ended_at FROM breaks WHERE user_id=$1', [id.bra])).rows[0];
  assert.equal(r.auto_closed, true); assert.equal(r.ended_at.toISOString(), '2026-01-15T19:00:00.000Z');
  await pool.query('UPDATE users SET active=false WHERE id=$1', [id.brb]);
  assert.equal((await seat(1, 2)).user_id, null);
  assert.ok(!(await board()).pool.some((p: any) => p.user_id === id.brb));
  assert.ok((await get(ctl, '/api/breaks/log')).json().items.some((x: any) => x.action === 'left'));
});
