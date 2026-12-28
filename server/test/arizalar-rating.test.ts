// Рейтинг заявок: кому какой раздел, операторы и звонки из АТС, баллы за отзывы, правила мест.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';

const base = process.env.TEST_DATABASE_URL || 'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL = `${base}/portal_test_ariza_rating`;
process.env.ADMIN_PASSWORD = 'admin-test-1';
process.env.UPLOAD_DIR = '/tmp/portal-test-uploads-ariza-rating';
let app: any, pool: pg.Pool, ariza: pg.Pool, core: any, job: any, live: any;
const ck: Record<string, any> = {}, id: Record<string, number> = {};
const PEOPLE: Record<string, any> = { rm1: { role: 'manager', regions: [1] }, oper: { role: 'operator' }, oper2: { role: 'operator' }, chief: { role: 'admin' }, sup: { role: 'supervisor' }, bm: { role: 'brand', brands: [2] }, nobody: null };
const call = async (who: string, method: string, url: string, payload?: any) => { const r = await app.inject({ method, url: `/api/ariza/${url}`, cookies: ck[who], ...(payload ? { payload } : {}) }); return { code: r.statusCode, body: r.json() }; };
const login = async (l: string, p = 'demo12345') => { const r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: l, password: p } }); assert.equal(r.statusCode, 200, l); return Object.fromEntries(r.cookies.map((c: any) => [c.name, c.value])); };
const sec = (iso: string) => Date.parse(iso) / 1000;

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect(); await c.query('DROP DATABASE IF EXISTS portal_test_ariza_rating WITH (FORCE)'); await createDb(c, 'portal_test_ariza_rating'); await c.end();
  await (await import('../src/migrate.js')).migrate(false);
  const seed = await import('../src/seed.js');
  await seed.ensureBase(); await seed.seedDemo();
  app = await (await import('../src/app.js')).buildApp();
  pool = (await import('../src/db.js')).pool;
  ariza = (await import('../src/arizalar/pool.js')).arizaPool();
  job = await import('../src/arizalar/pbx-job.js');
  live = (await import('../src/live.js')).liveBus;
  core = await import(new URL('../../web/src/ariza/rating-core.ts', import.meta.url).href);
  for (const l of Object.keys(PEOPLE)) await seed.createUser({ login: l, name: `Имя ${l}`, roles: ['employee'], password: 'demo12345', position: 'Сотрудник', code: 'op', dept: 'call' } as any);
  await pool.query('UPDATE users SET must_change_password=false');
  ck.admin = await login('admin', 'admin-test-1');
  for (const [l, a] of Object.entries(PEOPLE)) {
    id[l] = (await pool.query('SELECT id FROM users WHERE login=$1', [l])).rows[0].id;
    if (a) assert.equal((await app.inject({ method: 'PUT', url: `/api/admin/users/${id[l]}/arizalar`, cookies: ck.admin, payload: a })).statusCode, 200, l);
    ck[l] = await login(l);
  }
});
after(async () => { await app.close(); await pool.end(); });

const client = (rows: any[]) => ({ calls: async (from: number, to: number) => rows.filter((r) => r.start_stamp >= from && r.start_stamp <= to) });
const pbxCall = (uuid: string, at: string, out: boolean, ext: string, talk: number) => ({ uuid, accountcode: out ? 'outbound' : 'inbound', caller_id_number: out ? ext : '998901234567', destination_number: out ? '998901234567' : ext, start_stamp: sec(at), user_talk_time: talk });

test('доступ: у каждой роли свои разделы, бренд-менеджеру рейтинг закрыт', async () => {
  const range = 'operators/stats?from=1700000000&to=1700000100';
  const codes = async (url: string, method = 'GET') => Object.fromEntries(await Promise.all(['chief', 'sup', 'rm1', 'oper', 'bm', 'nobody'].map(async (w) => [w, (await call(w, method, url)).code])));
  assert.deepEqual(await codes('rating'), { chief: 200, sup: 200, rm1: 200, oper: 403, bm: 403, nobody: 403 });
  assert.deepEqual(await codes(range), { chief: 200, sup: 200, rm1: 403, oper: 200, bm: 403, nobody: 403 });
  assert.deepEqual(await codes('feedback'), { chief: 200, sup: 200, rm1: 403, oper: 200, bm: 403, nobody: 403 });
  assert.deepEqual(await codes('operators'), { chief: 200, sup: 403, rm1: 403, oper: 403, bm: 403, nobody: 403 });
  assert.equal((await app.inject({ url: '/api/ariza/rating' })).statusCode, 401);
  for (const u of ['operators/1', 'feedback/1']) assert.equal((await call('sup', 'DELETE', u)).code, 403);
});

