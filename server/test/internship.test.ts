// Единая стажировка (internship.ts): стажёр с момента оформления на обучении, отсчёт плана — с даты выхода, наставник — супервайзер группы.
// Запуск: npx tsx --test test/internship.test.ts (БД portal_test_internship пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_internship`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_internship WITH (FORCE)');
  await createDb(admin, 'portal_test_internship');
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
  assert.equal(r.statusCode, 200, `вход ${l}`);
  const c = r.cookies[0];
  return { cookies: { [c.name]: c.value } };
}
const send = (who: any, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id as number;
const enrollment = async (id: number) => (await pool.query(`SELECT mentor_id, to_char(started_at,'YYYY-MM-DD') s FROM enrollments WHERE user_id=$1`, [id])).rows;
const invalidate = async () => (await import('../src/org-core.js')).invalidateOrg();
/** Новая группа супервайзера в отделе: супервайзер (роль manager) — глава группы. */
async function newGroup(parent: number, login: string) {
  const sv = (await pool.query(`INSERT INTO users(login,pass_hash,name,position,employment) VALUES($1,'x',$2,'Супервайзер','staff') RETURNING id`, [login, `Супервайзер ${login}`])).rows[0].id;
  await pool.query(`INSERT INTO user_roles VALUES($1,'employee'),($1,'manager')`, [sv]);
  const g = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id,sort) VALUES($1,'group',$2,$2,$3,20) RETURNING id`, [parent, `Группа: ${login}`, sv])).rows[0].id;
  await pool.query('UPDATE users SET node_id=$2 WHERE id=$1', [sv, g]);
  await invalidate();
  return { sv: sv as number, g: g as number };
}

test('календарь плана: n-й рабочий день от даты выхода, выходные из графика (по умолчанию воскресенье)', async () => {
  const { planDate, planDayOn } = await import('../src/internship.js');   // динамически: db.js читает DATABASE_URL при загрузке
  // 2026-11-02 — понедельник
  assert.equal(planDate('2026-11-02', 1), '2026-11-02');
  assert.equal(planDate('2026-11-02', 7), '2026-11-09', 'воскресенье 08.11 пропущено');
  assert.equal(planDate('2026-11-07', 2, [6, 7]), '2026-11-10', 'выход в субботу при графике 5/2: день 1 — понедельник');
  assert.equal(planDayOn('2026-11-02', '2026-11-01'), 0, 'до выхода обучение не началось');
  assert.equal(planDayOn('2026-11-02', '2026-11-02'), 1);
  assert.equal(planDayOn('2026-11-02', '2026-11-09'), 7);
});

test('демо-стажёры записаны на курс при загрузке, наставник — их супервайзер', async () => {
  const rustam = await uid('rustam');
  for (const l of ['op1', 'op2', 'op3', 'op4']) {
    const en = await enrollment(await uid(l));
    assert.equal(en.length, 1, l); assert.equal(en[0].mentor_id, rustam, l);
  }
  assert.equal((await enrollment(await uid('dilnoza'))).length, 0, 'штатный сотрудник не записан');
});

test('найм: стажёр, оформленный в отдел, встаёт в группу наименее загруженного супервайзера; форма показывает группы с нагрузкой', async () => {
  const hr = await login('hr');
  const dept = (await pool.query(`SELECT id FROM org_nodes WHERE kind='dept' AND dept_id=(SELECT dept_id FROM users WHERE login='rustam')`)).rows[0].id;
  const rustam = await uid('rustam');
  const fresh = await newGroup(dept, 'sv.fresh');          // в новой группе стажёров нет — у Рустама их четверо
  const v = (await send(hr, 'POST', '/api/hire/vacancies', { title: 'Оператор', position_code: 'op', node_id: dept, quota: 2 })).json().vacancy;
  const a = (await send(hr, 'POST', '/api/hire/applicants', { first_name: 'Нодира', last_name: 'Азимова', phone: '+998901110000' })).json();
  const pid = (await send(hr, 'POST', `/api/hire/vacancies/${v.id}/applicants`, { applicant_id: a.applicant?.id ?? a.id })).json().pipeline.id;
  const pre = (await send(hr, 'GET', `/api/hire/pipeline/${pid}/onboard`)).json();
  assert.equal(pre.prefill.node_id, fresh.g, 'предложена группа свободного супервайзера');
  const groups = pre.groups as any[];
  assert.ok(groups.length >= 2);
  assert.equal(groups[0].node_id, fresh.g); assert.equal(groups[0].interns, 0);
  assert.ok(groups.some((g) => g.supervisor_id === rustam && g.interns === 4), 'нагрузка посчитана: у Рустама четыре стажёра');
  // HR выбрал отдел целиком — система сама ставит в группу
  const r = await send(hr, 'POST', `/api/hire/pipeline/${pid}/onboard`, { ...pre.prefill, node_id: dept, start_date: '2031-03-02', probation_end: '2031-06-02' });
  assert.equal(r.statusCode, 200, r.body);
  const out = r.json();
  const u = (await pool.query('SELECT node_id, manager_id FROM users WHERE id=$1', [out.user_id])).rows[0];
  assert.equal(u.node_id, fresh.g); assert.equal(u.manager_id, fresh.sv);
  assert.deepEqual(await enrollment(out.user_id), [{ mentor_id: fresh.sv, s: '2031-03-02' }]);
  assert.deepEqual(out.mentor, { id: fresh.sv, name: 'Супервайзер sv.fresh', supervisor: true });
  // до даты выхода стажёр видит, когда начнётся обучение
  await pool.query(`UPDATE users SET must_change_password=false WHERE id=$1`, [out.user_id]);
  const me = (await send(await login(out.login, out.password), 'GET', '/api/training/me')).json();
  assert.equal(me.plan.started, false); assert.equal(me.plan.starts_on, '2031-03-02'); assert.equal(me.days[0].date, '2031-03-03', '02.03.2031 — воскресенье');
  // супервайзеру — уведомление
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND kind='training'`, [fresh.sv])).rows[0].n, 1);
});

