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
  await pool.query(`INSERT INTO user_roles VALUES($1,'break_control')`, [id.brctl]);
  admin = await login('admin', 'admin-test-1'); ctl = await login('brctl'); a = await login('bra'); b = await login('brb');
  ok(await send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, max_out: { 1: 3, 2: 2 } }, 'PUT'));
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
  assert.deepEqual([await brk(admin), await brk(ctl), await brk(a)], ['control', 'control', 'member'], 'места на доске нет, но перерывы отмечают все');
  ok(await send(admin, '/api/breaks/start', { kind: 'tea' }), 403);   // служебная учётная запись — не человек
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
  ok(await send(a, '/api/breaks/start', { kind: 'нет' }), 400); ok(await send(a, '/api/breaks/start', { kind: 'work' }), 400, 'bad_kind');
  ok(await send(a, '/api/breaks/start', { kind: 'tea' })); ok(await send(a, '/api/breaks/start', { kind: 'wc' }), 423, 'on_break'); ok(await send({ ...a, headers: { 'user-agent': 'Android Mobile' } }, '/api/breaks/start', { kind: 'wc' }), 409, 'already_out');
  assert.equal((await seat(1, 1)).items.at(-1).ended_at, null);
  ok(await send(a, '/api/breaks/stop')); ok(await send(a, '/api/breaks/stop'), 409, 'not_out');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea', minutes_ago: 10 }), 409, 'overlap');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.brb, kind: 'tea', minutes_ago: 999 }), 400);
  // дальше время задаётся в БД, чтобы проверка не зависела от часа запуска
  const { tzDate } = await import('../src/settings.js');
  const day = tzDate(), at = (m: number) => new Date(Date.parse(`${day}T00:00:00+05:00`) + m * 1000);
  await pool.query('DELETE FROM breaks');
  for (const [k, f, t] of [['lunch', 0, 1800], ['tea', 1800, 2400], ['work', 2400, 9000]] as const) await pool.query('INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,$2,$3,$4,$5)', [id.brb, k, day, at(f), at(t)]);
  const m = (await get(b, '/api/breaks/me')).json();
  assert.deepEqual(m.used, { lunch: 1800, rest: 600 }, '«по работе» не считается'); assert.deepEqual(m.limits, { lunch: 30, rest: 60, one: 15, min_lunch: 10, each: 15, max_exits: 3, bonus_max: 15, min_bonus: 3 });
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