test('пока основной — дашборд: записи закрыты, АТС не опрашивается', async () => {
  await ariza.query(`INSERT INTO copy_runs(rows) VALUES('{}')`);
  let asked = 0;
  assert.equal(await job.runPbx([{ brand: 'IMMER', client: { calls: async () => { asked++; return []; } } }], 2), 0);
  assert.equal(asked, 0);
  assert.equal((await call('chief', 'POST', 'operators', { brand: 'IMMER', ext: '101', name: 'A' })).body.error, 'ariza_read_only');
  assert.equal((await call('chief', 'POST', 'feedback', { brand: 'IMMER', points: 1 })).code, 409);
  await ariza.query('UPDATE copy_runs SET final=true');
});

test('звонки: чужой сбой не мешает, повтор не удваивает, об изменении узнают страницы', async () => {
  const now = new Date(), iso = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const good = client([pbxCall('a', iso(60), true, '101', 30), pbxCall('b', iso(50), false, '101', 90), pbxCall('c', iso(40), false, '700', 0), pbxCall('d', iso(30), true, '102', 0), { uuid: 'x', accountcode: 'local', start_stamp: sec(iso(20)) }]);
  const { UserError } = await import('../src/arizalar/errors.js');
  const bad = { calls: async () => { throw new UserError('ATS kalitni qabul qilmadi', 'АТС не приняла ключ'); } };
  const seen: string[] = [], on = (e: any) => seen.push(e.kind); live.on('ariza', on);
  assert.equal(await job.runPbx([{ brand: 'IMMER', client: good }, { brand: 'RULLS', client: bad }], 2), 4);
  assert.equal(await job.runPbx([{ brand: 'IMMER', client: good }, { brand: 'RULLS', client: bad }], 2), 0);
  live.off('ariza', on);
  assert.deepEqual(seen, ['calls']);
  assert.deepEqual(await job.pbxErrors(), { RULLS: { ru: 'АТС не приняла ключ', uz: 'ATS kalitni qabul qilmadi' } });
  // номер клиента не сохраняется
  assert.deepEqual((await ariza.query('SELECT DISTINCT ext FROM calls ORDER BY 1')).rows.map((r) => r.ext), ['101', '102', '700']);
});

test('операторы: закрепление, пересечение периодов, оператор видит только свою команду', async () => {
  const add = (b: any) => call('chief', 'POST', 'operators', { brand: 'IMMER', ext: '101', name: 'Малика', userId: id.oper, since: '', till: '', ...b });
  const free = (await call('chief', 'GET', 'operators')).body;
  assert.deepEqual([free.free.map((f: any) => [f.ext, f.calls]), free.users.map((u: any) => u.login).sort()], [[['101', 1], ['102', 1]], ['oper', 'oper2']]);
  assert.equal((await add({})).code, 200);
  assert.equal((await add({ name: 'Другой', userId: null })).code, 400);   // номер занят
  for (const b of [{ ext: '12345678' }, { brand: 'im' }, { name: ' ' }, { ext: '102', userId: id.sup }, { ext: '102', since: '2026-02-30' }, { ext: '102', since: '2026-02-02', till: '2026-01-01' }]) assert.equal((await add(b)).code, 400, JSON.stringify(b));
  await ariza.query(`INSERT INTO operators(brand,ext,name) VALUES('ZIFFLER','201','Чужой')`);
  const to = Math.floor(Date.now() / 1000), q = `operators/stats?from=${to - 7200}&to=${to}`;
  const all = (await call('sup', 'GET', q)).body, mine = (await call('oper', 'GET', q)).body, none = (await call('oper2', 'GET', q)).body;
  const row = all.rows.find((r: any) => r.ext === '101');
  assert.deepEqual([row.total, row.talked, row.answered, row.dialed, row.secs, row.me], [2, 2, 1, 1, 120, false]);
  assert.deepEqual([all.missed, Object.keys(all.errors), all.rows.length], [{ IMMER: 1 }, ['RULLS'], 2]);
  assert.deepEqual([mine.teams.map((t: any) => t.brand), mine.rows.map((r: any) => [r.name, r.me]), mine.errors], [['IMMER'], [['Малика', true]], {}]);
  assert.deepEqual([none.teams, none.rows, none.missed], [[], [], {}]);
  for (const bad of ['from=1&to=2', `from=${to}&to=${to - 1}`, `from=${to - 401 * 86400}&to=${to}`]) assert.equal((await call('sup', 'GET', `operators/stats?${bad}`)).code, 400, bad);
  assert.equal((await call('chief', 'PUT', `operators/${row.id}`, { brand: 'IMMER', ext: '101', name: 'Малика К.', userId: null, since: '', till: '2026-01-01' })).code, 200);
  assert.deepEqual((await call('oper', 'GET', q)).body.teams, []);   // закрепление закончилось
  assert.equal((await call('chief', 'DELETE', `operators/${row.id}`)).code, 200);
  assert.equal((await call('chief', 'DELETE', `operators/${row.id}`)).code, 400);
});

