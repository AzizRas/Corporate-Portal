// Запуск: cd server && npx tsx --test test/training-quiz-types.test.ts (нужен PostgreSQL; БД portal_test_tquiz пересоздаётся)
// Конструктор теста: один ответ, несколько ответов, «Да / нет», фото к вопросу, тема и урок «что повторить» при ошибке.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_tquiz`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-tquiz';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let A: typeof import('../src/training-assign.js');
let createUser: typeof import('../src/seed.js').createUser;
let tzDate: () => string;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_tquiz WITH (FORCE)');
  await createDb(admin, 'portal_test_tquiz');
  await admin.end();
  const { migrate } = await import('../src/migrate.js');
  const seed = await import('../src/seed.js');
  await migrate(false);
  await seed.ensureBase();
  await seed.seedDemo();
  createUser = seed.createUser;
  A = await import('../src/training-assign.js');
  tzDate = (await import('../src/settings.js')).tzDate;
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
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const B = '/api/admin/training/builder';


const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
function multipart(name: string, buf: Buffer, mime: string) {
  const b = '----blk' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${b}` } };
}
const upload = (who: any, cid: number, kind: string, name: string, buf: Buffer, mime = 'application/octet-stream') =>
  app.inject({ method: 'POST', url: `/api/admin/training/courses/${cid}/files?kind=${kind}`, ...multipart(name, buf, mime), ...who });


test('типы вопросов: несколько ответов засчитываются только целиком, «да/нет», фото и «что повторить»', async () => {
  const head = await login('head'), adm = await login('admin', 'admin-test-1');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Гарантия' })).json().course;
  const L = `/api/admin/training/courses/${c.id}/lessons`;
  const read = (await send(head, 'POST', L, { title_ru: 'Гарантия и сроки', blocks: [{ t: 'text', ru: 'Срок до 14 дней.', uz: '' }] })).json().lesson;
  const img = (await upload(head, c.id, 'img', 'talon.png', PNG)).json().file;
  const c2 = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Чужой' })).json().course;
  const foreignImg = (await upload(adm, c2.id, 'img', 'x.png', PNG)).json().file;
  const foreignL = (await send(adm, 'POST', `/api/admin/training/courses/${c2.id}/lessons`, { title_ru: 'Чужой урок' })).json().lesson;
  const quiz = [
    { t: 'one', q_ru: 'Когда будет готов ремонт?', o_ru: ['Через 3 дня', 'До 14 рабочих дней', 'Завтра'], a: 1, area: 'product', img: img.id, review: read.id, e_ru: 'Срок ставит СЦ' },
    { t: 'multi', q_ru: 'Какие документы подтверждают гарантию?', o_ru: ['Талон', 'Паспорт', 'Чек'], as: [2, 0], area: 'product', review: foreignL.id },
    { t: 'yesno', q_ru: 'Залив водой — гарантия?', o_ru: ['что угодно'], a: 1, area: 'situation', img: foreignImg.id },
    { t: 'multi', q_ru: 'Без верных', o_ru: ['a', 'b'], as: [] },
  ];
  const t = (await send(head, 'POST', L, { title_ru: 'Тест', kind: 'quiz', quiz, pass_score: 100 })).json().lesson;
  assert.equal(t.quiz.length, 3, 'вопрос «несколько ответов» без верных отброшен');
  assert.deepEqual(t.quiz[0].img, img.id); assert.equal(t.quiz[0].review, read.id); assert.equal(t.quiz[0].area, 'product');
  assert.deepEqual(t.quiz[1].as, [0, 2]); assert.equal(t.quiz[1].review, undefined, 'урок другого курса не подставить');
  assert.deepEqual(t.quiz[2].o_ru, ['Да', 'Нет']); assert.deepEqual(t.quiz[2].o_uz, ['Ha', 'Yo‘q']); assert.equal(t.quiz[2].img, undefined, 'фото другого курса не подставить');

  await pool.query(`UPDATE courses SET status='published', audience='{"all":true}' WHERE id=$1`, [c.id]);
  await pool.query(`INSERT INTO enrollments(user_id,course_id) SELECT id,$1 FROM users WHERE login='op1' ON CONFLICT DO NOTHING`, [c.id]);   // урок проходит записанный на курс
  const op1 = await login('op1');
  const open = async () => (await get(op1, `/api/training/lessons/${t.id}`)).json();
  let v = await open();
  const byText = (s: string) => v.lesson.quiz.findIndex((q: any) => q.q_ru.startsWith(s));
  const iOne = byText('Когда'), iMulti = byText('Какие'), iYes = byText('Залив');
  assert.equal(v.lesson.quiz[iOne].img, `/api/training/files/${img.id}`);
  assert.equal(v.lesson.quiz[iMulti].t, 'multi');
  assert.deepEqual(v.lesson.quiz[iYes].opts.map((o: any) => o.k), [0, 1], '«Да / нет» — без перемешивания');
  const ans = (i: number, choice: unknown) => send(op1, 'POST', `/api/training/lessons/${t.id}/answer`, { i, choice });
  assert.equal((await ans(iMulti, 0)).statusCode, 400, 'на «несколько ответов» — массив');
  assert.equal((await ans(iMulti, [5])).statusCode, 400);
  assert.equal((await ans(iOne, [1])).statusCode, 400, 'на «один ответ» — число');
  // попытка 1: в «нескольких» отмечен только один из двух верных — ошибка
  await ans(iOne, 0); await ans(iMulti, [0]); await ans(iYes, 1);
  const f1 = (await send(op1, 'POST', `/api/training/lessons/${t.id}/finish`)).json();
  assert.equal(f1.passed, false); assert.equal(f1.correct, 1);
  assert.deepEqual(f1.review.map((r: any) => r.id), [read.id], 'что повторить: урок у вопроса с ошибкой');
  assert.deepEqual((await open()).result.review.map((r: any) => r.id), [read.id]);

  // попытка 2 (паузу пропускаем): все верно, в «нескольких» — оба верных, порядок не важен
  await pool.query(`UPDATE quiz_attempts SET finished_at=now()-interval '2 hours' WHERE lesson_id=$1`, [t.id]);
  assert.equal((await send(op1, 'POST', `/api/training/lessons/${t.id}/retry`)).statusCode, 200);
  v = await open();
  await ans(byText('Когда'), 1); await ans(byText('Какие'), [2, 0]); await ans(byText('Залив'), 1);
  const f2 = (await send(op1, 'POST', `/api/training/lessons/${t.id}/finish`)).json();
  assert.equal(f2.passed, true); assert.equal(f2.score, 100); assert.deepEqual(f2.review, []);
  const rev = (await open()).lesson.quiz.find((q: any) => q.t === 'multi').answered;
  assert.equal(rev.correct, true); assert.deepEqual(rev.as, [0, 2]); assert.deepEqual(rev.choice, [0, 2]);
});

test('варианты вопроса: в повторной попытке — другой вариант, проверка — по показанному', async () => {
  const head = await login('head');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Варианты' })).json().course;
  const t = (await send(head, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { title_ru: 'Тест', kind: 'quiz', pass_score: 100, quiz: [
    { t: 'one', q_ru: 'Основной: верно Б', o_ru: ['А', 'Б'], a: 1, alts: [{ q_ru: 'Вариант: верно В', o_ru: ['В', 'Г', 'Д'], a: 0 }, { q_ru: 'Неполный', o_ru: ['x'] }] },
  ] })).json().lesson;
  assert.equal(t.quiz[0].alts.length, 1, 'неполный вариант отброшен');
  await pool.query(`UPDATE courses SET status='published', audience='{"all":true}' WHERE id=$1`, [c.id]);
  await pool.query(`INSERT INTO enrollments(user_id,course_id) SELECT id,$1 FROM users WHERE login='op1' ON CONFLICT DO NOTHING`, [c.id]);   // урок проходит записанный на курс
  const op1 = await login('op1');
  let v = (await get(op1, `/api/training/lessons/${t.id}`)).json();
  assert.equal(v.lesson.quiz[0].q_ru, 'Основной: верно Б');
  await send(op1, 'POST', `/api/training/lessons/${t.id}/answer`, { i: 0, choice: 0 });
  assert.equal((await send(op1, 'POST', `/api/training/lessons/${t.id}/finish`)).json().passed, false);
  await pool.query(`UPDATE quiz_attempts SET finished_at=now()-interval '2 hours' WHERE lesson_id=$1`, [t.id]);
  await send(op1, 'POST', `/api/training/lessons/${t.id}/retry`);
  v = (await get(op1, `/api/training/lessons/${t.id}`)).json();
  assert.equal(v.lesson.quiz[0].q_ru, 'Вариант: верно В', 'вторая попытка — другой вариант');
  assert.equal(v.lesson.quiz[0].opts.length, 3);
  assert.equal((await send(op1, 'POST', `/api/training/lessons/${t.id}/answer`, { i: 0, choice: 2 })).statusCode, 200, 'номер варианта — по показанному вопросу');
  await pool.query(`UPDATE quiz_attempts SET answers='{"0":0}' WHERE lesson_id=$1 AND finished_at IS NULL`, [t.id]);
  const f = (await send(op1, 'POST', `/api/training/lessons/${t.id}/finish`)).json();
  assert.equal(f.passed, true, 'верный ответ варианта засчитан');
});

test('импорт из Excel: шаблон, разбор, ошибки по строкам; ИИ без ключа — 503', async () => {
  const head = await login('head'), op1 = await login('op1');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Импорт' })).json().course;
  const t = (await send(head, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { title_ru: 'Тест', kind: 'quiz' })).json().lesson;
  const tpl = await get(head, '/api/admin/training/quiz-template.xlsx');
  assert.equal(tpl.statusCode, 200);
  const imp = (buf: Buffer, name = 'q.xlsx', who: any = head) => app.inject({ method: 'POST', url: `/api/admin/training/lessons/${t.id}/quiz-import`, ...multipart(name, buf, 'application/octet-stream'), ...who });
  // шаблон сам по себе импортируется: 3 примера
  const r0 = (await imp(tpl.rawPayload)).json();
  assert.equal(r0.questions.length, 3); assert.deepEqual(r0.errors, []);
  assert.deepEqual(r0.questions.map((q: any) => q.t), ['one', 'multi', 'yesno']);
  assert.deepEqual(r0.questions[0].o_uz, ['3 kundan keyin', '14 ish kunigacha', 'Ertaga']);
  assert.equal(r0.questions[0].a, 1); assert.equal(r0.questions[0].area, 'product');
  assert.deepEqual(r0.questions[1].as, [0, 2]); assert.deepEqual(r0.questions[1].o_uz, [], 'перевод не у всех вариантов — без UZ');
  assert.equal(r0.questions[2].a, 1);
  // свой файл: колонки в другом порядке, ошибки по строкам
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Лист1');
  ws.addRow(['Тип', 'Вопрос (RU)', 'Верный', 'Вариант 1', 'Вариант 2', 'Тема']);
  ws.addRow(['', 'Нормальный', '2', 'Да', 'Нет']);
  ws.addRow(['странный', 'Тип не тот', '1', 'a', 'b']);
  ws.addRow(['один', 'Номер мимо', '5', 'a', 'b']);
  ws.addRow(['один', 'Два верных', '1,2', 'a', 'b']);
  ws.addRow(['', 'Тема не та', '1', 'a', 'b', 'Космос']);
  ws.addRow([]);
  const r1 = (await imp(Buffer.from(await wb.xlsx.writeBuffer()))).json();
  assert.equal(r1.questions.length, 1); assert.equal(r1.questions[0].q_ru, 'Нормальный');
  assert.deepEqual(r1.errors.map((e: any) => e.row), [3, 4, 5, 6]);
  assert.equal((await imp(Buffer.from('a,b'), 'q.csv')).statusCode, 400, 'только .xlsx');
  assert.equal((await imp(tpl.rawPayload, 'q.xlsx', op1)).statusCode, 403);
  // ИИ: без ключа — недоступен; источник — урок этого курса с текстом
  const src = (await send(head, 'POST', `/api/admin/training/courses/${c.id}/lessons`, { title_ru: 'Текст', blocks: [{ t: 'text', ru: 'Гарантия — 12 месяцев с даты продажи. '.repeat(5), uz: '' }] })).json().lesson;
  assert.equal((await send(head, 'POST', `/api/admin/training/lessons/${t.id}/quiz-ai`, { source: 999999 })).json().error, 'source');
  const ai = await send(head, 'POST', `/api/admin/training/lessons/${t.id}/quiz-ai`, { source: src.id, n: 3 });
  assert.equal(ai.statusCode, 503); assert.equal(ai.json().error, 'ai_off');
});
