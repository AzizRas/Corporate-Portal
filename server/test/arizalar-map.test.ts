// Карта заявок: доступ по ролям и бренду, расчёты совпадают с правилами дашборда.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_map`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-map';

let app: any, pool: pg.Pool, core: any;
const ck: Record<string, any> = {}, id: Record<string, number> = {};
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, oper: { role: 'operator' }, chief: { role: 'admin' }, sup: { role: 'supervisor' }, bm: { role: 'brand', brands: [2] }, nobody: null };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_map WITH (FORCE)'); await createDb(c, 'portal_test_ariza_map'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  core = await import(new URL('../../web/src/ariza/map-core.ts', import.meta.url).href);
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

test('карта: доступ по роли в заявках', async () => {
  const codes = async (url: string) => Promise.all(['nobody', 'admin', 'oper', 'rm1', 'sup', 'bm', 'chief'].map(async (w) => (await get(w, url)).status));
  assert.deepEqual(await codes('map'), [403, 403, 200, 200, 200, 200, 200]);
  assert.deepEqual(await codes('parts/summary'), [403, 403, 403, 403, 403, 200, 200]);
  assert.deepEqual(await codes('eta/speed'), [403, 403, 200, 200, 200, 403, 200]);
  const logo = await get('oper', 'brands/1/logo');
  assert.deepEqual([logo.status, logo.type, logo.raw.equals(PNG)], [200, 'image/png', true]);
  assert.equal((await get('oper', 'brands/2/logo')).status, 404); assert.equal((await get('nobody', 'brands/1/logo')).status, 403);
});

test('карта: бренд-менеджеру уходит только его бренд', async () => {
  const { body } = await get('bm', 'map');
  assert.deepEqual(body.brands.map((b: any) => b.id), [2]); assert.deepEqual(body.terms, []);
  for (const k of ['current', 'trend', 'speed', 'cells']) { assert.ok(body[k].length, k); assert.ok(body[k].every((r: any) => r.brand_id === 2), k); }
  assert.deepEqual((await get('bm', 'parts/summary')).body.rows.map((r: any) => r.name), ['Плата']);
});

test('карта: числа по регионам, брендам и заявкам без региона', async () => {
  const { body } = await get('chief', 'map'), of = (brand: number) => core.regionStats(body, brand).filter((r: any) => r.total).map((r: any) => [r.id, r.open, r.overdue, r.p0]);
  assert.deepEqual(of(0), [[1, 2, 1, 1], [2, 1, 1, 0]]); assert.deepEqual(of(2), [[1, 1, 0, 0], [2, 1, 1, 0]]);
  assert.deepEqual(core.sumOpen(body.cells.filter((c: any) => c.region_id === 0)), { open: 1, overdue: 1 });
  assert.equal(core.sumOpen(body.cells).open, core.brandCounts(body.current, 'open').get(0), 'сумма по ячейкам = счётчик «Все»');
  assert.equal(core.regionStats(body, 0)[0].manager, 'Имя rm1');
  const parts = (await get('chief', 'parts/summary')).body.rows;
  assert.deepEqual(core.partsByRegion(parts, 2, 0), { open: 3, requests: 1 }, 'отменённая запчасть не считается'); assert.deepEqual(core.partsByRegion(parts, 2, 1), { open: 0, requests: 0 });
});

