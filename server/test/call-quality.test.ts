// «Качество звонков»: критерии, подсчёт, доступ, оценка, возражения, следующий звонок, отчёт и Excel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_call_quality`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-call-quality';
delete process.env.PUBLIC_URL;
for (const k of Object.keys(process.env)) if (k.startsWith('ONPBX_')) delete process.env[k];
Object.assign(process.env, { ONPBX_AAA_KEY: 'secret-a', ONPBX_AAA_DOMAIN: 'a.test' });

let app: any, pool: pg.Pool, S: any, W: any, D: any;
const ck: Record<string, any> = {}, id: Record<string, number> = {};
const realFetch = globalThis.fetch, DAY = '2026-12-30', RANGE = `from=${DAY}&to=${DAY}`;
const login = async (l: string, p = 'demo12345') => { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, l); return Object.fromEntries(r.cookies.map((c: any) => [c.name, c.value])); };
const call = async (who: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: `/api/quality/${path}`, cookies: ck[who], ...(payload ? { payload } : {}) }); return { code: r.statusCode, body: /json/.test(r.headers['content-type'] ?? '') ? r.json() : null, raw: r }; };
const put = (uuid: string, b: any, who = 'qc') => call(who, 'PUT', `calls/AAA/${uuid}/review`, { status: 'draft', rev: 0, type: 5, marks: {}, zero: null, cut: false, note: '', ...b });

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_call_quality WITH (FORCE)'); await createDb(c, 'portal_test_call_quality'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  S = await import('../src/call-score.js'); D = (await import('../src/call-criteria.js')).DEFAULT_CRITERIA;
  W = await import(new URL('../../web/src/quality/core.ts', import.meta.url).href);
  for (const [l, roles] of Object.entries({ qc: ['employee', 'call_quality'], sardor: ['employee'], madina: ['employee'] })) await seed.createUser({ login: l, name: `Имя ${l}`, roles, password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  for (const l of ['qc', 'sardor', 'madina']) { ck[l] = await login(l); id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id; }
  ck.admin = await login('admin', 'admin-test-1');
  await pool.query(`INSERT INTO arizalar.operators(brand,ext,name,user_id) VALUES('AAA','101','Сардор',$1),('AAA','102','Мадина',$2),('AAA','103','Без учётки',NULL)`, [id.sardor, id.madina]);
  const add = (u: string, ext: string, h: string, talk = 200) => pool.query(`INSERT INTO arizalar.calls VALUES('AAA',$1,$2,$3,$4,false)`, [u, ext, `${DAY}T${h}:00+05:00`, talk]);
  await add('s1', '101', '09:00'); await add('s2', '101', '10:00'); await add('s3', '101', '11:00'); await add('m1', '102', '12:00'); await add('n1', '103', '13:00'); await add('short', '102', '14:00', 5); await add('missed', '102', '15:00', 0); await add('late', '101', '23:59');
  await pool.query(`INSERT INTO call_texts(brand,uuid,started,talk,status,words) VALUES('AAA','s1',now(),200,'done','[["salom",0.5,0.9]]')`);
  globalThis.fetch = (async (url: string, o: any) => {
    if (String(url).endsWith('auth.json')) return Response.json({ status: '1', data: { key: 'k', key_id: 'i' } });
    if (String(url).includes('onlinepbx')) { const u = new URLSearchParams(o.body).get('uuid')!; return Response.json(u === 's2' ? { status: '0' } : { status: '1', data: `https://rec.test/${u}.mp3` }); }
    return new Response(`mp3 ${url}`);
  }) as any;
});
after(async () => { globalThis.fetch = realFetch; await app.close(); await pool.end(); });

test('критерии документа: общие 30, каждый из 13 видов 70, подписи на двух языках, узбекский без кириллицы', () => {
  const sum = (l: any[]) => l.reduce((a, c) => a + c.max, 0);
  assert.equal(sum(D.common), 30); assert.equal(D.types.length, 13);
  for (const t of D.types) assert.equal(sum(t.list), 70, t.name.ru);
  for (const x of [...D.common, ...D.types, ...D.types.flatMap((t: any) => t.list)]) for (const s of [x.name, x.say, x.zero].filter(Boolean)) { assert.ok(s.ru && s.uz); assert.doesNotMatch(s.uz, /[А-Яа-яЁё]/); }
  for (const c of [...D.common, ...D.types.flatMap((t: any) => t.list)]) { const l = S.levelsOf(c); assert.equal(l[0], c.max); assert.equal(l.at(-1), 0); }
});

