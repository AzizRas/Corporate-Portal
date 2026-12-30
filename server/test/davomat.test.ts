// «Посещаемость»: журнал контролёра главнее отметок, сотрудник видит его в графике, доска — сразу. Запуск: npx tsx --test test/davomat.test.ts (БД portal_test_davomat пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_davomat`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>, pool: pg.Pool;
const id: Record<string, number> = {}, w: Record<string, any> = {};
const send = (who: any, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: any) => app.inject({ method, url, payload, ...who });
const ok = (r: any, code = 200, error?: string) => { assert.equal(r.statusCode, code, r.body); if (error) assert.equal(r.json().error, error); return r.json(); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
const back = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const put = (who: string, u: string, day: string, b: any) => send(w[who], 'PUT', `/api/davomat/${id[u]}/${day}`, b);
const day = async (u: string, d: string, who = 'dctl') => ok(await send(w[who], 'GET', `/api/davomat?from=${d}&to=${d}`)).people.find((p: any) => p.id === id[u])?.days[0];
const seat = async (u: string) => { const d = ok(await send(w.dctl, 'GET', '/api/breaks/board')); return [...d.seats, ...d.pool].find((p: any) => p.user_id === id[u]); };

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_davomat WITH (FORCE)'); await createDb(c, 'portal_test_davomat'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js'), core = await import('../src/org-core.js');
  await seed.ensureBase(); await seed.seedDemo();
  for (const l of ['dctl', 'dboss', 'da', 'db']) id[l] = await seed.createUser({ login: l, name: `Тест ${l}`, roles: ['employee'], dept: 'call', password: 'demo12345' });
  app = await (await import('../src/app.js')).buildApp(); pool = (await import('../src/db.js')).pool;
  await pool.query(`INSERT INTO user_roles VALUES($1,'break_control')`, [id.dctl]);
  const node = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES((SELECT id FROM org_nodes WHERE kind='root'),'dept','Отдел','Bolim',$1) RETURNING id`, [id.dboss])).rows[0].id;
  // график здесь ставится напрямую и «был таким всегда»; история графика по датам проверяется в employee-work.test.ts
  await pool.query('ALTER TABLE users DISABLE TRIGGER users_schedule_pattern');
  await pool.query(`UPDATE users SET hired_at='2020-01-01', days_off='{}', shift_start='00:00', shift_end='23:59' WHERE id=ANY($1)`, [Object.values(id)]);
  await pool.query('UPDATE users SET node_id=$2 WHERE id=$1', [id.da, node]); core.invalidateOrg();
  for (const [l, p] of [['admin', 'admin-test-1'], ['dctl'], ['dboss'], ['da'], ['db']]) { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p ?? 'demo12345' } }); w[l!] = { cookies: { [r.cookies[0].name]: r.cookies[0].value } }; }
});
after(async () => { await app.close(); await pool.end(); });

test('Доступ: вносят контролёр и администратор, руководитель видит только свою ветку, сотрудник — ничего', async () => {
  const d = back(1);
  ok(await send(w.da, 'GET', '/api/davomat'), 403); ok(await put('da', 'da', d, { status: 'off' }), 403);
  const boss = ok(await send(w.dboss, 'GET', `/api/davomat?from=${d}&to=${d}`)); assert.equal(boss.can_edit, false); assert.deepEqual(boss.people.map((p: any) => p.id), [id.da]);
  ok(await put('dboss', 'da', d, { status: 'off' }), 403); ok(await send(w.dboss, 'POST', '/api/davomat/bulk', { day: d, ids: [id.da] }), 403);
  ok(await put('dctl', 'da', back(8), { status: 'off' }), 403, 'too_old'); ok(await put('admin', 'da', back(8), { status: 'off' }));
  ok(await put('dctl', 'dctl', d, { status: 'in', time: '00:00' }), 403, 'own_day'); ok(await put('admin', 'dctl', d, { status: 'off' }));
  ok(await put('dctl', 'da', back(-1), { status: 'off' }), 400, 'future'); ok(await put('dctl', 'da', d, { status: 'in', time: '9' }), 400, 'bad_time'); ok(await put('dctl', 'da', d, { status: 'x' }), 400);
});

test('Запись: время, опоздание, примечание — в «Посещаемости» и в графике сотрудника; удалили — день снова по отметкам', async () => {
  const d = back(2);
  await pool.query(`UPDATE users SET shift_start='09:00', shift_end='19:00' WHERE id=$1`, [id.da]);
  assert.equal((await day('da', d)).kind, 'absent');
  const x = ok(await put('dctl', 'da', d, { status: 'in', time: '09:17', note: ' Пробка ' })).day;
  assert.deepEqual([x.kind, x.late, x.entry.status, x.entry.note, x.entry.by], ['present', 17, 'in', 'Пробка', 'Тест dctl']);
  const mine = ok(await send(w.da, 'GET', `/api/attendance/month?month=${d.slice(0, 7)}`)); assert.equal(mine.days.find((y: any) => y.day === d).late, 17); assert.ok(mine.totals.late_min >= 17);
  for (const [s, k] of [['sick', 'sick'], ['vacation', 'vacation'], ['off', 'off'], ['absent', 'absent']]) assert.equal(ok(await put('dctl', 'da', d, { status: s })).day.kind, k);
  // сам отметился в 08:55, контролёр исправил на 09:06: главнее запись, своё время видно рядом
  await pool.query(`INSERT INTO attendance_marks(user_id,kind,at,work_date) VALUES($1,'in',$2,$3),($1,'out',$4,$3)`, [id.da, `${d}T08:55:00+05:00`, d, `${d}T19:00:00+05:00`]);
  const y = ok(await put('dctl', 'da', d, { status: 'in', time: '09:06' })).day; assert.deepEqual([y.late, y.minutes, y.self], [6, 594, new Date(`${d}T08:55:00+05:00`).toISOString()]);
  const z = ok(await send(w.dctl, 'DELETE', `/api/davomat/${id.da}/${d}`)).day; assert.deepEqual([z.late, z.entry, z.kind], [0, null, 'present']);
  ok(await send(w.dctl, 'DELETE', `/api/davomat/${id.da}/${d}`), 404);
  assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action='davomat_set' AND target=$1`, [String(id.da)])).rows.length >= 6, 'каждое изменение в журнале');
  await pool.query(`UPDATE users SET shift_start='00:00', shift_end='23:59' WHERE id=$1`, [id.da]);
});