test('отзывы: баллы вносит администратор, телефон из комментария убирается, удалённое не считается', async () => {
  const add = (b: any) => call('chief', 'POST', 'feedback', b), get = async (q = '') => (await call('oper', 'GET', `feedback${q}`)).body;
  assert.equal((await add({ brand: 'IMMER', points: 2, note: 'Звонил +998 90 123-45-67 @klient спасибо' })).code, 200);
  assert.equal((await add({ brand: 'RULLS', points: 1, day: '2020-05-05' })).code, 200);
  for (const b of [{ brand: 'SAMSUNG', points: 1 }, { brand: 'toString', points: 1 }, { brand: 'IMMER', points: 3 }, { brand: 'IMMER', points: 1, day: '2999-01-01' }, { brand: 'IMMER', points: 1, day: 'вчера' }, { brand: 'IMMER', points: 1, note: 'x'.repeat(501) }]) assert.equal((await add(b)).code, 400, JSON.stringify(b).slice(0, 60));
  assert.equal((await call('sup', 'POST', 'feedback', { brand: 'IMMER', points: 1 })).code, 403);
  const m = await get();
  assert.deepEqual([m.teams[0].brand, m.teams[0].points, m.teams.length, m.rows.length, m.rows[0].text], ['IMMER', 2, 4, 1, 'Звонил … … спасибо']);
  const all = await get('?period=all');
  assert.deepEqual([all.rows.length, (await get('?period=all&brand=RULLS')).rows.length, all.months.find((x: any) => x.month === '2020-05').points], [2, 1, 1]);
  assert.equal((await call('oper', 'GET', 'feedback?period=toString')).code, 400);
  assert.equal((await call('chief', 'DELETE', `feedback/${m.rows[0].id}`)).code, 200);
  assert.deepEqual([(await get()).rows.length, (await call('chief', 'DELETE', `feedback/${m.rows[0].id}`)).code], [0, 400]);
});

