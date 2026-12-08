// Запуск: cd server && npx tsx --test test/training-overview.test.ts (нужен PostgreSQL; БД portal_test_overview пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_overview`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-overview';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_overview WITH (FORCE)');
  await createDb(admin, 'portal_test_overview');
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

test('обзор обучения: руководителю по своей ветке (отдел — с разбором по группам и вопросам), HR и сотруднику — нет', async () => {
  const hr = await login('hr'), op1 = await login('op1'), rus = await login('rustam'), head = await login('head'), adm = await login('admin', 'admin-test-1');
  assert.equal((await get(op1, O)).statusCode, 403);
  assert.equal((await get(hr, O)).statusCode, 403, 'HR обзор не нужен: стажёрами занимаются руководители');
  const ids: Record<string, number> = {};
  for (const l of ['op1', 'op2', 'op3', 'op4']) ids[l] = await uid(l);
  const en = async (l: string) => (await pool.query(`SELECT e.id FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.is_default WHERE e.user_id=$1`, [ids[l]])).rows[0].id;
  // op1 — отстаёт (вышел 6 дней назад, ничего не прошёл), op2 — допущен, op3 — низкий пульс, op4 — заметка «риск ухода»
  await pool.query(`UPDATE enrollments SET started_at=now()-interval '8 days' WHERE id=$1`, [await en('op1')]);
  await pool.query(`UPDATE enrollments SET started_at=now()-interval '12 days', cleared_at=now()-interval '1 day' WHERE id=$1`, [await en('op2')]);
  await pool.query(`INSERT INTO training_pulse(user_id,day,answers,low) VALUES($1,3,'[2,4,5]',true)`, [ids.op3]);
  await pool.query(`INSERT INTO training_notes(enrollment_id,body,status) VALUES($1,'хочет уйти','risk')`, [await en('op4')]);
  // три неверных ответа на первый вопрос теста дня 2
  const d2 = (await pool.query(`SELECT l.id,l.quiz FROM lessons l WHERE l.seed_key='d2_quiz'`)).rows[0];
  const wrong = (d2.quiz[0].a + 1) % d2.quiz[0].o_ru.length;
  for (const [i, l] of ['op1', 'op3', 'op4'].entries())
    await pool.query(`INSERT INTO quiz_attempts(user_id,lesson_id,n,qs,answers,score,passed,finished_at) VALUES($1,$2,1,'{0}',$3,0,false,now()-interval '${i} hours')`,
      [ids[l], d2.id, JSON.stringify({ 0: wrong })]);
  await pool.query(`INSERT INTO quiz_attempts(user_id,lesson_id,n,qs,answers,score,passed,finished_at) VALUES($1,$2,2,'{1}','{}',100,true,now())`, [ids.op1, d2.id]);

  const r = (await get(head, O)).json();
  assert.equal(r.deep, true, 'руководитель отдела видит разбор');
  assert.equal(r.days, 30);
  assert.equal(r.kpi.cleared, 1); assert.ok(r.kpi.to_clear > 0); assert.equal(r.kpi.plan_days, 10);
  assert.ok(r.kpi.learning >= 3); assert.ok(r.kpi.behind >= 1);
  assert.equal(r.kpi.first_try, 0, 'сдал со 2-й попытки'); assert.equal(r.kpi.passes, 1);
  assert.deepEqual(r.funnel.map((f: any) => f.key), ['hired', 'learning', 'interview', 'cleared', 'probation']);
  assert.ok(r.funnel[0].n >= r.funnel[3].n && r.funnel[3].n >= 1);
  assert.equal(r.hard[0].q, d2.quiz[0].q_ru); assert.equal(r.hard[0].pct, 100); assert.equal(r.hard[0].n, 3);
  const sig = (l: string) => r.attention.find((a: any) => a.user.id === ids[l])?.signals.map((s: any) => s.k) ?? [];
  assert.ok(sig('op1').includes('behind')); assert.ok(sig('op3').includes('pulse')); assert.ok(sig('op4').includes('note_risk'));
  assert.ok(!r.attention.some((a: any) => a.user.id === ids.op2), 'допущенный — не в списке');
  assert.equal(r.attention.find((a: any) => a.user.id === ids.op3).signals.find((s: any) => s.k === 'pulse').v, 2);
  assert.ok(r.groups.length >= 1 && r.groups[0].interns >= 1);
  const def = r.courses.find((c: any) => c.is_default);
  assert.ok(def.assigned >= 4); assert.ok(r.nodes.length > 0);

  // руководитель группы: только своя группа, без разбора по группам и вопросам
  const g = (await get(rus, O)).json();
  assert.equal(g.deep, false); assert.equal(g.kpi.learning, r.kpi.learning, 'все стажёры колл-центра — в группе Рустама');
  assert.ok(g.attention.some((a: any) => a.user.id === ids.op1)); assert.ok(g.nodes.length <= 1);
  // чужой узел в фильтре руководителя — игнорируется, остаётся своя ветка
  const out = (await pool.query(`SELECT id FROM org_nodes WHERE kind='dept' AND head_user_id IS DISTINCT FROM $1 LIMIT 1`, [await uid('head')])).rows[0];
  if (out) assert.equal((await get(rus, `${O}?node=${out.id}`)).json().kpi.learning, g.kpi.learning);

  // администратор: фильтр — другое подразделение, стажёров колл-центра там нет
  const other = (await pool.query(`SELECT n.id FROM org_nodes n WHERE n.kind='dept' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.node_id=n.id AND u.employment='intern')
                                     AND NOT EXISTS (SELECT 1 FROM org_nodes c WHERE c.parent_id=n.id) LIMIT 1`)).rows[0];
  if (other) {
    const f = (await get(adm, `${O}?node=${other.id}&days=90`)).json();
    assert.equal(f.days, 90); assert.equal(f.node, other.id); assert.equal(f.kpi.learning, 0); assert.equal(f.attention.length, 0);
  }
});

