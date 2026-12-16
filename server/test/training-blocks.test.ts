// Запуск: cd server && npx tsx --test test/training-blocks.test.ts (нужен PostgreSQL; БД portal_test_tblocks пересоздаётся)
// Урок из блоков: текст, фото, YouTube, файлы, «Важно», «Проверь себя»; загрузка файлов и права на уроки чужого курса.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_tblocks`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-tblocks';
delete process.env.ANTHROPIC_API_KEY;

let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let pool: pg.Pool;
let A: typeof import('../src/training-assign.js');
let createUser: typeof import('../src/seed.js').createUser;
let tzDate: () => string;

before(async () => {
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS portal_test_tblocks WITH (FORCE)');
  await createDb(admin, 'portal_test_tblocks');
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

test('урок из блоков: фото и файл загружаются, текст и видео выводятся из блоков, сотрудник видит блоки', async () => {
  const head = await login('head'), adm = await login('admin', 'admin-test-1');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Гарантия' })).json().course;
  // загрузка: тип по расширению и сигнатуре; SVG и подделка не проходят
  assert.equal((await upload(head, c.id, 'img', 'x.svg', Buffer.from('<svg/>'))).statusCode, 400, 'SVG не принимаем');
  assert.equal((await upload(head, c.id, 'img', 'fake.png', Buffer.from('not png'))).statusCode, 400, 'сигнатура не PNG');
  assert.equal((await upload(head, c.id, 'img', 'doc.pdf', Buffer.from('%PDF-1.4'))).statusCode, 400, 'в фото — только картинки');
  const img = (await upload(head, c.id, 'img', 'талон.png', PNG, 'image/png')).json().file;
  assert.equal(img.mime, 'image/png');
  const pdf = (await upload(head, c.id, 'file', 'Сроки ремонта.pdf', Buffer.from('%PDF-1.4 test'))).json().file;
  assert.equal(pdf.mime, 'application/pdf');

  const box = (type: string, body: string) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1'); b.write(body, 8, 'latin1'); return b; };
  const mp4 = (codec: string) => Buffer.concat([box('ftyp', 'isom'), box('mdat', 'hvc1'), box('moov', codec)]);
  assert.equal((await upload(head, c.id, 'vid', 'h264.mp4', mp4('avc1'))).statusCode, 200, 'H.264 принимаем, даже если «hvc1» встретилось в кадрах');
  for (const codec of ['hvc1', 'hev1']) assert.equal((await upload(head, c.id, 'vid', 'h265.m4v', mp4(codec))).json().error, 'video_hevc');

  const blocks = [
    { t: 'text', ru: 'Клиент спрашивает две вещи.', uz: 'Mijoz ikki narsani so‘raydi.' },
    { t: 'h', ru: 'Когда ремонт гарантийный', uz: '' },
    { t: 'img', file: img.id, cap_ru: 'Образец талона', cap_uz: '' },
    { t: 'note', ru: 'Не называйте точную дату.', uz: '' },
    { t: 'video', url: 'https://youtu.be/dQw4w9WgXcQ', cap_ru: '', cap_uz: '' },
    { t: 'file', file: pdf.id },
    { t: 'check', q_ru: 'Залив водой — гарантия?', q_uz: '', o_ru: ['Да', 'Нет'], o_uz: [], a: 1, e_ru: 'Не гарантийный случай', e_uz: '' },
    { t: 'text', ru: '', uz: '' },
  ];
  const L = '/api/admin/training/courses/' + c.id + '/lessons';
  assert.equal((await send(head, 'POST', L, { title_ru: 'Урок', blocks: [{ t: 'video', url: 'https://vimeo.com/1' }] })).json().error, 'video', 'видео — только YouTube');
  assert.equal((await send(head, 'POST', L, { title_ru: 'Урок', blocks: [{ t: 'check', q_ru: 'Вопрос', o_ru: ['один'] }] })).json().error, 'check');
  const l = (await send(head, 'POST', L, { title_ru: 'Гарантия и сроки', blocks })).json().lesson;
  assert.equal(l.blocks.length, 7, 'пустой текстовый блок отброшен');
  assert.equal(l.video_url, 'https://youtu.be/dQw4w9WgXcQ');
  assert.match(l.body_ru, /## Когда ремонт гарантийный/);
  assert.match(l.body_ru, /> Не называйте/);
  assert.match(l.body_uz, /Mijoz ikki/);
  assert.match(l.body_uz, /## Когда ремонт/, 'нет перевода — берётся RU');

  // файл другого курса в блок не вставить
  const c2 = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Другой' })).json().course;
  const other = (await upload(adm, c2.id, 'img', 'a.png', PNG)).json().file;
  assert.equal((await send(head, 'PATCH', `/api/admin/training/lessons/${l.id}`, { blocks: [{ t: 'img', file: other.id }] })).json().error, 'file');
  // чужой курс руководитель не правит: ни уроки, ни файлы
  assert.equal((await send(head, 'POST', `/api/admin/training/courses/${c2.id}/lessons`, { title_ru: 'x' })).statusCode, 403);
  assert.equal((await upload(head, c2.id, 'img', 'b.png', PNG)).statusCode, 403);
  const defL = (await pool.query(`SELECT l.id FROM lessons l JOIN courses c ON c.id=l.course_id WHERE c.is_default LIMIT 1`)).rows[0].id;
  assert.equal((await send(head, 'PATCH', `/api/admin/training/lessons/${defL}`, { title_ru: 'взлом' })).statusCode, 403, 'урок программы стажёра — не его');
  assert.equal((await send(head, 'DELETE', `/api/admin/training/lessons/${defL}`)).statusCode, 403);

  // черновик: файл и урок сотруднику не отдаются
  const op1 = await login('op1');
  assert.equal((await get(op1, `/api/training/files/${img.id}`)).statusCode, 404);
  // публикация для всех операторов-стажёров не нужна: откроем курс всем и проверим, что видит сотрудник
  await pool.query(`UPDATE courses SET status='published', audience='{"all":true}' WHERE id=$1`, [c.id]);
  await pool.query(`INSERT INTO enrollments(user_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [await uid('op1'), c.id]);   // урок открывает записанный на курс
  const f = await get(op1, `/api/training/files/${img.id}`);
  assert.equal(f.statusCode, 200);
  assert.equal(f.headers['content-type'], 'image/png');
  assert.equal(f.headers['x-content-type-options'], 'nosniff');
  const d = await get(op1, `/api/training/files/${pdf.id}`);
  assert.match(String(d.headers['content-disposition']), /^attachment; filename\*=UTF-8''/);
  const v = (await get(op1, `/api/training/lessons/${l.id}`)).json().lesson;
  assert.deepEqual(v.blocks.map((b: any) => b.t), ['text', 'h', 'img', 'note', 'video', 'file', 'check']);
  const vf = v.blocks.find((b: any) => b.t === 'file');
  assert.equal(vf.name, 'Сроки ремонта.pdf'); assert.equal(vf.src, `/api/training/files/${pdf.id}`); assert.ok(vf.size > 0);

  // старый урок без блоков остаётся как был
  const plain = (await send(head, 'POST', L, { title_ru: 'Просто текст', body_ru: '## Раз', video_url: 'https://youtu.be/abc' })).json().lesson;
  assert.deepEqual(plain.blocks, []); assert.equal(plain.body_ru, '## Раз');
  // открыли в редакторе, всё удалили и сохранили — текст и видео тоже очищаются
  assert.equal((await send(head, 'PATCH', `/api/admin/training/lessons/${plain.id}`, { blocks: [] })).statusCode, 200);
  const cleared = (await pool.query('SELECT body_ru, video_url FROM lessons WHERE id=$1', [plain.id])).rows[0];
  assert.equal(cleared.body_ru, ''); assert.equal(cleared.video_url, '');
  // в редакторе у фото и файла есть имя и адрес
  const ed = (await get(head, `/api/admin/training/courses/${c.id}/lessons`)).json().lessons.find((x: any) => x.id === l.id);
  assert.equal(ed.blocks.find((b: any) => b.t === 'img').src, `/api/training/files/${img.id}`);

  // удаление курса убирает файлы из хранилища
  const del = await send(head, 'DELETE', `/api/admin/training/courses/${c.id}`);
  assert.equal(del.statusCode, 200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM training_files WHERE course_id=$1', [c.id])).rows[0].n, 0);
});

test('шаблоны: курс отмечается шаблоном, новый курс копирует программу, тесты и файлы; шаблон не меняется', async () => {
  const head = await login('head'), adm = await login('admin', 'admin-test-1'), op1 = await login('op1');
  const src = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Мастер сервиса', icon: 'heart', color: 'amber' })).json().course;
  const img = (await upload(head, src.id, 'img', 'a.png', PNG)).json().file;
  const L = `/api/admin/training/courses/${src.id}/lessons`;
  const read = (await send(head, 'POST', L, { title_ru: 'Приём техники', blocks: [{ t: 'text', ru: 'Текст', uz: '' }, { t: 'img', file: img.id, cap_ru: 'фото', cap_uz: '' }] })).json().lesson;
  await send(head, 'POST', L, { title_ru: 'Тест', kind: 'quiz', day: 2, quiz: [{ q_ru: 'Вопрос', o_ru: ['а', 'б'], a: 0, img: img.id, review: read.id }] });

  assert.equal((await get(op1, `${B}/templates`)).statusCode, 403);
  let list = (await get(adm, `${B}/templates`)).json().templates;
  assert.ok(list[0].is_default, 'программа стажёра — первой, рекомендуемой');
  assert.equal(list[0].questions, 96, 'вопросы без повторов (экзамен берёт их из уроков)');
  assert.ok(!list.some((t: any) => t.id === src.id));
  const defId = list[0].id;
  assert.equal((await send(head, "POST", `${B}/courses/${defId}/template`, { on: false })).statusCode, 403, "чужой курс");
  assert.equal((await send(adm, "POST", `${B}/courses/${defId}/template`, { on: false })).statusCode, 409, "программа стажёра — шаблон всегда");
  assert.equal((await send(head, 'POST', `${B}/courses/${src.id}/template`, { on: true })).json().is_template, true);
  list = (await get(adm, `${B}/templates`)).json().templates;
  const t = list.find((x: any) => x.id === src.id);
  assert.deepEqual([t.lessons, t.days, t.questions], [2, 2, 1]);

  // админ создаёт курс из шаблона руководителя
  const r = (await send(adm, 'POST', `${B}/courses`, { title_ru: 'Мастер сервиса — филиал 2', template_id: src.id })).json();
  assert.deepEqual(r.copied, { lessons: 2, files: 1, events: 0 });
  assert.equal(r.course.status, 'draft'); assert.equal(r.course.icon, 'heart'); assert.equal(r.course.is_template, false);
  const ls = (await get(adm, `/api/admin/training/courses/${r.course.id}/lessons`)).json().lessons;
  const nRead = ls.find((l: any) => l.title_ru === 'Приём техники'), nTest = ls.find((l: any) => l.kind === 'quiz');
  const nImg = nRead.blocks.find((b: any) => b.t === 'img');
  assert.notEqual(nImg.file, img.id, 'фото скопировано в новый курс');
  assert.equal(nTest.quiz[0].img, nImg.file); assert.equal(nTest.quiz[0].review, nRead.id, '«что повторить» — урок копии');
  assert.equal((await get(adm, nImg.src)).statusCode, 200);
  // шаблон не изменился; удаление копии не трогает файлы шаблона
  assert.equal((await send(adm, 'DELETE', `/api/admin/training/courses/${r.course.id}`)).statusCode, 200);
  assert.equal((await get(head, `/api/training/files/${img.id}`)).statusCode, 200);
  const srcLs = (await get(head, L)).json().lessons;
  assert.equal(srcLs.find((l: any) => l.kind === 'quiz').quiz[0].review, read.id);
  // программа стажёра как шаблон: копия — обычный черновик, не программа стажёра
  const fromDef = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Мой онбординг', template_id: defId })).json();
  assert.ok(fromDef.copied.lessons > 0); assert.equal(fromDef.course.is_default, false);
  assert.equal((await send(head, 'POST', `${B}/courses`, { title_ru: 'x', template_id: 999999 })).statusCode, 404);
});

test('таблица в уроке и медиа в вопросах: YouTube с временем и фото вариантов', async () => {
  const head = await login('head');
  const c = (await send(head, 'POST', `${B}/courses`, { title_ru: 'Медиа' })).json().course;
  const L = '/api/admin/training/courses/' + c.id + '/lessons';
  // таблица: первая строка — шапка, лишние столбцы и пустая таблица отбрасываются, UZ подгоняется под форму RU
  const wide = Array.from({ length: 12 }, (_, i) => `c${i}`);
  const t = (await send(head, 'POST', L, { title_ru: 'Сроки', blocks: [
    { t: 'table', ru: [['Услуга', 'Срок'], ['Экран', '3 дня'], ['Плата', '7 дней']], uz: [['Xizmat'], ['Ekran', '3 kun']], cap_ru: 'Сроки ремонта' },
    { t: 'table', ru: [['', ''], ['', '']], uz: [] },
    { t: 'table', ru: [wide, wide], uz: [] },
  ] })).json().lesson;
  assert.equal(t.blocks.length, 2, 'пустая таблица отброшена');
  assert.deepEqual(t.blocks[0].uz, [['Xizmat', ''], ['Ekran', '3 kun'], ['', '']]);
  assert.equal(t.blocks[1].ru[0].length, 8, 'не больше 8 столбцов');
  assert.match(t.body_ru, /Услуга \| Срок/);
  assert.match(t.body_uz, /Xizmat \| Срок/, 'пустая ячейка UZ — из RU');

  // вопросы: фото вариантов и YouTube
  const img = (await upload(head, c.id, 'img', 'a.png', PNG, 'image/png')).json().file;
  const quiz = [
    { q_ru: 'Какой экран целый?', o_ru: ['Левый', 'Правый'], a: 1, yt: 'https://youtu.be/dQw4w9WgXcQ?t=90', oi: [img.id, 0] },
    { q_ru: 'Плохая ссылка', o_ru: ['а', 'б'], a: 0, yt: 'https://vimeo.com/1', oi: [999999, 0] },
  ];
  const q = (await send(head, 'POST', L, { title_ru: 'Тест', kind: 'quiz', quiz })).json().lesson;
  assert.equal(q.quiz[0].yt, 'https://youtu.be/dQw4w9WgXcQ?t=90');
  assert.deepEqual(q.quiz[0].oi, [img.id, 0]);
  assert.equal(q.quiz[1].yt, undefined, 'не YouTube — отброшено');
  assert.equal(q.quiz[1].oi, undefined, 'чужой файл — отброшен');
});
