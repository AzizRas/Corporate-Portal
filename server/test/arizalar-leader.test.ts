// Карта руководителя и «Отчёт 2026»: доступ, ссылка без входа, чтение файлов, расчёты по правилам дашборда.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import ExcelJS from 'exceljs';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_leader`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-leader';

let app: any, pool: pg.Pool, core: any, brandName = '';
const ck: Record<string, any> = {}, id: Record<string, number> = {};
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, oper: { role: 'operator' }, chief: { role: 'admin' }, sup: { role: 'supervisor' }, bm: { role: 'brand', brands: [2] }, nobody: null };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_leader WITH (FORCE)'); await createDb(c, 'portal_test_ariza_leader'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  core = await import(new URL('../../web/src/ariza/leader-core.ts', import.meta.url).href);
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  ck.admin = await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    if (a) assert.equal((await app.inject({ method: 'PUT', url: `/api/admin/users/${id[l]}/arizalar`, cookies: ck.admin, payload: a })).statusCode, 200, l);
    ck[l] = await login(l);
  }
  const today = (await import('../src/arizalar/data.js')).today(), day = (n: number) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  await pool.query(`INSERT INTO arizalar.filials VALUES ('F1',1),('F2',2),('F0',NULL)`);
  for (const [rid, status, filial, brand, age, kind] of [[101, 'Создано', 'F1', 1, 10, 'P0'], [102, 'Готов', 'F1', 1, 10, 'G1'], [103, 'Списание', 'F1', 1, 10, 'G1'], [104, 'Создано', 'F1', 2, 1, 'G1'], [201, 'В Ремонте', 'F2', 2, 8, 'G1'], [301, 'Создано', 'F0', 1, 9, 'G1']])
    await pool.query(`INSERT INTO arizalar.history(request_id,day,received,deadline,kind,status,filial,brand_id,product,model) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'TV','M1')`, [rid, day(0), day(age as number), day((age as number) - 3), kind, status, filial, brand]);
  await pool.query(`INSERT INTO arizalar.imports(day,user_login,total,incoming,closed,open) VALUES($1,'x',6,0,0,4)`, [day(0)]);
  await pool.query(`INSERT INTO arizalar.request_parts(request_id,name,qty,kind,status,created_by) VALUES (101,'Экран',2,'part','notfound','x'),(201,'Плата',3,'part','notfound','x'),(201,'Пульт',5,'part','cancelled','x')`);
  await pool.query('UPDATE arizalar.brands SET logo=$1, logo_at=now() WHERE id=1', [PNG]);
});
after(async () => { await app.close(); await pool.end(); });

async function login(l: string, p = 'demo12345') { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, r.body); return { [r.cookies[0].name]: r.cookies[0].value }; }
const get = async (who: string, url: string) => { const r = await app.inject({ method: 'GET', url: `/api/ariza/${url}`, cookies: ck[who] }); let body: any = null; try { body = JSON.parse(r.body); } catch { /* картинка */ } return { status: r.statusCode, body, raw: r.rawPayload as Buffer, type: r.headers['content-type'] }; };

