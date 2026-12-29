// Страницы заявок: доступ по роли, запчасти и АКТ, запросы срока, соответствие людей дашборда сотрудникам портала, режим «только просмотр».
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_pages`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-pages';
process.env.PHONE_KEY = 'test-key';

let app: any, pool: pg.Pool, core: any, setPush: any, live: any;
const id: Record<string, number> = {}, ck: Record<string, any> = {};
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, rm2: { role: 'manager', regions: [2] }, oper: { role: 'operator' }, oper2: { role: 'operator' }, chief: { role: 'admin' }, sup: { role: 'supervisor' }, aktv: { role: 'akt' }, bm: { role: 'brand', brands: [2] }, nobody: null };

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_pages WITH (FORCE)'); await createDb(c, 'portal_test_ariza_pages'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool; core = await import('../src/arizalar/data.js');
  setPush = (await import('../src/push.js')).setPushSender; live = (await import('../src/live.js')).liveBus;
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  ck.admin = await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    if (a) assert.equal((await call('admin', 'PUT', `/api/admin/users/${id[l]}/arizalar`, a)).status, 200, l);
    ck[l] = await login(l);
  }
  const day = (n: number) => core.today() && new Date(Date.parse(core.today()) - n * 864e5).toISOString().slice(0, 10);
  await pool.query(`INSERT INTO arizalar.filials VALUES ('F1',1),('F2',2)`);
  for (const [rid, status, filial, brand, age] of [[101, 'Создано', 'F1', 1, 10], [102, 'Готов', 'F1', 1, 10], [103, 'Списание', 'F1', 1, 10], [104, 'Создано', 'F1', 2, 1], [201, 'В Ремонте', 'F2', 2, 8]])
    await pool.query(`INSERT INTO arizalar.history(request_id,day,received,deadline,kind,status,filial,brand_id,product,model) VALUES($1,$2,$3,$4,'G1',$5,$6,$7,'TV','M1')`, [rid, day(0), day(age as number), day((age as number) - 3), status, filial, brand]);
  await pool.query(`INSERT INTO arizalar.imports(day,user_login,total,incoming,closed,open) VALUES($1,'x',5,0,0,3)`, [day(0)]);
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, `вход ${l}: ${r.body}`); return { [r.cookies[0].name]: r.cookies[0].value }; }
const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url, cookies: ck[who], payload }); let body: any = null; try { body = JSON.parse(r.body); } catch { /* файл */ } return { status: r.statusCode, body, raw: r.rawPayload as Buffer }; };
const part = (o: any = {}) => ({ kind: 'part', name: 'Экран', qty: 1, note: '', url: '', status: 'notfound', reason: 'нет на складе', ...o });
const bell = async (who: string) => (await pool.query(`SELECT title FROM notifications WHERE user_id=$1 AND kind='ariza' ORDER BY id`, [id[who]])).rows.map((r) => r.title as string);
const etas = async (who: string) => (await call(who, 'GET', '/api/ariza/eta')).body;

test('доступ: без роли в заявках закрыто даже администратору портала; у каждого — только своё', async () => {
  for (const who of ['nobody', 'admin']) for (const u of ['requests', 'akt', 'eta', 'state', 'requests/101']) assert.equal((await call(who, 'GET', `/api/ariza/${u}`)).status, 403, `${who} ${u}`);
  const seen = async (who: string) => (await call(who, 'GET', '/api/ariza/requests')).body.rows.map((r: any) => r.id).sort();
  assert.deepEqual(await seen('rm1'), ['101', '103', '104']); assert.deepEqual(await seen('rm2'), ['201']);
  assert.deepEqual(await seen('chief'), ['101', '103', '104', '201']); assert.deepEqual(await seen('bm'), ['104', '201'], 'бренд-менеджер — только свой бренд');
  assert.equal((await call('oper', 'GET', '/api/ariza/requests')).status, 403, 'оператор ищет по одной заявке');
  assert.equal((await call('oper', 'GET', '/api/ariza/requests/101')).body.overdue, true);
  for (const [who, u] of [['bm', 'eta'], ['oper', 'akt'], ['sup', 'akt'], ['bm', 'requests/101/parts']]) assert.equal((await call(who, 'GET', `/api/ariza/${u}`)).status, 403, `${who} ${u}`);
});

test('чат заявок: карточки региона, сводка для списка чатов, заявка без менеджера — администратору', async () => {
  const get = async (who: string, u: string) => (await call(who, 'GET', `/api/ariza/${u}`)).body;
  const asked = await call('oper', 'POST', '/api/ariza/requests/101/eta', { category: 'repeat', note: 'ждёт' });
  assert.equal(asked.status, 200);
  assert.deepEqual((await get('rm1', 'eta?region=1')).pending.map((r: any) => r.request), ['101']);
  assert.deepEqual((await get('rm2', 'eta?region=1')).pending, [], 'чужой регион пуст');
  assert.deepEqual((await get('sup', 'eta?region=2')).pending, []);
  assert.deepEqual((await get('sup', 'eta?mine=1')).pending, [], 'супервайзер не спрашивал'); assert.equal((await get('oper', 'eta?mine=1')).pending.length, 1);
  const rm = await get('rm1', 'eta/chats');
  assert.deepEqual(rm.regions.map((r: any) => [r.id, r.pending, r.reply, r.last.request, r.last.status]), [[1, 1, 1, '101', 'pending']]); assert.equal(rm.mine, null);
  assert.equal(rm.regions[0].wait, 1);
  await pool.query(`UPDATE arizalar.eta_requests SET status='answered',answered_at=now(),promised_date=current_date+3`);
  assert.equal((await get('sup', 'eta/chats')).regions[0].wait, 0, 'срок обещан — ждать нечего');
  await pool.query(`UPDATE arizalar.eta_requests SET promised_date=current_date-3`);
  assert.equal((await get('sup', 'eta/chats')).regions[0].wait, 1, 'обещание нарушено');
  await pool.query(`UPDATE arizalar.eta_requests SET status='pending',answered_at=NULL,promised_date=NULL`);
  const op = await get('oper', 'eta/chats');
  assert.deepEqual([op.regions, op.mine.pending, op.mine.last.request], [[], 1, '101']);
  assert.equal((await call('bm', 'GET', '/api/ariza/eta/chats')).status, 403);

  const lost = (who: string, rid: number) => call(who, 'POST', `/api/ariza/requests/${rid}/no-manager`);
  assert.equal((await lost('oper', 101)).status, 400, 'менеджер есть'); assert.equal((await lost('rm1', 201)).status, 403);
  await pool.query('UPDATE arizalar.regions SET user_id=NULL WHERE id=2');
  try {
    assert.equal((await lost('oper', 201)).status, 200); assert.equal((await lost('oper2', 201)).status, 400, 'повторно — не раньше чем через 3 часа');
    assert.equal((await bell('chief')).filter((t) => t.includes('201')).length, 1);
  } finally {
    await pool.query('UPDATE arizalar.regions SET user_id=$1 WHERE id=2', [id.rm2]);
    await pool.query(`DELETE FROM arizalar.eta_requests; DELETE FROM notifications WHERE kind='ariza'`);
  }
});

test('запчасти: вводит только менеджер своего региона, причина обязательна, телефон не принимается', async () => {
  const put = (who: string, rid: number, items: any[]) => call(who, 'PUT', `/api/ariza/requests/${rid}/parts`, { items });
  assert.equal((await put('rm2', 101, [part()])).status, 400); assert.equal((await put('chief', 101, [part()])).status, 403);
  assert.match((await put('rm1', 101, [part({ reason: '' })])).body.message, /причину/i); assert.match((await put('rm1', 101, [part({ note: '+998 90 123 45 67' })])).body.message, /телефон/);
  assert.match((await put('rm1', 102, [part()])).body.message, /закрыта/, 'закрытая заявка');
  assert.equal((await put('rm1', 103, [part({ status: 'cancelled' })])).status, 200, '«Списание» — можно');
  const r = await put('rm1', 101, [part(), part({ name: 'Плата', status: 'cancelled' })]);
  assert.equal(r.body.ids.length, 2);
  const rows = (await call('chief', 'GET', '/api/ariza/requests/101/parts')).body.rows;
  assert.deepEqual(rows.map((x: any) => [x.name, x.createdBy]), [['Экран', 'Имя rm1'], ['Плата', 'Имя rm1']], 'автор показан именем');
  assert.deepEqual((await call('rm1', 'GET', '/api/ariza/akt')).body.rows.map((x: any) => x.name), ['Экран']); assert.deepEqual((await call('rm2', 'GET', '/api/ariza/akt')).body.rows, []);
  const found = async (q: string) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await call('rm1', 'GET', `/api/ariza/akt.xlsx?q=${q}`)).raw as any); return JSON.stringify(wb.worksheets[0].getSheetValues()).includes('Экран'); };
  assert.equal(await found('101'), true, 'Excel по номеру заявки'); assert.equal(await found('999'), false, 'чужой номер — пусто');
});

test('фото: только JPEG, доступно по случайному имени без входа, удаляется вместе с файлом', async () => {
  const pid = (await call('rm1', 'GET', '/api/ariza/requests/101/parts')).body.rows[0].id;
  const up = async (who: string, buf: Buffer) => { const b = 'xx'; const r = await app.inject({ method: 'POST', url: `/api/ariza/parts/${pid}/photos`, cookies: ck[who], headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="a.jpg"\r\ncontent-type: image/jpeg\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]) }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
  assert.match((await up('rm1', Buffer.from('<svg onload=1>'))).body.message, /JPEG/); assert.equal((await up('rm2', Buffer.from([0xff, 0xd8, 0xff, 1]))).status, 400);
  assert.match((await up('rm1', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1.6 * 1024 * 1024)]))).body.message, /1,5 МБ/);
  const { body: p } = await up('rm1', Buffer.from([0xff, 0xd8, 0xff, 1]));
  const open = () => app.inject({ method: 'GET', url: `/api/ariza/foto/${p.file}` });
  assert.equal((await open()).statusCode, 200); assert.equal((await open()).headers['content-type'], 'image/jpeg');
  assert.equal((await app.inject({ method: 'GET', url: '/api/ariza/foto/..%2f..%2fetc%2fpasswd' })).statusCode, 404);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await call('rm1', 'GET', '/api/ariza/akt.xlsx')).raw as any);
  assert.ok(JSON.stringify(wb.worksheets[0].getRow(2).values).includes(p.file), 'ссылка на фото в Excel');
  assert.equal((await call('rm1', 'DELETE', `/api/ariza/photos/${p.id}`)).status, 200); assert.equal((await open()).statusCode, 404);
});

test('АКТ: статус ставит администратор заявок; отмена доходит до менеджера, исправление — обратно', async () => {
  const row = async () => (await call('chief', 'GET', '/api/ariza/akt')).body.rows[0], pid = (await row()).id;
  assert.equal((await call('sup', 'PUT', '/api/ariza/akt', { ids: [pid], status: 'accepted' })).status, 403);
  assert.match((await call('chief', 'PUT', '/api/ariza/akt', { ids: [pid], status: 'cancelled' })).body.message, /причину/i);
  assert.equal((await call('chief', 'PUT', '/api/ariza/akt', { ids: [pid], status: 'cancelled', reason: 'уточните модель' })).body.changed, 1);
  assert.equal((await call('rm1', 'GET', '/api/ariza/count')).body.akt, 1); assert.match((await bell('rm1')).at(-1)!, /101: запчасть отменена/); assert.deepEqual(await bell('rm2'), []);
  await call('rm1', 'POST', '/api/ariza/akt/seen'); assert.equal((await call('rm1', 'GET', '/api/ariza/count')).body.akt, 0);
  assert.equal((await call('rm1', 'PUT', `/api/ariza/parts/${pid}`, { status: 'notfound', reason: 'модель X1' })).status, 200);
  assert.equal((await row()).aktStatus, ''); assert.match((await bell('chief')).at(-1)!, /исправлена/);
  // нажатие открывает саму заявку, а не общий АКТ; у уже отправленных уведомлений номер берётся из заголовка
  const linkOf = async (who: string) => (await pool.query(`SELECT link FROM notifications WHERE user_id=$1 AND kind='ariza' ORDER BY id DESC LIMIT 1`, [id[who]])).rows[0].link;
  assert.deepEqual([await linkOf('rm1'), await linkOf('chief')], ['/#/ariza/akt/101', '/#/ariza/akt/101']);
  await pool.query(`UPDATE notifications SET link='/#/ariza/akt' WHERE link='/#/ariza/akt/101'`);
  await pool.query(fs.readFileSync(new URL('../migrations/098_ariza_akt_links.sql', import.meta.url), 'utf8'));
  assert.deepEqual([await linkOf('rm1'), await linkOf('chief')], ['/#/ariza/akt/101', '/#/ariza/akt/101']);
  await call('chief', 'PUT', '/api/ariza/akt', { ids: [pid], status: 'accepted' });
  assert.match((await call('rm1', 'PUT', `/api/ariza/parts/${pid}`, { status: 'cancelled', reason: 'x' })).body.message, /уже отметил/);
});

test('наблюдатель АКТ: видит весь АКТ и ставит статусы, остальные разделы закрыты', async () => {
  const all = (await call('chief', 'GET', '/api/ariza/akt')).body.rows, seen = await call('aktv', 'GET', '/api/ariza/akt');
  assert.ok(all.length); assert.deepEqual(seen.body.rows.map((r: any) => r.id), all.map((r: any) => r.id));
  for (const u of ['state', 'akt.xlsx']) assert.equal((await call('aktv', 'GET', `/api/ariza/${u}`)).status, 200, u);
  assert.equal((await call('aktv', 'GET', '/api/ariza/akt?view=rest')).status, 400);
  for (const u of ['requests', 'requests/101', 'requests/101/details', 'requests/101/parts', 'eta', 'count', 'map', 'day', 'stats', 'rating', 'opinions', 'feedback', 'managers', 'settings', 'audit', 'parts/summary', 'leader'])
    assert.equal((await call('aktv', 'GET', `/api/ariza/${u}`)).status, 403, u);
  const { id: pid, aktStatus: was } = all[0], next = was === 'ready' ? 'accepted' : 'ready';
  assert.equal((await call('aktv', 'PUT', '/api/ariza/akt', { ids: [pid], status: next })).body.changed, 1);
  assert.equal((await call('chief', 'GET', '/api/ariza/akt')).body.rows.find((r: any) => r.id === pid).aktStatus, next);
  assert.equal((await call('chief', 'PUT', '/api/ariza/akt', { ids: [pid], status: was })).status, 200);
});

test('как в дашборде: менеджер региона в списке, отчёт об остальных запчастях, фильтры Excel', async () => {
  await pool.query(`UPDATE users SET phone='+998901112233' WHERE id=$1`, [id.rm1]);
  const rows = async (who: string) => (await call(who, 'GET', '/api/ariza/requests')).body.rows as any[];
  const mine = (await rows('chief')).find((r) => r.id === '102') ?? (await rows('chief')).find((r) => r.region_id === 1);
  assert.deepEqual([mine.managerId, mine.manager, mine.managerPhone], [id.rm1, 'Имя rm1', '+998901112233']);
  const seen = (await rows('bm'))[0]; assert.equal(seen.manager, 'Имя ' + (seen.region_id === 1 ? 'rm1' : 'rm2')); assert.ok(!('managerPhone' in seen), 'телефон — только руководству');
  assert.ok((await rows('rm1')).every((r) => !('manager' in r)));

  const add = await call('rm1', 'PUT', '/api/ariza/requests/104/parts', { items: [part({ name: 'Насос', status: 'cancelled', reason: 'не нужен' }), { kind: 'firmware', name: '', qty: 1, note: '', url: 'https://t.me/fw', status: '', reason: '' }] });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const rest = async (who: string, o = '') => call(who, 'GET', `/api/ariza/akt?view=rest${o}`);
  const at104 = async (o = '') => (await rest('chief', o)).body.rows.filter((r: any) => r.request === '104'), total = (await rest('chief')).body.rows.length;
  const all = await at104(); assert.deepEqual(all.map((r: any) => r.kind).sort(), ['firmware', 'part']); assert.ok(all.every((r: any) => r.brand_id === 2 && r.status !== 'notfound'));
  assert.equal((await at104('&kind=firmware')).length, 1); assert.equal((await at104('&status=cancelled')).length, 1); assert.equal((await rest('chief', '&to=2020-01-01')).body.rows.length, 0);
  for (const who of ['rm1', 'bm']) assert.equal((await rest(who)).status, 400, who);
  assert.equal((await rest('sup')).status, 403);
  const ExcelJS = (await import('exceljs')).default;
  const sheet = async (url: string) => { const b = new ExcelJS.Workbook(); await b.xlsx.load((await call('chief', 'GET', url)).raw as any); return b.worksheets[0]; };
  const book = await sheet('/api/ariza/akt.xlsx?view=rest'); assert.equal(book.rowCount, total + 1); assert.match(JSON.stringify(book.getSheetValues()), /t\.me\/fw/);
  const n = async (o: string) => (await sheet('/api/ariza/requests.xlsx?' + o)).rowCount - 1, open = (await rows('chief')).filter((r) => !r.written);
  assert.deepEqual([await n(''), await n('akt=no'), await n('status=' + encodeURIComponent('Создано')), await n('brandName=' + encodeURIComponent(mine.brand))],
    [open.length, open.filter((r) => !r.akt).length, open.filter((r) => r.status === 'Создано').length, open.filter((r) => r.brand === mine.brand).length]);
});

test('запрос срока: оператор спрашивает, менеджер отвечает, комментарии доходят до нужных людей', async () => {
  const events: any[] = []; live.on('ariza', (e: any) => events.push(e));
  const ask = (who: string, rid: number, b: any) => call(who, 'POST', `/api/ariza/requests/${rid}/eta`, b);
  assert.match((await ask('oper', 104, { category: 'info' })).body.message, /не прошёл/); assert.match((await ask('oper', 101, { category: 'other' })).body.message, /комментарий/); assert.equal((await ask('rm1', 101, { category: 'info' })).status, 403);
  const eid = (await ask('oper', 101, { category: 'urgent', note: 'клиент ждёт' })).body.id;
  assert.ok(eid); assert.match((await ask('rm1', 101, { category: 'info' })).body.error, /forbidden/);
  assert.deepEqual(events[0], { kind: 'eta', manager: id.rm1, to: [] }); assert.match((await bell('rm1')).at(-1)!, /^СРОЧНО! Новый запрос срока: заявка 101/);
  assert.equal((await etas('rm1')).pending[0].turn, 'reply'); assert.equal((await etas('rm1')).pending[0].requestedBy, 'Имя oper'); assert.equal((await call('rm1', 'GET', '/api/ariza/count')).body.eta, 1);
  assert.deepEqual((await etas('rm2')).pending, []); assert.deepEqual((await etas('oper2')).pending, [], 'чужие запросы оператору не видны'); assert.equal((await etas('sup')).pending.length, 1);

  const answer = (who: string, date: string, note = '') => call(who, 'PUT', `/api/ariza/eta/${eid}`, { date, note }), plus = (n: number) => new Date(Date.parse(core.today()) + n * 864e5).toISOString().slice(0, 10);
  assert.equal((await answer('rm2', plus(1))).status, 400); assert.match((await answer('rm1', plus(-1))).body.message, /Прошедшую/); assert.match((await answer('rm1', plus(5))).body.message, /причину/); assert.match((await answer('rm1', plus(9), 'x')).body.message, /не больше/);
  assert.equal((await answer('rm1', plus(2))).status, 200);
  assert.match((await bell('oper')).at(-1)!, /заявка 101: срок/i); assert.deepEqual(await bell('oper2'), []);
  assert.equal((await etas('oper')).fresh.length, 1); await call('oper', 'POST', `/api/ariza/eta/${eid}/seen`); assert.equal((await etas('oper')).fresh.length, 0);

  assert.equal((await call('oper2', 'POST', `/api/ariza/eta/${eid}/comments`, { text: 'можно?' })).status, 400, 'чужой запрос');
  await call('sup', 'POST', `/api/ariza/eta/${eid}/comments`, { text: 'точно успеете?' });
  assert.equal((await etas('rm1')).answered[0].turn, 'reply'); assert.equal((await etas('rm1')).answered[0].comments[0].author, 'Имя sup');
  await call('rm1', 'POST', `/api/ariza/eta/${eid}/comments`, { text: 'да' });
  assert.match((await bell('sup')).at(-1)!, /новый комментарий/); assert.match((await bell('oper')).at(-1)!, /новый комментарий/, 'оператор передаёт ответ клиенту');
  assert.equal((await etas('sup')).answered[0].turn, 'reply'); await call('sup', 'POST', `/api/ariza/eta/${eid}/no-reply`); assert.equal((await etas('sup')).answered[0].turn, 'done');
});

test('узбекский интерфейс получает ошибки по-узбекски', async () => {
  await pool.query(`UPDATE users SET lang='uz' WHERE id=$1`, [id.rm2]);
  assert.match((await call('rm2', 'PUT', '/api/ariza/requests/101/parts', { items: [part()] })).body.message, /hududingizga/);
});

test('напоминания: каждые 5 минут в рабочее время, ночью и в воскресенье — нет', async () => {
  await call('oper', 'POST', '/api/ariza/requests/201/eta', { category: 'info' });
  await pool.query(`INSERT INTO user_push_subs(user_id,endpoint,keys) VALUES($1,'https://push.test/1','{"p256dh":"a","auth":"b"}')`, [id.rm2]);
  const sent: string[] = []; setPush(async (_s: any, p: string) => { sent.push(JSON.parse(p).title); });
  const { remind } = await import('../src/arizalar/notices.js');
  await pool.query(`UPDATE arizalar.eta_requests SET requested_at='2026-01-01'`);
  const at = (s: string) => remind(new Date(`${s}+05:00`));
  await at('2026-12-23T20:00:00'); await at('2026-12-27T11:00:00'); assert.deepEqual(sent, [], 'ночь и воскресенье');
  await at('2026-12-23T11:00:00'); await at('2026-12-23T11:02:00'); assert.equal(sent.length, 1); await at('2026-12-23T11:05:00'); assert.equal(sent.length, 2); assert.match(sent[0], /Javob kutilmoqda: 1/);
  setPush(null);
});

test('итоги дня: баланс сходится, бренд-менеджер видит только свои бренды и без телефонов; список за прошлый день', async () => {
  const d = (await call('chief', 'GET', '/api/ariza/day')).body, sum = (c: any[], k: string) => c.reduce((n, x) => n + x[k], 0);
  const rows = (await call('chief', 'GET', '/api/ariza/requests')).body.rows.filter((r: any) => !r.written);
  assert.equal(sum(d.cells, 'open'), rows.length); assert.ok(rows.length > 0);
  if (!d.baseline) assert.equal(sum(d.cells, 'carried') + sum(d.cells, 'incoming') - sum(d.cells, 'closed') - sum(d.cells, 'written'), sum(d.cells, 'open'));
  const own = (await call('bm', 'GET', '/api/ariza/day')).body;
  assert.ok(own.brands.length < d.brands.length); assert.ok(own.cells.every((c: any) => own.brands.some((b: any) => b.id === c.brand_id))); assert.ok(own.regions.every((r: any) => r.phone === ''));
  for (const who of ['oper', 'rm1', 'nobody']) assert.equal((await call(who, 'GET', '/api/ariza/day')).status, 403, who);
  assert.equal((await call('chief', 'GET', '/api/ariza/day?day=2000-01-01')).body.day, null);
  assert.equal((await call('chief', 'GET', '/api/ariza/requests?day=2000-01-01')).body.rows.length, 0);
  assert.equal((await call('chief', 'GET', '/api/ariza/day?day=xx')).status, 400);
});

test('справочники: регион, бренд и логотип меняет только администратор, каждое изменение — в истории', async () => {
  for (const who of ['sup', 'rm1', 'oper']) { assert.equal((await call(who, 'GET', '/api/ariza/settings')).status, 403, who); assert.equal((await call(who, 'POST', '/api/ariza/regions', { name: 'X', active: true })).status, 403, who); }
  assert.equal((await call('chief', 'POST', '/api/ariza/brands', { name: 'Yangi_brend', active: true })).status, 200);
  assert.equal((await call('chief', 'POST', '/api/ariza/brands', { name: 'Yangi_brend', active: true })).status, 400, 'повтор названия');
  assert.equal((await call('chief', 'POST', '/api/ariza/regions', { name: '  ', active: true })).status, 400);
  const b = (await call('chief', 'GET', '/api/ariza/settings')).body.brands.find((x: any) => x.name === 'Yangi_brend');
  const logo = async (who: string, buf: Buffer) => { const x = 'xx', r = await app.inject({ method: 'POST', url: `/api/ariza/brands/${b.id}/logo`, cookies: ck[who], headers: { 'content-type': `multipart/form-data; boundary=${x}` }, payload: Buffer.concat([Buffer.from(`--${x}\r\ncontent-disposition: form-data; name="file"; filename="l.png"\r\ncontent-type: image/png\r\n\r\n`), buf, Buffer.from(`\r\n--${x}--\r\n`)]) }); return { status: r.statusCode, body: r.json() }; };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);
  assert.equal((await logo('sup', png)).status, 403); assert.equal((await logo('chief', Buffer.from('<svg/>'))).status, 400);
  const up = await logo('chief', png); assert.equal(up.status, 200); assert.ok(up.body.logo > 0);
  assert.equal((await call('chief', 'DELETE', `/api/ariza/brands/${b.id}/logo`)).body.logo, null);
  assert.equal((await call('chief', 'PUT', `/api/ariza/brands/${b.id}`, { name: 'Yangi_brend', active: false })).status, 200);
  assert.ok(!(await call('chief', 'GET', '/api/ariza/day')).body.brands.some((x: any) => x.id === b.id), 'архивного бренда на страницах нет');
  assert.equal((await call('chief', 'PUT', '/api/ariza/brands/999999', { name: 'Y', active: true })).status, 400);

  const h = (await call('sup', 'GET', '/api/ariza/audit?q=Yangi_brend')).body;
  assert.deepEqual(h.rows.map((r: any) => r.details), ['Brend: Yangi_brend (arxivda)', 'Brend Yangi_brend: logotip olib tashlandi', 'Brend Yangi_brend: logotip yuklandi', 'Yangi brend: Yangi_brend']);
  assert.equal(h.rows[0].by, 'Имя chief'); assert.equal(h.total, 4);
  assert.equal((await call('sup', 'GET', '/api/ariza/audit?q=Yangi%25brend')).body.total, 0, 'знак % ищется буквально');
  const page = (await call('sup', 'GET', `/api/ariza/audit?q=Yangi_brend&before=${h.rows[1].id}`)).body; assert.deepEqual([page.rows.length, page.total], [2, 4]);
  assert.equal((await call('sup', 'GET', `/api/ariza/audit?action=Sozlama&user=${encodeURIComponent('Имя chief')}&from=${h.today}&to=${h.today}`)).body.total, 4);
  assert.equal((await call('sup', 'GET', '/api/ariza/audit?user=nobody-such')).body.total, 0);
  for (const who of ['oper', 'rm1', 'bm']) assert.equal((await call(who, 'GET', '/api/ariza/audit')).status, 403, who);
});

test('менеджеры: регионы распределяет руководство заявок, занятый регион переходит, запись остаётся в истории', async () => {
  for (const who of ['oper', 'rm1', 'bm', 'nobody']) assert.equal((await call(who, 'GET', '/api/ariza/managers')).status, 403, who);
  const list = async () => (await call('sup', 'GET', '/api/ariza/managers')).body, of = (d: any, l: string) => d.managers.find((m: any) => m.id === id[l]).regionIds;
  const before = await list(); assert.deepEqual([of(before, 'rm1'), of(before, 'rm2')], [[1], [2]]);
  assert.equal((await call('rm1', 'PUT', `/api/ariza/managers/${id.rm1}`, { regions: [1, 2] })).status, 403);
  assert.equal((await call('sup', 'PUT', `/api/ariza/managers/${id.oper}`, { regions: [1] })).status, 400, 'не региональный менеджер');
  assert.equal((await call('sup', 'PUT', `/api/ariza/managers/${id.rm1}`, { regions: [999999] })).status, 400);
  assert.equal((await call('sup', 'PUT', `/api/ariza/managers/${id.rm1}`, { regions: [1, 2] })).status, 200);
  const after = await list(); assert.deepEqual([of(after, 'rm1'), of(after, 'rm2')], [[1, 2], []]);
  assert.match((await call('sup', 'GET', '/api/ariza/audit?action=Menejer')).body.rows[0].details, /^Имя rm1: hududlari .+, .+/);
  for (const [l, r] of [['rm1', [1]], ['rm2', [2]]] as const) assert.equal((await call('sup', 'PUT', `/api/ariza/managers/${id[l]}`, { regions: r })).status, 200);
  assert.deepEqual([of(await list(), 'rm1'), of(await list(), 'rm2')], [[1], [2]]);
});

test('уведомление о запросе ведёт к самому запросу', async () => {
  const links = (await pool.query(`SELECT DISTINCT link FROM notifications WHERE kind='ariza' AND link LIKE '%/eta%'`)).rows.map((r) => r.link as string);
  assert.ok(links.length > 0); for (const l of links) assert.match(l, /^\/#\/ariza\/eta\/\d+$/);
});

test('копия дашборда: только просмотр; подтверждённый человек получает свои записи и права', async () => {
  await pool.query(`INSERT INTO arizalar.copy_runs(rows) VALUES('{}')`);
  assert.equal((await call('rm1', 'GET', '/api/ariza/state')).body.readOnly, true);
  for (const [who, m, u, b] of [['rm1', 'PUT', 'requests/104/parts', { items: [part()] }], ['oper', 'POST', 'requests/101/eta', { category: 'info' }], ['chief', 'PUT', 'akt', { ids: [1], status: '' }], ['chief', 'POST', 'brands', { name: 'Z', active: true }], ['sup', 'PUT', `managers/${id.rm1}`, { regions: [1] }]] as const) assert.equal((await call(who, m, `/api/ariza/${u}`, b)).status, 409, u);
  assert.equal((await call('rm1', 'GET', '/api/ariza/requests')).status, 200);

  await pool.query(`INSERT INTO arizalar.source_managers(name,phone,active,regions) VALUES('Имя Nobody Старый','',true,'{Andijon}');
    INSERT INTO arizalar.source_users(login,role,active,manager) VALUES('old.oper','operator',true,NULL),('old.rm','manager',true,'Имя Nobody Старый');
    INSERT INTO arizalar.eta_requests(request_id,requested_by,category) VALUES(104,'old.oper','info')`);
  const people = (await call('admin', 'GET', '/api/admin/arizalar/people')).body.people; assert.equal(people.length, 2, 'менеджер с логином — одна строка');
  assert.equal(people.find((p: any) => p.login === 'old.rm').suggest, id.nobody);
  assert.equal((await call('chief', 'GET', '/api/admin/arizalar/people')).status, 403, 'администратор заявок — не администратор портала');
  assert.equal((await etas('oper2')).pending.length, 0);
  assert.equal((await call('admin', 'PUT', '/api/admin/arizalar/people', { login: 'old.oper', user_id: id.oper2, grant: false })).status, 200);
  const mine = (await etas('oper2')).pending; assert.deepEqual([mine.length, mine[0].requestedBy], [1, 'Имя oper2'], 'прежний запрос стал его запросом');

  const region = (await pool.query(`SELECT id FROM arizalar.regions WHERE name='Andijon'`)).rows[0].id, free = !(await pool.query('SELECT user_id FROM arizalar.regions WHERE id=$1', [region])).rows[0].user_id;
  const body = { login: 'old.rm', user_id: id.nobody, grant: true }, first = await call('admin', 'PUT', '/api/admin/arizalar/people', body);
  if (!free) { assert.equal(first.body.error, 'region_taken'); assert.equal((await pool.query(`SELECT user_id FROM arizalar.source_users WHERE login='old.rm'`)).rows[0].user_id, null, 'без подтверждения не меняется ничего'); assert.equal((await call('admin', 'PUT', '/api/admin/arizalar/people', { ...body, takeover: true })).status, 200); }
  assert.deepEqual((await pool.query('SELECT user_id FROM arizalar.regions WHERE id=$1', [region])).rows[0].user_id, id.nobody);
  assert.equal((await pool.query('SELECT user_id FROM arizalar.source_managers')).rows[0].user_id, id.nobody);

  await pool.query(`INSERT INTO arizalar.copy_runs(rows,final) VALUES('{}',true)`);
  assert.equal((await call('rm1', 'GET', '/api/ariza/state')).body.readOnly, false, 'после последней копии портал — основной');
});

test('файлы фото: скачиваются по имени, чужое содержимое не сохраняется, повтор докачивает', async () => {
  const { copyPhotos } = await import('../src/arizalar/copy.js'), pid = (await pool.query('SELECT id FROM arizalar.request_parts LIMIT 1')).rows[0].id;
  const a = `${'a'.repeat(32)}.jpg`, b = `${'b'.repeat(32)}.jpg`;
  await pool.query(`INSERT INTO arizalar.part_photos(part_id,file,created_by) VALUES($1,$2,'x'),($1,$3,'x')`, [pid, a, b]);
  await (await import('../src/storage.js')).deleteFile(`arizalar/${a}`);
  const urls: string[] = [], get = (async (u: URL) => { urls.push(u.pathname); return new Response(u.pathname.includes('aaa') ? Buffer.from([0xff, 0xd8, 0xff, 9]) : '<html>'); }) as any;
  assert.deepEqual(await copyPhotos({ from: 'https://dash.test', get }), { saved: 1, kept: 0, failed: [b] }); assert.deepEqual(urls.sort(), [`/foto/${a}`, `/foto/${b}`]);
  assert.deepEqual(await copyPhotos({ from: 'https://dash.test', get }), { saved: 0, kept: 1, failed: [b] });
});

test('меню: пункты заявок — по роли в заявках', async () => {
  const nav = await import(new URL('../../web/src/lib/nav-core.ts', import.meta.url).href);
  // состав и порядок меню — как в дашборде заявок
  const all = nav.ARIZA_GROUPS.flatMap(([, ids]) => ids), seen = (r: string | null) => all.filter((i) => nav.itemVisible(i, nav.visCtxOf({ id: 1, roles: ['employee'], external: null, arizalar_role: r }, () => true)));
  assert.deepEqual(seen(null), []);
  assert.deepEqual(seen('operator'), ['z_eta', 'z_map', 'z_stats', 'z_rating']);
  assert.deepEqual(seen('brand'), ['z_day', 'z_map', 'z_akt']);
  assert.deepEqual(seen('akt'), ['z_akt']);
  assert.deepEqual(seen('manager'), ['z_list', 'z_eta', 'z_map', 'z_akt', 'z_stats', 'z_rating']);
  assert.deepEqual(seen('supervisor'), ['z_day', 'z_map', 'z_stats', 'z_rating', 'z_import', 'z_managers', 'z_audit']);
  assert.deepEqual(seen('senior'), ['z_day', 'z_drafts', 'z_map', 'z_akt', 'z_report', 'z_stats', 'z_rating', 'z_import', 'z_managers', 'z_audit']);
  assert.deepEqual(seen('admin'), all.filter((i) => !['z_list', 'z_eta'].includes(i)));
  // старые ссылки (уведомления) открываются и у руководства, где отдельного пункта нет
  const alias = (path: string, r: string) => nav.ROUTE_ALIASES(path, { persona: 'agent', me: 1, roles: [], hasTeam: false, onboarding: false, ariza: r } as any);
  assert.deepEqual([alias('/ariza/eta/5', 'admin'), alias('/ariza/eta/5', 'manager'), alias('/ariza/list', 'senior'), alias('/ariza', 'operator'), alias('/ariza', 'manager')], ['z_map', null, 'z_day', 'z_eta', 'z_list']);
  // наблюдателю АКТ любой общий адрес раздела открывает АКТ, а «Обзор дня» закрыт
  assert.deepEqual([alias('/ariza', 'akt'), alias('/ariza/list', 'akt')], ['z_akt', 'z_akt']);
  const aktUser = { id: 1, roles: ['employee'], external: null, arizalar_role: 'akt' }, items = [{ id: 'z_day', href: '/ariza/day' }, { id: 'z_list', href: '/ariza/list' }, { id: 'z_akt', href: '/ariza/akt' }];
  const open = (path: string) => nav.pathOpen(path, items, nav.navCtxOf(aktUser), nav.visCtxOf(aktUser, () => true));
  assert.deepEqual([open('/ariza'), open('/ariza/akt'), open('/ariza/day')], [true, true, false]);
  assert.deepEqual(nav.mobileTabs('operator', () => true, true), ['home', 'chat', 'ariza', 'schedule', 'more']);
  assert.ok(readFileSync(new URL('../../web/src/lib/w18n-core.ts', import.meta.url), 'utf8').includes('mt_ariza'));
});

test('общий поиск: заявка по номеру, его началу и телефону — только тем, кому она открыта в разделе', async () => {
  const day = core.today();
  await pool.query(`INSERT INTO arizalar.history(request_id,day,received,deadline,kind,status,filial,brand_id,product,model) VALUES (770123,$1,$1,$1,'G1','Создано','F1',1,'TV','M1'),(770199,$1,$1,$1,'G1','Готов','F2',2,'TV','M1'),(770150,$1,$1,$1,'G1','Создано','F2',2,'TV','M1')`, [day]);
  const { phoneHash } = await import('../src/arizalar/phone.js');
  await pool.query('INSERT INTO arizalar.request_phones(request_id,hash) VALUES (770123,$1)', [phoneHash('901112233')]);
  try {
    const find = async (who: string, q: string) => { const r = await call(who, 'POST', '/api/search', { q }); assert.equal(r.status, 200); return r.body.ariza.map((x: any) => x.id); };
    for (const who of ['oper', 'chief', 'sup', 'rm1']) assert.deepEqual(await find(who, '770123'), ['770123'], who);
    for (const q of ['№ 770123', 'ariza 770123', 'Заявка №770123', '#770123']) assert.deepEqual(await find('oper', q), ['770123'], q);
    assert.deepEqual(await find('oper', '7701'), ['770199', '770150', '770123']); assert.deepEqual(await find('oper', '77'), []);
    assert.deepEqual(await find('oper', '+998 90 111-22-33'), ['770123']); assert.deepEqual(await find('oper', '901112244'), []);
    assert.deepEqual(await find('bm', '7701'), ['770150'], 'бренд-менеджер: свой бренд и только открытые'); assert.deepEqual(await find('bm', '901112233'), []);
    assert.deepEqual(await find('admin', '770123'), [], 'администратор портала без роли в заявках их не видит');
    assert.deepEqual(await find('oper', 'экран 770123'), []);
  } finally { await pool.query('DELETE FROM arizalar.request_phones WHERE request_id=770123'); await pool.query('DELETE FROM arizalar.history WHERE request_id BETWEEN 770000 AND 770999'); }
});
