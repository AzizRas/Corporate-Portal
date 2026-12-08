// Запуск: cd server && npx tsx --test test/training-stages.test.ts (нужен PostgreSQL; БД portal_test_stages пересоздаётся)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_stages`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-stages';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let createUser: typeof import('../src/seed.js').createUser;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_stages WITH (FORCE)');
  await createDb(admin, 'portal_test_stages');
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

const B = '/api/admin/training/builder';
const notes = async (id: number, like: string) => (await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND title LIKE $2`, [id, like])).rows[0].n as number;

test('сопровождение: стандартный набор у программы стажёра, правка в конструкторе, права', async () => {
  const adm = await login('admin', 'admin-test-1'), op1 = await login('op1');
  const def = (await pool.query('SELECT id FROM courses WHERE is_default')).rows[0].id;
  assert.equal((await get(op1, `${B}/courses/${def}/events`)).statusCode, 403);
  const r = (await get(adm, `${B}/courses/${def}/events`)).json();
  assert.equal(r.events.length, 10); assert.equal(r.can_edit, true);
  assert.equal(r.events[0].day, -1, 'сначала «накануне»'); assert.equal(r.events.at(-1).kind, 'behind', '«если отстаёт» — в конце');
  // неверные события
  for (const bad of [[{ kind: 'x', day: 1, title_ru: 'a' }], [{ kind: 'meet', day: -1, title_ru: 'a' }], [{ kind: 'msg', day: 1, title_ru: '' }], [{ kind: 'behind', day: 30, title_ru: 'a' }]])
    assert.equal((await send(adm, 'PUT', `${B}/courses/${def}/events`, { events: bad })).statusCode, 400, JSON.stringify(bad));
  // правка: убрать опрос дня 30, поменять текст, добавить сообщение
  const list = r.events.filter((e: any) => !(e.kind === 'pulse' && e.day === 30)).map((e: any) => (e.day === 5 && e.kind === 'msg' ? { ...e, title_ru: 'Полпути!' } : e));
  list.push({ kind: 'msg', day: 2, recipients: 'mentor', title_ru: 'Проверьте первые тесты {имя}', body_ru: '' });
  const saved = (await send(adm, 'PUT', `${B}/courses/${def}/events`, { events: list })).json().events;
  assert.equal(saved.length, 10);
  const kept = saved.find((e: any) => e.title_ru === 'Полпути!');
  assert.equal(kept.id, r.events.find((e: any) => e.kind === 'msg' && e.day === 5).id, 'id события сохраняется — отправленное не уйдёт повторно');
  assert.equal(saved.find((e: any) => e.kind === 'meet').minutes, 30);
  // пульс-опрос стажёра теперь по событиям: дня 30 нет
  const { pulseDaysOf } = await import('../src/training-stages.js');
  assert.deepEqual(await pulseDaysOf(def), [3, 7]);
  // шаблон копирует сопровождение
  const copy = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Копия', template_id: def })).json();
  assert.equal(copy.copied.events, 10);
  assert.equal((await send(adm, 'PUT', `${B}/courses/${def}/events`, { events: r.events })).statusCode, 200);   // вернуть стандартный (новые id)
});

test('сопровождение: события срабатывают по плану стажёра один раз; встреча — задача наставнику; заметка после встречи', async () => {
  const { stageEvents } = await import('../src/training-stages.js');
  const op1 = await login('op1'), rus = await login('rustam'), hr = await login('hr'), id = await uid('op1');
  const en = (await pool.query(`SELECT e.id,e.mentor_id FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.is_default WHERE e.user_id=$1`, [id])).rows[0];
  const mentor = en.mentor_id as number;
  assert.ok(mentor, 'у демо-стажёра есть наставник');
  await pool.query(`UPDATE enrollments SET started_at='2026-03-02' WHERE id=$1`, [en.id]);   // понедельник
  await pool.query(`DELETE FROM course_event_log; DELETE FROM notifications; DELETE FROM tasks`);

  await stageEvents({ today: '2026-02-28' });   // за 2 дня — ничего для op1
  assert.equal(await notes(id, 'Завтра ваш первый день%'), 0);
  await stageEvents({ today: '2026-03-01' });
  assert.equal(await notes(id, 'Завтра ваш первый день%'), 1, 'накануне');
  await stageEvents({ today: '2026-03-01' });
  assert.equal(await notes(id, 'Завтра ваш первый день%'), 1, 'один раз');

  await stageEvents({ today: '2026-03-02' });   // день 1 — встреча «Знакомство»
  assert.equal(await notes(id, 'Сегодня встреча с наставником: Знакомство%'), 1);
  assert.equal(await notes(mentor, 'Сегодня встреча 1:1%'), 1);
  const task = (await pool.query(`SELECT title,due::text FROM tasks WHERE user_id=$1 AND title LIKE 'Встреча 1:1%'`, [mentor])).rows;
  assert.equal(task.length, 1); assert.equal(task[0].due, '2026-03-02'); assert.match(task[0].title, /Знакомство · 30 мин/);

  // день 3 (ср) — опрос; уроки не пройдены → отстаёт на 2 дня → напоминание и задача «поговорить»
  await stageEvents({ today: '2026-03-04' });
  assert.equal(await notes(id, 'Пульс-опрос%'), 1);
  assert.equal(await notes(id, 'Если отстаёт%'), 1);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM tasks WHERE user_id=$1 AND title LIKE 'Поговорить со стажёром%'`, [mentor])).rows[0].n, 1);
  // пропущенное событие (задача не запускалась) срабатывает в пределах 2 рабочих дней, старое — нет
  await pool.query(`DELETE FROM course_event_log WHERE event_id IN (SELECT id FROM course_events WHERE kind='meet' AND day=1)`);
  await stageEvents({ today: '2026-03-06' });   // день 5: встреча дня 1 уже не шлётся
  assert.equal(await notes(id, 'Сегодня встреча с наставником: Знакомство%'), 1);
  assert.equal(await notes(id, 'Половина пути пройдена%'), 1);

  // ночью фоновая задача молчит (без today — по часам); проверяем только, что не падает
  assert.ok((await stageEvents()) >= 0);

  // карточка стажёра: встречи по плану и заметки
  const det = (await get(rus, `/api/training/team/${id}`)).json();
  assert.equal(det.can_note, true);
  const m1 = det.meetings.find((m: any) => m.day === 1);
  assert.equal(m1.on, '2026-03-02'); assert.equal(det.meetings.find((m: any) => m.day === 10).on, '2026-03-12', 'рабочие дни: выходной — только воскресенье');
  assert.equal((await send(op1, 'POST', `/api/training/team/${id}/notes`, { body: 'я молодец' })).statusCode, 403, 'стажёр заметки не пишет');
  assert.equal((await send(rus, 'POST', `/api/training/team/${id}/notes`, { body: '  ' })).statusCode, 400);
  const n = (await send(rus, 'POST', `/api/training/team/${id}/notes`, { body: 'Скрипты знает, путается в гарантии.', status: 'risk', event_id: m1.id })).json().note;
  assert.equal(n.status, 'risk'); assert.equal(n.event_id, m1.id);
  assert.equal(await notes(await uid('head'), 'Риск ухода стажёра%'), 1, 'риск ухода — сразу руководителю отдела');
  assert.equal(await notes(await uid('hr'), 'Риск ухода стажёра%'), 0, 'HR — нет');
  assert.equal(await notes(await uid('rustam'), 'Риск ухода стажёра%'), 0, 'автору заметки — нет');
  const seen = (await get(await login('head'), `/api/training/team/${id}`)).json().notes;
  assert.equal(seen[0].body, 'Скрипты знает, путается в гарантии.'); assert.equal(seen[0].event, 'Знакомство');
});