test('подсчёт: половина, грубая ошибка, обрыв связи; экран и сервер считают одинаково', () => {
  const r = (o: any) => ({ type: 5, marks: {}, zero: null, cut: false, ...o }), m = (v: any, t = 10) => ({ v, t, c: '' });
  const total = (x: any) => S.scoreOf(D, r(x)).total;
  assert.equal(total({}), 100);
  assert.equal(total({ marks: { g1: m(5), t3: m(0), t5: m(7.5) } }), 77.5);
  assert.equal(total({ zero: { t: 1, c: '' }, marks: { t3: m(0) } }), 30);
  assert.equal(total({ cut: true, marks: { g4: m(null), t4: m(null), t5: m(null), t3: m(0) } }), 84.62);   // (65 − 10) / 65
  const keys = (type: number) => S.linesOf(D, type);
  for (let i = 0; i < 300; i++) {
    const type = i % 13, marks: any = {};
    for (const [k, c] of keys(type)) if (Math.random() < 0.4) { const l = [...S.levelsOf(c).slice(1), null]; marks[k] = m(l[Math.floor(Math.random() * l.length)], i); }
    const x = { type, marks, cut: true, zero: D.types[type].zero && i % 3 === 0 ? { t: 5, c: 'x' } : null };
    assert.deepEqual(W.scoreOf(D, x), S.scoreOf(D, x)); assert.deepEqual(W.faultsOf(D, x), S.faultsOf(D, x)); assert.deepEqual(W.linesOf(D, type), S.linesOf(D, type));
  }
});

test('текст на экране: фразы покрывают все слова подряд, текущее слово находится по секунде', () => {
  const words = 'Assalomu alaykum, men Sardor. Qanday yordam bera olaman? Muzlatgich ishlamayapti'.split(' ').map((w, i) => [w, i * 0.5 + (i > 7 ? 2 : 0), i * 0.5 + 0.4 + (i > 7 ? 2 : 0)]);
  const p = W.phrasesOf(words);
  assert.equal(p[0].from, 0); assert.equal(p.at(-1).to, words.length); for (let i = 1; i < p.length; i++) assert.equal(p[i].from, p[i - 1].to);
  assert.equal(p.length, 3);
  assert.equal(W.wordAt(words, 0), 0); assert.equal(W.wordAt(words, 1.3), 2); assert.equal(W.wordAt(words, 999), words.length - 1); assert.equal(W.wordAt([['a', 1, 2]], 0.5), -1); assert.deepEqual(W.phrasesOf([]), []);
  assert.equal(W.latin('Toşkent, yöq, çiqdi, oğir'), 'Toshkent, yo‘q, chiqdi, og‘ir');
});

test('доступ: контролёр и администратор; оператору закрыто всё, кроме своих готовых оценок', async () => {
  for (const [m, p, b] of [['GET', `calls?${RANGE}`], ['GET', `next?${RANGE}`], ['GET', 'calls/AAA/s1'], ['GET', 'calls/AAA/s1/audio'], ['PUT', 'calls/AAA/s1/review', {}], ['GET', `report?${RANGE}`], ['GET', `report.xlsx?${RANGE}`], ['GET', 'criteria'], ['POST', 'disputes/1', { accept: true }]] as any[]) assert.equal((await call('sardor', m, p, b)).code, 403, `${m} ${p}`);
  assert.equal((await app.inject({ method: 'GET', url: '/api/quality/mine?' + RANGE })).statusCode, 401);
  assert.equal((await call('admin', 'GET', `calls?${RANGE}`)).code, 200);
  assert.equal((await call('qc', 'PUT', 'criteria', { common: [], types: [] })).code, 403, 'баллы меняет только администратор');
  for (const p of ['calls', 'calls?from=2026-01-01&to=2026-12-31', 'calls?from=2026-12-31&to=2026-12-01', 'report?from=x&to=y']) assert.equal((await call('qc', 'GET', p)).code, 400, p);
});

test('список: только разговоры этого дня по Ташкенту, оператор по внутреннему номеру, фильтры', async () => {
  const r = (await call('qc', 'GET', `calls?${RANGE}`)).body;
  assert.deepEqual(r.calls.map((c: any) => c.uuid), ['late', 'short', 'n1', 'm1', 's3', 's2', 's1']);
  assert.equal(r.counts.all, 7); assert.equal(r.calls.at(-1).op, 'Имя sardor'); assert.equal(r.calls.at(-1).has_text, true); assert.equal(r.types.length, 13);
  assert.deepEqual(r.operators.map((o: any) => [o.name, o.calls]), [['Без учётки', 1], ['Имя madina', 2], ['Имя sardor', 4]]);
  assert.equal((await call('qc', 'GET', `calls?${RANGE}&who=u${id.madina}`)).body.calls.length, 2);
});

