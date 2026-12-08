// Запуск: cd server && npx tsx --test test/training-integrity.test.ts (нужен PostgreSQL; БД portal_test_integrity пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_integrity`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-integrity';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_integrity WITH (FORCE)');
  await createDb(admin, 'portal_test_integrity');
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

const lessonOf = async (key: string) => (await pool.query(`SELECT l.* FROM lessons l JOIN courses c ON c.id=l.course_id AND c.is_default WHERE l.seed_key=$1`, [key])).rows[0];
/** Сделать все уроки курса до дня d включительно (кроме тестов можно и тесты — прогресс напрямую). */
const passTill = async (uid: number, courseId: number, d: number) =>
  pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,done_at) SELECT $1,l.id,'done',now() FROM lessons l WHERE l.course_id=$2 AND l.active AND l.day<=$3
              ON CONFLICT (user_id,lesson_id) DO UPDATE SET status='done'`, [uid, courseId, d]);

test('правка вопросов автором не ломает идущую попытку: показ и проверка — по снимку попытки', async () => {
  const op = await login('op1'), id = await uid('op1');
  const l = await lessonOf('d1_quiz');
  await passTill(id, l.course_id, 0);
  assert.equal((await get(op, `/api/training/lessons/${l.id}`)).statusCode, 200);
  const a = (await pool.query(`SELECT * FROM quiz_attempts WHERE user_id=$1 AND lesson_id=$2`, [id, l.id])).rows[0];
  assert.equal(a.items.length, a.qs.length, 'снимок вопросов при начале попытки');
  // автор оставляет в уроке один вопрос и меняет в нём правильный ответ
  const one = { ...l.quiz[0], a: (l.quiz[0].a + 1) % l.quiz[0].o_ru.length, alts: undefined };
  await pool.query(`UPDATE lessons SET quiz=$2 WHERE id=$1`, [l.id, JSON.stringify([one])]);
  const v = await get(op, `/api/training/lessons/${l.id}`);
  assert.equal(v.statusCode, 200, 'урок открывается');
  assert.equal(v.json().lesson.quiz.length, a.qs.length, 'та же попытка, те же вопросы');
  // отвечаем верно по снимку — тест сдан на 100%
  for (const [i, x] of (a.items as any[]).entries())
    assert.equal((await send(op, 'POST', `/api/training/lessons/${l.id}/answer`, { i, choice: x.t === 'multi' ? x.as : x.a })).statusCode, 200);
  const f = (await send(op, 'POST', `/api/training/lessons/${l.id}/finish`)).json();
  assert.equal(f.score, 100); assert.equal(f.passed, true);
  const after = (await get(op, `/api/training/lessons/${l.id}`)).json();
  assert.equal(after.lesson.quiz.length, a.qs.length, 'разбор сданного — по снимку');
  assert.ok(after.lesson.quiz.every((x: any) => x.answered.correct));
});

test('старая попытка без снимка: при запуске снимок дописывается; удалённый вопрос в идущей попытке — попытка начинается заново', async () => {
  const op = await login('op3'), id = await uid('op3');
  const l = await lessonOf('d2_quiz');
  await passTill(id, l.course_id, 1);
  await pool.query(`INSERT INTO quiz_attempts(user_id,lesson_id,n,qs) VALUES($1,$2,1,'{0,1}')`, [id, l.id]);
  const { snapshotOldAttempts } = await import('../src/modules/training.js');
  assert.ok((await snapshotOldAttempts()) >= 1);
  const a = (await pool.query(`SELECT items FROM quiz_attempts WHERE user_id=$1 AND lesson_id=$2`, [id, l.id])).rows[0];
  assert.equal(a.items[0].q_ru, l.quiz[0].q_ru);
  // попытка до снимков, вопрос из неё удалён: снимка нет — урок не падает, попытка заменяется
  await pool.query(`UPDATE quiz_attempts SET items=NULL, qs='{0,999}' WHERE user_id=$1 AND lesson_id=$2`, [id, l.id]);
  const v = await get(op, `/api/training/lessons/${l.id}`);
  assert.equal(v.statusCode, 200);
  const now = (await pool.query(`SELECT qs,items FROM quiz_attempts WHERE user_id=$1 AND lesson_id=$2 AND finished_at IS NULL`, [id, l.id])).rows;
  assert.equal(now.length, 1); assert.ok(now[0].items.every(Boolean), 'новая попытка со снимком');
});

test('урок, добавленный в уже пройденный день, не закрывает следующие дни; тем, кто до него не дошёл, — обычный урок', async () => {
  const adm = await login('admin', 'admin-test-1'), op = await login('op4'), id4 = await uid('op4'), id2 = await uid('op2');
  const d3 = await lessonOf('d4_quiz'), cid = d3.course_id;
  await passTill(id4, cid, 2);                       // op4 прошёл дни 1–2 и начал день 3
  await pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,done_at) SELECT $1,id,'done',now() FROM lessons WHERE course_id=$2 AND day=3 AND kind<>'quiz' AND active ON CONFLICT (user_id,lesson_id) DO UPDATE SET status='done'`, [id4, cid]);
  await pool.query(`DELETE FROM lesson_progress p USING lessons l WHERE l.id=p.lesson_id AND p.user_id=$1 AND l.course_id=$2`, [id2, cid]);   // op2 ещё ничего не сделал
  const before = (await get(op, '/api/training/me')).json();
  const r = await send(adm, 'POST', `/api/admin/training/courses/${cid}/lessons`, { day: 2, kind: 'read', title_ru: 'Новое правило возврата', body_ru: 'Текст нового урока.' });
  assert.equal(r.statusCode, 200);
  const nl = r.json().lesson.id;
  const p4 = (await pool.query(`SELECT status,answer FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2`, [id4, nl])).rows[0];
  assert.equal(p4?.status, 'done'); assert.equal(p4.answer.added_later, true);
  assert.equal((await get(op, `/api/training/lessons/${d3.id}`)).statusCode, 200, 'день 3 не закрылся');
  const plan = (await get(op, '/api/training/me')).json();
  assert.equal(plan.plan.behind, before.plan.behind, 'отставание не выросло'); assert.equal(plan.progress.day, before.progress.day, 'текущий день тот же');
  assert.ok(plan.days.find((d: any) => d.day === 2).lessons.some((x: any) => x.id === nl && x.added), 'в плане — с пометкой «новое»');
  assert.equal((await pool.query(`SELECT 1 FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2`, [id2, nl])).rows.length, 0, 'кто не дошёл — пройдёт как обычно');
  // перенос урока в прошлый день — то же правило
  const d5 = await lessonOf('d5_crm_status') ?? (await pool.query(`SELECT * FROM lessons WHERE course_id=$1 AND day=4 AND kind='read' AND active LIMIT 1`, [cid])).rows[0];
  assert.equal((await send(adm, 'PATCH', `/api/admin/training/lessons/${d5.id}`, { day: 1 })).statusCode, 200);
  assert.equal((await pool.query(`SELECT status FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2`, [id4, d5.id])).rows[0]?.status, 'done');
});