test('«Мои стажёры»: тест с закончившимися попытками — в «нужно ваше решение» с темой ошибок; задачи наставника', async () => {
  const rus = await login('rustam'), id = await uid('op1');
  const l = (await pool.query(`SELECT id,quiz FROM lessons WHERE seed_key='d2_quiz'`)).rows[0];
  const wrong = (l.quiz[0].a + 1) % l.quiz[0].o_ru.length;
  for (const n of [1, 2, 3])
    await pool.query(`INSERT INTO quiz_attempts(user_id,lesson_id,n,qs,answers,score,passed,finished_at) VALUES($1,$2,$3,'{0}',$4,${n * 10},false,now())`, [id, l.id, n, JSON.stringify({ 0: wrong })]);
  await pool.query(`INSERT INTO lesson_progress(user_id,lesson_id,status) VALUES($1,$2,'failed') ON CONFLICT (user_id,lesson_id) DO UPDATE SET status='failed'`, [id, l.id]);
  const r = (await get(rus, '/api/training/team')).json();
  const lk = r.locked.find((x: any) => x.user_id === id && x.lesson_id === l.id);
  assert.ok(lk, 'попытки закончились — нужно решение наставника');
  assert.equal(lk.fails, 3); assert.equal(lk.tries, 3); assert.equal(lk.score, 30); assert.equal(lk.weak, 'safety');
  assert.ok(r.tasks.some((t: any) => t.title.startsWith('Встреча 1:1 со стажёром')), 'задачи от встреч сопровождения');
  // разрешил попытку — из «нужно решение» уходит
  assert.equal((await send(rus, 'POST', `/api/training/team/${id}/lessons/${l.id}/unlock`)).statusCode, 200);
  assert.ok(!(await get(rus, '/api/training/team')).json().locked.some((x: any) => x.user_id === id && x.lesson_id === l.id));
});