test('расчёты: медиана закрытия, доля, рейтинг, нарушенные обещания', async () => {
  assert.equal(core.closeDays([]), null); assert.equal(core.closeDays([[2, 5, 0], [6, 5, 0]]), 2); assert.equal(core.closeDays([[2, 1, 0], [9, 0, 9]]), Infinity);
  assert.equal(core.closeDays([[1, 0, 4], [3, 3, 0], [5, 3, 0]]), 3, 'открытые выбывают из ожидания, но не считаются закрытыми');
  assert.deepEqual([core.lateShare({ open: 0, overdue: 0 }), core.lateShare({ open: 1000, overdue: 1 }), core.lateShare({ open: 1000, overdue: 999 }), core.lateShare({ open: 4, overdue: 4 })], [null, 1, 99, 100]);
  const s = (name: string, days: number | null, handled = 50) => ({ name, days, handled, n: 10, fast: 5, open: 1, overdue: 0 });
  assert.deepEqual(core.ranked([s('a', Infinity), s('b', 3), s('c', null), s('d', 1, 5), s('e', Infinity)]).map((x: any) => x.name), ['b', 'a', 'e']);
  assert.deepEqual(core.rankRows([s('a', 3), s('Jizzax', 9), s('b', Infinity), s('c', null)], 'days').map((x: any) => x.name), ['b', 'a', 'Jizzax'], 'малые регионы — в конце');
  assert.deepEqual([3, 4, 5, 8, 9, Infinity].map((v) => core.step(v, 0, 'days')), [0, 1, 2, 3, 4, 4]);
  const a = (id: number, request: string, promisedDate: string, open = true) => ({ id, request, promisedDate, open });
  assert.deepEqual(core.brokenRows([{ request: '3' }], [a(1, '1', '2026-01-01'), a(2, '1', '2026-02-01'), a(3, '2', '2026-01-01'), a(4, '3', '2026-01-01'), a(5, '4', '2026-01-01', false)], '2026-01-15').map((r: any) => r.id), [3], 'учитывается последний ответ, без нового запроса, заявка открыта');
  assert.ok((await import(new URL('../../web/src/ariza/uz-outline.ts', import.meta.url).href)).outline()[0].length > 1000);
  assert.deepEqual(['admin', 'supervisor', 'manager', 'brand', 'operator', ''].map((r) => core.metricsFor(r).join()), ['days,open,p0,parts,etas,year,leader', 'days,open,p0,etas', 'days,open,p0', 'open,p0,parts', 'open,etas', '']);
});

test('статистика: доступ как в дашборде (бренд-менеджеру закрыта) и период', async () => {
  assert.deepEqual(await Promise.all(['nobody', 'admin', 'oper', 'rm1', 'sup', 'bm', 'chief'].map(async (w) => (await get(w, 'stats')).status)), [403, 403, 200, 200, 200, 403, 200]);
  assert.deepEqual(await Promise.all(['30', '90', '0', 'x'].map(async (d) => (await get('chief', `stats?days=${d}`)).body.bucket)), ['day', 'week', 'month', 'day']);
  const names = async (w: string) => (await get(w, 'stats')).body.regions.filter((r: any) => r.manager || r.phone).length;
  assert.equal(await names('oper'), 0);
  assert.ok(await names('chief') > 0);
});

test('статистика: разрезы, менеджеры, поступление и среднее', async () => {
  const s = await import(new URL('../../web/src/ariza/stats-core.ts', import.meta.url).href), { body } = await get('chief', 'stats?days=30');
  assert.deepEqual(s.split(body.current, (r: any) => r.region_id).map((r: any) => [r.k, r.open, r.overdue]), [[1, 2, 1], [0, 1, 1], [2, 1, 1]]);
  const points = s.pointsOf(body, body.trend, 30), flow = s.add(points, ['total', 'open', 'overdue', 'written']);
  assert.equal(points.length, 30); assert.equal(points.at(-1).at, body.day);
  assert.deepEqual([flow.total, flow.open, flow.overdue, flow.written, s.closedOf(flow)], [6, 4, 3, 1, 1]);
  const m = s.managerRows(body.current, body.speed, (id: number) => (id === 1 ? 'A' : '—'));
  assert.deepEqual(m.map((r: any) => [r.name, r.cells.map((c: any) => c.v)]), [['—', [2, 2, 100, 6, 0]], ['A', [2, 1, 50, 7, 1]]]);
  assert.deepEqual([[12, 10], [11, 10], [9, 10], [8, 10], [0, 0]].map(([a, b]) => s.trendOf(a, b)), [1, 0, 0, -1, 0]);
  const p = (total: number) => ({ at: '', total, open: 0, overdue: 0, written: 0 }), of = (bucket: string, day: string) => s.averageOf([p(10), p(20), p(3)], { bucket, day, today: '2026-01-31' });
  assert.deepEqual([of('day', '2026-01-31'), of('day', '2026-01-30'), of('month', '2026-01-30')], [15, 11, 15], 'незаконченный период в среднее не входит');
  assert.deepEqual(s.timeline({ bucket: 'month', day: '2026-02-05', trend: [{ bucket: '2025-12-01' }] }, 0), ['2025-12-01', '2026-01-01', '2026-02-01']);
});
