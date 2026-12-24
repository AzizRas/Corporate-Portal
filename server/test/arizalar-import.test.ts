// Загрузка заявок в портал: DCRM и файл. Включается только после последней копии дашборда.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_import`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-import';
process.env.PHONE_KEY = 'test-key';
for (const k of Object.keys(process.env)) if (k.startsWith('DCRM_')) delete process.env[k];

let app: any, pool: pg.Pool, core: any, dcrm: typeof import('../src/arizalar/dcrm.js'), live: any;
const ck: Record<string, any> = {}, PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, oper: { role: 'operator' }, chief: { role: 'admin' }, sup: { role: 'supervisor' } };
before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_import WITH (FORCE)'); await createDb(c, 'portal_test_ariza_import'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool; core = await import('../src/arizalar/data.js'); dcrm = await import('../src/arizalar/dcrm.js'); live = (await import('../src/live.js')).liveBus;
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  const login = async (l: string, p = 'demo12345') => { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); ck[l] = { [r.cookies[0].name]: r.cookies[0].value }; };
  await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    const id = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    assert.equal((await call('admin', 'PUT', `/api/admin/users/${id}/arizalar`, a)).status, 200, l);
    await login(l);
  }
});
after(async () => { await app.close(); await pool.end(); });

const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url, cookies: ck[who], payload }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const day = (back: number) => new Date(Date.parse(`${core.today()}T00:00:00Z`) - back * 864e5).toISOString().slice(0, 10);
const dmy = (d: string) => d.split('-').reverse().join('.');
const HEAD = ['ID', 'Дата приема', 'Дедлайн', 'Тип', 'Статус', 'Филиал', 'Бренд', 'Клиент', 'Номер телефона клиента'];
const row = (id: number, status: string, filial = 'Termiz') => [id, dmy(day(5)), dmy(day(2)), 'G1', status, filial, 'ZIFFLER', 'Секретный Клиент', '+998901112233'];
const ods = (rows: unknown[][], head = HEAD) => Buffer.from(zipSync({ 'content.xml': strToU8(`<office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><table:table>${[head, ...rows].map((r) => `<table:table-row>${r.map((v) => `<table:table-cell><text:p>${v}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table></office:document-content>`) }));
const upload = async (who: string, buf: Buffer, apply = false) => { const b = 'xx', r = await app.inject({ method: 'POST', url: `/api/ariza/import${apply ? '?apply=1' : ''}`, cookies: ck[who], headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="a.ods"\r\ncontent-type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const count = async (table: string) => (await pool.query(`SELECT count(*)::int AS n FROM arizalar.${table}`)).rows[0].n;
const item = (id: number, status: string, o: object = {}) => ({ id, docDate: dmy(day(0)), dueDate: dmy(day(-2)), requestType: 'P0', requestStatus: status, branchName: 'Termiz', brand: 'ZIFFLER', createdByUser: 'Ism +998901112233', clientName: 'Секретный Клиент', clientPhoneNumber: '+998901112244', ...o });
const json = (code: number, body: unknown, cookie?: string) => new Response(JSON.stringify(body), { status: code, headers: cookie ? { 'set-cookie': cookie } : {} });
const make = (send: any) => dcrm.dcrmClient({ url: 'https://dcrm.test', login: 'u', password: 'p', from: day(30), fetch: send });

test('до последней копии загрузка закрыта: ни файл, ни DCRM не мешают будущему переносу', async () => {
  let asked = 0; const client = make(async () => { asked++; return json(500, {}); });
  const closed = async (what: string) => {
    assert.deepEqual([(await upload('chief', ods([row(1, 'Создано')]), true)).body.error, await dcrm.runSync(() => client), asked, await count('history')], ['ariza_import_closed', null, 0, 0], what);
    assert.equal((await call('chief', 'GET', '/api/ariza/imports')).body.canImport, false);
  };
  await closed('копий не было');
  await pool.query(`INSERT INTO arizalar.copy_runs(rows,final) VALUES('{}',false)`); await closed('обычная копия');
  await pool.query(`INSERT INTO arizalar.copy_runs(rows,final) VALUES('{}',true)`);
  assert.equal((await call('chief', 'GET', '/api/ariza/imports')).body.canImport, true);
});

test('файл: предпросмотр ничего не пишет и совпадает с загрузкой; права; ошибки словами', async () => {
  const file = ods([row(1, 'Создано'), row(2, 'Готов')]);
  for (const who of ['rm1', 'oper', 'admin']) { assert.equal((await upload(who, file, true)).status, 403, who); assert.equal((await call(who, 'GET', '/api/ariza/imports')).status, 403, who); }
  const events: any[] = [], on = (e: any) => events.push(e.kind); live.on('ariza', on);
  const seen = await upload('sup', file);
  assert.deepEqual([seen.status, seen.body.total, seen.body.open, seen.body.newFilials, await count('history'), await count('filials'), events.length], [200, 2, 1, ['Termiz'], 0, 0, 0]);
  const saved = await upload('sup', file, true);
  assert.deepEqual(saved.body, seen.body); assert.deepEqual([await count('history'), events], [2, ['data']]);
  await upload('sup', file, true); assert.equal(events.length, 1, 'ничего не изменилось — страницы не перечитываются');
  live.off('ariza', on);
  const { rows } = (await call('sup', 'GET', '/api/ariza/imports')).body;
  assert.deepEqual([rows.length, rows[0].by, rows[0].open], [2, 'Имя sup', 1]);
  assert.match((await upload('chief', Buffer.from('salom'))).body.message, /не открывается/);
  assert.match((await upload('chief', ods([row(1, 'Создано')], HEAD.map((h) => (h === 'Статус' ? 'x' : h))))).body.message, /не хватает столбцов: Статус/);
  assert.match((await upload('chief', ods([['abc', ...row(1, 'Создано').slice(1)]]))).body.message, /^Строка 2: .*ID/);
});

test('новый филиал: пока нет региона, менеджер заявок не видит; регион выбирает администратор заявок', async () => {
  const mine = async () => (await call('rm1', 'GET', '/api/ariza/requests')).body.rows.map((r: any) => r.id);
  assert.deepEqual((await call('chief', 'GET', '/api/ariza/imports')).body.filials, [{ name: 'Termiz', regionId: null }]);
  assert.deepEqual(await mine(), []);
  const put = (who: string, regionId: unknown, name = 'Termiz') => call(who, 'PUT', '/api/ariza/filials', { name, regionId });
  assert.equal((await put('sup', 1)).status, 403);
  for (const r of [await put('chief', null), await put('chief', 9999), await put('chief', 1, 'Нет такого')]) assert.equal(r.status, 400);
  assert.equal((await put('chief', 1)).status, 200);
  assert.deepEqual(await mine(), ['1']);
});

test('DCRM: вход, истёкший сеанс, клиент не хранится, в день одна запись о загрузке', async () => {
  let status = 'Создано', logins = 0, expired = false;
  const agents = new Set<string>();
  const client = make(async (url: string, o: any) => {
    const path = new URL(url).pathname; agents.add(o.headers['User-Agent']);
    if (path === '/api/auth') { logins++; expired = false; return json(200, { data: {} }, 'access=1; Path=/; HttpOnly'); }
    if (path === '/api/auth/refresh' || expired || o.headers.Cookie !== 'access=1') return json(401, {});
    return json(200, { data: [item(900001, status)], totalCount: 1 });
  });
  const run = () => dcrm.runSync(() => client), version = async () => (await pool.query('SELECT xmin::text AS v FROM arizalar.history WHERE request_id=900001')).rows[0].v;
  assert.equal((await run())!.total, 1);
  const v = await version(); await run(); assert.equal(await version(), v, 'неизменная заявка не переписывается');
  expired = true; status = 'Готов'; await run();
  assert.equal(logins, 2); assert.deepEqual([...agents], ['qadam-portal']);
  for (const table of ['imports', 'audit']) assert.equal((await pool.query(`SELECT count(*)::int AS n FROM arizalar.${table} WHERE user_login='DCRM'`)).rows[0].n, 1, table);
  assert.deepEqual((await pool.query('SELECT status,creator FROM arizalar.history WHERE request_id=900001')).rows, [{ status: 'Готов', creator: 'Ism' }]);
  assert.ok(!JSON.stringify((await pool.query('SELECT * FROM arizalar.history')).rows).match(/Секретный|9011122/));
  assert.equal((await call('oper', 'POST', '/api/ariza/by-phone', { phone: '90 111-22-44' })).body.rows[0].id, '900001');
  assert.deepEqual((await pool.query('SELECT status FROM arizalar.history WHERE request_id=1')).rows, [{ status: 'Создано' }], 'чего нет в ответе, остаётся как было');
});

test('DCRM: отклонённый вход не повторяется, неполный ответ не принимается, причину видит руководство', async () => {
  let calls = 0; const before = await count('imports');
  const bad = make(async () => { calls++; return json(401, {}); });
  await dcrm.runSync(() => bad); await dcrm.runSync(() => bad);
  assert.equal(calls, 1);
  process.env.DCRM_LOGIN = 'u';
  try {
    const state = async (who: string) => (await call(who, 'GET', '/api/ariza/state')).body.sync;
    const s = await state('chief');
    assert.ok(s.on && s.at, 'время последнего удачного обновления сохраняется'); assert.match(s.error.ru, /логин и пароль/); assert.match(s.error.uz, /parol/);
    assert.equal(await state('rm1'), null);
    await dcrm.runSync(() => make(async () => json(200, { data: [{}], totalCount: 2 }, 'access=1'))); assert.match((await state('chief')).error.ru, /неполный/);
    await dcrm.runSync(() => make(async () => { throw new TypeError('fetch failed'); })); assert.match((await state('chief')).error.ru, /Нет связи/);
    // неверная настройка не мешает запуску портала, а показывается там же
    const job = dcrm.dcrmJob()!; await job.run(); assert.equal(job.every, 300_000); assert.match((await state('chief')).error.ru, /DCRM_PASSWORD/);
    await dcrm.runSync(() => make(async () => json(200, { data: [item(900001, 'Готов')], totalCount: 1 }, 'access=1'))); assert.equal((await state('chief')).error, null);
  } finally { delete process.env.DCRM_LOGIN; }
  assert.equal(dcrm.dcrmJob(), null); assert.equal(await count('imports'), before);
});

test('запросы в работе: права, файл, данные клиента только в памяти, поиск, фильтры', async () => {
  const drafts = await import('../src/arizalar/drafts.js'), H = ['ID', 'Yaratilgan vaqt', 'Mijoz', 'Telefon (mijoz)', 'Manzil', 'Brend', 'Muammo tavsifi', 'So‘rovga aylantirilgan', "So'rov ID", 'Yopilgan vaqt', 'Bekor qilingan'];
  const send = async (who: string, buf: Buffer) => { const b = 'xx', r = await app.inject({ method: 'POST', url: '/api/ariza/drafts/import', cookies: ck[who], headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="a.ods"\r\ncontent-type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  const file = ods([[1, '20-12-2026 10-00-00', 'Тайный Клиент', '+998907776655', 'Самарканд, Ургут', 'ZIFFLER', 'не холодит +998907776655', "Yo'q", '', '', "Yo'q"], [2, '21-12-2026 23-30-00', 'Другой', '+998901234567', '', 'IMMER', 'не работает', 'Ha', '1', '22-12-2026 10-00-00', "Yo'q"]], H);
  const list = (body: object = {}, who = 'chief') => call(who, 'POST', '/api/ariza/drafts/list', body);
  for (const who of ['rm1', 'oper', 'sup']) assert.deepEqual([(await list({}, who)).status, (await send(who, file)).status], [403, 403], who);
  await pool.query('UPDATE arizalar.copy_runs SET final=false');
  assert.deepEqual([(await send('chief', file)).body.error, (await list()).body.canImport, await dcrm.runDrafts(() => { throw new Error('не должен спрашивать'); })], ['ariza_import_closed', false, null]);
  await pool.query('UPDATE arizalar.copy_runs SET final=true');
  assert.match((await send('chief', ods([row(1, 'Создано')]))).body.message, /нет столбцов|ustun yetishmayapti/);
  assert.deepEqual((await send('chief', file)).body, { total: 2 });
  const { rows } = (await list()).body;
  assert.deepEqual(rows.map((r: any) => [r.id, r.converted, r.requestId, r.createdAt]), [['2', true, '1', '2026-12-21T18:30:00.000Z'], ['1', false, null, '2026-12-20T05:00:00.000Z']]);
  assert.deepEqual([rows[1].client, rows[1].description], [{ name: 'Тайный Клиент', code: '', phones: ['+998907776655'], address: 'Самарканд, Ургут' }, 'не холодит +998907776655']);
  const ids = async (b: object) => (await list(b)).body.rows.map((r: any) => r.id);
  assert.deepEqual([await ids({ q: '90 777-66-55' }), await ids({ q: 'тайный' }), await ids({ converted: 'no' }), await ids({ brand: 'IMMER' }), await ids({ cancelled: 'yes' }), await ids({ page: 9 })], [['1'], ['1'], ['1'], ['2'], [], ['2', '1']]);
  assert.equal((await list({ converted: 'x' })).status, 400); assert.equal((await list({ q: 5 })).status, 400);
  const stored = JSON.stringify([(await pool.query('SELECT * FROM arizalar.drafts')).rows, (await pool.query('SELECT * FROM arizalar.audit')).rows, (await pool.query('SELECT * FROM settings')).rows]);
  for (const s of ['Тайный', '7776655', 'Ургут']) assert.ok(!stored.includes(s), s);
  drafts.secrets.clear();   // перезапуск
  const again = (await list()).body.rows[1]; assert.deepEqual([again.client, again.description], [null, 'не холодит']);
});

test('запросы в работе из DCRM: полный список удаляет пропавшее, принятый не возвращается, ошибка своя', async () => {
  const d = (id: number, o: object = {}) => ({ id, createdTime: '2026-12-22T09:00:00', clientCardName: 'Тайный', clientPhoneNumber: '+998907776655', isConverted: false, isCanceled: false, requestDraftStatus: { name: 'Yangi' }, comments: [{ comment: 'звонил +998907776655', firstName: 'Али', postTime: '22-12-2026 10-00-00' }], ...o });
  let answer: any = { data: [d(2), d(3)], totalCount: 2 };
  const client = make(async (url: string) => (new URL(url).pathname === '/api/request-drafts' ? json(200, answer) : json(200, { data: [item(900001, 'Готов')], totalCount: 1 }, 'access=1')));
  const status = async () => (await call('chief', 'POST', '/api/ariza/drafts/list', {})).body, have = async () => (await pool.query('SELECT id::int,converted,status,comments FROM arizalar.drafts ORDER BY id')).rows;
  assert.deepEqual(await dcrm.runDrafts(() => client), { total: 2 });
  assert.deepEqual((await have()).map((r) => [r.id, r.converted, r.status, r.comments[0].text]), [[2, true, 'Yangi', 'звонил'], [3, false, 'Yangi', 'звонил']]);
  const ok = await status(); assert.equal(ok.rows[0].comments[0].text, 'звонил +998907776655'); assert.ok(ok.sync.at && !ok.sync.error);
  for (const [bad, re] of [[{ data: [] }, /нет запросов/], [{ data: [d(3)], totalCount: 5 }, /неполный/], [{ data: [{ id: 7 }] }, /время создания/], [{ x: 1 }, /незнакомом/]] as const) {
    answer = bad; assert.equal(await dcrm.runDrafts(() => client), null);
    assert.match((await status()).sync.error.ru, re); assert.equal((await have()).length, 2, 'прежний список цел');
  }
  assert.equal((await call('chief', 'GET', '/api/ariza/state')).body.sync.error, null, 'заявки обновляются независимо');
  answer = [d(3)]; await dcrm.runDrafts(() => client); assert.deepEqual((await have()).map((r) => r.id), [3]);
});
