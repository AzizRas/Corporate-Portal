// Табель по дням: итог дня считается из отметок, графика и отпусков; руководитель видит свою ветку, сотрудник — только себя.
// Запуск: npx tsx --test test/attendance-days.test.ts (БД portal_test_attdays пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_attdays`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let seed: typeof import('../src/seed.js');
let core: typeof import('../src/org-core.js');

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_attdays WITH (FORCE)');
  await createDb(admin, 'portal_test_attdays');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  seed = await import('../src/seed.js');
  core = await import('../src/org-core.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') {
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } });
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const get = (who: any, url: string) => app.inject({ method: 'GET', url, ...who });

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(Date.parse(`${d}T00:00:00Z`) + n * 864e5);
// понедельник прошлой недели: вся неделя уже в прошлом
const mon = (() => { let d = add(iso(Date.now()), -8); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = add(d, -1); return d; })();
const day = (n: number) => add(mon, n);

let boss = 0, worker = 0, other = 0;
test('Подготовка: руководитель узла, сотрудник, чужой сотрудник', async () => {
  boss = await seed.createUser({ login: 'adboss', name: 'Руководитель Табеля', roles: ['employee'], dept: 'call', password: 'demo12345' });
  const node = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) VALUES((SELECT id FROM org_nodes WHERE kind='root'),'dept','Отдел Табеля','Tabel',$1) RETURNING id`, [boss])).rows[0].id;
  worker = await seed.createUser({ login: 'adw', name: 'Табельный Работник', roles: ['employee'], dept: 'call', password: 'demo12345' });
  other = await seed.createUser({ login: 'ado', name: 'Чужой Сотрудник', roles: ['employee'], dept: 'call', password: 'demo12345' });
  // график здесь ставится напрямую и «был таким всегда»; история графика по датам проверяется в employee-work.test.ts
  await pool.query('ALTER TABLE users DISABLE TRIGGER users_schedule_pattern');
  await pool.query(`UPDATE users SET node_id=$2, hired_at='2020-01-01', days_off='{6,7}', shift_start='09:00', shift_end='18:00' WHERE id=$1`, [worker, node]);
  core.invalidateOrg();
  await core.syncManager(worker);
  const mark = (kind: string, d: string, hh: string, status = 'ok') =>
    pool.query(`INSERT INTO attendance_marks(user_id,kind,at,work_date,status) VALUES($1,$2,$3,$4,$5)`, [worker, kind, `${d}T${hh}:00:00Z`, d, status]);
  await mark('in', day(0), '04'); await mark('out', day(0), '13');            // пн: 09:00–18:00
  await mark('in', day(1), '04');                                            // вт: уход не отмечен
  // ср: отметок нет
  await mark('in', day(3), '04', 'pending'); await mark('out', day(3), '13', 'pending');   // чт: ждёт подтверждения
  await pool.query(`INSERT INTO user_leaves(user_id,kind,from_date,to_date) VALUES($1,'vacation',$2,$2)`, [worker, day(4)]);   // пт: отпуск
});

test('Итог дня: пришёл и ушёл, нет ухода, не пришёл, ждёт решения, отпуск, выходной', async () => {
  const me = await login('adboss');
  const r = (await get(me, `/api/attendance/board?from=${day(0)}&to=${day(6)}`)).json();
  const p = r.people.find((x: any) => x.id === worker);
  assert.deepEqual(p.days.map((d: any) => d.kind), ['present', 'incomplete', 'absent', 'pending', 'vacation', 'off', 'off']);
  assert.equal(p.days[0].minutes, 540, 'пн: 9 часов без вычета обеда');
  assert.equal(p.days[1].minutes, 0, 'незакрытый приход часов не даёт');
  assert.equal(p.days[0].planned, 540, 'норма по графику 09–18');
  assert.equal(p.days[5].planned, 0, 'в выходной нормы нет');
});

test('Отклонённая отметка не считается приходом', async () => {
  await pool.query(`UPDATE attendance_marks SET status='rejected' WHERE user_id=$1 AND work_date=$2`, [worker, day(3)]);
  const me = await login('adboss');
  const p = (await get(me, `/api/attendance/board?from=${day(3)}&to=${day(3)}`)).json().people.find((x: any) => x.id === worker);
  assert.equal(p.days[0].kind, 'absent');
});

test('Доступ: руководитель — только своя ветка; сотрудник и HR табель команды не видят', async () => {
  const me = await login('adboss');
  const r = (await get(me, `/api/attendance/board?from=${day(0)}&to=${day(0)}`)).json();
  assert.ok(r.people.some((x: any) => x.id === worker));
  assert.ok(!r.people.some((x: any) => x.id === other), 'чужой сотрудник не виден');
  assert.equal((await get(await login('adw'), '/api/attendance/board')).statusCode, 403);
  assert.equal((await get(await login('hr'), '/api/attendance/board')).statusCode, 403);
  assert.equal((await get(me, `/api/attendance/board?from=${day(6)}&to=${day(0)}`)).statusCode, 400, 'неверный период');
});

test('Месяц: свой — всем, чужой — только руководителю ветки', async () => {
  const month = day(0).slice(0, 7);
  const own = await get(await login('adw'), `/api/attendance/month?month=${month}`);
  assert.equal(own.statusCode, 200);
  assert.ok(own.json().days.length >= 28);
  assert.equal((await get(await login('adw'), `/api/attendance/month?month=${month}&user=${other}`)).statusCode, 403, 'чужую карточку сотрудник не откроет');
  const lead = await login('adboss');
  assert.equal((await get(lead, `/api/attendance/month?month=${month}&user=${worker}`)).statusCode, 200);
  assert.equal((await get(lead, `/api/attendance/month?month=${month}&user=${other}`)).statusCode, 403, 'вне ветки — нельзя');
});
