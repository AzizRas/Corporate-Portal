// Рабочие данные в карточке: дата выхода, график «с какой даты», договор; права администратора, руководителя и HR. БД portal_test_empwork пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_empwork`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let today = '';
const ids: Record<string, number> = {};
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_empwork WITH (FORCE)');
  await createDb(admin, 'portal_test_empwork');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  today = (await import('../src/settings.js')).tzDate();
  const mk = (login: string, roles: string[]) => seed.createUser({ login, name: login, roles, dept: 'call', password: 'demo12345', position: login });
  await mk('hr1', ['employee', 'hr']);
  await mk('lead1', ['employee', 'manager']);
  await mk('lead2', ['employee', 'manager']);
  await mk('op1', ['employee']);
  await mk('op2', ['employee']);
  await mk('boss', ['employee', 'admin']);
  await mk('acc1', ['employee', 'accountant']);
  for (const r of (await pool.query('SELECT id,login FROM users')).rows) ids[r.login] = r.id;
  // lead1 возглавляет узел с op1 и op2; lead2 — другой узел
  const root = (await pool.query(`SELECT id FROM org_nodes WHERE kind='root' LIMIT 1`)).rows[0].id;
  const node = async (name: string, lead: number) => (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES($1,'group',$2,$2,$3) RETURNING id`, [root, name, lead])).rows[0].id;
  const n1 = await node('G1', ids.lead1), n2 = await node('G2', ids.lead2);
  await pool.query('UPDATE users SET node_id=$1 WHERE id = ANY($2::int[])', [n1, [ids.op1, ids.op2, ids.lead1]]);
  await pool.query('UPDATE users SET node_id=$1 WHERE id=$2', [n2, ids.lead2]);
  await pool.query(`UPDATE users SET days_off='{7}', shift_start='09:00', shift_end='19:00', hired_at='2020-01-01', birthday='1990-05-05'`);
  await pool.query('DELETE FROM schedule_patterns');
  (await import('../src/org-core.js')).invalidateOrg();   // узлы созданы мимо API
});
after(async () => { await app.close(); await pool.end(); });

const jar: Record<string, any> = {};
async function as(l: string) {
  if (jar[l]) return jar[l];
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: 'demo12345' } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return (jar[l] = { cookies: { [r.cookies[0].name]: r.cookies[0].value } });
}
const get = async (who: string, l: string) => app.inject({ method: 'GET', url: `/api/employees/${ids[l]}/work`, ...(await as(who)) });
const put = async (who: string, l: string, payload: object) => app.inject({ method: 'PUT', url: `/api/employees/${ids[l]}/work`, payload, ...(await as(who)) });
const sched = (days_off: number[], from: string, a = '09:00', b = '19:00') => ({ schedule: { days_off, shift_start: a, shift_end: b, from } });
const reset = (l: string) => pool.query('DELETE FROM schedule_patterns WHERE user_id=$1', [ids[l]]);

test('Права: админ и свой руководитель — всё; HR — дата выхода и договор', async () => {
  assert.deepEqual((await get('boss', 'op1')).json().can, { schedule: true, hired: true, contract: true });
  assert.deepEqual((await get('lead1', 'op1')).json().can, { schedule: true, hired: true, contract: true });
  assert.deepEqual((await get('hr1', 'op1')).json().can, { schedule: false, hired: true, contract: true });
  for (const [who, whom] of [['lead2', 'op1'], ['op2', 'op1'], ['op1', 'op1'], ['lead1', 'lead1'], ['hr1', 'hr1'], ['hr1', 'acc1'], ['hr1', 'boss']])
    assert.equal((await get(who, whom)).statusCode, 403, `${who} → ${whom}`);
  assert.equal((await put('hr1', 'op1', sched([1], today))).statusCode, 403);
  assert.equal((await put('lead1', 'op1', { contract: { kind: 'gpx' } })).statusCode, 200);
  assert.equal((await put('lead2', 'op1', { contract: { kind: 'gpx' } })).statusCode, 403, 'чужому руководителю — нет');
  assert.equal((await put('lead2', 'op1', { hired_at: '2021-01-01' })).statusCode, 403);
});

test('Дату выхода меняют HR и руководитель; неверная не сохраняется; в журнале — было и стало', async () => {
  assert.equal((await put('lead1', 'op1', { hired_at: '2021-02-03' })).statusCode, 200);
  assert.equal((await put('hr1', 'op1', { hired_at: '2021-02-04' })).statusCode, 200);
  assert.equal((await get('boss', 'op1')).json().hired_at, '2021-02-04');
  for (const x of ['2021-02-31', '1985-01-01', addDays(today, 500), 'abc', 5]) assert.equal((await put('boss', 'op1', { hired_at: x })).json().error, 'invalid_hired', String(x));
  const a = (await pool.query(`SELECT meta FROM audit_log WHERE action='hired_at_update' AND target=$1 ORDER BY id DESC LIMIT 1`, [String(ids.op1)])).rows[0].meta;
  assert.deepEqual(a, { before: '2021-02-03', after: '2021-02-04' });
});

test('График с сегодняшнего дня не переписывает прошлое: ни через карточку, ни через раздел «График»', async () => {
  const { dayTable } = await import('../src/attendance-days.js');
  const from = addDays(today, -7), before = (await dayTable([ids.op1], from, today)).get(ids.op1)!;
  const other = dow(addDays(today, -1)) === 7 ? 3 : dow(addDays(today, -1));
  assert.equal((await put('lead1', 'op1', sched([other], today, '10:00', '18:00'))).statusCode, 200);
  const after1 = (await dayTable([ids.op1], from, today)).get(ids.op1)!;
  assert.deepEqual(after1.slice(0, 7), before.slice(0, 7));
  assert.equal(after1[7].start, '10:00');

  const b2 = (await dayTable([ids.op2], from, today)).get(ids.op2)!;
  const r = await app.inject({ method: 'PUT', url: `/api/schedule/user/${ids.op2}`, payload: { days_off: [other], shift_start: '11:00', shift_end: '20:00' }, ...(await as('lead1')) });
  assert.equal(r.statusCode, 200);
  const a2 = (await dayTable([ids.op2], from, today)).get(ids.op2)!;
  assert.deepEqual(a2.slice(0, 7), b2.slice(0, 7));
  assert.equal(a2[7].start, '11:00');
  await reset('op1'); await reset('op2');
});

test('График задним числом меняет дни именно с этой даты', async () => {
  const { dayTable } = await import('../src/attendance-days.js');
  assert.equal((await put('boss', 'op1', sched([7], addDays(today, -3), '08:00', '17:00'))).statusCode, 200);
  const t = (await dayTable([ids.op1], addDays(today, -4), today)).get(ids.op1)!;
  assert.notEqual(t[0].start, '08:00');
  assert.deepEqual(t.slice(1).map((x) => x.start), ['08:00', '08:00', '08:00', '08:00']);
  await reset('op1');
});

test('Будущий график: сегодня прежний, в месяце виден с даты, вступает в силу в свой день, отменяется', async () => {
  const { applyDuePatterns } = await import('../src/work-pattern.js');
  await pool.query(`UPDATE users SET days_off='{7}', shift_start='09:00', shift_end='19:00' WHERE id=$1`, [ids.op1]);
  await reset('op1');
  const from = addDays(today, 5);
  assert.equal((await put('lead1', 'op1', sched([], from, '12:00', '21:00'))).statusCode, 200);
  let g = (await get('lead1', 'op1')).json();
  assert.equal(g.pattern.shift_start, '09:00');
  assert.deepEqual(g.next, { from, days_off: [], shift_start: '12:00', shift_end: '21:00' });
  assert.equal(await applyDuePatterns(), 0);
  const month = (await app.inject({ method: 'GET', url: `/api/schedule/me?month=${from.slice(0, 7)}`, ...(await as('op1')) })).json();
  assert.equal(month.days.find((d: any) => d.day === from).shift_start, '12:00');
  // отмена: текущий график с той же даты
  assert.equal((await put('lead1', 'op1', { schedule: { ...g.pattern, from } })).statusCode, 200);
  assert.equal((await get('lead1', 'op1')).json().next.shift_start, '09:00');
  // день настал
  await put('lead1', 'op1', sched([1], from, '12:00', '21:00'));
  await pool.query('UPDATE schedule_patterns SET from_date=$2 WHERE user_id=$1 AND from_date=$3', [ids.op1, today, from]);
  assert.equal(await applyDuePatterns(), 1);
  g = (await get('lead1', 'op1')).json();
  assert.deepEqual([g.pattern.days_off, g.pattern.shift_start, g.next], [[1], '12:00', null]);
});

test('Неверный график не сохраняется, и вместе с ним — ничего', async () => {
  const bad = async (s: object, error: string) => { const r = await put('boss', 'op2', { hired_at: '2022-02-02', schedule: s }); assert.equal(r.statusCode, 400); assert.equal(r.json().error, error); };
  const ok = sched([7], today).schedule;
  await bad({ ...ok, days_off: [1, 2, 3, 4, 5, 6, 7] }, 'invalid_days_off');
  await bad({ ...ok, days_off: [8] }, 'invalid_days_off');
  await bad({ ...ok, shift_end: '09:00' }, 'invalid_shift');
  await bad({ ...ok, from: addDays(today, 400) }, 'invalid_from');
  assert.equal((await get('boss', 'op2')).json().hired_at, '2020-01-01');
});

test('Договор: сохраняется, проверяется, напоминание за 30 дней приходит один раз', async () => {
  const { contractReminders } = await import('../src/modules/employee-work.js');
  assert.equal((await put('hr1', 'op1', { contract: { kind: 'other' } })).json().error, 'invalid_contract');
  assert.equal((await put('hr1', 'op1', { contract: { kind: 'gpx', number: ' 12/A ', ends_on: addDays(today, 30) } })).statusCode, 200);
  assert.equal((await put('hr1', 'op2', { contract: { kind: 'official', number: '7', ends_on: null } })).statusCode, 200);
  assert.deepEqual((await get('boss', 'op1')).json().contract, { kind: 'gpx', number: '12/A', ends_on: addDays(today, 30) });
  const again = () => pool.query(`DELETE FROM settings WHERE key='contract_remind_last'`);
  await pool.query('UPDATE users SET manager_id=$2 WHERE id=$1', [ids.op1, ids.lead1]);
  await again();
  assert.equal(await contractReminders(500), 0, 'до 09:00 не напоминаем');
  assert.equal(await contractReminders(600), 1);
  await again();
  assert.equal(await contractReminders(600), 0, 'повторно не напоминаем');
  const n = (await pool.query(`SELECT user_id, link FROM notifications WHERE title LIKE '%op1%' AND (title LIKE 'Заканчивается%' OR title LIKE 'Shartnoma%')`)).rows;
  const links = (l: string) => n.filter((r) => r.user_id === ids[l]).map((r) => r.link);
  assert.deepEqual([links('lead1'), links('boss'), links('hr1'), links('lead2')], [[`#/team/${ids.op1}`], ['#/admin/users'], [null], []]);
  assert.equal((await put('boss', 'op1', { contract: null })).statusCode, 200);
  assert.equal((await get('boss', 'op1')).json().contract, null);
});