test('Доска: «Keldim» сотрудника и запись контролёра видны сразу; позднее событие главнее', async () => {
  const seen: any[] = [], { liveBus } = await import('../src/live.js'), on = (e: any) => seen.push(e); liveBus.on('breaks', on);
  ok(await send(w.admin, 'PUT', '/api/admin/attendance/wifi', { ips: ['127.0.0.1'] }));
  const last = () => { const p = seen.at(-1).people[0]; return [p.user_id, p.presence.state, p.off]; };
  ok(await send(w.da, 'POST', '/api/attendance/mark', { kind: 'in' })); assert.deepEqual(last(), [id.da, 'in', null], 'сотрудник нажал «Keldim»');
  assert.equal((await day('da', today())).entry, null); assert.ok((await day('da', today())).self);
  ok(await put('dctl', 'db', today(), { status: 'in', time: '00:00' })); assert.deepEqual(last(), [id.db, 'in', null]); assert.equal((await seat('db')).presence.state, 'in');
  assert.equal(ok(await send(w.db, 'GET', '/api/attendance/state')).next, 'out', 'приход внёс контролёр — второй раз отмечаться не нужно');
  assert.equal(ok(await send(w.db, 'GET', '/api/checkin/status')).marked, true); ok(await send(w.db, 'POST', '/api/breaks/start', { kind: 'tea' }));
  ok(await put('dctl', 'db', today(), { status: 'sick' }), 409, 'on_break'); await pool.query('DELETE FROM breaks');
  ok(await put('dctl', 'db', today(), { status: 'sick' })); assert.deepEqual(last(), [id.db, 'no', 'sick']); ok(await send(w.db, 'POST', '/api/breaks/start', { kind: 'tea' }), 409, 'not_in');
  // внесли «не пришёл», а он пришёл и отметился в офисе
  ok(await put('dctl', 'db', today(), { status: 'absent' })); ok(await send(w.db, 'POST', '/api/attendance/mark', { kind: 'in' })); assert.deepEqual(last(), [id.db, 'in', null]);
  assert.equal((await day('db', today())).entry, null); assert.equal((await pool.query(`SELECT 1 FROM audit_log WHERE action='davomat_replaced'`)).rows.length, 1);
  ok(await send(w.db, 'POST', '/api/attendance/mark', { kind: 'out', early: { reason: 'family' } })); assert.equal((await seat('db')).presence.state, 'out'); assert.ok((await day('db', today())).last);
  liveBus.off('breaks', on);
});