test('Контролёр указывает точное время выхода и возвращения', async () => {
  const { tzDate } = await import('../src/settings.js');
  const hm = (m: number) => new Date(Date.now() + m * 60_000 + 5 * 3600_000).toISOString().slice(11, 16), today = (t: string) => new Date(`${tzDate()}T${t}:00+05:00`).getTime();
  const out = (at: unknown) => send(ctl, '/api/breaks/control/start', { user_id: id.brb, kind: 'tea', at }), back = (at: unknown) => send(ctl, '/api/breaks/control/stop', { user_id: id.brb, at });
  await pool.query('DELETE FROM breaks');
  for (const bad of ['25:00', '9:5', '', 90]) ok(await out(bad), 400, 'bad_time');
  if (hm(2) > hm(0)) ok(await out(hm(2)), 400, 'bad_time');   // будущее; около полуночи проверять нечего
  ok(await out('00:00'));   // больше четырёх часов назад — тоже можно
  assert.equal(Date.parse((await seat(1, 2)).items.at(-1).started_at), today('00:00'));
  const t = hm(0); ok(await back(t));
  assert.equal(Date.parse((await seat(1, 2)).items.at(-1).ended_at), today(t));
  ok(await out('00:00'), t === '00:00' ? 200 : 409);   // наложение на записанный перерыв
  await pool.query('DELETE FROM breaks');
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
const clean = async () => { await pool.query('DELETE FROM breaks'); await pool.query('DELETE FROM break_clears'); };

test('Экран перерыва: сервер не отдаёт данные, на телефоне портал открыт', async () => {
  await clean();
  ok(await get(a, '/api/feed')); ok(await mark('bra'));
  ok(await get(a, '/api/feed'), 423, 'on_break'); ok(await get(a, '/api/me/telegram'), 423);
  assert.equal(ok(await get(a, '/api/me')).user.on_break, true); ok(await get(a, '/api/breaks/me'));
  ok(await get({ ...a, ...PHONE }, '/api/feed')); assert.equal(ok(await get({ ...a, ...PHONE }, '/api/me')).user.on_break, false);
  ok(await send({ ...a, ...PHONE }, '/api/breaks/stop')); ok(await get(a, '/api/feed'));   // вернулся с телефона — открылся и компьютер
});

test('Возвращение с телефона: можно всем, с местом в зале и без него', async () => {
  const was = (await pool.query('SELECT id FROM break_seats WHERE user_id=$1', [id.brb])).rows[0]?.id ?? null, phone = { ...b, ...PHONE };
  const free = was ?? (await pool.query('SELECT id FROM break_seats WHERE user_id IS NULL AND NOT closed AND NOT is_head ORDER BY id LIMIT 1')).rows[0].id;
  for (const seated of [false, true]) {
    await clean();
    await pool.query('UPDATE break_seats SET user_id=$1 WHERE id=$2', [seated ? id.brb : null, free]);
    ok(await send(phone, '/api/breaks/start', { kind: 'tea' }));
    const me = ok(await get(phone, '/api/breaks/me')); assert.equal(me.phone, true); assert.equal(!!me.seat, seated);
    ok(await send(phone, '/api/breaks/stop')); ok(await send(phone, '/api/breaks/stop'), 409, 'not_out');
    const it = ok(await get(phone, '/api/breaks/me')).items.at(-1);
    assert.ok(it.ended_at); assert.equal(it.check_state, 'pending', 'возвращение по-прежнему подтверждает контролёр');
  }
  if (was === null) await pool.query('UPDATE break_seats SET user_id=NULL WHERE id=$1', [free]);
  await clean();
});

test('Возвращение без PIN: одно нажатие, двойное нажатие записывается один раз, доска узнаёт сразу', async () => {
  await clean(); ok(await mark('bra'));
  const r = await Promise.all([1, 2, 3].map(() => send(a, '/api/breaks/stop')));
  assert.deepEqual(r.map((x) => x.statusCode).sort(), [200, 409, 409]);
  const own = r.find((x) => x.statusCode === 200)!.json().live.people[0];
  assert.equal(own.items.at(-1).check_state, 'pending'); assert.equal(own.clears, undefined);
  assert.equal((await seat(1, 1)).items.at(-1).check_state, 'pending');
  assert.equal((await get(ctl, '/api/breaks/log')).json().items.filter((l: any) => l.action === 'return' && l.meta.id === own.items.at(-1).id).length, 1);
  ok(await get(a, '/api/feed'));
});

test('Проверка контролёра: «нет» продолжает перерыв с прежнего начала, «да» подтверждает', async () => {
  await clean();  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,started_by) VALUES($1,'tea',$2, now() - interval '9 minutes', $3)`, [id.bra, (await import('../src/settings.js')).tzDate(), id.brctl]);
  const from = (await seat(1, 1)).items.at(-1).started_at;
  ok(await send(a, '/api/breaks/stop')); ok(await get(a, '/api/feed'));
  let i = (await seat(1, 1)).items.at(-1); assert.equal(i.check_state, 'pending');
  ok(await send(a, `/api/breaks/${i.id}/check`, { ok: true }), 403);
  ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: false })); ok(await get(a, '/api/feed'), 423);
  i = (await seat(1, 1)).items.at(-1); assert.equal(i.ended_at, null); assert.equal(i.started_at, from);
  ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: false }), 409, 'changed');
  ok(await send(a, '/api/breaks/stop')); ok(await send(ctl, `/api/breaks/${i.id}/check`, { ok: true }));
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
  await clean();  const set = (office_only: boolean) => send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, max_out: { 1: 3, 2: 2 }, office_only }, 'PUT');
  ok(await set(true), 400, 'no_office');
  ok(await send(admin, '/api/breaks/settings/office')); ok(await set(true));
  ok(await send(a, '/api/attendance/mark', { kind: 'in' }));   // офис задан — перерыв только после прихода
  await pool.query(`UPDATE attendance_marks SET at=at - interval '3 hours'`); ok(await mark('bra'));
  assert.equal((await app.inject({ method: 'POST', url: '/api/breaks/stop', remoteAddress: '10.9.9.9', ...a })).json().error, 'not_office');
  ok(await send(a, '/api/breaks/stop')); ok(await set(false));
  ok(await send(admin, '/api/admin/attendance/wifi', { ips: [] }, 'PUT')); await pool.query('DELETE FROM attendance_marks');   // дальше — без привязки к приходу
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

test('Роль контролёра выдаёт только администратор; перенос прежнего списка из настроек', async () => {
  const roles = async (who: string) => (await pool.query('SELECT role FROM user_roles WHERE user_id=$1 ORDER BY 1', [id[who]])).rows.map((r) => r.role);
  const hr = await login('hr'), body = { roles: ['employee', 'break_control'] };
  ok(await send(hr, `/api/admin/users/${id.brout}`, body, 'PATCH'), 403);
  ok(await send(hr, '/api/admin/users', { name: 'Новый Контролёр', login: 'brnew', ...body }), 403);
  const o = await login('brout'); ok(await get(o, '/api/breaks/board'), 403);
  ok(await send(admin, `/api/admin/users/${id.brout}`, body, 'PATCH')); ok(await get(o, '/api/breaks/board')); ok(await get(o, '/api/breaks/settings'), 403);
  assert.ok(ok(await get(admin, '/api/breaks/settings')).controllers.some((c: any) => c.id === id.brout));
  ok(await send(admin, `/api/admin/users/${id.brout}`, { roles: ['employee'] }, 'PATCH')); ok(await get(o, '/api/breaks/board'), 403);
  // миграция 105 на старых настройках
  await pool.query(`UPDATE settings SET value = value || $1 WHERE key='breaks'`, [JSON.stringify({ controllers: [id.brout, 999999] })]);
  const sql = fs.readFileSync(new URL('../migrations/105_break_control_role.sql', import.meta.url), 'utf8');
  await pool.query(sql); await pool.query(sql);
  assert.deepEqual(await roles('brout'), ['break_control', 'employee']);
  assert.equal((await pool.query(`SELECT value ? 'controllers' AS x FROM settings WHERE key='breaks'`)).rows[0].x, false);
  await pool.query(`DELETE FROM user_roles WHERE user_id=$1 AND role='break_control'`, [id.brout]);
});

test('Отчёт: границы периодов', async () => {
  const { rangeOf, prevRange, isDate } = await import('../src/break-stats.js');
  assert.deepEqual(rangeOf('week', '2026-03-01'), { from: '2026-02-23', to: '2026-03-01' }); assert.deepEqual(rangeOf('week', '2026-03-02'), { from: '2026-03-02', to: '2026-03-08' });
  assert.deepEqual(rangeOf('month', '2028-02-10'), { from: '2028-02-01', to: '2028-02-29' }); assert.deepEqual(prevRange('month', rangeOf('month', '2026-01-31')), { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(isDate('2026-02-30'), false); assert.equal(isDate('2026-02-28'), true);
});

test('Отчёт: суммы, превышение за каждый день, забытые отметки, прошлый период, Excel', async () => {
  await pool.query('DELETE FROM breaks');
  const ins = (who: string, kind: string, day: string, f: string, t: string, auto = false, by: number | null = null) =>
    pool.query('INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at,auto_closed,started_by) VALUES($1,$2,$3,$4,$5,$6,$7)', [id[who], kind, day, `${day}T${f}:00+05:00`, `${day}T${t}:00+05:00`, auto, by]);
  await ins('bra', 'lunch', '2026-01-12', '13:00', '13:40');              // обед +10 минут
  await ins('bra', 'tea', '2026-01-12', '10:00', '10:20'); await ins('bra', 'work', '2026-01-12', '15:00', '17:00');
  await ins('bra', 'lunch', '2026-01-14', '13:00', '13:20');              // другой день: недобор превышение не гасит
  await ins('brout', 'tea', '2026-01-14', '10:30', '23:59', true); await ins('brout', 'wc', '2026-01-18', '11:00', '11:05', false, id.brctl);
  await ins('bra', 'tea', '2026-01-09', '10:00', '10:10');                // прошлая неделя
  const url = (p: string, x = '') => `/api/breaks/stats${x}?period=${p}&date=2026-01-14`;
  ok(await get(a, url('week')), 403); ok(await get(a, url('week', '.xlsx')), 403); ok(await get(a, url('week', `/${id.bra}`)), 403);
  ok(await get(ctl, url('year')), 400, 'bad_period'); ok(await get(ctl, '/api/breaks/stats?date=2026-13-01'), 400, 'bad_period');
  const w = ok(await get(ctl, url('week')));
  assert.deepEqual([w.from, w.to, w.days.length, w.rows], ['2026-01-12', '2026-01-18', 7, undefined]);
  const p = w.people.find((x: any) => x.user_id === id.bra);
  assert.deepEqual([p.count, p.days, p.lunch, p.rest, p.work, p.over, p.over_days, p.longest], [4, 2, 3600, 1200, 7200, 600, 1, 2400]);
  assert.deepEqual([w.total.people, w.total.count, w.total.forgot, w.total.by_control, w.total.over_people, w.total.rest], [2, 6, 1, 1, 1, 1500]);
  assert.equal(w.total.avg, Math.round((3600 + 1500) / 4)); assert.equal(w.prev.total.count, 1);
  assert.equal(w.hours[13].lunch, 2); assert.equal(w.hours[10].count, 2); assert.equal(w.days[0].over_people, 1);
  const day = ok(await get(ctl, url('day'))); assert.equal(day.total.count, 2); assert.equal(ok(await get(ctl, url('month'))).total.count, 7);
  const one = ok(await get(ctl, url('week', `/${id.brout}`))).items; assert.deepEqual(one.map((x: any) => x.sec), [0, 300]);
  const f = await get(ctl, url('week', '.xlsx')); assert.equal(f.statusCode, 200);
  const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(f.rawPayload as any);
  assert.equal(wb.worksheets.length, 3); assert.equal(wb.worksheets[2].rowCount, 7); assert.equal(wb.worksheets[1].getRow(2).getCell(8).value, 10);
});

test('Имена на доске: «Имя Ф.», фото отдаётся вместе с человеком', async () => {
  const { shortName, initials } = await import('../../web/src/breaks/core.js');
  for (const [full, short, ini] of [['KARIMOV DAVRON ALISHER O‘G‘LI', 'Davron K.', 'DK'], ['Каримова Нигора', 'Нигора К.', 'НК'], ['Рустам А.', 'Рустам А.', 'РА'], ['Dilnoza Karimova', 'Dilnoza K.', 'DK'], ['Малика (HR)', 'Малика', 'М'], ['Admin', 'Admin', 'A']]) assert.deepEqual([shortName(full), initials(full)], [short, ini], full);
  assert.ok('avatar_v' in (await seat(1, 1)));
});

test('Остаток обеда добавляется к остальным перерывам: сервер, отчёт и страница считают одинаково', async () => {
  const { overSec, lunchDone, lunchSpent, usedSec } = await import('../src/breaks.js'), web = await import('../../web/src/breaks/core.js');
  const { tzDate } = await import('../src/settings.js'), { summarize } = await import('../src/break-stats.js');
  const s = { lunch: 30, rest: 60, min_lunch: 10 }, day = tzDate(), t0 = Date.parse('2026-01-12T08:00:00+05:00');
  const mk = (list: [string, number, boolean?][]) => { let t = t0; return list.map(([kind, m, auto], i) => { const x = { id: i + 1, user_id: 1, name: 'A B', position: null, avatar_v: 0, is_head: false, day: '2026-01-12', kind, started_at: new Date(t), ended_at: new Date(t + m * 60_000), auto_closed: !!auto, by_control: false } as any; t += m * 60_000; return x; }); };
  // [перерывы, лимит остальных в минутах, превышение в минутах, обед закончился]
  for (const [list, rest, over, spent] of [
    [[['lunch', 20], ['tea', 70]], 70, 0, true], [[['lunch', 15], ['tea', 80]], 75, 5, true], [[['tea', 65]], 60, 5, false], [[['lunch', 40], ['tea', 10]], 60, 10, true],
    [[['tea', 70], ['lunch', 20]], 70, 0, true], [[['lunch', 20], ['tea', 30]], 70, 0, true], [[['lunch', 10], ['lunch', 10], ['wc', 65]], 70, 0, true],
    // короче 10 минут — не засчитан: остаток не переходит, пообедать ещё можно; части складываются
    [[['lunch', 0.1], ['tea', 65]], 60, 5, false], [[['lunch', 9], ['tea', 60]], 60, 0, false], [[['lunch', 10], ['tea', 80]], 80, 0, true], [[['lunch', 6], ['lunch', 6], ['tea', 70]], 78, 0, true],
  ] as [[string, number][], number, number, boolean][]) {
    const rows = mk(list), u = usedSec(rows), items = rows.map((r) => ({ ...r, started_at: r.started_at.toISOString(), ended_at: r.ended_at.toISOString() })), p = { used: u, items } as any, m = JSON.stringify(list);
    assert.equal(overSec(u, lunchDone(rows, s), s), over * 60, m); assert.equal(web.restLimit(p, s, t0), rest * 60, m);
    assert.equal(lunchSpent(u, lunchDone(rows, s), s), spent, m); assert.equal(web.lunchSpent(p, s, t0), spent, m);
    assert.equal(summarize(rows, s, { from: '2026-01-12', to: '2026-01-12' }).total.over, over * 60, m);
  }
  assert.equal(lunchDone(mk([['lunch', 5, true]]), s), false);
  // идущий перерыв: обед 20 из 30, чай идёт 65-ю минуту — осталось 5
  const [l] = mk([['lunch', 20]]), tea = { id: 9, kind: 'tea', started_at: new Date(t0 + 20 * 60_000).toISOString(), ended_at: null };
  assert.equal(web.leftOf({ used: usedSec([l]), items: [{ ...l, started_at: l.started_at.toISOString(), ended_at: l.ended_at.toISOString() }, tea] } as any, s, t0 + 85 * 60_000), 300);
  // остаток обеда уже ушёл на чай — второй раз на обед сам сотрудник не выйдет
  await clean(); const at = (m: number) => new Date(Date.parse(`${day}T00:00:00+05:00`) + m * 1000);
  for (const [k, f, t] of [['lunch', 0, 1200], ['tea', 1200, 5400]] as const) await pool.query('INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,$2,$3,$4,$5)', [id.bra, k, day, at(f), at(t)]);
  await pool.query(`UPDATE breaks SET started_at=started_at-interval '1 day', ended_at=ended_at-interval '1 day'`);
  ok(await send(a, '/api/breaks/start', { kind: 'lunch' }), 409, 'lunch_used'); ok(await send(a, '/api/breaks/start', { kind: 'tea' }));
});

test('Нажал «Обед» и сразу вернулся: остаток не переходит, на обед можно выйти снова; порог — в настройках', async () => {
  await clean(); const web = await import('../../web/src/breaks/core.js');
  ok(await send(a, '/api/breaks/start', { kind: 'lunch' })); ok(await send(a, '/api/breaks/stop'));
  let me = ok(await get(a, '/api/breaks/me')); assert.equal(me.limits.min_lunch, 10);
  assert.equal(web.restLimit(me, me.limits, Date.now()), 3600); assert.equal(web.lunchShort(me.items, me.limits), true);
  ok(await send(a, '/api/breaks/start', { kind: 'lunch' })); ok(await send(a, '/api/breaks/stop'));
  const set = (min_lunch: number) => send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, max_out: { 1: 3, 2: 2 }, min_lunch }, 'PUT');
  ok(await set(31), 400); ok(await set(0)); me = ok(await get(a, '/api/breaks/me'));
  assert.ok(web.restLimit(me, me.limits, Date.now()) > 5300); assert.equal(web.lunchShort(me.items, me.limits), false);
  ok(await set(10)); await clean();
});

test('Обнулить часть времени: администратор и руководитель сотрудника; оба и себе; контролёр, чужой руководитель и сам сотрудник — нет', async () => {
  const seed = await import('../src/seed.js'), core = await import('../src/org-core.js'), { tzDate } = await import('../src/settings.js');
  for (const l of ['brboss', 'brboss2']) id[l] = await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee'], dept: 'call', password: 'demo12345' });
  const node = async (l: string) => (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES((SELECT id FROM org_nodes WHERE kind='root'),'dept',$2,$2,$1) RETURNING id`, [id[l], l])).rows[0].id;
  const n = await node('brboss'); await node('brboss2');
  await pool.query('UPDATE users SET node_id=$1 WHERE id=ANY($2::int[])', [n, [id.bra, id.brboss]]); core.invalidateOrg();
  const boss = await login('brboss'), boss2 = await login('brboss2'), url = `/api/breaks/person/${id.bra}`;
  await clean(); const body = (minutes: number, pot = 'rest') => ({ pot, minutes, reason: 'Задержал клиент' });
  const day = tzDate(), at = (m: number) => new Date(Date.parse(`${day}T00:00:00+05:00`) + m * 1000);
  const fill = async () => { for (const [k, f, t] of [['lunch', 0, 1800], ['tea', 1800, 3600]] as const) await pool.query('INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,$2,$3,$4,$5)', [id.bra, k, day, at(f), at(t)]); };
  await fill(); await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'tea','2026-01-15','2026-01-15T10:00:00+05:00','2026-01-15T10:10:00+05:00')`, [id.bra]);
  for (const w of [ctl, boss2, a]) { ok(await get(w, url), 403); ok(await send(w, `${url}/clear`, body(5)), 403, 'forbidden'); }
  // себе: руководитель — да, и отменить может; вышестоящему и чужому — нет
  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'tea',$2,$3,$4)`, [id.brboss, day, at(0), at(600)]);
  ok(await send(boss, `/api/breaks/person/${id.brboss}/clear`, body(4)));
  const self = ok(await get(boss, '/api/breaks/me')); assert.deepEqual([self.can_clear, self.used.rest, self.clears.length], [true, 360, 1]);
  ok(await send(boss2, `/api/breaks/clears/${self.clears[0].id}`, {}, 'DELETE'), 403); ok(await send(boss, `/api/breaks/clears/${self.clears[0].id}`, {}, 'DELETE')); assert.equal(ok(await get(boss, '/api/breaks/me')).used.rest, 600);
  ok(await send(boss, `/api/breaks/person/${id.brboss2}/clear`, body(5)), 403); ok(await get(boss, '/api/breaks/board'), 403);
  const of = async (w: any) => ok(await get(w, '/api/breaks/board')).seats.find((s: any) => s.user_id === id.bra).can_clear;
  assert.deepEqual([await of(ctl), await of(admin)], [false, true]);
  assert.deepEqual(ok(await get(boss, url)).used, { lunch: 1800, rest: 1800 });
  const used = async () => ok(await get(boss, url)).used, post = (w: any, m: number, pot?: string) => send(w, `${url}/clear`, body(m, pot));
  ok(await send(boss, `${url}/clear`, { pot: 'rest', minutes: 5 }), 400, 'no_reason'); ok(await post(boss, 0), 400, 'bad_number'); ok(await post(boss, 5, 'all'), 400, 'bad_number'); ok(await post(boss, 31), 409, 'too_much');
  ok(await post(boss, 10)); assert.deepEqual(await used(), { lunch: 1800, rest: 1200 });
  assert.deepEqual(ok(await get(a, '/api/breaks/me')).used, { lunch: 1800, rest: 1200 }, 'сотрудник видит то же');
  // одновременные запросы не списывают больше потраченного
  assert.deepEqual((await Promise.all([post(boss, 15), post(admin, 15)])).map((r) => r.statusCode).sort(), [200, 409]); assert.equal((await used()).rest, 300);
  // отмена: чужим нельзя, время возвращается
  const c = ok(await get(boss, url)).clears; assert.equal(c.length, 2); assert.equal(c[0].reason, 'Задержал клиент');
  ok(await send(ctl, `/api/breaks/clears/${c[0].id}`, {}, 'DELETE'), 403); ok(await send(boss, `/api/breaks/clears/${c[0].id}`, {}, 'DELETE')); ok(await send(boss, `/api/breaks/clears/${c[0].id}`, {}, 'DELETE'), 409); assert.equal((await used()).rest, 900);
  const l = ok(await get(ctl, '/api/breaks/log')).items; assert.deepEqual(l.slice(0, 2).map((x: any) => x.action), ['unclear', 'clear']); assert.equal(l[1].meta.sec, 900);
  assert.equal((await pool.query('SELECT 1 FROM breaks WHERE user_id=$1', [id.bra])).rows.length, 3, 'сами перерывы на месте');
  // дневной предел — для руководителя, администратору не мешает
  const set = (clear_max: number) => send(admin, '/api/breaks/settings', { lunch: 30, rest: 60, max_out: { 1: 3, 2: 2 }, clear_max }, 'PUT');
  ok(await set(20)); assert.equal(ok(await get(boss, url)).clear_max, 20); ok(await post(boss, 6), 409, 'clear_cap'); ok(await post(boss, 5)); ok(await post(admin, 30, 'lunch')); ok(await set(0));
  assert.deepEqual(await used(), { lunch: 0, rest: 600 }); ok(await post(boss, 1, 'lunch'), 409, 'nothing');
  ok(await get(admin, '/api/breaks/person/999999'), 404);
  // отчёт: время прежнее, превышение меньше
  const { summarize } = await import('../src/break-stats.js'), T = (m: string) => new Date(`2026-01-12T${m}:00+05:00`);
  const row = { id: 1, user_id: 1, name: 'A', position: null, avatar_v: 0, is_head: false, kind: 'tea', day: '2026-01-12', started_at: T('10:00'), ended_at: T('11:20'), by_control: false, auto_closed: false } as any;
  const sum = (sec: number) => { const x = summarize([row], { lunch: 30, rest: 60 }, { from: '2026-01-12', to: '2026-01-12' }, Date.now(), sec ? [{ user_id: 1, day: '2026-01-12', pot: 'rest', sec }] : []); return [x.total.rest, x.total.over, x.total.cleared, x.people[0].over_days]; };
  assert.deepEqual([sum(0), sum(900), sum(1200)], [[4800, 1200, 0, 1], [4800, 300, 900, 1], [4800, 0, 1200, 0]]);
});

