// Запуск: cd server && npx tsx --test test/retraining.test.ts (нужен PostgreSQL; БД portal_test_retrain пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_retrain`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-retrain';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_retrain WITH (FORCE)');
  await createDb(admin, 'portal_test_retrain');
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


const adm = () => login('admin', 'admin-test-1');
const emp = async (l: string) => (await pool.query(`SELECT employment FROM users WHERE login=$1`, [l])).rows[0].employment as string;
const log = async (id: number) => (await pool.query(`SELECT event, data FROM employment_log WHERE user_id=$1 AND event LIKE 'retraining%' ORDER BY id`, [id])).rows;
const lessonsOf = async () => (await pool.query(`SELECT l.id, l.kind, l.day FROM lessons l JOIN courses c ON c.id=l.course_id AND c.is_default WHERE l.active ORDER BY l.day, l.sort`)).rows;

/* C1: повторное обучение — руководитель или наставник выводит сотрудника из штата, 7 рабочих дней, вернуть можно раньше */

test('направить может руководитель (не HR, не коллега, не сам); штат → «retraining», ЗП открыта, уроки заново и без замка по дням', async () => {
  const sv = await login('rustam'), dil = await uid('dilnoza'), ls = await lessonsOf();
  const quiz = ls.find((l) => l.kind === 'quiz' && l.day >= 2)!, read = ls.find((l) => l.kind !== 'quiz' && l.kind !== 'exam' && l.day >= 3)!;
  // раньше тест был сдан: попытка и прогресс
  await pool.query(`INSERT INTO quiz_attempts(user_id,lesson_id,n,qs,score,passed,finished_at) VALUES($1,$2,1,'{0}',100,true,now())`, [dil, quiz.id]);
  await pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,score,done_at) VALUES($1,$2,'done',100,now()) ON CONFLICT (user_id,lesson_id) DO UPDATE SET status='done'`, [dil, quiz.id]);
  const cat = (await get(sv, '/api/retraining/catalog')).json();
  assert.ok(cat.courses[0].lessons.length && cat.default_days === 7 && cat.reasons.includes('script'));
  assert.equal((await get(await login('op1'), '/api/retraining/catalog')).statusCode, 403);
  const body = { user_id: dil, reason: 'script', note: 'Пропускает приветствие', lessons: [quiz.id, read.id] };
  for (const who of [await login('hr'), await login('op1'), await login('dilnoza')]) assert.equal((await send(who, 'POST', '/api/retraining', body)).statusCode, 403);
  assert.equal((await send(sv, 'POST', '/api/retraining', { ...body, reason: 'x' })).statusCode, 400);
  assert.equal((await send(sv, 'POST', '/api/retraining', { ...body, lessons: [999999] })).statusCode, 400);
  const r = await send(sv, 'POST', '/api/retraining', body);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await send(sv, 'POST', '/api/retraining', body)).json().error, 'already');
  assert.equal(await emp('dilnoza'), 'retraining');
  assert.deepEqual((await log(dil)).map((x) => [x.event, x.data.reason, x.data.days]), [['retraining_start', 'script', 7]]);
  assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='Повторное обучение'`, [dil])).rows.length);
  const d = await login('dilnoza');
  assert.equal((await get(d, '/api/payroll/me')).statusCode !== 403, true, '«ЗП и KPI» открыт как обычно');
  const me = (await get(d, '/api/retraining/me')).json().active;
  assert.equal(me.day, 1); assert.equal(me.days, 7); assert.equal(me.done, 0); assert.equal(me.lessons.length, 2);
  const ql = (await get(d, `/api/training/lessons/${quiz.id}`));
  assert.equal(ql.statusCode, 200, 'урок открыт сразу, без замка по дням');
  assert.equal(ql.json().quiz_state.passed, false, 'прежняя сдача — в истории, сейчас тест заново');
  assert.equal(ql.json().progress.status, 'in_progress');
  assert.ok(ql.json().quiz_state.attempt >= 2 || ql.json().quiz_state.attempt === null);
  assert.equal((await pool.query(`SELECT archived FROM quiz_attempts WHERE user_id=$1 AND lesson_id=$2 AND n=1`, [dil, quiz.id])).rows[0].archived, true);
  assert.equal((await pool.query(`SELECT prev FROM retrainings WHERE user_id=$1`, [dil])).rows[0].prev[quiz.id].status, 'done');
  assert.equal((await get(await login('rustam'), `/api/retraining/user/${dil}`)).json().active.id, r.json().id);
  assert.equal((await get(await login('op1'), `/api/retraining/user/${dil}`)).statusCode, 403);
});