test('обещания менеджера: закрыто в срок, нарушено, перенесено; ещё не наступившее и старое не считается', async () => {
  const day = (n: number) => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10), by = `#${id.rm1}`;
  await ariza.query(`INSERT INTO filials VALUES ('PF',1) ON CONFLICT DO NOTHING`);
  /** closed — день закрытия или null; promises — [обещанный день, когда назван]. */
  const request = async (rid: number, closed: number | null, promises: [number, number][]) => {
    await ariza.query(`INSERT INTO history(request_id,day,received,deadline,kind,status,filial,brand_id,closed) VALUES($1,$2,$3,$3,'G1',$4,'PF',1,$5)`, [rid, day(0), day(-60), closed === null ? 'Создано' : core2.CLOSED[0], closed === null ? null : day(closed)]);
    const eta = (await ariza.query(`INSERT INTO eta_requests(request_id,requested_by,requested_at) VALUES($1,$2,now()-interval '59 days') RETURNING id`, [rid, `#${id.oper}`])).rows[0].id;
    for (const [date, at] of promises) await ariza.query(`UPDATE eta_requests SET status='answered',answered_by=$2,user_id=$3,answered_at=$4,promised_date=$5 WHERE id=$1`, [eta, by, id.rm1, `${day(at)}T10:00:00+05:00`, day(date)]);
  };
  const core2 = await import('../src/arizalar/data.js') as any;
  await request(901, -3, [[-3, -5]]);             // закрыта в обещанный день
  await request(902, -4, [[-2, -5]]);             // раньше обещанного
  await request(903, -1, [[-2, -5]]);             // на день позже
  await request(904, null, [[-2, -5]]);           // открыта, день прошёл
  await request(905, null, [[0, -2]]);            // срок сегодня: ещё не решено
  await request(906, null, [[-1, -4], [2, -2]]);  // перенесли до срока: только перенос
  await request(907, -1, [[-4, -6], [-1, -3]]);   // нарушено, потом новая дата выдержана
  await request(908, -40, [[-40, -45]]);          // давно
  const mine = (await call('rm1', 'GET', 'rating')).body.promises;
  assert.deepEqual(mine, [{ manager: 'Имя rm1', due: 6, kept: 3, moved: 2 }]);
});

test('правила: зоны, сдвиг за день, соревнование, периоды, подсказка сотрудника', () => {
  const sp = (region_id: number, hist: any, handled = 40) => ({ region_id, brand_id: 1, n: 10, fast: 5, open_days: 7, done: 7, handled, hist, past: [] });
  const data = (a: number, b: number) => ({ day: '2026-01-02', regions: [{ id: 1, name: 'R1', manager: 'Али', managerId: 5, photo: 0 }, { id: 2, name: 'R2', manager: 'Вали', managerId: 6, photo: 3 }, { id: 3, name: 'R3', manager: 'Мало', managerId: 7 }, { id: 4, name: 'R4', manager: 'Пусто', managerId: 8 }], current: [], trend: [], speed: [sp(1, [[a, 40, 0]]), sp(2, [[b, 40, 0]]), sp(3, [[1, 5, 0]], 5), sp(4, [])] });
  assert.deepEqual(core.board(data(3, 5), data(5, 3)).map((r: any) => [r.name, r.place, r.zone, r.move, r.photo]), [['Али', 1, 'good', 1, 0], ['Вали', 2, 'mid', -1, 3], ['Пусто', 3, 'bad', 0, undefined]]);
  assert.deepEqual(core.sideScore([{ brand: 'IMMER', points: 3 }, { brand: '7TECH', points: 2 }, { brand: 'X', points: 9 }]), { A: 2, B: 3 });
  const h = core.matchHistory([{ month: '2026-01', brand: 'IMMER', points: 3 }, { month: '2026-02', brand: 'IMMER', points: 1 }, { month: '2026-02', brand: 'ZIFFLER', points: 1 }, { month: '2026-03', brand: 'ZIFFLER', points: 9 }], '2026-03');
  assert.deepEqual([h.list.map((m: any) => m.month), h.wins], [['2026-02', '2026-01'], { A: 0, B: 1 }]);
  const at = Date.parse('2026-02-28T20:00:00Z'), show = (r: number[]) => r.map((x) => core.localTime(x));   // в Ташкенте уже 1 марта
  assert.deepEqual([show(core.QUICK.today(at)), show(core.QUICK.prev(at))], [['2026-03-01T00:00:00', '2026-03-01T23:59:59'], ['2026-02-01T00:00:00', '2026-02-28T23:59:59']]);
  assert.equal(core.exact('2026-03-02T00:00', '2026-03-01T00:00'), null);
  const users = [{ id: 1, login: 'karimov.maxmudjon', name: 'Каримов Махмуджон' }, { id: 2, login: 'x.malika', name: 'Х. Малика' }, { id: 3, login: 'y.malika', name: 'Й. Малика' }];
  assert.deepEqual(core.suggestLogins([{ name: 'Махмуд', userId: null }, { name: 'Малика', userId: null }, { name: '', userId: null }], users), [1, null, null]);
  assert.equal(core.csvCell('=1+"a"'), `"'=1+""a"""`);
});
