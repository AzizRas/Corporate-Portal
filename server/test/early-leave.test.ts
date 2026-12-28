// Уход до конца смены: причина обязательна, решает руководитель, одобренное заранее время причины не требует. Запуск: npx tsx --test test/early-leave.test.ts (БД portal_test_early пересоздаётся)
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_early`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>, pool: pg.Pool;
const id: Record<string, number> = {}, w: Record<string, any> = {};
const send = (who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: any) => app.inject({ method, url, payload, ...w[who] });
const ok = (r: any, code = 200, error?: string) => { assert.equal(r.statusCode, code, r.body); if (error) assert.equal(r.json().error, error); return r.json(); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
const mark = (kind: string, early?: any, who = 'ea') => send(who, 'POST', '/api/attendance/mark', { kind, ...(early ? { early } : {}) });
const state = async () => ok(await send('ea', 'GET', '/api/attendance/state'));
const day = async () => ok(await send('ea', 'GET', `/api/attendance/month?month=${today().slice(0, 7)}`));
const queue = async (who = 'eboss') => ok(await send(who, 'GET', '/api/attendance/early/team')).items;
const shift = (from: string, to: string) => pool.query('UPDATE users SET shift_start=$2, shift_end=$3 WHERE id=$1', [id.ea, from, to]);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_early WITH (FORCE)'); await createDb(c, 'portal_test_early'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js'), core = await import('../src/org-core.js');
  await seed.ensureBase(); await seed.seedDemo();
  for (const l of ['eboss', 'ea', 'eb']) id[l] = await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee'], dept: 'call', password: 'demo12345' });
  app = await (await import('../src/app.js')).buildApp(); pool = (await import('../src/db.js')).pool;
  const node = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES((SELECT id FROM org_nodes WHERE kind='root'),'dept','Отдел','Bolim',$1) RETURNING id`, [id.eboss])).rows[0].id;
  await pool.query(`UPDATE users SET hired_at='2020-01-01', days_off='{}' WHERE id=ANY($1)`, [Object.values(id)]);
  // личного руководителя нет: решать и узнавать должен глава ближайшего узла, а не верх компании
  await pool.query(`UPDATE org_nodes SET head_user_id=(SELECT id FROM users WHERE login='head') WHERE kind='root'`);
  await pool.query('UPDATE users SET node_id=$2, manager_id=NULL WHERE id=$1', [id.ea, node]); core.invalidateOrg();
  for (const [l, p] of [['admin', 'admin-test-1'], ['eboss'], ['ea'], ['eb']]) { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p ?? 'demo12345' } }); w[l!] = { cookies: { [r.cookies[0].name]: r.cookies[0].value } }; }
  ok(await send('admin', 'PUT', '/api/admin/attendance/wifi', { ips: ['127.0.0.1'] }));
});
after(async () => { await app.close(); await pool.end(); });
beforeEach(async () => { await pool.query('DELETE FROM attendance_early'); await pool.query('DELETE FROM attendance_marks'); await pool.query('DELETE FROM notifications'); await shift('00:00', '23:59'); });

test('До конца смены уход без причины не отмечается; с причиной — отмечен сразу, решает руководитель', async () => {
  ok(await mark('in'));
  const r = ok(await mark('out'), 422, 'early_reason'); assert.equal(r.end, '23:59'); assert.equal((await state()).next, 'out');
  ok(await mark('out', { reason: 'other' }), 422, 'early_reason'); ok(await mark('out', { reason: 'xxx', note: 'a' }), 422, 'early_reason');
  ok(await mark('out', { reason: 'health', note: 'Температура' }));
  const s = await state(); assert.deepEqual([s.presence.state, s.early.status, s.early.reason], ['out', 'pending', 'health']);
  let m = await day(), d = m.days.find((x: any) => x.day === today()); assert.ok(d.early > 0); assert.equal(d.early_ok, 'pending'); assert.equal(m.totals.early_days, 1);
  assert.equal((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND body LIKE '%Температура%'`, [id.eboss])).rows.length, 1, 'руководитель узнал');
  const [q1] = await queue(); assert.equal(q1.user_id, id.ea);
  ok(await send('ea', 'POST', `/api/attendance/early/${q1.id}/decide`, { approve: true }), 403); ok(await send('eb', 'POST', `/api/attendance/early/${q1.id}/decide`, { approve: true }), 403);
  ok(await send('eboss', 'POST', `/api/attendance/early/${q1.id}/decide`, { approve: true })); ok(await send('eboss', 'POST', `/api/attendance/early/${q1.id}/decide`, { approve: false }), 409, 'already_decided');
  m = await day(); d = m.days.find((x: any) => x.day === today()); assert.equal(d.early_ok, 'approved'); assert.equal(m.totals.early_days, 0, 'с разрешения — не нарушение'); assert.equal((await queue()).length, 0);
  assert.equal((await state()).presence.state, 'out');
});

test('Просьба заранее: одна на день, разрешённое время — уход без причины, раньше него причина нужна', async () => {
  ok(await mark('in'));
  const ask = (time: string, reason = 'family') => send('ea', 'POST', '/api/attendance/early', { time, reason });
  ok(await ask('23:59'), 400, 'bad_time'); ok(await ask('9'), 400, 'invalid'); ok(await ask('23:58', 'x'), 400, 'reason_required');
  assert.equal(ok(await ask('23:58')).early.status, 'pending'); ok(await ask('23:58'), 409, 'already_pending');
  const [e] = await queue(); assert.equal(e.ask_at, '23:58'); assert.equal(e.left_at, null);
  ok(await send('eboss', 'POST', `/api/attendance/early/${e.id}/decide`, { approve: false, note: 'Много звонков' })); assert.equal((await state()).early.decision_note, 'Много звонков');
  ok(await mark('out'), 422, 'early_reason');
  ok(await ask('23:58')); ok(await send('eboss', 'POST', `/api/attendance/early/${(await queue())[0].id}/decide`, { approve: true }));
  // разрешённое время уже наступило
  await pool.query(`UPDATE attendance_early SET ask_at='00:00'`);
  ok(await mark('out')); assert.equal((await state()).early.status, 'approved'); assert.equal((await queue()).length, 0); assert.equal((await day()).totals.early_days, 0);
});

test('Ждущую просьбу можно отозвать; ушёл, не дождавшись ответа, — причина берётся из неё', async () => {
  ok(await mark('in'));
  const ask = () => send('ea', 'POST', '/api/attendance/early', { time: '23:58', reason: 'family', note: 'К врачу с ребёнком' });
  ok(await ask()); ok(await send('ea', 'POST', '/api/attendance/early/cancel')); assert.equal((await state()).early, null); ok(await send('ea', 'POST', '/api/attendance/early/cancel'), 404);
  ok(await ask()); ok(await mark('out')); const [e] = await queue(); assert.ok(e.left_at); assert.equal(e.note, 'К врачу с ребёнком');
  ok(await send('ea', 'POST', '/api/attendance/early/cancel'), 404, 'not_found');
});

test('Причина не нужна: смена закончилась или сегодня выходной', async () => {
  await shift('00:00', '00:01'); ok(await mark('in')); ok(await mark('out')); assert.equal((await state()).early, null);
  await pool.query('DELETE FROM attendance_marks'); await shift('00:00', '23:59'); await pool.query(`UPDATE users SET days_off='{1,2,3,4,5,6,7}' WHERE id=$1`, [id.ea]);
  assert.equal((await state()).shift, null); ok(await mark('in')); ok(await mark('out')); assert.equal((await queue()).length, 0);
  await pool.query(`UPDATE users SET days_off='{}' WHERE id=$1`, [id.ea]);
});
