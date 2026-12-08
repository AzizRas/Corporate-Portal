// Запуск: cd server && npx tsx --test test/training-integrity.test.ts (нужен PostgreSQL; БД portal_test_intern_identity пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_intern_identity`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-intern-identity';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_intern_identity WITH (FORCE)');
  await createDb(admin, 'portal_test_intern_identity');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  createUser = seed.createUser;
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
const send = (who: any, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, ...who });
const uid = async (l: string) => (await pool.query(`SELECT id FROM users WHERE login=$1`, [l])).rows[0].id as number;


const program = async () => (await pool.query('SELECT id FROM courses WHERE is_default')).rows[0].id;

test('staff required courses are separate; role and old enrollment do not make a trainee', async () => {
  const admin = await login('admin', 'admin-test-1'), rustam = await uid('rustam'), editor = await uid('editor');
  const cid = (await pool.query(`INSERT INTO courses(code,title_ru,title_uz,required,status) VALUES('identity-security','Защита данных','Ma’lumotlar himoyasi',true,'published') RETURNING id`)).rows[0].id;
  await pool.query(`INSERT INTO lessons(course_id,day,kind,title_ru) VALUES($1,1,'read','Правила')`, [cid]);
  for (const id of [rustam, editor]) {
    await pool.query(`INSERT INTO enrollments(user_id,course_id,due_on) VALUES($1,$2,current_date-1)`, [id,cid]);
    await pool.query(`INSERT INTO enrollments(user_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [id,await program()]);
  }
  const team = (await get(admin, '/api/training/team')).json();
  assert.ok(team.rows.length > 0);
  assert.ok(team.rows.every((r: any) => ![rustam,editor].includes(r.user.id)));
  assert.equal(team.employee_courses.filter((r: any) => [rustam,editor].includes(r.user_id) && r.overdue).length, 2);
  const staff = await login('editor');
  assert.equal((await get(staff, '/api/training/me')).json().enrolled, false);
  assert.equal((await get(staff, '/api/training/me')).json().can_enroll, false);
  assert.equal((await get(staff, '/api/training/home')).json().intern, undefined);
  assert.equal((await send(staff, 'POST', '/api/training/enroll')).statusCode, 403);
  assert.equal((await send(staff, 'POST', `/api/training/courses/${await program()}/enroll`)).statusCode, 404);
  assert.equal((await send(admin, 'POST', `/api/training/team/${editor}/clear`, { reason:'Not allowed' })).statusCode, 404);
  const { onboardingOf } = await import('../src/modules/training.js');
  assert.equal((await onboardingOf({id:editor,employment:'staff',roles:['newbie']})).active,false);
  assert.equal((await pool.query('SELECT cleared_at FROM enrollments WHERE user_id=$1 AND course_id=$2',[editor,cid])).rows[0].cleared_at,null);
});

test('interview requires all lessons before final day, also for existing unfinished sessions', async () => {
  const who = await login('op1'), id = await uid('op1'), cid = await program();
  await pool.query('DELETE FROM lesson_progress WHERE user_id=$1',[id]);
  assert.equal((await get(who,'/api/training/ready')).json().can_start,false);
  assert.equal((await send(who,'POST','/api/training/ready/start')).statusCode,409);
  const sid = (await pool.query(`INSERT INTO readiness_sessions(user_id,questions) VALUES($1,'[]') RETURNING id`,[id])).rows[0].id;
  assert.equal((await send(who,'POST',`/api/training/ready/${sid}/finish`)).statusCode,409);
  await pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status) SELECT $1,id,'done' FROM lessons WHERE course_id=$2 AND active AND day<(SELECT max(day) FROM lessons WHERE course_id=$2 AND active)`,[id,cid]);
  assert.equal((await get(who,'/api/training/ready')).json().can_start,true);
  assert.equal((await send(who,'POST','/api/training/ready/start',{fresh:true})).statusCode,200);
});

test('override clearance requires a nonblank reason and only changes the trainee program', async () => {
  const admin = await login('admin','admin-test-1'), id = await uid('op2');
  for (const reason of [undefined,'   ',{}]) assert.equal((await send(admin,'POST',`/api/training/team/${id}/clear`,{reason})).statusCode,400);
  assert.equal((await send(admin,'POST',`/api/training/team/${id}/clear`,{reason:'Практику проверил лично'})).statusCode,200);
  const en = (await pool.query('SELECT * FROM enrollments WHERE user_id=$1 AND course_id=$2',[id,await program()])).rows[0];
  assert.ok(en.cleared_at); assert.equal(en.clearance_reason,'Практику проверил лично');
  assert.ok((await get(admin,'/api/training/team')).json().rows.find((r:any)=>r.user.id===id)?.cleared, 'допущенный — в «Допущены» 30 дней');
  assert.equal((await get(await login('op2'),'/api/training/home')).json().intern,undefined);
});

test('ready verdict allows clearance without override', async () => {
  const admin = await login('admin','admin-test-1'), id = await uid('op3');
  await pool.query(`INSERT INTO readiness_sessions(user_id,questions,finished_at,score,verdict) VALUES($1,'[]',now(),100,'ready')`,[id]);
  assert.equal((await send(admin,'POST',`/api/training/team/${id}/clear`)).statusCode,200);
});

test('to-staff closes internship, preserves progress and never invents clearance', async () => {
  const admin = await login('admin','admin-test-1'), id = await uid('op1');
  const before = (await pool.query('SELECT count(*) FROM lesson_progress WHERE user_id=$1',[id])).rows[0].count;
  assert.equal((await send(admin,'POST',`/api/org/users/${id}/to-staff`)).statusCode,200);
  const en = (await pool.query('SELECT * FROM enrollments WHERE user_id=$1 AND course_id=$2',[id,await program()])).rows[0];
  assert.ok(en.closed_at); assert.equal(en.cleared_at,null);
  const courses = (await get(await login('op1'),'/api/training/courses')).json();
  assert.ok(!courses.required.some((c:any)=>c.id===en.course_id));
  assert.ok(courses.closed.some((c:any)=>c.id===en.course_id));
  assert.equal((await pool.query('SELECT count(*) FROM lesson_progress WHERE user_id=$1',[id])).rows[0].count,before);
  assert.ok(!(await get(admin,'/api/training/team')).json().rows.some((r:any)=>r.user.id===id));
  assert.equal((await pool.query('SELECT 1 FROM active_internships WHERE user_id=$1',[id])).rowCount,0);
});

test('passed probation also closes enrollment', async () => {
  const admin = await login('rustam'), id = await uid('op4');   // испытательный срок решает руководитель стажёра
  await pool.query(`INSERT INTO probations(user_id,starts_on,ends_on) VALUES($1,current_date-90,current_date) ON CONFLICT (user_id) DO NOTHING`,[id]);
  const r = await send(admin,'POST',`/api/hr/probations/${id}/decide`,{status:'passed'});
  assert.equal(r.statusCode,200,r.body);
  const en = (await pool.query('SELECT * FROM enrollments WHERE user_id=$1 AND course_id=$2',[id,await program()])).rows[0];
  assert.ok(en.closed_at); assert.equal(en.cleared_at,null);
});