test('звонок целиком: текст, критерии, запись; нет записи в АТС — понятный отказ', async () => {
  const r = (await call('qc', 'GET', 'calls/AAA/s1')).body;
  assert.equal(r.call.op, 'Имя sardor'); assert.equal(r.review, null); assert.deepEqual(r.text.words, [['salom', 0.5, 0.9]]); assert.equal(r.criteria.types.length, 13);
  const a = await call('qc', 'GET', 'calls/AAA/s1/audio');
  assert.equal(a.code, 200); assert.equal(a.raw.headers['content-type'], 'audio/mpeg'); assert.match(a.raw.body, /s1\.mp3/);
  assert.deepEqual([(await call('qc', 'GET', 'calls/AAA/s2/audio')).code, (await call('qc', 'GET', 'calls/AAA/s2/audio')).body.error], [404, 'no_recording']);
  for (const p of ['calls/AAA/none', 'calls/ZZZ/s1', 'calls/AAA/missed']) assert.equal((await call('qc', 'GET', p)).code, 404, p);
});

test('оценка: неверное не принимается, черновик оператору не виден, итог считает сервер, правка двумя людьми не теряется', async () => {
  const mark = (v: any, t: any = 10) => ({ v, t, c: ' почему ' });
  for (const b of [{ type: 99 }, { marks: { t9: mark(0) } }, { marks: { t3: mark(3) } }, { marks: { t3: mark(0, -1) } }, { marks: { t3: mark(null) } }, { type: 3, zero: { t: 1, c: '' } }, { status: 'done', type: null }, { status: 'skip', type: null }, { status: 'x' }, { marks: [] }]) assert.equal((await put('s1', b)).code, 400, JSON.stringify(b));
  let r = await put('s1', { marks: { t3: mark(0, 171.9) } });
  assert.equal(r.code, 200); assert.equal(r.body.review.rev, 1); assert.deepEqual(r.body.review.marks.t3, { v: 0, t: 171, c: 'почему' }); assert.equal(r.body.review.score, null);
  assert.equal((await call('sardor', 'GET', 'calls/AAA/s1')).code, 403);
  assert.equal((await put('s1', { rev: 0 })).code, 409, 'второй открыл звонок до первого сохранения');
  r = await put('s1', { rev: 1, status: 'done', score: 100, marks: { g1: mark(5, 134), t3: mark(0, 171), t5: mark(7.5, 301) }, note: 'общий' });
  assert.equal(r.body.review.score, 77.5); assert.equal(r.body.review.user_id, id.sardor);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND kind='call_review'`, [id.sardor])).rows[0].n, 1);
  // каждая оценка отдельно не уведомляет: непрочитанная строка за день одна и обновляется
  assert.equal((await put('s1', { rev: 2, marks: { g1: mark(5, 134), t3: mark(0, 171), t5: mark(7.5, 301) }, note: 'общий' })).code, 200);
  r = await put('s1', { rev: 3, status: 'done', marks: { g1: mark(5, 134), t3: mark(0, 171), t5: mark(7.5, 301) }, note: 'общий' }); assert.equal(r.code, 200);
  const bell = (await pool.query(`SELECT title,link FROM notifications WHERE user_id=$1 AND kind='call_review'`, [id.sardor])).rows;
  assert.equal(bell.length, 1); assert.match(bell[0].title, /1.*77\.5/); assert.equal(bell[0].link, '/#/quality');
  const src = readFileSync(new URL('../src/modules/call-quality.ts', import.meta.url), 'utf8'); assert.doesNotMatch(src, /(tell|notify)\([^\n]*'call_review'/, 'оценка идёт без push и Telegram');
  assert.match(readFileSync(new URL('../../web/src/lib/notify.svelte.ts', import.meta.url), 'utf8'), /i\.kind !== 'call_review'/, 'и без всплывающей карточки');
  assert.equal((await put('s1', { rev: 1 })).code, 409);
  assert.equal((await put('m1', { status: 'skip', type: null, skip_reason: 'silence' })).code, 200);
});

test('оператор видит свою оценку и слушает запись, чужую — нет; коллеге закрыто', async () => {
  const mine = (await call('sardor', 'GET', `mine?${RANGE}`)).body.calls;
  assert.equal(mine.length, 1); assert.deepEqual(mine[0].faults.map((f: any) => [f.k, f.lost, f.t]), [['g1', 5, 134], ['t3', 10, 171], ['t5', 7.5, 301]]);
  assert.ok(!('reviewer' in mine[0]));
  assert.equal((await call('sardor', 'GET', 'calls/AAA/s1')).body.quality, false);
  assert.equal((await call('sardor', 'GET', 'calls/AAA/s1/audio')).code, 200);
  assert.equal((await call('madina', 'GET', 'calls/AAA/s1')).code, 403); assert.equal((await call('madina', 'GET', 'calls/AAA/s1/audio')).code, 403);
  assert.equal((await call('madina', 'GET', `mine?${RANGE}`)).body.calls.length, 0);
});

test('возражение: только по своей ошибке и один раз; принятое возвращает баллы, отклонённое — нет', async () => {
  const send = (who: string, k: string, body = 'я извинился на 2:50') => call(who, 'POST', 'calls/AAA/s1/dispute', { k, body });
  assert.equal((await send('madina', 't3')).code, 403); assert.equal((await send('sardor', 't0')).code, 400); assert.equal((await send('sardor', 't3', '  ')).code, 400);
  assert.equal((await send('sardor', 't3')).code, 200); assert.equal((await send('sardor', 't3')).code, 409); assert.equal((await send('sardor', 'g1')).code, 200);
  assert.equal((await call('qc', 'GET', `calls?${RANGE}&status=dispute`)).body.calls[0].uuid, 's1');
  const d = (await call('qc', 'GET', 'calls/AAA/s1')).body.disputes;
  assert.deepEqual(d.map((x: any) => [x.k, x.name]), [['t3', 'Имя sardor'], ['g1', 'Имя sardor']]);
  assert.equal((await call('qc', 'POST', `disputes/${d[0].id}`, { accept: true })).body.review.score, 87.5);
  assert.equal((await call('qc', 'POST', `disputes/${d[1].id}`, { accept: false })).body.review.score, 87.5);
  assert.equal((await call('qc', 'POST', `disputes/${d[0].id}`, { accept: true })).code, 404);
});

test('следующий звонок: у кого проверено меньше; короткие, проверенные и без оператора не предлагаются', async () => {
  // у Сардора один проверен, у Мадины остался только пятисекундный — выбор за тем, кого не проверяли ни разу
  assert.equal((await call('qc', 'GET', `next?${RANGE}`)).body.call.uuid, 'n1');
  const s = (await call('qc', 'GET', `next?${RANGE}&who=u${id.sardor}`)).body.call.uuid;
  assert.ok(['s2', 's3', 'late'].includes(s));
  assert.equal((await call('qc', 'GET', `next?${RANGE}&who=u${id.madina}`)).body.call, null);
});

test('новые баллы критериев действуют только на новые оценки; суммы обязаны сходиться', async () => {
  const now = (await call('admin', 'GET', 'criteria')).body, w = { common: now.common.map((c: any) => c.max), types: now.types.map((t: any) => t.list.map((c: any) => c.max)) };
  assert.equal((await call('admin', 'PUT', 'criteria', { ...w, common: [5, 10, 5, 5, 6] })).code, 400);
  assert.equal((await call('admin', 'PUT', 'criteria', { ...w, common: [10, 5, 5, 5, 5] })).code, 200);
  const next = (await call('qc', 'GET', 'criteria')).body;
  assert.equal(next.common[0].max, 10); assert.equal(next.common[0].levels, undefined); assert.deepEqual(next.common[4].levels, [5, 3, 0]);
  assert.equal((await call('qc', 'GET', 'calls/AAA/s1')).body.criteria.common[0].max, 5);
  assert.equal((await put('s3', { status: 'done', type: 0, marks: { g0: { v: 0, t: 1, c: '' } } })).body.review.score, 90);
  assert.equal((await call('sardor', 'GET', `mine?${RANGE}`)).body.calls.find((c: any) => c.uuid === 's1').score, 87.5);
});

test('отчёт и Excel: среднее, ошибки, ссылка на секунду записи', async () => {
  const r = (await call('qc', 'GET', `report?${RANGE}`)).body;
  assert.deepEqual(r.operators[0], { name: 'Имя sardor', calls: 4, done: 2, faults: 3, avg: 88.75 }); assert.equal(r.operators.length, 3); assert.equal(r.top[0].lost, 10);
  const x = await app.inject({ method: 'GET', url: `/api/quality/report.xlsx?${RANGE}&lang=uz`, cookies: ck.qc, headers: { host: 'portal.test' } });
  assert.equal(x.statusCode, 200);
  const { default: ExcelJS } = await import('exceljs'), wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.rawPayload);
  assert.deepEqual(wb.worksheets.map((s) => s.name), ['Xatoliklar', 'Barcha suhbatlar', 'Operatorlar', 'Mezonlar bo‘yicha']);
  const a = wb.worksheets[0], links = a.getColumn(9).values.slice(2) as any[];
  assert.equal(links[0].hyperlink, 'http://portal.test/#/quality/AAA/s1?t=134'); assert.equal(a.rowCount, 4);
  assert.equal(a.getCell('H2').value, '02:14'); assert.equal((wb.worksheets[2].getCell('E2').value as any).result, 88.75); assert.match((wb.worksheets[2].getCell('E2').value as any).formula, /AVERAGEIF/);
});
