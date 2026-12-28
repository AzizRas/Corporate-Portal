// UX 6: общий поиск (Ctrl+K) ищет и по кандидатам; статьи базы знаний не отдаются тем, у кого раздел закрыт.
// Запуск: npx tsx --test test/week4-search.test.ts (БД portal_test_week4search пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_week4search`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENROUTER_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_week4search WITH (FORCE)');
  await createDb(admin, 'portal_test_week4search');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  await seed.createUser({ login: 'rec1', name: 'Рекрутер', roles: ['employee', 'recruiter'], dept: 'hr', password: 'demo12345', position: 'Рекрутер' });
  await seed.createUser({ login: 'acc1', name: 'Бухгалтер Новый', roles: ['employee', 'accountant'], dept: 'call', password: 'demo12345', position: 'Бухгалтер' });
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

test('Поиск по порталу: кандидаты — только рекрутёру, HR и админу; анонимизированные не находятся', async () => {
  const hr = await login('hr');
  const c1 = (await send(hr, 'POST', '/api/hire/applicants', { first_name: 'Зульфия', last_name: 'Каримова', position: 'Оператор колл-центра', phone: '+998901112233', email: 'zk@example.uz' })).json().applicant;
  const c2 = (await send(hr, 'POST', '/api/hire/applicants', { first_name: 'Зульфия', last_name: 'Раджабова', position: 'Кладовщик' })).json().applicant;
  assert.ok(c1?.id && c2?.id);
  const find = async (who: any, q: string) => (await get(who, `/api/search?q=${encodeURIComponent(q)}`)).json();
  const r = await find(hr, 'каримов');
  assert.equal(r.candidates.length, 1); assert.deepEqual([r.candidates[0].id, r.candidates[0].last_name, r.candidates[0].position], [c1.id, 'Каримова', 'Оператор колл-центра']);
  assert.equal((await find(hr, 'зульфия')).candidates.length, 2, 'по имени');
  assert.equal((await find(hr, 'кладовщик')).candidates.length, 1, 'по должности');
  assert.equal((await find(hr, '998901112233')).candidates.length, 1, 'по телефону');
  assert.equal((await find(hr, 'zk@example')).candidates.length, 1, 'по почте');
  assert.equal((await find(await login('rec1'), 'каримов')).candidates.length, 1, 'рекрутёр');
  assert.equal((await find(await login('admin', 'admin-test-1'), 'каримов')).candidates.length, 1, 'админ');
  // остальным кандидатов не видно, остальной поиск работает
  for (const who of ['op1', 'rustam', 'acc1']) { const x = await find(await login(who), 'каримов'); assert.deepEqual(x.candidates, [], `${who} кандидатов не видит`); assert.ok(Array.isArray(x.people) && x.chats); }
  // анонимизация убирает человека из поиска
  assert.equal((await send(await login('admin', 'admin-test-1'), 'POST', `/api/hire/applicants/${c1.id}/anonymize`)).statusCode, 200);      // обезличивание — действие админа
  assert.equal((await find(hr, 'каримов')).candidates.length, 0);
  assert.deepEqual((await find(hr, 'я')).candidates, [], 'короткий запрос ничего не ищет');
});

test('Поиск по порталу: статьи базы знаний не отдаются тем, у кого раздел «ЧАВО» закрыт', async () => {
  const art = (await pool.query(`SELECT title_ru FROM kb_articles WHERE status='published' ORDER BY id LIMIT 1`)).rows[0].title_ru as string;
  const word = art.split(/\s+/).find((w) => w.length > 4) ?? art;
  const find = async (who: any) => (await get(who, `/api/search?q=${encodeURIComponent(word)}`)).json();
  assert.ok((await find(await login('op1'))).kb.length >= 1, 'оператору (колл-центр) статьи доступны');
  assert.ok((await find(await login('hr'))).kb.length >= 1, 'HR ведёт базу знаний по роли');
  assert.deepEqual((await find(await login('rec1'))).kb, [], 'рекрутёру раздел закрыт — статей в поиске нет');
  assert.deepEqual((await find(await login('acc1'))).kb, [], 'бухгалтерии тоже');
  assert.ok((await find(await login('rec1'))).tests !== undefined, 'тесты и библиотека открыты всем');
});

test('Поиск по всему порталу: поручения, новости, отделы, курсы, вакансии, вопросы — в пределах прав', async () => {
  const uid = async (l: string) => (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
  const rec = await login('rec1'), acc = await login('acc1'), hr = await login('hr'), rid = await uid('rec1'), aid = await uid('acc1');
  const find = async (who: any, q: string) => { const r = await send(who, 'POST', '/api/search', { q }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  await pool.query(`INSERT INTO tasks(user_id,title,note) VALUES($1,'Сверить кварц-отчёт','')`, [rid]);
  await pool.query(`INSERT INTO posts(user_id,body) VALUES($1,'Кварц-турнир в пятницу')`, [aid]);
  await pool.query(`INSERT INTO open_questions(user_id,anonymous,body,norm) VALUES($1,true,'Где лежит кварц?','кварц')`, [aid]);
  await pool.query(`INSERT INTO hire_vacancies(title,owner_id) VALUES('Мастер кварц',$1)`, [rid]);
  await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru) SELECT id,'dept','Кварц отдел' FROM org_nodes WHERE kind='root'`);
  const c = (await pool.query(`INSERT INTO courses(code,title_ru,status) VALUES('kv','Кварц курс','published') RETURNING id`)).rows[0].id;
  await pool.query(`INSERT INTO lessons(course_id,title_ru) VALUES($1,'Кварц урок')`, [c]);
  await pool.query(`UPDATE courses SET required=true WHERE id=$1`, [c]); await pool.query(`INSERT INTO enrollments(user_id,course_id,source) VALUES($1,$2,'self')`, [aid, c]);
  const r = await find(rec, 'кварц'), a = await find(acc, 'кварц');
  assert.deepEqual([r.tasks.length, a.tasks.length], [1, 0], 'поручение — только исполнителю');
  assert.deepEqual([r.vacancies.length, a.vacancies.length], [1, 0]); assert.equal((await find(hr, 'кварц')).vacancies.length, 1);
  assert.deepEqual([r.questions.length, a.questions.length], [0, 1], 'вопрос — автору и руководителю'); assert.ok(!('user_id' in a.questions[0]));
  assert.deepEqual([a.posts.length, a.nodes.length], [1, 1]);
  assert.deepEqual([r.courses.length, r.lessons.length], [0, 0], 'не записан и курса в каталоге нет');
  const adm = await find(await login('admin', 'admin-test-1'), 'кварц'); assert.equal(adm.questions.length, 1); assert.equal(adm.questions[0].queue, true);
  // слова имени — в любом порядке; знаки шаблона не работают как шаблон
  assert.equal((await find(rec, 'новый бухгалтер')).people[0].id, aid); assert.equal((await find(rec, '%%')).people.length, 0); assert.equal((await find(rec, '%%')).posts.length, 0);
  const id = a.posts[0].id; assert.deepEqual((await get(acc, `/api/feed?post=${id}`)).json().posts.map((p: any) => p.id), [id]);
});