const xlsx = async (rows: unknown[][]) => { const w = new ExcelJS.Workbook(); w.addWorksheet('1').addRows(rows as any); return Buffer.from(await w.xlsx.writeBuffer() as ArrayBuffer); };
const send = async (who: string, url: string, rows: unknown[][]) => { const b = 'xx', r = await app.inject({ method: 'POST', url: `/api/ariza/${url}`, cookies: ck[who], headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.xlsx"\r\n\r\n`), await xlsx(rows), Buffer.from(`\r\n--${b}--\r\n`)]) }); return { status: r.statusCode, body: r.json() }; };
const post = async (who: string, url: string, method = 'POST') => { const r = await app.inject({ method, url: `/api/ariza/${url}`, cookies: ck[who] }); return { status: r.statusCode, body: r.json() }; };
const view = async (key?: string, url = 'view') => { const r = await app.inject({ method: 'GET', url: `/api/ariza/leader/${url}`, headers: key === undefined ? {} : { 'x-leader-key': key } }); return { status: r.statusCode, body: url === 'view' ? r.json() : r.rawPayload }; };
const ago = async (n: number) => { const { today } = await import('../src/arizalar/data.js'); return new Date(Date.parse(today()) - n * 864e5).toISOString().slice(0, 10).split('-').reverse().join('.'); };

test('раздел руководителя и отчёт: только администратору заявок; пока основной дашборд — без записи', async () => {
  for (const url of ['leader', 'yearly']) assert.deepEqual(await Promise.all(['nobody', 'admin', 'oper', 'rm1', 'sup', 'bm', 'chief'].map(async (w) => (await get(w, url)).status)), [403, 403, 403, 403, 403, 403, 200], url);
  await pool.query(`INSERT INTO arizalar.copy_runs(rows,final) VALUES('{}',false)`);
  for (const url of ['leader', 'yearly']) assert.deepEqual([(await send('sup', url, [['x']])).status, (await send('chief', url, [['x']])).status], [403, 409], url);
  assert.deepEqual([(await post('sup', 'leader/link')).status, (await post('chief', 'yearly', 'DELETE')).status], [403, 409]);
  await pool.query('UPDATE arizalar.copy_runs SET final=true');
});

test('ссылка руководителя: без ключа закрыто, новая отключает прежнюю, в ответе нет лишнего', async () => {
  assert.deepEqual([(await view()).status, (await view('')).status, (await view('null')).status], [401, 401, 401], 'пока ссылки нет, пустой ключ не подходит');
  const a = (await post('chief', 'leader/link')).body.token; assert.ok(a.length >= 40);
  const ok = await view(a); assert.equal(ok.status, 200); assert.equal('token' in ok.body, false);
  assert.deepEqual(Object.keys(ok.body.rows[0]).sort(), ['brand_id', 'open', 'overdue', 'region'], 'только итоги: ни номеров, ни людей');
  assert.equal((await get('chief', 'leader')).body.token, a);
  assert.deepEqual([(await view(a, 'logo/1')).status, (await view(undefined, 'logo/1')).status], [200, 401]);
  const b = (await post('chief', 'leader/link')).body.token;
  assert.deepEqual([(await view(a)).status, (await view(b)).status], [401, 200]);
});

test('карта руководителя: просрочка с 7 дней, расчёт по брендам и регионам', async () => {
  const { body } = await get('chief', 'leader');
  assert.equal(body.days, 7);
  const all = core.leaderStats(body, 0).filter((r: any) => r.open).map((r: any) => [r.id, r.open, r.overdue]);
  assert.deepEqual(all, [[1, 2, 1], [2, 1, 1]]);
  assert.deepEqual(core.brandRank(body).slice(0, 2).map((b: any) => [b.id, b.open, b.overdue]), [[1, 2, 2], [2, 2, 1]]);
});

test('файл amoCRM: бренд со своим файлом берётся только из него, закрытые не считаются', async () => {
  brandName = (await pool.query('SELECT name FROM arizalar.brands WHERE id=1')).rows[0].name;
  const title = [`Клиенты с нерешёнными заявками ${brandName}`], cols = ['Сделка', 'Поступила', 'Этап', 'Регион'];
  assert.match((await send('chief', 'leader', [['Клиенты'], cols, [1, await ago(1), 'Создано', 'Ташкент']])).body.message, /какого бренда/);
  assert.match((await send('chief', 'leader', [title, cols, [1, 'вчера', 'Создано', 'Ташкент']])).body.message, /Строка 3: неверное поле «Поступила»/);
  const r = await send('chief', 'leader', [title, cols, [1, await ago(10), 'Создано', 'г. Ташкент'], [2, await ago(2), 'Создано', 'Самаркандская обл.'], [3, await ago(20), 'Готов', 'Бухара']]);
  assert.deepEqual([r.status, r.body], [200, { loaded: 3, open: 2, brand: brandName }]);
  const { body } = await get('chief', 'leader'), one = core.chosen(body, 1);
  assert.deepEqual([one.reduce((n: number, x: any) => n + x.open, 0), one.reduce((n: number, x: any) => n + x.overdue, 0)], [2, 1]);
  assert.ok(one.every((x: any) => x.region)); assert.ok(body.brands.find((b: any) => b.id === 1).uploaded);
  // сводный отчёт — ещё не просроченные; просроченные остаются из файла
  const day = (await ago(1)).slice(0, 5), bad = await send('chief', 'leader', [[`Поступление заявок ${brandName} на ${await ago(1)}`], ['Регион', day, 'Всего'], ['Ташкент', 4, 4], ['Всего', 5, 5]]);
  assert.match(bad.body.message, /Сумма по регионам \(4\)/);
  assert.deepEqual((await send('chief', 'leader', [[`Поступление заявок ${brandName} на ${await ago(1)}`], ['Регион', day, 'Всего'], ['Ташкент', 4, 4], ['Всего', 4, 4]])).body.incoming, 4);
  const two = core.chosen((await get('chief', 'leader')).body, 1);
  assert.deepEqual([two.reduce((n: number, x: any) => n + x.open, 0), two.reduce((n: number, x: any) => n + x.overdue, 0)], [5, 1]);
});

test('отчёт 2026: файл отдельно от заявок, повтор обновляет, очистка', async () => {
  const cols = ['ID', 'Дата приема', 'Дата закрытия', 'Тип', 'Товар', 'Бренд', 'Модель', 'Филиал', 'Что сломано'], before = (await pool.query('SELECT count(*)::int AS n FROM arizalar.history')).rows[0].n;
  assert.match((await send('chief', 'yearly', [['ID'], [1]])).body.message, /не хватает столбцов: Дата приема, Бренд, Филиал/);
  const rows = [cols, [1, '15.01.2026', '17.01.2026', 'P0', 'TV', brandName, 'M1', 'F1', 'Экран'], [2, '03.02.2026', '07.02.2026', 'G1', 'TV', brandName, 'M1', 'F1', 'Экран'], [3, '05.02.2026', '', 'G1', 'Холодильник', 'Чужой', 'H', 'F2', ''], [4, '10.04.2026', '01.04.2026', 'G1', 'TV', brandName, 'M2', 'Нет такого', 'Плата']];
  assert.deepEqual((await send('chief', 'yearly', rows)).body, { loaded: 4 }); assert.deepEqual((await send('chief', 'yearly', rows)).body, { loaded: 4 });
  const y = await import(new URL('../../web/src/ariza/year-core.ts', import.meta.url).href), { body } = await get('chief', 'yearly');
  assert.deepEqual([body.from, body.to, y.total(body.rows)], ['2026-01-15', '2026-04-10', 4]);
  assert.ok(body.brands.find((b: any) => b.name === 'Чужой').id < 0, 'бренд, которого нет в портале');
  assert.deepEqual(y.yearStats(body.rows, [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]).map((s: any) => [s.open, s.p0]), [[2, 1], [1, 0]]);
  assert.equal(y.closing(body.rows), 3, 'медиана 2 и 4 дней; закрытие раньше приёма не считается');
  assert.deepEqual(y.models(body.rows, y.brandNames(body), 1), [[`M1 (TV) · ${brandName}`, 2]]);
  assert.deepEqual(y.months(body.rows, body.from, body.to), { points: [{ at: '2026-01', n: 1 }, { at: '2026-02', n: 2 }, { at: '2026-03', n: 0 }, { at: '2026-04', n: 1 }], average: 1 }, 'среднее — по полным месяцам');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM arizalar.history')).rows[0].n, before);
  assert.deepEqual((await post('chief', 'yearly', 'DELETE')).body, { removed: 4 }); assert.equal((await get('chief', 'yearly')).body.rows.length, 0);
});