test('главная: карточка «Обучение» — у стажёра план, у наставника его стажёры, у руководителя отдела его ветка, у HR и остальных пусто', async () => {
  const H = '/api/training/home';
  const op1 = (await get(await login('op1'), H)).json();
  assert.ok(op1.intern, 'стажёр видит свой план');
  assert.ok(op1.intern.day >= 1 && op1.intern.days >= 1); assert.ok(op1.intern.next?.title_ru, 'следующий урок');
  assert.equal(op1.mentor, undefined); assert.equal(op1.hr, undefined);
  const op2 = (await get(await login('op2'), H)).json();
  assert.equal(op2.intern, undefined, 'допущенный — без плана стажёра');
  const rus = (await get(await login('rustam'), H)).json();
  assert.ok(rus.mentor.total >= 3, 'наставник: стажёры до допуска'); assert.ok(rus.mentor.behind >= 1);
  assert.equal(rus.lead, undefined, 'руководитель группы — его стажёры уже в «Мои стажёры»');
  const head = (await get(await login('head'), H)).json();
  assert.ok(head.lead.learning >= 3); assert.ok(head.lead.attention >= 2, 'отстаёт, низкий пульс, риск ухода');
  assert.deepEqual((await get(await login('hr'), H)).json(), {}, 'HR карточки обучения нет');
  const buh = (await get(await login('buh'), H)).json();
  assert.deepEqual(buh, {}, 'нечего показать — карточки нет');
  // обязательный курс со сроком
  const cid = (await pool.query(`INSERT INTO courses(code,title_ru,status,required,active) VALUES('req1','Обязательный','published',true,true) RETURNING id`)).rows[0].id;
  await pool.query(`INSERT INTO lessons(course_id,day,sort,kind,title_ru) VALUES($1,1,1,'read','Урок')`, [cid]);
  await pool.query(`INSERT INTO enrollments(user_id,course_id,due_on) VALUES($1,$2,current_date - 1)`, [await uid('buh'), cid]);
  const b2 = (await get(await login('buh'), H)).json();
  assert.deepEqual([b2.required.n, b2.required.late, b2.required.course_id], [1, 1, cid]);
});