test('миграция 079: программа 10 дней → 7, порядок уроков тот же; правки из конструктора не трогаются', async () => {
  const { readFileSync } = await import('node:fs');
  const { LESSONS, COURSE } = await import('../src/training-seed.js');
  await (await import('../src/training-stages.js')).ensureDefaultEvents();
  const cid = (await pool.query(`SELECT id FROM courses WHERE is_default`)).rows[0].id;
  const order = async () => (await pool.query(`SELECT seed_key FROM lessons WHERE course_id=$1 AND seed_key IS NOT NULL ORDER BY day,sort,id`, [cid])).rows.map((r) => r.seed_key);
  // как было до миграции: день из ключа (d1…d10), старое название, события на 5 и 10 день; одно событие переименовано в конструкторе
  await pool.query(`UPDATE lessons SET day=substring(seed_key from '^d([0-9]+)_')::int WHERE course_id=$1 AND seed_key ~ '^d[0-9]+_'`, [cid]);
  await pool.query(`UPDATE courses SET title_ru='Новый оператор: 10 рабочих дней' WHERE id=$1`, [cid]);
  await pool.query(`UPDATE course_events SET day=CASE WHEN day=4 THEN 5 WHEN day=7 AND kind='meet' THEN 10 ELSE day END WHERE course_id=$1`, [cid]);
  await pool.query(`UPDATE course_events SET title_ru='Промежуточная встреча' WHERE course_id=$1 AND title_ru='Промежуточная проверка'`, [cid]);
  assert.equal((await pool.query(`SELECT max(day)::int d FROM lessons WHERE course_id=$1`, [cid])).rows[0].d, 10);
  await pool.query(readFileSync(new URL('../migrations/079_internship_7_days.sql', import.meta.url), 'utf8'));
  const rows = (await pool.query(`SELECT seed_key,day,sort FROM lessons WHERE course_id=$1 AND seed_key IS NOT NULL`, [cid])).rows;
  for (const s of LESSONS) { const r = rows.find((x) => x.seed_key === s.key); if (r) assert.deepEqual([r.day, r.sort], [s.day, s.sort], s.key); }
  const old = [...LESSONS].sort((a, b) => Number(a.key.match(/^d(\d+)_/)![1]) - Number(b.key.match(/^d(\d+)_/)![1])).map((s) => s.key);   // порядок 10-дневной программы
  assert.deepEqual(await order(), old.filter((k) => rows.some((r) => r.seed_key === k)), 'порядок уроков не изменился');
  assert.equal((await pool.query(`SELECT title_ru FROM courses WHERE id=$1`, [cid])).rows[0].title_ru, COURSE.title_ru);
  const ev = (await pool.query(`SELECT kind,day,title_ru FROM course_events WHERE course_id=$1`, [cid])).rows;
  assert.equal(ev.find((e) => e.title_ru === 'Решение о допуске на линию').day, 7);
  assert.equal(ev.find((e) => e.title_ru === 'Половина пути пройдена').day, 4);
  assert.equal(ev.find((e) => e.title_ru === 'Промежуточная встреча').day, 5, 'переименованное в конструкторе — не трогаем');
});
