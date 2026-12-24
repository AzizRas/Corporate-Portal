// Запуск: cd server && npx tsx --test test/training-access.test.ts (нужен PostgreSQL; БД portal_test_training_access пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_training_access`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-access';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_training_access WITH (FORCE)');
  await createDb(admin, 'portal_test_training_access');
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


const O = '/api/training/team/overview';

const mkCourse = async (o: { required: boolean; status?: string; days?: number[] }) => {
  const c = (await pool.query(`INSERT INTO courses(code,title_ru,status,required,active,audience) VALUES($1,'Курс',$2,$3,true,'{"all":true}') RETURNING id`,
    [`c${Math.random().toString(36).slice(2, 8)}`, o.status ?? 'published', o.required])).rows[0].id as number;
  const ls: number[] = [];
  for (const d of o.days ?? [1]) ls.push((await pool.query(`INSERT INTO lessons(course_id,day,sort,kind,title_ru,body_ru,quiz) VALUES($1,$2,1,'read','Урок','Текст','[]') RETURNING id`, [c, d])).rows[0].id);
  return { c, ls };
};

test('доступ к урокам: чужой курс и черновик — 404; каталог — только посмотреть; отметить и ответить — записанному', async () => {
  const op = await login('dilnoza'), id = await uid('dilnoza');
  const req = await mkCourse({ required: true }), draft = await mkCourse({ required: false, status: 'draft' }), opt = await mkCourse({ required: false });
  await pool.query(`UPDATE courses SET audience='{"nodes":[-1]}' WHERE id=$1`, [req.c]);   // курс не для этого сотрудника
  assert.equal((await get(op, `/api/training/lessons/${req.ls[0]}`)).statusCode, 404, 'чужой курс');
  assert.equal((await send(op, 'POST', `/api/training/lessons/${req.ls[0]}/complete`, { read: true })).statusCode, 404);
  assert.equal((await get(op, `/api/training/lessons/${draft.ls[0]}`)).statusCode, 404, 'черновик');
  assert.equal((await send(op, 'POST', `/api/training/lessons/${draft.ls[0]}/complete`, { read: true })).statusCode, 404, 'черновик не отметить');
  // каталог (по желанию, ещё не записан): урок посмотреть можно, отметить — нет, следов нет
  assert.equal((await get(op, `/api/training/lessons/${opt.ls[0]}`)).statusCode, 200);
  assert.equal((await send(op, 'POST', `/api/training/lessons/${opt.ls[0]}/complete`, { read: true })).statusCode, 404);
  assert.equal((await pool.query(`SELECT 1 FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2`, [id, opt.ls[0]])).rows.length, 0);
  // записался — урок свой
  assert.equal((await send(op, 'POST', `/api/training/courses/${opt.c}/enroll`)).statusCode, 200);
  assert.equal((await get(op, `/api/training/lessons/${opt.ls[0]}`)).statusCode, 200);
  assert.ok((await pool.query(`SELECT opened_at FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2`, [id, opt.ls[0]])).rows[0]?.opened_at);
  // архив курса — урок закрыт и записанному
  await pool.query(`UPDATE courses SET active=false WHERE id=$1`, [opt.c]);
  assert.equal((await get(op, `/api/training/lessons/${opt.ls[0]}`)).statusCode, 404);
  // автор видит черновик (предпросмотр)
  assert.equal((await get(await login('admin', 'admin-test-1'), `/api/training/lessons/${draft.ls[0]}`)).statusCode, 200);
});

test('сопровождение работает и у курсов отдела (не программа стажёра)', async () => {
  const { stageEvents } = await import('../src/training-stages.js');
  const k = await mkCourse({ required: true, days: [1, 2] }), id = await uid('dilnoza');
  await pool.query(`INSERT INTO course_events(course_id,kind,day,recipients,title_ru,body_ru,sort) VALUES($1,'msg',1,'intern','Добро пожаловать на курс','Начните с первого урока.',1)`, [k.c]);
  await pool.query(`INSERT INTO enrollments(user_id,course_id,started_at) VALUES($1,$2,'2026-03-02')`, [id, k.c]);
  assert.ok((await stageEvents({ today: '2026-03-02' })) >= 1);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND title='Добро пожаловать на курс'`, [id])).rows[0].n, 1);
  // закрытая запись — событий нет
  await pool.query(`INSERT INTO course_events(course_id,kind,day,recipients,title_ru,body_ru,sort) VALUES($1,'msg',2,'intern','День 2','…',2)`, [k.c]);
  await pool.query(`UPDATE enrollments SET closed_at=now() WHERE user_id=$1 AND course_id=$2`, [id, k.c]);
  await stageEvents({ today: '2026-03-03' });
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND title='День 2'`, [id])).rows[0].n, 0);
});

test('интервью: в программе из одного дня открыто сразу', async () => {
  const op = await login('op3'), id = await uid('op3');
  const cid = (await pool.query(`SELECT id FROM courses WHERE is_default`)).rows[0].id;
  await pool.query(`UPDATE enrollments SET started_at=now()-interval '1 day' WHERE user_id=$1 AND course_id=$2`, [id, cid]);
  assert.equal((await get(op, '/api/training/ready')).json().can_start, false, 'обычный план: сначала уроки');
  const was = (await pool.query(`SELECT id,day FROM lessons WHERE course_id=$1`, [cid])).rows;
  await pool.query(`UPDATE lessons SET day=1 WHERE course_id=$1`, [cid]);
  assert.equal((await get(op, '/api/training/ready')).json().can_start, true, 'один день — итоговый');
  for (const r of was) await pool.query(`UPDATE lessons SET day=$2 WHERE id=$1`, [r.id, r.day]);
});

test('снова стажёр после перевода в штат: прежняя стажировка открывается заново, без старого допуска', async () => {
  const id = await uid('op4'), op = await login('op4');
  const cid = (await pool.query(`SELECT id FROM courses WHERE is_default`)).rows[0].id;
  await pool.query(`UPDATE enrollments SET cleared_at=now() WHERE user_id=$1 AND course_id=$2`, [id, cid]);
  await pool.query(`UPDATE users SET employment='staff' WHERE id=$1`, [id]);
  assert.ok((await pool.query(`SELECT closed_at FROM enrollments WHERE user_id=$1 AND course_id=$2`, [id, cid])).rows[0].closed_at, 'перевод в штат закрыл стажировку');
  await pool.query(`UPDATE users SET employment='intern' WHERE id=$1`, [id]);
  const me = (await get(op, '/api/training/me')).json();
  assert.equal(me.enrolled, true, 'план снова есть');
  assert.equal(me.enrollment.cleared_at, null, 'прежний допуск снят');
  assert.equal(me.plan.starts_on, (await pool.query(`SELECT to_char(now() AT TIME ZONE 'Asia/Tashkent','YYYY-MM-DD') d`)).rows[0].d);
  assert.ok((await pool.query(`SELECT 1 FROM active_internships WHERE user_id=$1`, [id])).rows.length);
});
