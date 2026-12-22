// Массовые действия в «Кадрах»: перевод, часы смены (выходные не трогаем), выгрузка в Excel. БД portal_test_users_bulk пересоздаётся.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_users_bulk`;
process.env.ADMIN_PASSWORD = 'admin-test-1';

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let seed: typeof import('../src/seed.js');

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_users_bulk WITH (FORCE)');
  await createDb(admin, 'portal_test_users_bulk');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, password = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  return { cookies: { [r.cookies[0].name]: r.cookies[0].value } };
}
const post = (who: object, url: string, payload: object) => app.inject({ method: 'POST', url, ...who, payload });
const row = async (l: string) => (await pool.query(`SELECT id,node_id,manager_id,days_off,to_char(shift_start,'HH24:MI') s,to_char(shift_end,'HH24:MI') e FROM users WHERE login=$1`, [l])).rows[0];
const mk = (l: string, dept = 'call') => seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], dept, password: 'demo12345', position: 'Оператор' });
const node = async (code: string) => (await pool.query(`SELECT n.id FROM org_nodes n JOIN departments d ON d.id=n.dept_id WHERE n.kind='dept' AND d.code=$1`, [code])).rows[0].id as number;

test('Перевод: журнал и руководитель у каждого; уволенные, служебные и те, кто уже там, пропущены', async () => {
  for (const l of ['b1', 'b2', 'gone', 'bot']) await mk(l); await mk('there', 'warehouse'); await mk('boss', 'warehouse');
  const { ensureOrg } = await import('../src/org-core.js'); await ensureOrg();
  const wh = await node('warehouse'), call = await node('call');
  await pool.query(`UPDATE users SET node_id=$1 WHERE login IN ('b1','b2','gone')`, [call]); await pool.query(`UPDATE users SET node_id=$1 WHERE login IN ('there','boss')`, [wh]);
  await pool.query(`UPDATE org_nodes SET head_user_id=$2 WHERE id=$1`, [wh, (await row('boss')).id]);
  await pool.query(`UPDATE users SET active=false WHERE login='gone'`); await pool.query(`UPDATE users SET is_system=true, node_id=NULL WHERE login='bot'`);
  (await import('../src/org-core.js')).invalidateOrg();
  const adm = await login('admin', 'admin-test-1'), emp = await login('b1');
  const ids = await Promise.all(['b1', 'b2', 'gone', 'bot', 'there'].map(async (l) => (await row(l)).id)), url = '/api/org/transfers/bulk';
  assert.equal((await post(emp, url, { user_ids: ids, node_id: wh })).statusCode, 403);
  for (const bad of [{ user_ids: [], node_id: wh }, { user_ids: ids, node_id: 999999 }, { user_ids: ids, node_id: wh, date: '2026-99-99x' }, { user_ids: 'x', node_id: wh }]) assert.equal((await post(adm, url, bad)).statusCode, 400);
  const r = await post(adm, url, { user_ids: [...ids, ids[0]], node_id: wh });
  assert.equal(r.statusCode, 200, r.body); assert.deepEqual([r.json().changed, r.json().skipped, r.json().applied], [2, 3, true]);
  for (const l of ['b1', 'b2']) { const x = await row(l); assert.equal(x.node_id, wh); assert.equal(x.manager_id, (await row('boss')).id, 'руководитель по структуре'); }
  assert.equal((await row('gone')).node_id, call); assert.equal((await row('bot')).node_id, null);
  const log = async (ev: string) => (await pool.query(`SELECT count(*)::int n FROM employment_log WHERE event=$1 AND user_id = ANY($2::int[])`, [ev, ids])).rows[0].n;
  assert.deepEqual([await log('transfer'), await log('transfer_applied')], [2, 2]);
  // будущая дата: место пока прежнее
  const f = (await post(adm, url, { user_ids: [ids[0]], node_id: call, date: '2099-01-01' })).json();
  assert.deepEqual([f.changed, f.applied, f.date], [1, false, '2099-01-01']); assert.equal((await row('b1')).node_id, wh);
});

test('Только часы: закреплённые выходные у каждого свои; отмена возвращает прежнее', async () => {
  const adm = await login('admin', 'admin-test-1'), a = await row('b1'), b = await row('b2');
  await pool.query(`UPDATE users SET days_off='{7}' WHERE id=$1`, [a.id]); await pool.query(`UPDATE users SET days_off='{3}' WHERE id=$1`, [b.id]);
  const url = '/api/schedule/bulk-pattern', body = { user_ids: [a.id, b.id], preset: 'hours', shift_start: '10:00', shift_end: '20:00' };
  assert.equal((await post(adm, url, { ...body, shift_end: '10:00' })).statusCode, 400); assert.equal((await post(adm, url, { ...body, shift_end: '' })).statusCode, 400);
  const r = (await post(adm, url, body)).json(); assert.deepEqual([r.changed, r.reset], [2, 0]);
  const now = async () => Promise.all(['b1', 'b2'].map(async (l) => { const x = await row(l); return [x.days_off, x.s, x.e]; }));
  assert.deepEqual(await now(), [[[7], '10:00', '20:00'], [[3], '10:00', '20:00']]);
  await post(adm, '/api/schedule/pattern-restore', { items: r.undo });
  assert.deepEqual(await now(), [[[7], a.s, a.e], [[3], b.s, b.e]]);
});

test('Excel: порядок и состав как в запросе, без паспорта, даты рождения и зарплаты', async () => {
  const adm = await login('admin', 'admin-test-1'), emp = await login('b1'), url = '/api/admin/users/export.xlsx';
  const ids = [(await row('there')).id, (await row('b1')).id, (await row('gone')).id];
  await pool.query(`INSERT INTO employee_passports(user_id,number,pinfl) VALUES($1,'AB1234567','12345678901234')`, [ids[1]]); await pool.query(`UPDATE users SET birthday='1999-02-03', phone='+998901112233' WHERE id=$1`, [ids[1]]);
  assert.equal((await post(emp, url, { ids })).statusCode, 403); for (const bad of [{}, { ids: [] }, { ids: ['x'] }]) assert.equal((await post(adm, url, bad)).statusCode, 400);
  const r = await post(adm, url, { ids }); assert.equal(r.statusCode, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.rawPayload as any);
  const rows: string[][] = []; wb.worksheets[0].eachRow((x) => rows.push((x.values as any[]).slice(1).map(String)));
  assert.deepEqual(rows.slice(1).map((x) => x[2]), ['there', 'b1', 'gone']); assert.equal(rows[3][6], 'уволен'); assert.equal(rows[2][8], '+998901112233');
  assert.doesNotMatch(JSON.stringify(rows), /AB1234567|12345678901234|1999|паспорт|рожд|зарплат/i);
  assert.equal((await pool.query(`SELECT meta->>'count' c FROM audit_log WHERE action='users_export' ORDER BY id DESC LIMIT 1`)).rows[0].c, '3');
});