test('уроки пройдены → руководителю «можно вернуть»; вернуть на линию раньше срока → снова штат', async () => {
  const dil = await uid('dilnoza'), sv = await login('rustam');
  const r = (await pool.query(`SELECT id, lessons FROM retrainings WHERE user_id=$1 AND status='active'`, [dil])).rows[0];
  const { retrainingProgress } = await import('../src/modules/retraining.js');
  for (const l of r.lessons) await pool.query(`UPDATE lesson_progress SET status='done', done_at=now() WHERE user_id=$1 AND lesson_id=$2`, [dil, l]);
  await pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,done_at) SELECT $1, x, 'done', now() FROM unnest($2::int[]) x ON CONFLICT DO NOTHING`, [dil, r.lessons]);
  await retrainingProgress(dil);
  assert.ok((await pool.query(`SELECT ready_at FROM retrainings WHERE id=$1`, [r.id])).rows[0].ready_at);
  assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE 'Повторное обучение пройдено%'`, [await uid('rustam')])).rows.length);
  assert.equal((await send(await login('hr'), 'POST', `/api/retraining/${r.id}/return`, {})).statusCode, 403);
  assert.equal((await send(sv, 'POST', `/api/retraining/${r.id}/return`, { note: 'Разобрали' })).statusCode, 200);
  assert.equal(await emp('dilnoza'), 'staff');
  assert.equal((await send(sv, 'POST', `/api/retraining/${r.id}/return`, {})).statusCode, 409);
  const u = (await get(sv, `/api/retraining/user/${dil}`)).json();
  assert.equal(u.active, null); assert.equal(u.history[0].status, 'returned'); assert.equal(u.history[0].closed_by_name, 'Рустам А.'); assert.equal(u.can_start, true);
  assert.deepEqual((await log(dil)).map((x) => [x.event, x.data.result ?? null]), [['retraining_start', null], ['retraining_end', 'returned']]);
});

test('наставник тоже направляет; продление; срок истёк — напоминание; «без результата» — с причиной; увольнение закрывает', async () => {
  const dil = await uid('dilnoza'), mentorId = await createUser({ login: 'mentor9', name: 'Наставник Девять', roles: ['employee', 'mentor'], dept: 'call', password: 'demo12345' });
  const course = (await pool.query(`SELECT id FROM courses WHERE is_default`)).rows[0].id;
  await pool.query(`INSERT INTO enrollments(user_id,course_id,mentor_id) VALUES($1,$2,$3) ON CONFLICT (user_id,course_id) DO UPDATE SET mentor_id=$3`, [dil, course, mentorId]);
  const m = await login('mentor9'), ls = await lessonsOf();
  const r = (await send(m, 'POST', '/api/retraining', { user_id: dil, reason: 'product', lessons: [ls[0].id], days: 3 })).json();
  assert.ok(r.id, 'наставник направил');
  const ext = (await send(m, 'POST', `/api/retraining/${r.id}/extend`, { days: 2 })).json();
  assert.ok(ext.due_on > r.due_on);
  assert.equal((await pool.query(`SELECT days FROM retrainings WHERE id=$1`, [r.id])).rows[0].days, 5);
  await pool.query(`UPDATE retrainings SET due_on=CURRENT_DATE - 1 WHERE id=$1`, [r.id]);
  const { retrainingReminders } = await import('../src/modules/retraining.js');
  assert.equal(await retrainingReminders(), 1); assert.equal(await retrainingReminders(), 0, 'один раз');
  assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE 'Срок повторного обучения истёк%'`, [mentorId])).rows.length);
  assert.equal((await send(m, 'POST', `/api/retraining/${r.id}/close`, {})).json().error, 'note_required');
  assert.equal((await send(m, 'POST', `/api/retraining/${r.id}/close`, { note: 'Ошибки остались' })).statusCode, 200);
  assert.equal(await emp('dilnoza'), 'staff');
  // увольнение во время обучения
  const r2 = (await send(await login('rustam'), 'POST', '/api/retraining', { user_id: dil, reason: 'other', lessons: [ls[0].id] })).json();
  assert.equal((await send(await adm(), 'POST', `/api/org/users/${dil}/dismiss`, { reason: 'Ушёл' })).statusCode, 200);
  assert.equal((await pool.query(`SELECT status FROM retrainings WHERE id=$1`, [r2.id])).rows[0].status, 'no_result');
});

test('стажёра на повторное обучение не отправить; допуск на линию и перевод в штат — задача руководителю про выходной (один раз)', async () => {
  const op1 = await uid('op1'), sv = await login('rustam');
  assert.equal((await send(sv, 'POST', '/api/retraining', { user_id: op1, reason: 'script', lessons: [(await lessonsOf())[0].id] })).json().error, 'not_staff');
  assert.equal((await send(await adm(), 'POST', `/api/org/users/${op1}/to-staff`, {})).statusCode, 200);
  const title = (await pool.query(`SELECT 'Согласуйте с ' || name || ' еженедельный выходной' t FROM users WHERE id=$1`, [op1])).rows[0].t;
  const { dayOffTask } = await import('../src/employee.js');
  await dayOffTask(op1, null);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM tasks WHERE user_id=$1 AND title=$2`, [await uid('rustam'), title])).rows[0].n, 1);
});