test('Руководитель на своём месте: контролёр не ставит и не правит ему время и не пересаживает, администратор и он сам — да', async () => {
  const seed = await import('../src/seed.js');
  for (const l of ['brhead', 'brnew']) id[l] = await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee'], dept: 'call', password: 'demo12345' });
  await clean(); await pool.query('UPDATE break_seats SET user_id=NULL WHERE is_head');
  const h = (await pool.query('SELECT id FROM break_seats WHERE is_head')).rows[0].id, free = (await pool.query('SELECT id FROM break_seats WHERE user_id IS NULL AND NOT is_head AND NOT closed ORDER BY id LIMIT 1')).rows[0].id;
  ok(await send(ctl, '/api/breaks/seats/move', { user_id: id.brhead, from: null, to: h, other_id: null }));   // на пустое место посадить можно
  const go = (w: any) => send(w, '/api/breaks/control/start', { user_id: id.brhead, kind: 'tea' }), back = (w: any) => send(w, '/api/breaks/control/stop', { user_id: id.brhead });
  const can = async (w: any) => ok(await get(w, '/api/breaks/board')).seats.find((s: any) => s.user_id === id.brhead).can_mark;
  assert.deepEqual([await can(ctl), await can(admin)], [false, true]);
  ok(await go(ctl), 403, 'head_only');
  const r = ok(await go(admin)).id;
  ok(await back(ctl), 403, 'head_only'); ok(await send(ctl, `/api/breaks/${r}`, {}, 'DELETE'), 403, 'head_only'); ok(await back(admin));
  await pool.query(`UPDATE breaks SET check_state='pending' WHERE id=$1`, [r]);
  for (const v of [true, false]) ok(await send(ctl, `/api/breaks/${r}/check`, { ok: v }), 403, 'head_only');
  ok(await send(ctl, `/api/breaks/${r}`, { kind: 'tea', from: '00:00', to: '00:00' }, 'PATCH'), 403, 'head_only');
  ok(await send(admin, `/api/breaks/${r}/check`, { ok: true }));
  // запрет не обойти пересадкой: ни на другое место, ни в список, ни заменой другим человеком
  for (const to of [free, null]) ok(await send(ctl, '/api/breaks/seats/move', { user_id: id.brhead, from: h, to, other_id: null }), 403, 'head_only');
  ok(await send(ctl, '/api/breaks/seats/move', { user_id: id.brnew, from: null, to: h, other_id: id.brhead }), 403, 'head_only');
  // сам себе; остальным контролёр отмечает как раньше
  ok(await send(admin, '/api/breaks/seats/move', { user_id: id.brhead, from: h, to: null, other_id: null })); ok(await go(ctl)); ok(await back(ctl));
  await pool.query('UPDATE break_seats SET user_id=NULL WHERE user_id=$1', [id.brctl]); await pool.query('UPDATE break_seats SET user_id=$1 WHERE id=$2', [id.brctl, h]);
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.brctl, kind: 'tea' })); await clean();
});