test('«Остальные пришли вовремя»: только пустые рабочие дни, отмена убирает ровно их', async () => {
  const d = back(3); ok(await put('dctl', 'da', d, { status: 'sick' }));
  const r = ok(await send(w.dctl, 'POST', '/api/davomat/bulk', { day: d, ids: [id.da, id.db, id.dctl] })); assert.deepEqual([r.ids, r.skipped], [[id.db], 1], 'внесённого не трогаем, себя — тоже');
  assert.deepEqual([(await day('db', d)).late, (await day('db', d)).entry.status], [0, 'in']); assert.equal((await day('da', d)).kind, 'sick');
  await pool.query(`DELETE FROM attendance_marks; UPDATE users SET shift_start='23:59' WHERE login='db'`);
  if (new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }).format(new Date()) !== '23:59') assert.deepEqual(ok(await send(w.dctl, 'POST', '/api/davomat/bulk', { day: today(), ids: [id.db] })).ids, [], 'смена ещё не началась');
  assert.deepEqual(ok(await send(w.dctl, 'POST', '/api/davomat/bulk/undo', { day: d, ids: [id.da, id.db] })).ids, [id.db]); assert.equal((await day('da', d)).kind, 'sick');
});

test('Excel: контролёру — все, руководителю — его ветка', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const names = async (who: string) => { const r = await send(w[who], 'GET', `/api/davomat.xlsx?from=${back(3)}&to=${today()}`); assert.equal(r.statusCode, 200); const b = new ExcelJS.Workbook(); await b.xlsx.load(r.rawPayload as any); return b.worksheets[0].getColumn(1).values.slice(2); };
  assert.deepEqual(await names('dboss'), ['Тест da']); assert.ok((await names('dctl')).length > 3);
  ok(await send(w.da, 'GET', '/api/davomat.xlsx'), 403);
});

test('Страница: состояние дня, итоги и границы периода', async () => {
  const { rangeOf, step, stateOf, totals } = await import('../../web/src/davomat/core.js') as any, d = (kind: string, x = {}) => ({ day: '2026-12-01', kind, first: null, late: 0, entry: null, ...x });
  assert.deepEqual(rangeOf('week', '2026-12-28'), ['2026-12-28', '2027-01-03']); assert.deepEqual(rangeOf('month', '2027-02-10'), ['2027-02-01', '2027-02-28']);
  assert.equal(step('month', '2026-11-15', 1, '2026-12-28'), '2026-12-28'); assert.equal(step('month', '2026-12-28', -1, '2026-12-28'), '2026-11-01'); assert.equal(step('week', '2026-12-25', 1, '2026-12-28'), '2026-12-28');
  assert.deepEqual([d('absent'), d('absent', { entry: { status: 'absent' } }), d('none'), d('working', { first: 'x' }), d('sick')].map(stateOf), ['no', 'absent', null, 'in', 'sick']);
  const t = totals([{ days: [d('present', { first: 'x', late: 7 }), d('off')] }]); assert.deepEqual([t.in, t.late, t.min, t.off], [1, 1, 7, 1]);
});

test('Льготные минуты: до предела опоздания нет, сверх — считается целиком; правила задаёт администратор', async () => {
  const d = back(2), set = (x: any, who = 'admin') => send(w[who], 'PUT', '/api/davomat/settings', x); await pool.query(`UPDATE users SET shift_start='09:00' WHERE id=$1`, [id.da]);
  const late = async (time: string) => ok(await put('dctl', 'da', d, { status: 'in', time })).day.late;
  assert.deepEqual([await late('09:05'), await late('09:06')], [0, 6]);
  ok(await set({ grace: 10, remind: 30 }, 'dctl'), 403); ok(await set({ grace: 61, remind: 30 }), 400, 'bad_number'); ok(await set({ grace: null, remind: 30 }), 400);
  ok(await set({ grace: 0, remind: 30 })); assert.equal((await day('da', d)).late, 6); assert.equal(await late('09:01'), 1);
  ok(await set({ grace: 5, remind: 30 })); await pool.query('DELETE FROM attendance_days'); await pool.query(`UPDATE users SET shift_start='00:00' WHERE id=$1`, [id.da]);
});