test('перевод стажёра в другую группу — наставник меняется вместе с руководителем; после допуска — нет', async () => {
  const hr = await login('admin', 'admin-test-1');   // перевод делает админ (HR в жизненном цикле не участвует)
  const op1 = await uid('op1');
  const dept = (await pool.query(`SELECT parent_id FROM org_nodes WHERE id=(SELECT node_id FROM users WHERE login='rustam')`)).rows[0].parent_id;
  const other = await newGroup(dept, 'sv.other');
  assert.equal((await send(hr, 'POST', `/api/org/users/${op1}/transfer`, { node_id: other.g })).statusCode, 200);
  assert.equal((await enrollment(op1))[0].mentor_id, other.sv, 'наставник — новый супервайзер');
  // допущенный на линию — история обучения не переписывается
  const op2 = await uid('op2');
  await pool.query('UPDATE enrollments SET cleared_at=now() WHERE user_id=$1', [op2]);
  assert.equal((await send(hr, 'POST', `/api/org/users/${op2}/transfer`, { node_id: other.g })).statusCode, 200);
  assert.equal((await enrollment(op2))[0].mentor_id, await uid('rustam'));
});

test('админка: созданный стажёр сразу на обучении; повторное сохранение не дублирует запись; в ветке без супервайзера наставник — руководитель с задачей', async () => {
  const adm = await login('admin', 'admin-test-1');
  const root = (await pool.query(`SELECT id FROM org_nodes WHERE kind='root'`)).rows[0].id;
  const head = await uid('head');
  const bare = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id,sort) VALUES($1,'dept','Склад','Ombor',$2,90) RETURNING id`, [root, head])).rows[0].id;
  await invalidate();
  const r = await send(adm, 'POST', '/api/admin/users', { name: 'Шерзод Т.', login: 'sherzod.t', roles: ['newbie'], node_id: bare, hired_at: '2031-04-01' });
  assert.equal(r.statusCode, 200, r.body);
  const id = r.json().id;
  assert.deepEqual(await enrollment(id), [{ mentor_id: head, s: '2031-04-01' }]);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM tasks WHERE user_id=$1 AND title LIKE 'Назначьте супервайзера стажёру%'`, [head])).rows[0].n, 1);
  assert.equal((await send(adm, 'PATCH', `/api/admin/users/${id}`, { position: 'Кладовщик' })).statusCode, 200);
  assert.equal((await enrollment(id)).length, 1, 'запись одна');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM employment_log WHERE user_id=$1 AND event='internship_start'`, [id])).rows[0].n, 1);
});

test('стажёр без записи (старые данные) записывается при запуске сервера, отсчёт — с даты приёма', async () => {
  const id = (await pool.query(`INSERT INTO users(login,pass_hash,name,position,employment,hired_at,node_id)
    VALUES('old.intern','x','Старый стажёр','Оператор','intern','2026-10-05',(SELECT node_id FROM users WHERE login='op3')) RETURNING id`)).rows[0].id;
  await (await import('../src/org-core.js')).syncManager(id);
  assert.equal((await enrollment(id)).length, 0);
  await (await import('../src/seed.js')).ensureBase();
  assert.deepEqual(await enrollment(id), [{ mentor_id: await uid('rustam'), s: '2026-10-05' }]);
});