test('Живые обновления: событие несёт готовое состояние; контролёру — всё, руководителю — его люди, сотруднику — он сам без причин обнуления', async () => {
  await clean();
  const { liveBus } = await import('../src/live.js'), url = await app.listen({ port: 0, host: '127.0.0.1' });
  const open = async (who: any) => {
    const [n, v] = Object.entries(who.cookies)[0], stop = new AbortController(), got: any[] = [];
    const r = await fetch(`${url}/api/live`, { headers: { cookie: `${n}=${v}` }, signal: stop.signal });
    void (async () => { let buf = ''; const dec = new TextDecoder(); try { for await (const c of r.body as any) { buf += dec.decode(c, { stream: true }); for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith('data: ')) { const e = JSON.parse(buf.slice(6, i)); if (e.scope === 'breaks') got.push(e); } } } catch { /* закрыли сами */ } })();
    return { got, stop: () => stop.abort() };
  };
  const seen = async (w: { got: any[] }, n: number) => { for (let i = 0; i < 100 && w.got.length < n; i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(w.got.length, n); return w.got[n - 1]; };
  const boss = await login('brboss'), boss2 = await login('brboss2');
  const w = { ctl: await open(ctl), a: await open(a), boss: await open(boss), boss2: await open(boss2) };
  for (let i = 0; i < 100 && liveBus.listenerCount('breaks') < 4; i++) await new Promise((r) => setTimeout(r, 10));
  const r = ok(await send(admin, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea' }));
  for (const k of ['ctl', 'a', 'boss'] as const) { const e = await seen(w[k], 1); assert.equal(e.v, r.live.v); assert.deepEqual(e.people.map((p: any) => [p.user_id, p.items.length, p.items[0].ended_at]), [[id.bra, 1, null]]); }
  assert.equal(w.a.got[0].people[0].clears, undefined); assert.deepEqual(w.boss.got[0].people[0].clears, []);
  assert.deepEqual(r.live.people, w.ctl.got[0].people, 'ответ на действие — то же самое');
  // версия доски, прочитанной после, больше; второе событие новее первого
  assert.ok(ok(await get(ctl, '/api/breaks/board')).v > r.live.v);
  const r2 = ok(await send(admin, '/api/breaks/control/stop', { user_id: id.bra })); assert.ok(r2.live.v > r.live.v); assert.ok((await seen(w.boss, 2)).people[0].items[0].ended_at);
  // места и настройки — «перечитайте»; чужому руководителю не приходило ничего
  const s = ok(await get(ctl, '/api/breaks/board')).seats.find((x: any) => x.user_id === id.bra);
  if (s) { ok(await send(admin, '/api/breaks/seats/move', { user_id: id.bra, from: s.id, to: null, other_id: null })); assert.equal((await seen(w.ctl, 3)).people, undefined); }
  assert.equal(w.boss2.got.length, 0);
  // роль сняли при открытой вкладке: после проверки сеанса чужие данные больше не идут
  const before = w.ctl.got.length; await pool.query(`DELETE FROM user_roles WHERE user_id=$1 AND role='break_control'`, [id.brctl]); liveBus.emit('sessions', id.brctl); await new Promise((x) => setTimeout(x, 150));
  ok(await send(admin, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea' })); await seen(w.boss, 3); assert.equal(w.ctl.got.length, before);
  await pool.query(`INSERT INTO user_roles VALUES($1,'break_control')`, [id.brctl]);
  for (const x of Object.values(w)) x.stop();
});

test('Страница: опоздавший ответ не затирает новое событие, событие до ответа не теряется', async () => {
  const { sync } = await import('../../web/src/breaks/sync.js') as any;
  const page = (v: number, n = 0) => ({ v, list: [{ user_id: 1, items: Array(n).fill({}), used: { lunch: 0, rest: n } }] }), ev = (v: number, n: number, user_id = 1) => ({ v, people: [{ user_id, items: Array(n).fill({}), used: { lunch: 0, rest: n } }] });
  const s = sync((d: any) => d.list); let d: any = s.fresh(page(10), null);
  assert.equal(s.apply(d, ev(12, 2)), true); assert.equal(d.list[0].used.rest, 2);
  assert.equal(s.apply(d, ev(11, 1)), true); assert.equal(d.list[0].used.rest, 2, 'старое событие не применяется');
  d = s.fresh(page(11, 1), d); assert.equal(d.list[0].used.rest, 2, 'ответ, прочитанный раньше события');
  d = s.fresh(page(20, 5), d); assert.equal(d.list[0].used.rest, 5); assert.equal(s.fresh(page(15, 3), d), d, 'опоздавший ответ');
  assert.equal(s.apply(d, ev(21, 1, 9)), false, 'человека нет на странице'); assert.equal(sync((x: any) => x.list, true).apply(d, ev(21, 1, 9)), true, 'страница одного человека: чужое событие не повод перечитывать'); assert.equal(s.apply(d, { v: 22 }), false); assert.equal(s.apply(d, { type: 'resync' }), false);
});

test('Без исключений: руководитель, администратор и контролёр — с лимитом, экраном; свой перерыв на доске не закрыть', async () => {
  await clean(); const seed = await import('../src/seed.js');
  for (const [l, role] of [['brchief', 'head'], ['bradmin', 'admin'], ['brctl2', 'break_control']]) { id[l] = await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee', role], dept: 'call', password: 'demo12345' } as any); }
  await pool.query('UPDATE break_seats SET user_id=NULL WHERE is_head'); await pool.query('UPDATE break_seats SET user_id=$1 WHERE is_head', [id.brchief]);
  for (const l of ['brchief', 'bradmin', 'brctl2']) {
    const w = await login(l), phone = { ...w, ...PHONE }, m = ok(await get(w, '/api/breaks/me'));
    assert.equal(m.member, true, l); assert.deepEqual(m.limits, { lunch: 30, rest: 60, one: 15, min_lunch: 10, each: 15, max_exits: 3, bonus_max: 15, min_bonus: 3 }, l);
 const r = ok(await send(w, '/api/breaks/start', { kind: 'tea' })).id;
    ok(await get(w, '/api/feed'), 423, 'on_break'); assert.equal(ok(await get(w, '/api/me')).user.on_break, true, l);
    if (l !== 'brchief') {   // с телефона доска открыта, но закрыть свой перерыв через неё нельзя
      ok(await send(phone, '/api/breaks/control/stop', { user_id: id[l] }), 403, 'own_break'); ok(await send(phone, `/api/breaks/${r}`, {}, 'DELETE'), 403, 'own_break');
    }
    ok(await send(w, '/api/breaks/stop')); ok(await get(w, '/api/feed'));
    // возвращение администратора, контролёра и руководителя никто не подтверждает
    assert.equal(ok(await get(w, '/api/breaks/me')).items.at(-1).check_state, null, l); ok(await send(admin, `/api/breaks/${r}/check`, { ok: false }), 409, 'changed');
    if (l !== 'brchief') { ok(await send(w, `/api/breaks/${r}/check`, { ok: true }), 403, 'own_break'); ok(await send(w, `/api/breaks/${r}`, { kind: 'tea', from: '00:00', to: '00:00' }, 'PATCH'), 403, 'own_break'); }
    // обнулить себе время могут администратор и руководитель, контролёр — нет
    await pool.query(`UPDATE breaks SET started_at=started_at - interval '2 minutes' WHERE id=$1`, [r]);
    ok(await send(w, `/api/breaks/person/${id[l]}/clear`, { pot: 'rest', minutes: 1, reason: 'Проверка' }), l === 'brctl2' ? 403 : 200);
    const own = ok(await get(w, '/api/breaks/me')); assert.deepEqual([own.can_clear, own.clears?.length], l === 'brctl2' ? [undefined, undefined] : [true, 1], 'кнопка в «Моих перерывах» — администратору и руководителю');
  }
  const d = ok(await get(admin, '/api/breaks/board')), n = (await pool.query(`SELECT count(*)::int AS n FROM users WHERE active AND NOT is_system AND employment<>'dismissed'`)).rows[0].n;
  assert.equal(d.seats.filter((x: any) => x.user_id).length + d.pool.length, n, 'на доске все сотрудники');
});

test('Приход и уход: отметка только из офиса, доска и перерывы идут за ней', async () => {
  await clean(); await pool.query('DELETE FROM attendance_marks');
  const seen: any[] = [], { liveBus } = await import('../src/live.js'), on = (e: any) => seen.push(e); liveBus.on('breaks', on);
  const mark = (w: any, kind: string, ip = '10.7.7.7', extra = {}) => app.inject({ method: 'POST', url: '/api/attendance/mark', payload: { kind, ...(kind === 'out' ? { early: { reason: 'family' } } : {}), ...extra }, remoteAddress: ip, ...w });
  const who = async (u: string) => { const d = await board(); return [...d.seats, ...d.pool].find((p: any) => p.user_id === id[u]); };
  // офис не задан: отметиться нельзя, перерывы работают как раньше
  ok(await send(admin, '/api/admin/attendance/wifi', { ips: [] }, 'PUT')); await pool.query('UPDATE attendance_settings SET geo=false, selfie=false, qr=false, wifi=false');
  ok(await mark(a, 'in'), 409, 'office_not_set'); assert.equal((await board()).linked, false); assert.equal((await who('bra')).presence, null);
  ok(await send(a, '/api/breaks/start', { kind: 'tea' })); await clean();

  ok(await send(admin, '/api/admin/attendance/wifi', { ips: ['10.7.7.7'] }, 'PUT'));
  assert.equal((await board()).linked, true); assert.equal((await who('bra')).presence.state, 'no');
  ok(await send(a, '/api/breaks/start', { kind: 'tea' }), 409, 'not_in'); ok(await send(ctl, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea' }), 409, 'not_in');
  ok(await mark(a, 'in', '10.9.9.9'), 403, 'not_office'); ok(await mark(a, 'in', '10.9.9.9', { reason: 'Очень нужно' }), 403, 'not_office');
  seen.length = 0; ok(await mark(a, 'in'));
  assert.equal(seen.at(-1).people[0].presence.state, 'in', 'доска узнаёт сразу'); assert.equal((await who('bra')).presence.state, 'in');
  ok(await mark(a, 'in'), 409, 'changed');   // двойное нажатие
  assert.equal(ok(await get(a, '/api/breaks/me')).presence.state, 'in');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea', minutes_ago: 30 }), 409, 'before_in');
  const r = ok(await send(a, '/api/breaks/start', { kind: 'tea' })).id;
  ok(await mark({ ...a, ...PHONE }, 'out'), 409, 'on_break');   // сначала вернуться с перерыва
 ok(await send(a, '/api/breaks/stop'));
  ok(await mark(a, 'out', '10.9.9.9'), 403, 'not_office'); ok(await mark(a, 'out'));
  assert.equal((await who('bra')).presence.state, 'out'); ok(await send(a, '/api/breaks/start', { kind: 'tea' }), 409, 'not_in');
  ok(await send(ctl, `/api/breaks/${r}/check`, { ok: false }), 409, 'not_in');
  // вернулся; отклонённая отметка не считается
  const m = ok(await mark(a, 'in')).mark.id; assert.equal((await who('bra')).presence.state, 'in');
  ok(await send(admin, `/api/attendance/${m}/decide`, { approve: false })); assert.equal((await who('bra')).presence.state, 'out');
  const c = await login('brout'), pair = await Promise.all([mark(c, 'in'), mark(c, 'in')]); assert.deepEqual(pair.map((x) => x.statusCode).sort(), [200, 409], 'одновременно — одна отметка');
  liveBus.off('breaks', on); await pool.query('DELETE FROM attendance_marks'); ok(await send(admin, '/api/admin/attendance/wifi', { ips: [] }, 'PUT'));
});

test('Предел зала: лишний не выйдет сам; администратора, руководителя, контролёра и их отметки предел не держит', async () => {
  await clean(); const seed = await import('../src/seed.js'), { liveBus } = await import('../src/live.js'), w: any[] = [], ids: number[] = [];
  await pool.query('UPDATE break_seats SET user_id=NULL');
  for (let i = 1; i <= 5; i++) { ids.push(await seed.createUser({ login: `brf${i}`, name: `Тест brf${i}`, roles: ['employee'], dept: 'call', password: 'demo12345' })); w.push(await login(`brf${i}`)); await pool.query('UPDATE break_seats SET user_id=$1 WHERE room=1 AND no=$2', [ids[i - 1], i]); }
  const go = (i: number, kind = 'tea') => send(w[i], '/api/breaks/start', { kind }), seen: any[] = [], on = (e: any) => seen.push(e); liveBus.on('breaks_rooms', on);
  ok(await go(0)); assert.deepEqual(ok(await get({ ...w[4], ...PHONE }, '/api/breaks/me')).room, { out: 1, max: 3 });
  // четверо нажали одновременно на два оставшихся места
  const r = await Promise.all([1, 2, 3, 4].map((i) => go(i))); assert.deepEqual(r.map((x) => x.statusCode).sort(), [200, 200, 409, 409]);
  const late = r.findIndex((x) => x.statusCode === 409) + 1, out = r.findIndex((x) => x.statusCode === 200) + 1; assert.deepEqual([r[late - 1].json().error, r[late - 1].json().max], ['room_full', 3]);
  // контролёр и администратор отмечают вышедшего и сверх предела; сам сотрудник при этом выйти не может
  for (const c of [ctl, admin]) { const x = ok(await send(c, '/api/breaks/control/start', { user_id: ids[late], kind: 'wc' })).id; assert.equal(ok(await get({ ...w[late], ...PHONE }, '/api/breaks/me')).room.out, 4); ok(await send(c, `/api/breaks/${x}`, {}, 'DELETE')); }
  ok(await go(late), 409, 'room_full');
  // администратор, контролёр, руководитель выходят при полном зале и чужих мест не занимают
  await pool.query('UPDATE org_nodes SET head_user_id=$1 WHERE id=(SELECT id FROM org_nodes WHERE NOT archived AND head_user_id IS NULL ORDER BY id DESC LIMIT 1)', [id.brout]);
  for (const [i, l] of ['bradmin', 'brctl2', 'brchief', 'brout'].entries()) {
    await pool.query('UPDATE break_seats SET user_id=$1 WHERE room=1 AND no=$2', [id[l], i + 6]); const x = await login(l); ok(await send(x, '/api/breaks/start', { kind: 'tea' }));
    const m = ok(await get(x, '/api/breaks/me')); assert.deepEqual([m.room, m.seat.no_limit], [null, true], l);
  }
  assert.equal(ok(await get({ ...w[late], ...PHONE }, '/api/breaks/me')).room.out, 3); assert.equal((await seat(1, 6)).no_limit, true); assert.equal((await seat(1, 1)).no_limit, false);
  // другой зал и сотрудник без места от этого зала не зависят
  await pool.query('UPDATE break_seats SET user_id=$1 WHERE room=2 AND no=2', [id.bra]); ok(await send(a, '/api/breaks/start', { kind: 'tea' }));
  ok(await send(ctl, '/api/breaks/control/stop', { user_id: ids[out] })); ok(await go(late));
  // рассылка идёт после ответа: ждём последнюю (в зале 1 снова трое), а не промежуточную после возврата одного
  for (let i = 0; i < 100 && !(seen.at(-1)?.rooms[1]?.out === 3 && seen.at(-1)?.rooms[2]?.out === 1); i++) await new Promise((x) => setTimeout(x, 10));
  assert.deepEqual(seen.at(-1).rooms, { 1: { out: 3, max: 3 }, 2: { out: 1, max: 2 } }, 'счётчики залов разосланы, без имён');
  // забытый со вчера перерыв место не занимает
  await pool.query(`UPDATE breaks SET work_date=work_date-1, started_at=started_at - interval '1 day' WHERE user_id=$1`, [ids[late]]); ok(await go(out));
  liveBus.off('breaks_rooms', on); await clean();
});

test('«Личное дело» убрано; «Другое» — только с пояснением, его видят доска, журнал и отчёт', async () => {
  await pool.query('DELETE FROM breaks WHERE user_id=ANY($1::int[])', [[id.bra, id.brb]]);
  await pool.query('DELETE FROM attendance_marks WHERE user_id=ANY($1::int[])', [[id.bra, id.brb]]); await pool.query(`DELETE FROM settings WHERE key='attendance_wifi_ips'`);
  await pool.query('UPDATE break_seats SET user_id=NULL WHERE user_id=ANY($1::int[])', [[id.bra, id.brb]]);
  ok(await send(a, '/api/breaks/start', { kind: 'personal' }), 400, 'bad_kind');
  for (const note of [undefined, '', '  a ', 5, 'я'.repeat(201)]) ok(await send(a, '/api/breaks/start', { kind: 'other', note }), 400, 'no_note');
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.brb, kind: 'other' }), 400, 'no_note');
  const r = ok(await send(a, '/api/breaks/start', { kind: 'other', note: '  в  банк ' }));
  assert.equal(r.live.people[0].items.at(-1).note, 'в банк');
  const d = await board(); assert.equal([...d.seats, ...d.pool].find((x: any) => x.user_id === id.bra).items.at(-1).note, 'в банк');
  await pool.query(`UPDATE breaks SET ended_at=now(), check_state=NULL WHERE id=$1`, [r.id]);
  assert.equal(ok(await get(ctl, `/api/breaks/stats/${id.bra}`)).items.at(-1).note, 'в банк');
  // пояснение у обычной причины не хранится
  const t = ok(await send(a, '/api/breaks/start', { kind: 'tea', note: 'лишнее' })); assert.equal(t.live.people[0].items.at(-1).note, '');
  await pool.query('DELETE FROM breaks WHERE id=$1', [t.id]);
  // старую запись «Личное дело» можно исправить, не меняя причину; новой такой не сделать
  await pool.query(`UPDATE breaks SET kind='personal', note='', work_date=current_date-1, started_at=(current_date-1)+time '05:00', ended_at=(current_date-1)+time '05:10' WHERE id=$1`, [r.id]);
  const patch = (x: object) => send(ctl, `/api/breaks/${r.id}`, { from: '10:00', to: '10:20', ...x }, 'PATCH');
  ok(await patch({ kind: 'other' }), 400, 'no_note'); ok(await patch({ kind: 'personal' }));
  ok(await patch({ kind: 'other', note: 'к врачу' })); ok(await patch({ kind: 'personal' }), 400, 'bad_kind');
  assert.equal(ok(await get(ctl, '/api/breaks/log')).items.find((l: any) => l.action === 'edit').meta.now.note, 'к врачу');
  await pool.query('DELETE FROM breaks WHERE user_id=ANY($1::int[])', [[id.bra, id.brb]]);
});

test('Обед под видом «Другого»: по пояснению и дольше 15 минут — в лимит обеда; чай, намаз и туалет не переносятся', async () => {
  const { longToLunch } = await import('../src/breaks.js'), { noteIsLunch } = await import('../src/break-words.js'); const { tzDate } = await import('../src/settings.js');
  for (const x of ['OBED', '0beddd 1', 'abed', 'Abedga chiqdim', 'abet', 'obet', 'obyed', 'ob3d', '@bed', 'o b e d', 'o.b.e.d', 'ob ed', 'o-bed', 'obde', 'оbеd', 'обед', 'абед', 'обет', 'об ед', 'На обед', 'пообедать', 'обедаю', 'щиув', 'j,tl', 'obed, keyin bank',
    'Tushlikka', 'tushlk', 'tuhslik', 'тушликка', 'ovqatga', 'ovkat', 'avqat', 'ovqt', 'овқатланиш', 'oshxonaga', 'osh', 'taomlanish', 'yegani', 'lunch', 'ланч', 'покушать', 'поесть', 'столовая', 'перекус']) assert.equal(noteIsLunch(x), true, x);
  for (const x of ['магазин', 'магаз', 'В магазин', 'победа', 'после обеда в банк', 'obeddan keyin bank', 'tushlikdan so‘ng', 'kochaga chiqib ketyabman', 'Obid aka bilan', 'Abid', 'OLED TV', 'объединение', 'объект', 'vaqt', 'toshkent', 'bankka', 'в банк', 'к врачу', 'на улицу',
    'telefon', 'dorixona', 'аптека', 'avgust', 'адвокат', 'uyga', 'собеседование', 'bola bog‘chadan', 'еду домой', 'toshloq', 'kofe', 'chekishga', 'mashina', 'ob-havo', 'do‘kon']) assert.equal(noteIsLunch(x), false, x);
  await clean();
  const last = async () => (await pool.query('SELECT id::int AS id, kind, auto_from, note FROM breaks WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [id.bra])).rows[0];
  const add = (kind: string, min: number) => pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,note) VALUES($1,$2,$3, now() - make_interval(mins => $4), $5)`, [id.bra, kind, tzDate(), min, kind === 'other' ? 'на улицу' : '']);
  const stop = (minutes_ago = 0) => send(ctl, '/api/breaks/control/stop', { user_id: id.bra, minutes_ago });
  // пояснение «обед»
  ok(await send(a, '/api/breaks/start', { kind: 'other', note: '0beddd 1' }));
  assert.deepEqual([(await last()).kind, (await last()).note], ['lunch', '0beddd 1']); await clean();
  for (const k of ['tea', 'prayer', 'wc']) { await add(k, 40); assert.equal(await longToLunch(), 0, k); ok(await stop()); assert.equal((await last()).kind, k); await clean(); }
  // короткий остаётся как есть, долгий фоном переходит в обед и виден на доске и в журнале
  await add('other', 14); assert.equal(await longToLunch(), 0); await clean();
  await add('other', 16); assert.equal(await longToLunch(), 1); assert.equal(await longToLunch(), 0);
  assert.deepEqual([(await last()).kind, (await last()).auto_from], ['lunch', 'other']);
  assert.equal(ok(await get(ctl, '/api/breaks/log')).items.find((l: any) => l.action === 'to_lunch').meta.kind, 'other');
  // контролёр уточнил, что человек вернулся через 6 минут: причина прежняя
  ok(await stop(10)); assert.deepEqual([(await last()).kind, (await last()).auto_from], ['other', null]); await clean();
  // вернулся раньше, чем сработал фон: переносится при возвращении; исправленное контролёром снова не меняется
  await add('other', 32); const r = ok(await stop()); assert.ok(r.live.people[0].used.lunch >= 32 * 60 - 5); assert.equal(r.live.people[0].used.rest, 0);
  await pool.query(`UPDATE breaks SET kind='other', auto_from=NULL WHERE user_id=$1`, [id.bra]); assert.equal(await longToLunch(), 0); await clean();
  // обедал — второй раз не переносим; случайное нажатие «Обед» не в счёт
  await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'lunch',$2, now() - interval '60 minutes', now() - interval '40 minutes')`, [id.bra, tzDate()]);
  await add('other', 20); assert.equal(await longToLunch(), 0);
  await pool.query(`UPDATE breaks SET ended_at=started_at + interval '5 seconds' WHERE user_id=$1 AND kind='lunch'`, [id.bra]); assert.equal(await longToLunch(), 1); await clean();
  // 0 в настройках выключает перенос
  const { getSetting, setSetting } = await import('../src/settings.js'), was = await getSetting<any>('breaks', {});
  await setSetting('breaks', { ...was, max_one: 0 }); await add('other', 40); assert.equal(await longToLunch(), 0);
  await setSetting('breaks', was); await clean();
});

test('На каждый выход 15 минут: остаток не сгорает, лишнее считается превышением, обед и прежние перерывы не затронуты', async () => {
  const web = await import('../../web/src/breaks/core.js'), { summarize } = await import('../src/break-stats.js'), { usedSec } = await import('../src/breaks.js');
  const s = { lunch: 30, rest: 60, min_lunch: 10, each: 15 }, t0 = Date.parse('2026-01-12T08:00:00+05:00'), r = { from: '2026-01-12', to: '2026-01-12' };
  const mk = (list: [string, number, number | null][]) => { let t = t0; return list.map(([kind, m, one_max], i) => { const x = { id: i + 1, user_id: 1, name: 'A B', position: null, avatar_v: 0, day: '2026-01-12', kind, one_max, started_at: new Date(t), ended_at: new Date(t + m * 60_000), auto_closed: false, by_control: false } as any; t += m * 60_000; return x; }); };
  for (const [list, over] of [
    [[['tea', 10, 15], ['wc', 15, 15]], 0], [[['tea', 20, 15]], 5], [[['tea', 20, 15], ['wc', 18, 15]], 8], [[['lunch', 25, 15]], 0], [[['tea', 40, null]], 0],
    [[['tea', 65, 15]], 50],   // и выход, и день превышены одними и теми же минутами — дважды не считаем
    [Array.from({ length: 5 }, () => ['tea', 14, 15]), 10],
  ] as [[string, number, number | null][], number][]) assert.equal(summarize(mk(list), s, r).total.over, over * 60, JSON.stringify(list));
  assert.equal(summarize(mk([['tea', 20, 15]]), s, r, undefined, [{ user_id: 1, day: '2026-01-12', pot: 'rest', sec: 300 }]).total.over, 0);
  // страница: после 10-минутного выхода следующий — снова 15 минут, а в конце дня — сколько осталось
  const now = (list: [string, number, number | null][], kind: string, min: number, one_max: number | null = 15) => { const rows = mk(list), t = t0 + list.reduce((n, x) => n + x[1], 0) * 60_000; return [{ used: usedSec(rows), items: [...rows.map((x) => ({ ...x, started_at: x.started_at.toISOString(), ended_at: x.ended_at.toISOString() })), { id: 99, kind, one_max, started_at: new Date(t).toISOString(), ended_at: null }] } as any, t + min * 60_000] as const; };
  for (const [list, kind, min, left, exit] of [[[['tea', 10, 15]], 'wc', 0, 15, true], [[['tea', 10, 15]], 'wc', 17, -2, true], [[['tea', 55, null]], 'wc', 2, 3, false], [[], 'lunch', 16, 14, false]] as [[string, number, number | null][], string, number, number, boolean][]) {
    const [p, t] = now(list, kind, min); assert.equal(web.leftOf(p, s, t), left * 60, kind + min); assert.equal(web.byExit(p, s, t), exit, kind + min);
  }
  { const [p, t] = now([], 'tea', 0); assert.equal(web.shareOf(p, s, t), 100); }
  // сервер ставит предел при выходе и отдаёт его странице; 0 в настройках — без предела
  const { getSetting, setSetting } = await import('../src/settings.js'), was = await getSetting<any>('breaks', {});
  const max = async () => { await pool.query('DELETE FROM breaks WHERE user_id=$1', [id.bra]); ok(await send(a, '/api/breaks/start', { kind: 'tea' })); const m = ok(await get(a, '/api/breaks/me')); return m.items.at(-1).one_max; };
  assert.equal(await max(), 15);
  await setSetting('breaks', { ...was, each: 0 }); assert.equal(await max(), null);
  await setSetting('breaks', was); await pool.query('DELETE FROM breaks WHERE user_id=$1', [id.bra]);
});

test('Бонус: сэкономленное копится и тратится само; чай и «Другое» — не больше трёх раз в день', async () => {
  const web = await import('../../web/src/breaks/core.js'), { summarize } = await import('../src/break-stats.js'), { usedSec, bonusDay, breakSettings, limitsOf } = await import('../src/breaks.js');
  const st = await breakSettings(), s = limitsOf(st), t0 = Date.parse('2026-01-12T08:00:00+05:00'), r = { from: '2026-01-12', to: '2026-01-12' };
  const mk = (list: [string, number][]) => { let t = t0; return list.map(([kind, m], i) => { const x = { id: i + 1, user_id: 1, name: 'A B', position: null, avatar_v: 0, day: '2026-01-12', kind, one_max: 15, started_at: new Date(t), ended_at: new Date(t + m * 60_000), auto_closed: false, by_control: false } as any; t += m * 60_000; return x; }); };
  const web1 = (rows: any[]) => rows.map((x) => ({ ...x, started_at: x.started_at.toISOString(), ended_at: x.ended_at.toISOString() }));
  // [выходы, остаток бонуса, потрачено, превышение] в минутах
  for (const [list, left, used, over] of [
    [[['tea', 10], ['prayer', 8], ['other', 22]], 5, 7, 0], [[['tea', 20], ['wc', 5]], 10, 0, 5], [[['wc', 1], ['tea', 20]], 0, 0, 5],
    [[['wc', 3], ['wc', 3], ['tea', 35]], 9, 15, 5], [[['lunch', 12], ['tea', 16]], 0, 0, 1],
  ] as [[string, number][], number, number, number][]) {
    const rows = mk(list), b = bonusDay(rows.map((x) => ({ ...x, sec: (x.ended_at - x.started_at) / 1000, open: false })), st), m = JSON.stringify(list), t = summarize(rows, st, r).total;
    assert.deepEqual(b, { left: left * 60, used: used * 60, over: over * 60 }, m); assert.equal(web.bonusOf(web1(rows) as any, s), left * 60, m);
    assert.deepEqual([t.bonus, t.over], [used * 60, over * 60], m);
  }
  // таймер: сначала 15 минут, потом бонус, потом сверх; дневной остаток держит и бонус
  const at = (list: [string, number][], min: number) => { const rows = mk(list), t = t0 + list.reduce((n, x) => n + x[1], 0) * 60_000, p = { used: usedSec(rows), items: [...web1(rows), { id: 99, kind: 'tea', one_max: 15, started_at: new Date(t).toISOString(), ended_at: null }] } as any; return [web.leftOf(p, s, t + min * 60_000)! / 60, web.onBonus(p, s, t + min * 60_000)]; };
  const ten: [string, number][] = [['wc', 10]];
  assert.deepEqual([at(ten, 0), at(ten, 15), at(ten, 17), at(ten, 22)], [[15, false], [0, false], [3, true], [-2, false]]);
  assert.deepEqual(at([['wc', 10], ['wc', 10], ['wc', 10], ['wc', 10]], 17), [3, true]);
  // три выхода; туалет, намаз и случайное нажатие не в счёт; контролёр может отметить и четвёртый
  const { tzDate } = await import('../src/settings.js'), clean = () => pool.query('DELETE FROM breaks WHERE user_id=ANY($1::int[])', [[id.bra, id.brctl]]);
  const add = (u: number, kind: string, sec: number, ago: number) => pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at,one_max) VALUES($1,$2,$3, now() - make_interval(secs => $5), now() - make_interval(secs => $5 - $4), 15)`, [u, kind, tzDate(), sec, ago]);
  await clean();
  for (const [k, sec, ago] of [['tea', 120, 900], ['wc', 120, 750], ['prayer', 120, 600], ['other', 120, 450], ['tea', 20, 300]] as const) await add(id.bra, k, sec, ago);
  ok(await send(a, '/api/breaks/start', { kind: 'tea' })); await pool.query(`UPDATE breaks SET started_at=now() - interval '90 seconds' WHERE user_id=$1 AND ended_at IS NULL`, [id.bra]); ok(await send(ctl, '/api/breaks/control/stop', { user_id: id.bra }));
  for (const b of [{ kind: 'tea' }, { kind: 'other', note: 'в банк' }]) { const x = await send(a, '/api/breaks/start', b); assert.deepEqual([x.statusCode, x.json().error], [409, 'exits_used']); }
  ok(await send(a, '/api/breaks/start', { kind: 'wc' })); ok(await send(ctl, '/api/breaks/control/stop', { user_id: id.bra }));
  ok(await send(ctl, '/api/breaks/control/start', { user_id: id.bra, kind: 'tea' }));
  // себе контролёр предел не обходит
  for (const ago of [900, 700, 500]) await add(id.brctl, 'tea', 120, ago);
  assert.equal((await send(ctl, '/api/breaks/control/start', { user_id: id.brctl, kind: 'tea' })).json().error, 'exits_used');
  await clean();
});

test('Обедают один раз: после обеда кнопка закрыта, хотя минуты остались; слишком короткий обед не в счёт', async () => {
  const { tzDate } = await import('../src/settings.js'), web = await import('../../web/src/breaks/core.js');
  const lunch = async (min: number) => { await pool.query('DELETE FROM breaks WHERE user_id=$1', [id.bra]); await pool.query(`INSERT INTO breaks(user_id,kind,work_date,started_at,ended_at) VALUES($1,'lunch',$2, now() - make_interval(mins => $3 + 5), now() - interval '5 minutes')`, [id.bra, tzDate(), min]); };
  await lunch(16);
  const me = ok(await get(a, '/api/breaks/me')); assert.equal(web.lunchSpent(me, me.limits, Date.now()), true);
  const r = await send(a, '/api/breaks/start', { kind: 'lunch' }); assert.deepEqual([r.statusCode, r.json().error], [409, 'lunch_used']);
  await lunch(4); ok(await send(a, '/api/breaks/start', { kind: 'lunch' }));
  await pool.query('DELETE FROM breaks WHERE user_id=$1', [id.bra]);
});

test('Контролёру приходит карточка и push: сотрудник вышел, вернулся и ждёт проверки; о себе — нет', async () => {
  const { liveBus } = await import('../src/live.js'), { setPushSender } = await import('../src/push.js');
  await pool.query('DELETE FROM breaks WHERE user_id=ANY($1::int[])', [[id.bra, id.brctl]]);
  await pool.query(`INSERT INTO user_push_subs(user_id,endpoint,keys) VALUES($1,'https://push.test/ctl','{"p256dh":"x","auth":"y"}'),($2,'https://push.test/a','{"p256dh":"x","auth":"y"}')`, [id.brctl, id.bra]);
  await pool.query(`UPDATE users SET lang='uz' WHERE id=$1`, [id.brctl]);
  const cards: any[] = [], pushes: any[] = [], on = (ids: number[], x: any) => { if (ids.includes(id.brctl)) cards.push({ ids, ...x }); };   // другие контролёры могли остаться от прежних тестов
  liveBus.on('alert', on); setPushSender(async (s, p) => { pushes.push({ to: s.endpoint, ...JSON.parse(p) }); });
  // сигналы уходят в фоне: последний из прежних тестов мог прийти уже сюда
  await new Promise((r) => setTimeout(r, 300)); cards.length = pushes.length = 0;
  const until = async (n: number) => { for (let i = 0; i < 200 && (cards.length < n || pushes.length < n); i++) await new Promise((r) => setTimeout(r, 10)); };
  try {
    ok(await send(a, '/api/breaks/start', { kind: 'other', note: 'в банк' })); await until(1);
    assert.deepEqual(cards.map((c) => [c.ids, c.key, c.title, c.link]), [[[id.brctl], `b${id.bra}`, 'Тест bra tanaffusga chiqdi', '#/breaks']]);
    assert.match(cards[0].body, /^Boshqa: в банк/);
    assert.deepEqual(pushes.map((p) => [p.to, p.tag, p.url, !!p.sticky]), [['https://push.test/ctl', `b${id.bra}`, '/#/breaks', false]]);
    ok(await send(a, '/api/breaks/stop')); await until(2);
    assert.equal(cards[1].title, 'Tekshiring: Тест bra qaytdi');
    assert.deepEqual([pushes[1].tag, pushes[1].sticky], [`b${id.bra}`, true], 'заменяет «вышел» и не исчезает само');
    // свой перерыв контролёру не сообщаем
    ok(await send(ctl, '/api/breaks/start', { kind: 'tea' })); ok(await send(ctl, '/api/breaks/stop'));
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual([cards.length, pushes.length], [2, 2]);
  } finally {
    liveBus.off('alert', on); setPushSender(null);
    await pool.query('DELETE FROM user_push_subs WHERE user_id=ANY($1::int[])', [[id.bra, id.brctl]]);
    await pool.query('DELETE FROM breaks WHERE user_id=ANY($1::int[])', [[id.bra, id.brctl]]);
    await pool.query(`UPDATE users SET lang='ru' WHERE id=$1`, [id.brctl]);
  }
});

test('экран погас во время перерыва: нажатие, которое его разбудило, не завершает перерыв', async () => {
  const { wakeGuard, IDLE, SETTLE } = await import(new URL('../../web/src/breaks/wake.ts', import.meta.url).href);
  const g = wakeGuard(), t0 = 1_000_000;
  g.shown(t0);
  assert.equal(g.ready(t0 + 200), false, 'второй щелчок двойного нажатия');
  g.seen(t0 + SETTLE); assert.equal(g.ready(t0 + SETTLE), true);
  const w = t0 + SETTLE + IDLE; g.seen(w);
  assert.equal(g.ready(w), false, 'первое нажатие только будит экран');
  g.seen(w + 300); assert.equal(g.ready(w + 300), false, 'частые нажатия подряд — тоже');
  g.seen(w + SETTLE); assert.equal(g.ready(w + SETTLE), true, 'осознанное нажатие срабатывает');
  g.seen(w + SETTLE + 5_000); assert.equal(g.ready(w + SETTLE + 5_000), true, 'короткая пауза не мешает');
});

test('часы таймера: задержка сети и ответ, проспавший вместе с компьютером, время не сдвигают', async () => {
  const { skew } = await import(new URL('../../web/src/breaks/server-clock.ts', import.meta.url).href);
  const c = skew(), D = 7_000;   // часы сервера впереди на 7 секунд
  c.add(1_000, 3_000, 1_100 + D);   // первый замер грубый: 2 секунды в сети
  assert.ok(Math.abs(c.at(3_000) - (3_000 + D)) <= 1_000);
  c.add(10_000, 10_100, 10_050 + D); assert.equal(c.at(20_000), 20_000 + D);
  c.add(30_000, 31_500, 30_010 + D); assert.equal(c.at(40_000), 40_000 + D, 'медленный ответ');
  c.add(50_000, 1_850_000, 50_050 + D); assert.equal(c.at(1_850_000), 1_850_000 + D, 'ответ пролежал полчаса сна');
  c.add(1_900_000, 1_900_100, 1_900_050); assert.equal(c.at(1_900_100), 1_900_100, 'часы компьютера перевели — верим новому');
});