test('Месяц: закрывает администратор; ни правки, ни график, ни настройки его не меняют; открыли — снова живой', async () => {
  const first = `${today().slice(0, 7)}-01`, d = new Date(Date.parse(`${first}T00:00:00Z`) - 864e5).toISOString().slice(0, 10), ym = d.slice(0, 7), op = (o: string, who = 'admin', m = ym) => send(w[who], 'POST', `/api/davomat/months/${m}/${o}`);
  await pool.query(`UPDATE users SET shift_start='09:00', shift_end='18:00' WHERE id=$1`, [id.da]); ok(await put('admin', 'da', d, { status: 'in', time: '09:20' }));
  const cor = (await pool.query(`INSERT INTO attendance_corrections(user_id,work_date,kind,at,reason) VALUES($1,$2,'in',$3,'Проверка') RETURNING id`, [id.da, d, `${d}T09:00:00+05:00`])).rows[0].id;
  const mark = (await pool.query(`INSERT INTO attendance_marks(user_id,kind,at,work_date,status) VALUES($1,'out',$2,$3,'pending') RETURNING id`, [id.da, `${d}T18:00:00+05:00`, d])).rows[0].id;
  assert.equal(ok(await send(w.admin, 'GET', `/api/davomat?from=${ym}-01&to=${d}`)).pending, 2); assert.equal(ok(await send(w.dctl, 'GET', `/api/davomat?from=${ym}-01&to=${d}`)).pending, undefined);
  ok(await op('close', 'dctl'), 403); ok(await op('close', 'admin', today().slice(0, 7)), 400, 'month_not_over'); ok(await op('open'), 404);
  assert.deepEqual((await Promise.all([op('close'), op('close')])).map((r) => r.statusCode).sort(), [200, 409]);
  const was = await day('da', d); assert.equal(was.late, 20); assert.equal(ok(await send(w.dctl, 'GET', `/api/davomat?from=${d}&to=${d}`)).closed[0].month, ym);
  ok(await put('admin', 'da', d, { status: 'off' }), 409, 'month_closed'); ok(await send(w.admin, 'DELETE', `/api/davomat/${id.da}/${d}`), 409, 'month_closed'); ok(await send(w.admin, 'POST', '/api/davomat/bulk', { day: d, ids: [id.db] }), 409, 'month_closed');
  ok(await send(w.dboss, 'POST', `/api/attendance/corrections/${cor}/decide`, { approve: true }), 409, 'month_closed'); ok(await send(w.admin, 'POST', `/api/attendance/${mark}/decide`, { approve: true }), 409, 'month_closed');
  await pool.query(`UPDATE users SET shift_start='12:00' WHERE id=$1`, [id.da]); await pool.query(`UPDATE attendance_days SET at=at + interval '5 hours' WHERE user_id=$1`, [id.da]);
  assert.deepEqual(await day('da', d), was, 'сохранённый итог'); const mine = ok(await send(w.da, 'GET', `/api/attendance/month?month=${ym}`)); assert.equal(mine.days.find((x: any) => x.day === d).late, 20);
  ok(await op('open')); assert.equal((await day('da', d)).late, 140); assert.equal((await pool.query('SELECT 1 FROM attendance_frozen')).rows.length, 0);
  await pool.query('DELETE FROM attendance_days; DELETE FROM attendance_marks; DELETE FROM attendance_corrections');
});

test('Напоминание контролёру: через 30 минут после начала смены, о каждом один раз, на его языке; выходные и отмеченные не в счёт', async () => {
  const { davomatReminder } = await import('../src/davomat.js'), { setSetting } = await import('../src/settings.js');
  await pool.query(`UPDATE users SET days_off='{1,2,3,4,5,6,7}'`); await pool.query(`UPDATE users SET days_off='{}', shift_start='09:00', shift_end='18:00' WHERE id=ANY($1)`, [[id.da, id.db]]); await pool.query(`UPDATE users SET shift_start='14:00' WHERE id=$1`, [id.db]);
  await pool.query(`UPDATE users SET lang='uz' WHERE id=$1`, [id.dctl]); await pool.query(`DELETE FROM notifications WHERE user_id=$1`, [id.dctl]);
  assert.equal(await davomatReminder(569), 0); assert.equal(await davomatReminder(570), 1); assert.equal(await davomatReminder(600), 0, 'второй раз о том же человеке не пишем');
  assert.equal(await davomatReminder(870), 1, 'дневная смена'); await setSetting('davomat_reminded', { day: '', ids: [] });
  const n = (await pool.query('SELECT title, body, link FROM notifications WHERE user_id=$1 ORDER BY id', [id.dctl])).rows; assert.deepEqual(n[0], { title: 'Davomat: 1 xodim belgilanmagan', body: 'Тест da', link: '#/davomat' }); assert.equal(n.length, 2);
  await pool.query(`INSERT INTO attendance_days(user_id,day,status) VALUES($1,$2,'sick')`, [id.da, today()]); assert.equal(await davomatReminder(600), 0, 'больничный внесён');
  await pool.query('DELETE FROM attendance_days'); await setSetting('davomat', { grace: 5, remind: 0 }); assert.equal(await davomatReminder(1000), 0, 'выключено');
});
